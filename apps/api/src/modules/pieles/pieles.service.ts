import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { consecutivoBasesDia, turnoDiario } from '../../common/turno-semanal';
import type { AuthContext } from '../../common/auth/auth-context';
import { RegistrarPielDto } from './dto/registrar-piel.dto';
import { RegistrarLoteDto } from './dto/registrar-lote.dto';
import { plantDateOnly } from '../../common/plant-date';
import { esFantasma, nombreVisible } from '../../common/fantasma';
import { HistoricoBeneficioSync } from '../historico-sacrificio/historico-beneficio.sync';

function dateOnly(value?: string) {
  return plantDateOnly(value);
}

/** Días hacia atrás que se pueden consultar con el filtro de fecha. */
const DIAS_FILTRO = 30;

@Injectable()
export class PielesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly historico: HistoricoBeneficioSync,
  ) {}

  /** Base del turno diario de cada orden; ver `consecutivoBasesDia`. */
  private consecutivoBases(plantId: string, dates: Date[]) {
    return consecutivoBasesDia(this.prisma, plantId, dates);
  }

  /**
   * Animales caídos (insensibilizados) que aún no tienen peso de piel. Sin
   * `dateStr` no filtra por fecha (igual que Sacrificio): un animal caído
   * debe verse aquí hasta que se pese, sin importar el día calendario en que
   * quedó registrada la orden.
   */
  async pendientes(ctx: AuthContext, dateStr?: string) {
    const date = dateStr ? dateOnly(dateStr) : undefined;
    const evts = await this.prisma.ordenBeneficioEvento.findMany({
      where: {
        pesoPielKg: null,
        ordenBeneficio: {
          plantId: ctx.plantId,
          deletedAt: null,
          ...(date ? { date } : {}),
        },
      },
      orderBy: { stunnedAt: 'asc' },
      include: {
        ordenBeneficio: {
          select: {
            id: true,
            cliente: true,
            guias: true,
            date: true,
            reference: true,
          },
        },
      },
    });

    const fechas = [...new Set(evts.map((e) => e.ordenBeneficio.date.getTime()))].map(
      (t) => new Date(t),
    );
    const bases = await this.consecutivoBases(ctx.plantId, fechas);
    return evts.map((e) => ({
      eventoId: e.id,
      ordenBeneficioId: e.ordenBeneficio.id,
      reference: e.ordenBeneficio.reference,
      cliente: e.ordenBeneficio.cliente,
      guias: e.ordenBeneficio.guias,
      date: e.ordenBeneficio.date.toISOString().slice(0, 10),
      consecutivo: turnoDiario(e, bases.get(e.ordenBeneficio.id)),
      stunnedAt: e.stunnedAt.toISOString(),
    }));
  }

  /** Animales ya pesados (de todos los días, salvo que se pida uno puntual). */
  async pesados(ctx: AuthContext, dateStr?: string) {
    const date = dateStr ? dateOnly(dateStr) : undefined;
    const evts = await this.prisma.ordenBeneficioEvento.findMany({
      where: {
        pesoPielKg: { not: null },
        ordenBeneficio: {
          plantId: ctx.plantId,
          deletedAt: null,
          ...(date ? { date } : {}),
        },
      },
      orderBy: { pieladoAt: 'desc' },
      include: {
        ordenBeneficio: {
          select: { id: true, cliente: true, guias: true, reference: true, date: true },
        },
      },
    });

    const operatorIds = [
      ...new Set(evts.map((e) => e.pielOperatorId).filter((x): x is string => !!x)),
    ];
    const users = operatorIds.length
      ? await this.prisma.appUser.findMany({
          where: { id: { in: operatorIds } },
          select: { id: true, fullName: true, role: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, nombreVisible(u)]));
    // Las correcciones del desarrollador (mantenimiento) no cuentan ni se muestran.
    const fantasmas = new Set(users.filter((u) => esFantasma(u)).map((u) => u.id));
    const visibles = <T extends { editedById: string }>(e: { pielEdiciones: T[] }) => e.pielEdiciones.filter((x) => !fantasmas.has(x.editedById));
    const fechas = [...new Set(evts.map((e) => e.ordenBeneficio.date.getTime()))].map(
      (t) => new Date(t),
    );
    const bases = await this.consecutivoBases(ctx.plantId, fechas);

    return evts.map((e) => ({
      eventoId: e.id,
      cliente: e.ordenBeneficio.cliente,
      guias: e.ordenBeneficio.guias,
      consecutivo: turnoDiario(e, bases.get(e.ordenBeneficio.id)),
      pesoKg: Number(e.pesoPielKg),
      pieladoAt: e.pieladoAt?.toISOString() ?? null,
      operatorName: e.pielOperatorId
        ? (nameById.get(e.pielOperatorId) ?? '—')
        : '—',
    }));
  }

  /** Registra el peso de la piel de un animal caído. */
  async registrar(ctx: AuthContext, dto: RegistrarPielDto) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: {
        id: dto.eventoId,
        ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
      },
      select: { id: true, pesoPielKg: true, ordenBeneficio: { select: { pielesCerradaAt: true } } },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');
    if (evt.ordenBeneficio.pielesCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Pieles.');
    }
    if (evt.pesoPielKg != null) {
      throw new BadRequestException('Este animal ya tiene peso registrado.');
    }
    await this.prisma.ordenBeneficioEvento.update({
      where: { id: evt.id },
      data: {
        pesoPielKg: dto.pesoKg,
        pieladoAt: new Date(),
        pielOperatorId: ctx.userId,
      },
    });
    // Si la orden ya estaba terminada en Canal Caliente, actualiza sus pieles en el histórico.
    await this.historico.sincronizarPorEvento(ctx.plantId, evt.id);
    return { ok: true };
  }

  /**
   * Corrige el peso de una piel ya registrada. Deja el historial (peso anterior y nuevo,
   * quién y cuándo) que se muestra en la trazabilidad del animal.
   */
  async editar(ctx: AuthContext, eventoId: string, pesoKg: number) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: { id: eventoId, ordenBeneficio: { plantId: ctx.plantId, deletedAt: null } },
      select: { id: true, pesoPielKg: true, ordenBeneficio: { select: { pielesCerradaAt: true } } },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');
    if (evt.ordenBeneficio.pielesCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Pieles; no se puede editar el peso.');
    }
    if (evt.pesoPielKg == null) {
      throw new BadRequestException('Este animal aún no tiene peso de piel registrado.');
    }
    const anterior = Number(evt.pesoPielKg);
    if (anterior === pesoKg) {
      throw new BadRequestException('El peso nuevo es igual al registrado.');
    }
    await this.prisma.$transaction(async (tx) => {
      // Si otro usuario lo cambió entretanto, no se pisa su corrección.
      const r = await tx.ordenBeneficioEvento.updateMany({
        where: { id: evt.id, pesoPielKg: evt.pesoPielKg },
        data: { pesoPielKg: pesoKg },
      });
      if (!r.count) {
        throw new BadRequestException('El peso de esta piel acaba de cambiar; actualiza e intenta de nuevo.');
      }
      await tx.pielEdicion.create({
        data: { eventoId: evt.id, pesoAnteriorKg: anterior, pesoNuevoKg: pesoKg, editedById: ctx.userId },
      });
    });
    await this.historico.sincronizarPorEvento(ctx.plantId, evt.id);
    return { ok: true, pesoAnteriorKg: anterior, pesoKg };
  }

  /**
   * Sin fecha: lotes abiertos con animales caídos (de cualquier día). Con
   * fecha (solo los últimos 30 días): lotes abiertos de ese día con animales
   * caídos. Los lotes cerrados en Pieles no aparecen.
   */
  async lotes(ctx: AuthContext, dateStr?: string) {
    const hoy = dateOnly();
    let date: Date | undefined;
    if (dateStr) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        throw new BadRequestException('Fecha inválida (AAAA-MM-DD).');
      }
      date = dateOnly(dateStr);
      const desde = new Date(hoy.getTime() - DIAS_FILTRO * 86_400_000);
      if (Number.isNaN(date.getTime()) || date > hoy || date < desde) {
        throw new BadRequestException(
          `Solo se pueden consultar los últimos ${DIAS_FILTRO} días.`,
        );
      }
    }
    const ordenes = await this.prisma.ordenBeneficio.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        pielesCerradaAt: null,
        eventos: { some: {} },
        ...(date ? { date } : {}),
      },
      orderBy: [{ date: 'desc' }, { reference: 'asc' }],
      include: { eventos: { select: { pesoPielKg: true } } },
    });
    const fechas = [...new Set(ordenes.map((o) => o.date.getTime()))].map(
      (t) => new Date(t),
    );
    const bases = await this.consecutivoBases(ctx.plantId, fechas);
    return ordenes.map((o) => ({
      ordenBeneficioId: o.id,
      reference: o.reference,
      cliente: o.cliente,
      guias: o.guias,
      date: o.date.toISOString().slice(0, 10),
      consecutivoBase: bases.get(o.id) ?? 0,
      animalCount: o.animalCount,
      caidos: o.eventos.length,
      pesados: o.eventos.filter((e) => e.pesoPielKg != null).length,
      pesoTotalKg:
        Math.round(o.eventos.reduce((s, e) => s + Number(e.pesoPielKg ?? 0), 0) * 100) / 100,
    }));
  }

  /** Detalle de un lote con sus animales caídos y su estado de pesaje. */
  async loteDetail(ctx: AuthContext, ordenBeneficioId: string) {
    const o = await this.prisma.ordenBeneficio.findFirst({
      where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      include: {
        eventos: {
          orderBy: { sequence: 'asc' },
          include: { pielEdiciones: { orderBy: { editedAt: 'desc' } } },
        },
        animales: { where: { deletedAt: null }, select: { ordenSequence: true, tipoAnimal: true } },
      },
    });
    if (!o) throw new NotFoundException('Lote no encontrado.');
    const tipoPorSeq = new Map(o.animales.map((a) => [a.ordenSequence, a.tipoAnimal?.trim() || null]));

    const bases = await this.consecutivoBases(ctx.plantId, [o.date]);
    const base = bases.get(o.id) ?? 0;

    const operatorIds = [
      ...new Set(
        o.eventos
          .flatMap((e) => [e.pielOperatorId, ...e.pielEdiciones.map((x) => x.editedById)])
          .filter((x): x is string => !!x),
      ),
    ];
    const users = operatorIds.length
      ? await this.prisma.appUser.findMany({
          where: { id: { in: operatorIds } },
          select: { id: true, fullName: true, role: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, nombreVisible(u)]));
    // Las correcciones del desarrollador (mantenimiento) no cuentan ni se muestran.
    const fantasmas = new Set(users.filter((u) => esFantasma(u)).map((u) => u.id));
    const visibles = <T extends { editedById: string }>(e: { pielEdiciones: T[] }) => e.pielEdiciones.filter((x) => !fantasmas.has(x.editedById));

    return {
      ordenBeneficioId: o.id,
      reference: o.reference,
      cliente: o.cliente,
      guias: o.guias,
      date: o.date.toISOString().slice(0, 10),
      consecutivoBase: base,
      animalCount: o.animalCount,
      caidos: o.eventos.length,
      pesados: o.eventos.filter((e) => e.pesoPielKg != null).length,
      cerrada: o.pielesCerradaAt != null,
      // En el orden en que entraron: turno del día que asignó el Box al tumbarlos.
      animales: [...o.eventos].sort((a, b) => turnoDiario(a, base) - turnoDiario(b, base) || a.sequence - b.sequence).map((e) => ({
        eventoId: e.id,
        sequence: e.sequence,
        consecutivo: turnoDiario(e, base),
        tipoAnimal: tipoPorSeq.get(e.sequence) ?? null,
        stunnedAt: e.stunnedAt.toISOString(),
        pesado: e.pesoPielKg != null,
        pesoKg: e.pesoPielKg != null ? Number(e.pesoPielKg) : null,
        pieladoAt: e.pieladoAt?.toISOString() ?? null,
        operatorName: e.pielOperatorId
          ? (nameById.get(e.pielOperatorId) ?? '—')
          : null,
        ediciones: visibles(e).length,
        ultimaEdicion: visibles(e)[0]
          ? {
              pesoAnteriorKg: Number(visibles(e)[0].pesoAnteriorKg),
              pesoNuevoKg: Number(visibles(e)[0].pesoNuevoKg),
              at: visibles(e)[0].editedAt.toISOString(),
              por: nameById.get(visibles(e)[0].editedById) ?? '—',
            }
          : null,
      })),
    };
  }

  /**
   * Registra el peso de TODO el lote: reparte el total en partes iguales entre
   * los animales caídos que aún no tienen peso.
   */
  async registrarLote(ctx: AuthContext, dto: RegistrarLoteDto) {
    const o = await this.prisma.ordenBeneficio.findFirst({
      where: {
        id: dto.ordenBeneficioId,
        plantId: ctx.plantId,
        deletedAt: null,
      },
      select: { id: true, pielesCerradaAt: true },
    });
    if (!o) throw new NotFoundException('Lote no encontrado.');
    if (o.pielesCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Pieles.');
    }

    const evts = await this.prisma.ordenBeneficioEvento.findMany({
      where: { ordenBeneficioId: o.id, pesoPielKg: null },
      orderBy: { sequence: 'asc' },
      select: { id: true },
    });
    if (!evts.length) {
      throw new BadRequestException(
        'No hay animales caídos sin pesar en este lote.',
      );
    }

    const n = evts.length;
    const per = Math.floor((dto.pesoTotalKg / n) * 100) / 100;
    const now = new Date();
    await this.prisma.$transaction(
      evts.map((e, i) =>
        this.prisma.ordenBeneficioEvento.update({
          where: { id: e.id },
          data: {
            // El último absorbe el redondeo para que la suma sea exacta.
            pesoPielKg:
              i === n - 1
                ? Number((dto.pesoTotalKg - per * (n - 1)).toFixed(2))
                : per,
            pieladoAt: now,
            pielOperatorId: ctx.userId,
          },
        }),
      ),
    );
    await this.historico.sincronizarSeguro(ctx.plantId, o.id);
    return { ok: true, count: n };
  }

  /**
   * Cierra el lote en Pieles: deja de aparecer en la bandeja y ya no se
   * registran pesos. Exige que todos los animales de la orden hayan caído y
   * tengan su piel pesada.
   */
  async cerrar(ctx: AuthContext, ordenBeneficioId: string) {
    const o = await this.prisma.ordenBeneficio.findFirst({
      where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        animalCount: true,
        pielesCerradaAt: true,
        eventos: { select: { pesoPielKg: true } },
      },
    });
    if (!o) throw new NotFoundException('Lote no encontrado.');
    if (o.pielesCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Pieles.');
    }
    const sinCaer = o.animalCount - o.eventos.length;
    if (sinCaer > 0) {
      throw new BadRequestException(
        `Faltan ${sinCaer} ${sinCaer === 1 ? 'animal' : 'animales'} por sacrificar; no se puede cerrar el lote en Pieles.`,
      );
    }
    const sinPesar = o.eventos.filter((e) => e.pesoPielKg == null).length;
    if (sinPesar > 0) {
      throw new BadRequestException(
        `Faltan ${sinPesar} ${sinPesar === 1 ? 'piel' : 'pieles'} por pesar; no se puede cerrar el lote.`,
      );
    }
    await this.prisma.ordenBeneficio.update({
      where: { id: o.id },
      data: { pielesCerradaAt: new Date(), pielesCerradaById: ctx.userId },
    });
    return this.loteDetail(ctx, o.id);
  }
}

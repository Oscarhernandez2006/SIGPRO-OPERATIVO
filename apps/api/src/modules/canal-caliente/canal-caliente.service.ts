import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CanalAnimalTipo,
  CanalPiezaTipo,
  CanalTipo,
  OrdenBeneficioStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { consecutivoBasesDia, turnoDiario } from '../../common/turno-semanal';
import type { AuthContext } from '../../common/auth/auth-context';
import { plantDateOnly, plantToday } from '../../common/plant-date';
import { RegistrarCanalDto } from './dto/registrar-canal.dto';
import { ClasificarAnimalDto } from './dto/clasificar-animal.dto';
import { ClasificarPiezaDto } from './dto/clasificar-pieza.dto';
import { EditarPiezaDto } from './dto/editar-pieza.dto';
import { CAVA_CAPACIDAD, VALIDAR_CUPO_CAVA } from './cava-capacidad';
import { piezasEsperadas } from './piezas-esperadas';
import { HistoricoBeneficioSync } from '../historico-sacrificio/historico-beneficio.sync';

function dateOnly(value?: string) {
  return plantDateOnly(value);
}

/**
 * true si se está viendo el día actual (sin fecha explícita o la fecha de
 * hoy): en ese caso no se filtra por el campo `date` de la orden, para que
 * una orden con animales tumbados aparezca aunque su fecha guardada esté
 * desfasada. Al pedir explícitamente otro día sí se filtra por esa fecha
 * (vista histórica).
 */
function isTodayView(dateStr?: string) {
  return !dateStr || dateStr === plantToday();
}

/** Días hacia atrás que se pueden consultar con el filtro de fecha. */
const DIAS_FILTRO = 30;

/** Valida que la fecha consultada esté entre hoy y 30 días atrás. */
function assertFechaFiltro(dateStr?: string) {
  if (!dateStr) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new BadRequestException('Fecha inválida (AAAA-MM-DD).');
  }
  const hoy = dateOnly();
  const dia = dateOnly(dateStr);
  const desde = new Date(hoy.getTime() - DIAS_FILTRO * 86_400_000);
  if (Number.isNaN(dia.getTime()) || dia > hoy || dia < desde) {
    throw new BadRequestException(`Solo se pueden consultar los últimos ${DIAS_FILTRO} días.`);
  }
}

@Injectable()
export class CanalCalienteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly historico: HistoricoBeneficioSync,
  ) {}

  /** Base del turno diario de cada orden; ver `consecutivoBasesDia`. */
  private consecutivoBases(plantId: string, dates: Date[]) {
    return consecutivoBasesDia(this.prisma, plantId, dates);
  }

  /** NIT del catálogo Cliente para cada nombre de cliente (por concepto). */
  private async nitsPorCliente(clientes: string[]) {
    const nombres = [...new Set(clientes)];
    const rows = nombres.length
      ? await this.prisma.cliente.findMany({
          where: { concepto: { in: nombres } },
          select: { concepto: true, nit: true },
        })
      : [];
    return new Map(rows.map((r) => [r.concepto, r.nit]));
  }

  /** Órdenes con al menos un animal insensibilizado, listas para pesar en canal. */
  async lotes(ctx: AuthContext, dateStr?: string) {
    assertFechaFiltro(dateStr);
    const todayView = isTodayView(dateStr);
    const ordenes = await this.prisma.ordenBeneficio.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        ...(todayView ? {} : { date: dateOnly(dateStr) }),
        canalCalienteCerradaAt: null,
        OR: [
          { status: OrdenBeneficioStatus.procesado },
          { status: OrdenBeneficioStatus.activo, eventos: { some: {} } },
        ],
      },
      orderBy: [{ reference: 'desc' }],
      include: {
        eventos: { include: { canalPiezas: true } },
        animales: { where: { deletedAt: null }, select: { ordenSequence: true, pesoTotalKg: true } },
      },
    });
    const fechas = [...new Set(ordenes.map((o) => o.date.getTime()))].map(
      (t) => new Date(t),
    );
    const bases = await this.consecutivoBases(ctx.plantId, fechas);
    const nits = await this.nitsPorCliente(ordenes.map((o) => o.cliente));
    // Las órdenes siguen visibles en la bandeja hasta que el operario las
    // cierra explícitamente (`cerrar`).
    return ordenes.map((o) => {
      let esperadas = 0;
      let pesadas = 0;
      // Animales con tipo de canal y todas sus piezas pesadas.
      let animalesPesados = 0;
      let pesoCanalKg = 0;
      // Rendimiento solo con animales completos (canal vs peso en pie).
      let canalCompletosKg = 0;
      let pieCompletosKg = 0;
      const piePorSeq = new Map(o.animales.map((a) => [a.ordenSequence, Number(a.pesoTotalKg ?? 0)]));
      for (const e of o.eventos) {
        const req = piezasEsperadas(e.canalTipo);
        esperadas += req.length || 1;
        pesadas += e.canalPiezas.length;
        const kgEvento = e.canalPiezas.reduce((s, p) => s + Number(p.pesoKg), 0);
        pesoCanalKg += kgEvento;
        if (req.length && req.every((pz) => e.canalPiezas.some((p) => p.pieza === pz))) {
          animalesPesados++;
          const pie = piePorSeq.get(e.sequence) ?? 0;
          if (pie > 0) {
            canalCompletosKg += kgEvento;
            pieCompletosKg += pie;
          }
        }
      }
      return {
        ordenBeneficioId: o.id,
        reference: o.reference,
        cliente: o.cliente,
        clienteNit: nits.get(o.cliente) ?? null,
        guias: o.guias,
        date: o.date.toISOString().slice(0, 10),
        consecutivoBase: bases.get(o.id) ?? 0,
        animalCount: o.animalCount,
        animalesPesados,
        piezasEsperadas: esperadas,
        piezasPesadas: pesadas,
        pesoCanalKg: Math.round(pesoCanalKg * 100) / 100,
        rendimiento: pieCompletosKg > 0 ? Math.round((canalCompletosKg / pieCompletosKg) * 1000) / 10 : null,
        cerrada: false,
      };
    });
  }

  /** Detalle de una orden con sus animales y el estado de sus piezas. */
  async loteDetail(ctx: AuthContext, ordenBeneficioId: string) {
    const o = await this.prisma.ordenBeneficio.findFirst({
      where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      include: {
        eventos: {
          orderBy: { sequence: 'asc' },
          include: { canalPiezas: true },
        },
        animales: {
          where: { deletedAt: null },
          select: { ordenSequence: true, pesoTotalKg: true, tipoAnimal: true },
        },
      },
    });
    if (!o) throw new NotFoundException('Orden no encontrada.');
    const piePorSeq = new Map(o.animales.map((a) => [a.ordenSequence, a]));

    const bases = await this.consecutivoBases(ctx.plantId, [o.date]);
    const base = bases.get(o.id) ?? 0;

    const operatorIds = [
      ...new Set(
        o.eventos.flatMap((e) => e.canalPiezas.map((p) => p.operatorId)),
      ),
    ];
    const users = operatorIds.length
      ? await this.prisma.appUser.findMany({
          where: { id: { in: operatorIds } },
          select: { id: true, fullName: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.fullName]));
    const nits = await this.nitsPorCliente([o.cliente]);

    return {
      ordenBeneficioId: o.id,
      reference: o.reference,
      cliente: o.cliente,
      clienteNit: nits.get(o.cliente) ?? null,
      guias: o.guias,
      date: o.date.toISOString().slice(0, 10),
      consecutivoBase: base,
      animalCount: o.animalCount,
      cerrada: o.canalCalienteCerradaAt != null,
      // En el orden en que entraron: turno del día que asignó el Box al tumbarlos.
      animales: [...o.eventos].sort((a, b) => turnoDiario(a, base) - turnoDiario(b, base) || a.sequence - b.sequence).map((e) => {
        const esperadas = piezasEsperadas(e.canalTipo);
        const byPieza = new Map(e.canalPiezas.map((p) => [p.pieza, p]));
        return {
          eventoId: e.id,
          sequence: e.sequence,
          consecutivo: turnoDiario(e, base),
          stunnedAt: e.stunnedAt.toISOString(),
          canalTipo: e.canalTipo,
          conCola: e.conCola,
          canalAnimalTipo: e.canalAnimalTipo,
          expendio: e.expendio,
          pesoPieKg: piePorSeq.get(e.sequence)?.pesoTotalKg != null ? Number(piePorSeq.get(e.sequence)!.pesoTotalKg) : null,
          tipoPie: piePorSeq.get(e.sequence)?.tipoAnimal?.trim() || null,
          piezas: esperadas.map((pz) => {
            const reg = byPieza.get(pz);
            return {
              pieza: pz,
              pesado: !!reg,
              piezaId: reg?.id ?? null,
              pesoKg: reg ? Number(reg.pesoKg) : null,
              turno: reg?.turno ?? null,
              weighedAt: reg?.weighedAt.toISOString() ?? null,
              operatorName: reg ? (nameById.get(reg.operatorId) ?? '—') : null,
              bodega: reg?.bodega ?? null,
              cava: reg?.cava ?? null,
              destino: reg?.destino ?? null,
              observaciones: reg?.observaciones ?? null,
            };
          }),
        };
      }),
    };
  }

  /** Define el tipo de canal de un animal (puede cambiarse mientras no tenga piezas pesadas). */
  async setTipo(ctx: AuthContext, eventoId: string, tipo: CanalTipo) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: {
        id: eventoId,
        ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
      },
      select: {
        id: true,
        canalTipo: true,
        ordenBeneficioId: true,
        canalPiezas: { select: { id: true }, take: 1 },
        ordenBeneficio: { select: { canalCalienteCerradaAt: true } },
      },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');
    if (evt.ordenBeneficio.canalCalienteCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Canal Caliente.');
    }
    if (evt.canalTipo && evt.canalTipo !== tipo && evt.canalPiezas.length) {
      throw new BadRequestException(
        'No se puede cambiar el tipo: este animal ya tiene piezas pesadas.',
      );
    }
    await this.prisma.ordenBeneficioEvento.update({
      where: { id: evt.id },
      data: { canalTipo: tipo },
    });
    return this.loteDetail(ctx, evt.ordenBeneficioId);
  }

  /**
   * Fija si la media canal queda con cola o sin cola: es una clasificación
   * aparte de CUAL pieza (CIZQ/CDER) se pese primero, así que ambas piezas
   * quedan siempre disponibles para pesar por separado.
   */
  async setConCola(ctx: AuthContext, eventoId: string, conCola: boolean) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: {
        id: eventoId,
        ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
      },
      select: { id: true, ordenBeneficioId: true },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');
    await this.prisma.ordenBeneficioEvento.update({
      where: { id: evt.id },
      data: { conCola },
    });
    return this.loteDetail(ctx, evt.ordenBeneficioId);
  }

  /** Actualiza la clasificación de ESPECIE del animal (vaca, novilla, etc.). */
  async clasificarAnimal(
    ctx: AuthContext,
    eventoId: string,
    dto: ClasificarAnimalDto,
  ) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: {
        id: eventoId,
        ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
      },
      select: { id: true },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');

    await this.prisma.ordenBeneficioEvento.update({
      where: { id: evt.id },
      data: {
        ...(dto.tipo !== undefined && { canalAnimalTipo: dto.tipo }),
        ...(dto.expendio !== undefined && { expendio: dto.expendio }),
      },
    });
    if (dto.tipo !== undefined) await this.historico.sincronizarPorEvento(ctx.plantId, evt.id);
    return { ok: true };
  }

  /**
   * Actualiza la clasificación (bodega, cava, destino, observaciones) de una
   * PIEZA pesada (CIZQ, CDER o canal completa): cada mitad puede ir a una
   * bodega/cava distinta.
   */
  async clasificarPieza(
    ctx: AuthContext,
    piezaId: string,
    dto: ClasificarPiezaDto,
  ) {
    const pieza = await this.prisma.canalPieza.findFirst({
      where: {
        id: piezaId,
        evento: { ordenBeneficio: { plantId: ctx.plantId, deletedAt: null } },
      },
      select: { id: true, cava: true, despacho: { select: { id: true } } },
    });
    if (!pieza) throw new NotFoundException('Pieza no encontrada.');
    if (pieza.despacho) {
      throw new BadRequestException('Esta pieza ya fue despachada: no se puede modificar.');
    }

    // Cupo máximo de la cava: desactivado por ahora (pedido de planta). Cuando se vuelva a
    // activar, `ocupadas` debe contar solo las canales que siguen en la cava (no despachadas ni
    // trasladadas a sala); hoy contaba todo el histórico y la cava nunca "se vaciaba".
    if (VALIDAR_CUPO_CAVA && dto.cava !== undefined && dto.cava && dto.cava !== pieza.cava) {
      const capacidad = CAVA_CAPACIDAD[dto.cava];
      if (capacidad) {
        const ocupadas = await this.prisma.canalPieza.count({
          where: {
            cava: dto.cava,
            evento: { ordenBeneficio: { plantId: ctx.plantId, deletedAt: null } },
          },
        });
        if (ocupadas >= capacidad.max) {
          throw new BadRequestException(
            `${dto.cava} llegó al máximo de ${capacidad.max} canales. Seleccione otra cava.`,
          );
        }
      }
    }

    await this.prisma.canalPieza.update({
      where: { id: pieza.id },
      data: {
        ...(dto.bodega !== undefined && { bodega: dto.bodega }),
        ...(dto.cava !== undefined && { cava: dto.cava }),
        ...(dto.destino !== undefined && { destino: dto.destino }),
        ...(dto.observaciones !== undefined && {
          observaciones: dto.observaciones,
        }),
      },
    });
    return { ok: true };
  }

  /**
   * Corrige el peso en caliente, el destino, la pieza (CIZQ ↔ CDER) y/o el tipo del animal
   * de una pieza ya pesada, dejando registro de quién y cuándo.
   */
  async editarPieza(ctx: AuthContext, piezaId: string, dto: EditarPiezaDto) {
    const pieza = await this.prisma.canalPieza.findFirst({
      where: {
        id: piezaId,
        evento: { ordenBeneficio: { plantId: ctx.plantId, deletedAt: null } },
      },
      select: {
        id: true,
        eventoId: true,
        pieza: true,
        pesoKg: true,
        destino: true,
        observaciones: true,
        despacho: { select: { id: true } },
        despachoCanal: { select: { id: true } },
        evento: { select: { canalTipo: true, canalAnimalTipo: true } },
      },
    });
    if (!pieza) throw new NotFoundException('Pieza no encontrada.');
    if (pieza.despacho || pieza.despachoCanal) {
      throw new BadRequestException('Esta pieza ya fue despachada: no se puede editar.');
    }
    const pesoAnterior = Number(pieza.pesoKg);
    const pesoNuevo = dto.pesoKg != null ? Math.round(dto.pesoKg * 100) / 100 : pesoAnterior;
    const destinoAnterior = pieza.destino ?? null;
    const destinoNuevo =
      dto.destino !== undefined ? dto.destino.trim().toUpperCase() || null : destinoAnterior;
    const piezaNueva = dto.pieza ?? pieza.pieza;
    const tipoNuevo = dto.tipo ?? pieza.evento.canalAnimalTipo;
    const obsAnterior = pieza.observaciones ?? null;
    const obsNueva = dto.observaciones !== undefined ? dto.observaciones.trim() || null : obsAnterior;
    const cambiaPeso = Math.round(pesoNuevo * 100) !== Math.round(pesoAnterior * 100);
    const cambiaDestino = (destinoNuevo ?? '') !== (destinoAnterior ?? '');
    const cambiaPieza = piezaNueva !== pieza.pieza;
    const cambiaTipo = tipoNuevo !== pieza.evento.canalAnimalTipo;
    const cambiaObs = (obsNueva ?? '') !== (obsAnterior ?? '');
    if (!cambiaPeso && !cambiaDestino && !cambiaPieza && !cambiaTipo && !cambiaObs) {
      throw new BadRequestException('No hay cambios: los datos son iguales a los registrados.');
    }
    if (cambiaPieza && !piezasEsperadas(pieza.evento.canalTipo).includes(piezaNueva)) {
      throw new BadRequestException('La pieza no corresponde al tipo de canal del animal.');
    }
    // La otra mitad ya pesada con esa pieza: se intercambian.
    const otra = cambiaPieza
      ? await this.prisma.canalPieza.findFirst({
          where: { eventoId: pieza.eventoId, pieza: piezaNueva },
          select: { id: true, despacho: { select: { id: true } }, despachoCanal: { select: { id: true } } },
        })
      : null;
    if (otra && (otra.despacho || otra.despachoCanal)) {
      throw new BadRequestException(
        `La ${piezaNueva.toUpperCase()} de este animal ya fue despachada: no se pueden intercambiar las piezas.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      // Optimista: si otro usuario la cambió mientras tanto, no se pisa.
      const r = await tx.canalPieza.updateMany({
        where: { id: pieza.id, pesoKg: pieza.pesoKg, destino: pieza.destino, pieza: pieza.pieza, observaciones: pieza.observaciones },
        data: {
          pesoKg: pesoNuevo,
          destino: destinoNuevo,
          observaciones: obsNueva,
          // Con intercambio, pasa primero por 'canal' (libre en media canal) por el índice único.
          ...(cambiaPieza && { pieza: otra ? CanalPiezaTipo.canal : piezaNueva }),
        },
      });
      if (r.count !== 1) {
        throw new BadRequestException('La pieza cambió mientras la editabas. Vuelve a intentarlo.');
      }
      if (otra) {
        await tx.canalPieza.update({ where: { id: otra.id }, data: { pieza: pieza.pieza } });
        await tx.canalPieza.update({ where: { id: pieza.id }, data: { pieza: piezaNueva } });
      }
      if (cambiaTipo) {
        await tx.ordenBeneficioEvento.update({
          where: { id: pieza.eventoId },
          data: { canalAnimalTipo: tipoNuevo },
        });
      }
      await tx.canalPiezaEdicion.create({
        data: {
          piezaId: pieza.id,
          pesoAnteriorKg: pesoAnterior,
          pesoNuevoKg: pesoNuevo,
          destinoAnterior,
          destinoNuevo,
          ...(cambiaPieza && { piezaAnterior: pieza.pieza, piezaNueva }),
          ...(cambiaTipo && { tipoAnterior: pieza.evento.canalAnimalTipo, tipoNuevo }),
          ...(cambiaObs && { observacionesAnterior: obsAnterior, observacionesNueva: obsNueva }),
          editedById: ctx.userId,
        },
      });
    });
    if (cambiaPeso || cambiaTipo) await this.historico.sincronizarPorEvento(ctx.plantId, pieza.eventoId);
    return { ok: true, pesoKg: pesoNuevo, destino: destinoNuevo, pieza: piezaNueva, tipo: tipoNuevo, observaciones: obsNueva };
  }

  /** Registra el peso de una pieza del canal de un animal. */
  async registrar(ctx: AuthContext, dto: RegistrarCanalDto) {
    const evt = await this.prisma.ordenBeneficioEvento.findFirst({
      where: {
        id: dto.eventoId,
        ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
      },
      select: {
        id: true,
        canalTipo: true,
        sequence: true,
        turnoDia: true,
        ordenBeneficioId: true,
        ordenBeneficio: { select: { date: true, canalCalienteCerradaAt: true } },
      },
    });
    if (!evt) throw new NotFoundException('Animal no encontrado.');
    if (evt.ordenBeneficio.canalCalienteCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Canal Caliente.');
    }
    const tipo = evt.canalTipo;
    if (!tipo) {
      throw new BadRequestException(
        'Primero selecciona el tipo de canal de este animal.',
      );
    }
    if (!piezasEsperadas(tipo).includes(dto.pieza)) {
      throw new BadRequestException(
        'La pieza no corresponde al tipo de canal del animal.',
      );
    }
    const existe = await this.prisma.canalPieza.findUnique({
      where: { eventoId_pieza: { eventoId: evt.id, pieza: dto.pieza } },
      select: { id: true },
    });
    if (existe) {
      throw new BadRequestException('Esta pieza ya tiene peso registrado.');
    }
    // Un animal con una media canal pesada debe terminarse antes de empezar otro.
    const otros = await this.prisma.ordenBeneficioEvento.findMany({
      where: {
        ordenBeneficioId: evt.ordenBeneficioId,
        id: { not: evt.id },
        canalTipo: { not: CanalTipo.canal_completa },
        canalPiezas: { some: {} },
      },
      select: { sequence: true, turnoDia: true, canalTipo: true, _count: { select: { canalPiezas: true } } },
    });
    const incompleto = otros.find(
      (o) => o._count.canalPiezas < piezasEsperadas(o.canalTipo).length,
    );
    // El turno ya no lo elige el operario: es el consecutivo diario del
    // animal (mismo orden en que se tumbó), así que se calcula aquí.
    const bases = await this.consecutivoBases(ctx.plantId, [
      evt.ordenBeneficio.date,
    ]);
    const base = bases.get(evt.ordenBeneficioId) ?? 0;
    if (incompleto) {
      throw new BadRequestException(
        `Primero termina la otra mitad del animal ${turnoDiario(incompleto, base)}.`,
      );
    }
    const turno = turnoDiario(evt, base);
    const creada = await this.prisma.canalPieza.create({
      data: {
        eventoId: evt.id,
        pieza: dto.pieza,
        pesoKg: dto.pesoKg,
        turno,
        operatorId: ctx.userId,
      },
      select: { id: true },
    });
    // Si con esta pieza quedó terminada la orden, pasa al Histórico Sacrificio.
    await this.historico.sincronizarSeguro(ctx.plantId, evt.ordenBeneficioId);
    // Se devuelve el id de la pieza recién creada para que el frontend pueda
    // clasificarla (bodega/cava/destino) e imprimir su presinto de inmediato,
    // sin esperar un segundo viaje de red a buscarla.
    return { ok: true, piezaId: creada.id };
  }

  /** Deshace el peso de una pieza (corrige un registro erróneo). */
  async deshacer(ctx: AuthContext, piezaId: string) {
    const pieza = await this.prisma.canalPieza.findFirst({
      where: {
        id: piezaId,
        evento: {
          ordenBeneficio: { plantId: ctx.plantId, deletedAt: null },
        },
      },
      select: {
        id: true,
        eventoId: true,
        despacho: { select: { id: true } },
        evento: { select: { ordenBeneficio: { select: { canalCalienteCerradaAt: true } } } },
      },
    });
    if (!pieza) throw new NotFoundException('Pieza no encontrada.');
    if (pieza.despacho) {
      throw new BadRequestException('Esta pieza ya fue despachada: no se puede deshacer.');
    }
    if (pieza.evento.ordenBeneficio.canalCalienteCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Canal Caliente.');
    }
    await this.prisma.canalPieza.delete({ where: { id: pieza.id } });
    // La orden deja de estar completa: se quita su fila del histórico.
    await this.historico.sincronizarPorEvento(ctx.plantId, pieza.eventoId);
    return { ok: true };
  }

  /**
   * Cierra la orden en Canal Caliente: deja de aparecer en ÓRDENES/ANIMALES y
   * ya no se pesan, deshacen ni reclasifican piezas. Exige que todos los
   * animales de la orden tengan sus piezas pesadas.
   */
  async cerrar(ctx: AuthContext, ordenBeneficioId: string) {
    const o = await this.prisma.ordenBeneficio.findFirst({
      where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        animalCount: true,
        canalCalienteCerradaAt: true,
        eventos: { select: { canalTipo: true, canalPiezas: { select: { pieza: true } } } },
      },
    });
    if (!o) throw new NotFoundException('Orden no encontrada.');
    if (o.canalCalienteCerradaAt) {
      throw new BadRequestException('La orden ya está cerrada en Canal Caliente.');
    }
    const sinCaer = o.animalCount - o.eventos.length;
    if (sinCaer > 0) {
      throw new BadRequestException(
        `Faltan ${sinCaer} ${sinCaer === 1 ? 'animal' : 'animales'} por sacrificar; no se puede cerrar la orden.`,
      );
    }
    const sinPesar = o.eventos.filter((e) => {
      const req = piezasEsperadas(e.canalTipo);
      return !req.length || !req.every((pz) => e.canalPiezas.some((p) => p.pieza === pz));
    }).length;
    if (sinPesar > 0) {
      throw new BadRequestException(
        `Faltan ${sinPesar} ${sinPesar === 1 ? 'animal' : 'animales'} por pesar en canal; no se puede cerrar la orden.`,
      );
    }
    // Al cerrar Canal Caliente la orden ya terminó todo su recorrido: queda procesada también
    // para el Box (deja de salir como pendiente) y para el administrativo.
    await this.prisma.ordenBeneficio.update({
      where: { id: o.id },
      data: { canalCalienteCerradaAt: new Date(), canalCalienteCerradaById: ctx.userId, status: OrdenBeneficioStatus.procesado },
    });
    return this.loteDetail(ctx, o.id);
  }

  /** ANIMALES: todos los animales de las órdenes con insensibilización iniciada del día. */
  async animales(ctx: AuthContext, dateStr?: string) {
    const todayView = isTodayView(dateStr);
    const ordenes = await this.prisma.ordenBeneficio.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        ...(todayView ? {} : { date: dateOnly(dateStr) }),
        canalCalienteCerradaAt: null,
        OR: [
          { status: OrdenBeneficioStatus.procesado },
          { status: OrdenBeneficioStatus.activo, eventos: { some: {} } },
        ],
      },
      orderBy: [{ reference: 'asc' }],
      include: {
        eventos: {
          orderBy: { sequence: 'asc' },
          include: { canalPiezas: true },
        },
      },
    });
    const fechas = [...new Set(ordenes.map((o) => o.date.getTime()))].map(
      (t) => new Date(t),
    );
    const bases = await this.consecutivoBases(ctx.plantId, fechas);
    const rows: {
      eventoId: string;
      consecutivo: number;
      reference: number;
      cliente: string;
      canalTipo: CanalTipo | null;
      canalAnimalTipo: CanalAnimalTipo | null;
      piezasPesadas: number;
      piezasEsperadas: number;
      pesoTotalKg: number;
    }[] = [];
    for (const o of ordenes) {
      const base = bases.get(o.id) ?? 0;
      for (const e of o.eventos) {
        rows.push({
          eventoId: e.id,
          consecutivo: turnoDiario(e, base),
          reference: o.reference,
          cliente: o.cliente,
          canalTipo: e.canalTipo,
          canalAnimalTipo: e.canalAnimalTipo,
          piezasPesadas: e.canalPiezas.length,
          piezasEsperadas: piezasEsperadas(e.canalTipo).length || 1,
          pesoTotalKg: e.canalPiezas.reduce(
            (acc, p) => acc + Number(p.pesoKg),
            0,
          ),
        });
      }
    }
    return rows.sort((a, b) => a.consecutivo - b.consecutivo);
  }

  /** CANALES/CUARTOS: todas las piezas pesadas del día. */
  async piezas(ctx: AuthContext, dateStr?: string) {
    const todayView = isTodayView(dateStr);
    const piezas = await this.prisma.canalPieza.findMany({
      where: {
        evento: {
          ordenBeneficio: {
            plantId: ctx.plantId,
            deletedAt: null,
            ...(todayView ? {} : { date: dateOnly(dateStr) }),
          },
        },
      },
      orderBy: { weighedAt: 'desc' },
      include: {
        _count: { select: { ediciones: true } },
        despacho: { select: { id: true } },
        despachoCanal: { select: { id: true } },
        evento: {
          include: {
            ordenBeneficio: {
              select: { id: true, reference: true, cliente: true, date: true, guias: true },
            },
          },
        },
      },
    });
    const fechas = [
      ...new Set(piezas.map((p) => p.evento.ordenBeneficio.date.getTime())),
    ].map((t) => new Date(t));
    const bases = await this.consecutivoBases(ctx.plantId, fechas);
    const operatorIds = [...new Set(piezas.map((p) => p.operatorId))];
    const users = operatorIds.length
      ? await this.prisma.appUser.findMany({
          where: { id: { in: operatorIds } },
          select: { id: true, fullName: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.fullName]));
    return piezas.map((p) => ({
      piezaId: p.id,
      reference: p.evento.ordenBeneficio.reference,
      cliente: p.evento.ordenBeneficio.cliente,
      sequence: p.evento.sequence,
      consecutivo: turnoDiario(p.evento, bases.get(p.evento.ordenBeneficio.id)),
      pieza: p.pieza,
      pesoKg: Number(p.pesoKg),
      turno: p.turno,
      weighedAt: p.weighedAt.toISOString(),
      operatorName: nameById.get(p.operatorId) ?? '—',
      canalTipo: p.evento.canalTipo,
      conCola: p.evento.conCola,
      canalAnimalTipo: p.evento.canalAnimalTipo,
      destino: p.destino,
      observaciones: p.observaciones,
      // Para reimprimir el presinto desde el reporte.
      date: p.evento.ordenBeneficio.date.toISOString().slice(0, 10),
      guias: p.evento.ordenBeneficio.guias,
      expendio: p.evento.expendio,
      ediciones: p._count.ediciones,
      despachada: !!(p.despacho || p.despachoCanal),
    }));
  }

  /** REPORTE: totales del día por cliente y global. */
  async reporte(ctx: AuthContext, dateStr?: string) {
    const piezas = await this.piezas(ctx, dateStr);
    const porCliente = new Map<
      string,
      {
        cliente: string;
        piezas: number;
        pesoKg: number;
        animales: Set<number>;
      }
    >();
    for (const p of piezas) {
      const cur = porCliente.get(p.cliente) ?? {
        cliente: p.cliente,
        piezas: 0,
        pesoKg: 0,
        animales: new Set<number>(),
      };
      cur.piezas += 1;
      cur.pesoKg += p.pesoKg;
      cur.animales.add(p.consecutivo);
      porCliente.set(p.cliente, cur);
    }
    const clientes = [...porCliente.values()].map((c) => ({
      cliente: c.cliente,
      animales: c.animales.size,
      piezas: c.piezas,
      pesoKg: Number(c.pesoKg.toFixed(2)),
    }));
    return {
      clientes: clientes.sort((a, b) => a.cliente.localeCompare(b.cliente)),
      totalPiezas: piezas.length,
      totalPesoKg: Number(
        piezas.reduce((acc, p) => acc + p.pesoKg, 0).toFixed(2),
      ),
    };
  }
}

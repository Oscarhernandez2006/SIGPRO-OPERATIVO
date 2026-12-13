import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrdenBeneficioStatus, type Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../prisma/prisma.service';
import { consecutivoBasesDia, consecutivoBasesSemana, turnoDiario } from '../../common/turno-semanal';
import type { AuthContext } from '../../common/auth/auth-context';
import { plantToday } from '../../common/plant-date';
import { itemsParaAnimal } from '../subproductos/subproducto-items';

/** Días hacia atrás que se pueden consultar con el filtro de fecha. */
const DIAS_FILTRO = 30;

@Injectable()
export class SacrificioService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Base del número semanal de cada orden (el de la marca AASSTTTT que se
   * pinta en Corrales); ver `consecutivoBasesSemana`. Box identifica al
   * animal por esa marca, no por el turno diario del precinto.
   */
  private consecutivoBases(plantId: string, dates: Date[]) {
    return consecutivoBasesSemana(this.prisma, plantId, dates);
  }

  /**
   * Eventos tumbados el mismo día (fecha de la orden) con su turno diario.
   * El turno lo asigna el Box por orden de sacrificio; para eventos sin
   * `turnoDia` (anteriores) se calcula como antes, para no repetir números.
   */
  private async turnosDelDia(tx: Prisma.TransactionClient, plantId: string, date: Date) {
    const eventos = await tx.ordenBeneficioEvento.findMany({
      where: { ordenBeneficio: { plantId, deletedAt: null, date } },
      select: {
        id: true,
        sequence: true,
        turnoDia: true,
        ordenBeneficioId: true,
        pesoPielKg: true,
        _count: { select: { canalPiezas: true } },
        subproductos: {
          where: { OR: [{ marcado: true }, { pesoKg: { not: null } }, { registradoAt: { not: null } }] },
          select: { id: true },
          take: 1,
        },
      },
    });
    const bases = await consecutivoBasesDia(tx, plantId, [date]);
    return eventos.map((e) => ({
      id: e.id,
      turno: turnoDiario(e, bases.get(e.ordenBeneficioId)),
      conDatos: e._count.canalPiezas > 0 || e.pesoPielKg != null || e.subproductos.length > 0,
    }));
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

  /**
   * Solo órdenes abiertas (status `activo`); las cerradas desaparecen de la
   * lista. Sin fecha: abiertas de cualquier día. Con fecha (últimos 30 días):
   * abiertas de ese día.
   */
  async pendientes(ctx: AuthContext, dateStr?: string) {
    const hoyStr = plantToday();
    const hoy = new Date(`${hoyStr}T00:00:00.000Z`);
    let dia: Date | null = null;
    if (dateStr) {
      dia = new Date(`${dateStr}T00:00:00.000Z`);
      const desde = new Date(hoy.getTime() - DIAS_FILTRO * 86_400_000);
      if (Number.isNaN(dia.getTime()) || dia > hoy || dia < desde) {
        throw new BadRequestException(
          `Solo se pueden consultar los últimos ${DIAS_FILTRO} días.`,
        );
      }
    }
    const rows = await this.prisma.ordenBeneficio.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        status: OrdenBeneficioStatus.activo,
        ...(dia ? { date: dia } : {}),
      },
      orderBy: [{ date: 'asc' }, { reference: 'asc' }],
      include: {
        _count: { select: { eventos: true } },
        animales: {
          where: { deletedAt: null },
          select: { bpReference: true, bcReference: true, tipoAnimal: true, corral: true },
        },
      },
      take: 1000,
    });
    const bases = await this.consecutivoBases(
      ctx.plantId,
      [...new Set(rows.map((r) => r.date.getTime()))].map((t) => new Date(t)),
    );
    const nits = await this.nitsPorCliente(rows.map((r) => r.cliente));
    const bcRefs = [
      ...new Set(rows.flatMap((r) => r.animales.map((a) => a.bcReference)).filter((x): x is number => x != null)),
    ];
    const camiones = bcRefs.length
      ? await this.prisma.pesoCamion.findMany({
          where: { plantId: ctx.plantId, deletedAt: null, reference: { in: bcRefs } },
          select: { reference: true, referenciaLote: true },
        })
      : [];
    const lotePorBc = new Map(camiones.map((c) => [c.reference, c.referenciaLote?.trim() || null]));
    const unicos = <T,>(xs: (T | null | undefined)[]) =>
      [...new Set(xs.filter((x): x is T => x != null && x !== ''))];
    return rows.map((r) => {
      const tipos = new Map<string, number>();
      for (const a of r.animales) {
        const t = a.tipoAnimal?.trim().toUpperCase() || 'SIN TIPO';
        tipos.set(t, (tipos.get(t) ?? 0) + 1);
      }
      const bcs = unicos(r.animales.map((a) => a.bcReference)).sort((a, b) => a - b);
      return {
        id: r.id,
        reference: r.reference,
        date: r.date.toISOString().slice(0, 10),
        cliente: r.cliente,
        clienteNit: nits.get(r.cliente) ?? null,
        guias: r.guias,
        animalCount: r.animalCount,
        consecutivoBase: bases.get(r.id) ?? 0,
        status: r.status,
        insensibilizados: r._count.eventos,
        cabezasPatas: r.cabezasPatas,
        // Planeación del día hecha en el administrativo (Registrar OB): posición prevista y corral de salida.
        ordenDia: r.ordenDia,
        corralSalida: r.corralSalida,
        bcReferencias: bcs,
        bpReferencias: unicos(r.animales.map((a) => a.bpReference)).sort((a, b) => a - b),
        lotes: unicos(bcs.map((b) => lotePorBc.get(b))),
        corrales: unicos(r.animales.map((a) => a.corral?.trim())),
        tipos: [...tipos].map(([tipo, cantidad]) => ({ tipo, cantidad })),
      };
    });
  }

  /** Detalle de una orden con su registro de eventos. */
  async findOne(ctx: AuthContext, ordenBeneficioId: string) {
    const ob = await this.prisma.ordenBeneficio.findFirst({
      where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      include: {
        eventos: { orderBy: { sequence: 'asc' } },
        // Animales asignados explícitamente al crear la orden (vacío en órdenes antiguas).
        animales: {
          where: { deletedAt: null },
          orderBy: { ordenSequence: 'asc' },
          select: { ordenSequence: true, reference: true, tipoAnimal: true, corral: true, pesoTotalKg: true },
        },
      },
    });
    if (!ob) throw new NotFoundException('Orden de Beneficio no encontrada.');

    const bases = await this.consecutivoBases(ctx.plantId, [ob.date]);
    const basesDia = await consecutivoBasesDia(this.prisma, ctx.plantId, [ob.date]);

    const operatorIds = [...new Set(ob.eventos.map((e) => e.operatorId))];
    const users = operatorIds.length
      ? await this.prisma.appUser.findMany({
          where: { id: { in: operatorIds } },
          select: { id: true, fullName: true },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, u.fullName]));
    const nits = await this.nitsPorCliente([ob.cliente]);

    return {
      id: ob.id,
      reference: ob.reference,
      date: ob.date.toISOString().slice(0, 10),
      cliente: ob.cliente,
      clienteNit: nits.get(ob.cliente) ?? null,
      guias: ob.guias,
      animalCount: ob.animalCount,
      consecutivoBase: bases.get(ob.id) ?? 0,
      status: ob.status,
      insensibilizados: ob.eventos.length,
      cabezasPatas: ob.cabezasPatas,
      animales: ob.animales.map((a) => ({
        sequence: a.ordenSequence ?? 0,
        reference: a.reference,
        tipoAnimal: a.tipoAnimal?.trim() || null,
        corral: a.corral?.trim() || null,
        pesoKg: a.pesoTotalKg == null ? null : Number(a.pesoTotalKg),
      })),
      eventos: ob.eventos.map((e) => ({
        sequence: e.sequence,
        // Turno diario asignado al tumbarlo (el de Pieles / Canal Caliente / precinto).
        turnoDia: turnoDiario(e, basesDia.get(ob.id)),
        stunnedAt: e.stunnedAt.toISOString(),
        operatorId: e.operatorId,
        operatorName: nameById.get(e.operatorId) ?? '—',
      })),
    };
  }

  /**
   * Marca un animal de la orden como sacrificado. Se puede tumbar en cualquier
   * orden: `sequence` es el número del animal dentro de la orden (1, 2…) y queda como
   * identidad del animal en Pieles, Subproductos, Canal Caliente, etc. El
   * operario escoge siempre el animal (`sequence`). Al caer, el Box le asigna el
   * turno diario: el siguiente al último tumbado ese día (fecha de la orden),
   * sin importar la orden ni la posición del animal en ella.
   */
  async stunNext(ctx: AuthContext, ordenBeneficioId: string, sequenceElegida: number) {
    await this.prisma.$transaction(async (tx) => {
      const ob = await tx.ordenBeneficio.findFirst({
        where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      });
      if (!ob) throw new NotFoundException('Orden de Beneficio no encontrada.');
      if (ob.status === OrdenBeneficioStatus.procesado) {
        throw new BadRequestException('La orden ya está cerrada.');
      }
      if (ob.status !== OrdenBeneficioStatus.activo) {
        throw new BadRequestException('La orden no está activa.');
      }

      // Serializa el conteo por orden para evitar secuencias duplicadas, y el
      // turno diario por día de planta (varias órdenes comparten la serie).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ins:${ordenBeneficioId}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`turno:${ctx.plantId}:${ob.date.toISOString().slice(0, 10)}`}))`;

      // El peso que cuenta para el beneficio es el repesado: no se sacrifica
      // mientras alguna guía del lote esté en repesaje en Peso en Pie.
      const enRepesaje = await tx.pesoCamion.findFirst({
        where: {
          plantId: ctx.plantId,
          deletedAt: null,
          date: ob.date,
          guia: { in: ob.guias },
          repesajeAbierto: true,
        },
        select: { guia: true },
      });
      if (enRepesaje) {
        throw new BadRequestException(
          `La guía ${enRepesaje.guia} está en repesaje en Peso en Pie. Termina el repesaje antes de sacrificar.`,
        );
      }

      const existentes = await tx.ordenBeneficioEvento.findMany({
        where: { ordenBeneficioId },
        select: { sequence: true },
      });
      const count = existentes.length;
      if (count >= ob.animalCount) {
        throw new BadRequestException(
          'Todos los animales de la orden ya están sacrificados.',
        );
      }

      const tomados = new Set(existentes.map((e) => e.sequence));
      if (sequenceElegida > ob.animalCount) {
        throw new BadRequestException(
          `La orden solo tiene ${ob.animalCount} animales.`,
        );
      }
      if (tomados.has(sequenceElegida)) {
        const base = (await this.consecutivoBases(ctx.plantId, [ob.date])).get(ob.id) ?? 0;
        throw new BadRequestException(
          `El animal ${base + sequenceElegida} ya fue sacrificado.`,
        );
      }
      const sequence = sequenceElegida;
      // Turno diario: siguiente al mayor ya asignado ese día.
      const delDia = await this.turnosDelDia(tx, ctx.plantId, ob.date);
      const turnoDia = delDia.reduce((m, e) => Math.max(m, e.turno), 0) + 1;
      const evento = await tx.ordenBeneficioEvento.create({
        data: { ordenBeneficioId, sequence, turnoDia, operatorId: ctx.userId },
      });

      // Al caer el animal se genera de una vez su checklist de subproductos
      // (y cabeza/patas si el lote lo pidió al crearse).
      await tx.subproductoItem.createMany({
        data: itemsParaAnimal().map((item) => ({
          eventoId: evento.id,
          tipo: item.tipo,
        })),
      });

      // La orden sigue abierta aunque caiga el último animal: el operario la
      // cierra explícitamente con `cerrar()` cuando termina.
    });
    return this.findOne(ctx, ordenBeneficioId);
  }

  /**
   * Cierra la orden (status `procesado`): deja de aparecer en Sacrificio y ya
   * no se pueden tumbar ni devolver animales. Exige que todos los animales
   * estén sacrificados.
   */
  async cerrar(ctx: AuthContext, ordenBeneficioId: string) {
    await this.prisma.$transaction(async (tx) => {
      const ob = await tx.ordenBeneficio.findFirst({
        where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
        include: { _count: { select: { eventos: true } } },
      });
      if (!ob) throw new NotFoundException('Orden de Beneficio no encontrada.');
      if (ob.status === OrdenBeneficioStatus.procesado) {
        throw new BadRequestException('La orden ya está cerrada.');
      }
      if (ob.status !== OrdenBeneficioStatus.activo) {
        throw new BadRequestException('La orden no está activa.');
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ins:${ordenBeneficioId}`}))`;
      const faltan = ob.animalCount - ob._count.eventos;
      if (faltan > 0) {
        throw new BadRequestException(
          `Faltan ${faltan} ${faltan === 1 ? 'animal' : 'animales'} por sacrificar; no se puede cerrar la orden.`,
        );
      }
      await tx.ordenBeneficio.update({
        where: { id: ob.id },
        data: { status: OrdenBeneficioStatus.procesado },
      });
    });
    return this.findOne(ctx, ordenBeneficioId);
  }

  /**
   * Devuelve un animal tumbado (el indicado por `sequence`, o el último por
   * hora) para corregir un toque erróneo: vuelve a quedar pendiente. Requiere
   * el PIN de inicio de sesión de quien lo tumbó, y que el animal aún no
   * tenga datos registrados después (canales, piel o subproductos).
   */
  async undo(ctx: AuthContext, ordenBeneficioId: string, pin: string, sequence?: number) {
    await this.prisma.$transaction(async (tx) => {
      const ob = await tx.ordenBeneficio.findFirst({
        where: { id: ordenBeneficioId, plantId: ctx.plantId, deletedAt: null },
      });
      if (!ob) throw new NotFoundException('Orden de Beneficio no encontrada.');
      if (ob.status === OrdenBeneficioStatus.procesado) {
        throw new BadRequestException('La orden ya está cerrada; no se pueden devolver animales.');
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ins:${ordenBeneficioId}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`turno:${ctx.plantId}:${ob.date.toISOString().slice(0, 10)}`}))`;

      const last = await tx.ordenBeneficioEvento.findFirst({
        where: { ordenBeneficioId, ...(sequence != null ? { sequence } : {}) },
        orderBy: [{ stunnedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          _count: { select: { canalPiezas: true } },
          subproductos: {
            where: {
              OR: [{ marcado: true }, { pesoKg: { not: null } }, { registradoAt: { not: null } }],
            },
            select: { id: true },
            take: 1,
          },
        },
      });
      // Número semanal del animal (marca de corrales), para los mensajes.
      const base = (await this.consecutivoBases(ctx.plantId, [ob.date])).get(ob.id) ?? 0;
      if (!last) {
        throw new BadRequestException(
          sequence != null
            ? `El animal ${base + sequence} no está sacrificado.`
            : 'No hay registros para deshacer.',
        );
      }
      const animal = String(base + last.sequence);

      // Devolverlo borraría lo ya registrado de ese animal en otros módulos.
      const registrado = [
        last._count.canalPiezas > 0 && 'canales pesadas en Canal Caliente',
        last.pesoPielKg != null && 'la piel pesada',
        last.subproductos.length > 0 && 'subproductos registrados',
      ].filter(Boolean);
      if (registrado.length) {
        throw new BadRequestException(
          `El animal ${animal} ya tiene ${registrado.join(', ')}; no se puede devolver.`,
        );
      }

      // Error 400 (no 401) para que un PIN mal digitado no cierre la sesión.
      const operario = await tx.appUser.findUnique({
        where: { id: last.operatorId },
        select: { fullName: true, pinHash: true, active: true },
      });
      const pinOk =
        !!operario?.active &&
        !!operario.pinHash &&
        (await bcrypt.compare(pin, operario.pinHash));
      if (!pinOk) {
        throw new BadRequestException(
          `PIN incorrecto. Solo ${operario?.fullName ?? 'quien lo tumbó'}, que tumbó el animal ${animal}, puede devolverlo.`,
        );
      }

      await tx.ordenBeneficioEvento.delete({ where: { id: last.id } });

      // El turno que tenía queda libre: los tumbados después ese día bajan un
      // número para que la serie siga 1, 2, 3… Solo si ninguno de ellos tiene
      // ya piel, canales o subproductos registrados con su turno; si los hay,
      // conservan su número y el hueco se queda.
      const delDia = await this.turnosDelDia(tx, ctx.plantId, ob.date);
      const turnoLibre = turnoDiario(last, (await consecutivoBasesDia(tx, ctx.plantId, [ob.date])).get(ob.id));
      const posteriores = delDia.filter((e) => e.turno > turnoLibre);
      if (posteriores.length && posteriores.every((e) => !e.conDatos)) {
        for (const e of posteriores) {
          await tx.ordenBeneficioEvento.update({ where: { id: e.id }, data: { turnoDia: e.turno - 1 } });
        }
      }
    });
    return this.findOne(ctx, ordenBeneficioId);
  }
}

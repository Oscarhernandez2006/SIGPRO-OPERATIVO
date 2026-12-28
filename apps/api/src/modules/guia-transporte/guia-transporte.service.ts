import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';
import { plantDateOnly } from '../../common/plant-date';
import {
  AsociarGuiaDto,
  CreateGuiaTransporteDto,
  DesasociarGuiaDto,
  QueryGuiasTransporteDto,
  UpdateGuiaTransporteDto,
} from './guia-transporte.dto';

type Db = Prisma.TransactionClient | PrismaService;

const despachoGuiaSelect = {
  id: true,
  dcNumber: true,
  tipo: true,
  status: true,
  cliente: { select: { concepto: true } },
  tienda: { select: { codigo: true, nombre: true } },
  puntoEnvio: { select: { razonSocial: true } },
} as const;

export const guiaSelect = {
  id: true,
  numero: true,
  codigo: true,
  fecha: true,
  tipoVehiculo: true,
  placa: true,
  conductor: true,
  cedula: true,
  observacion: true,
  createdAt: true,
  despachos: {
    where: { deletedAt: null },
    orderBy: { dcNumber: 'asc' },
    select: despachoGuiaSelect,
  },
  remisiones: {
    where: { canalDispatchOrder: { deletedAt: null } },
    orderBy: { remisionNumero: 'asc' },
    select: { id: true, tiendaCodigo: true, tiendaNombre: true, canalDispatchOrder: { select: despachoGuiaSelect } },
  },
} as const;

type GuiaRow = Prisma.GuiaTransporteGetPayload<{ select: typeof guiaSelect }>;

const guiaDto = ({ remisiones, ...g }: GuiaRow) => {
  // Órdenes de la guía: las de remisión única y las que tienen tiendas en este camión.
  const despachos = new Map(
    g.despachos.map((d) => [
      d.id,
      { id: d.id, dcNumber: d.dcNumber, tipo: d.tipo, status: d.status, cliente: d.cliente.concepto, tienda: d.tienda, puntoEnvio: d.puntoEnvio?.razonSocial ?? null, tiendas: [] as { pickingId: string; nombre: string }[] },
    ]),
  );
  for (const r of remisiones) {
    const d = r.canalDispatchOrder!;
    const fila =
      despachos.get(d.id) ??
      { id: d.id, dcNumber: d.dcNumber, tipo: d.tipo, status: d.status, cliente: d.cliente.concepto, tienda: d.tienda, puntoEnvio: null, tiendas: [] };
    fila.tiendas.push({ pickingId: r.id, nombre: [r.tiendaCodigo, r.tiendaNombre].filter(Boolean).join(' - ') || 'Pre-orden' });
    despachos.set(d.id, fila);
  }
  return {
    ...g,
    fecha: g.fecha.toISOString().slice(0, 10),
    despachos: [...despachos.values()].sort((a, b) => a.dcNumber - b.dcNumber),
  };
};

/** Inicio del día (00:00 Colombia) en UTC. */
const inicioDia = (fecha: string) => new Date(`${fecha}T00:00:00-05:00`);
const diaSiguiente = (fecha: string) => new Date(inicioDia(fecha).getTime() + 86_400_000);

/** Código INVIMA de la planta: "Res. 00000 COD INVIMA: 466BD" → 466BD. */
const codigoInvima = (registro: string | null | undefined) =>
  registro?.match(/INVIMA\s*:?\s*([A-Za-z0-9]+)/i)?.[1]?.toUpperCase() ?? 'GM';

/** Número de la guía de movilización: INVIMA-consecutivo-año (2 dígitos), p. ej. 466BD-2-26. */
const armarCodigo = (invima: string, numero: number, anio: number) =>
  `${invima}-${numero}-${String(anio % 100).padStart(2, '0')}`;

/** Año en Colombia (las guías de hoy). */
const anioActual = () => Number(new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 4));

async function siguienteGuia(db: Db, plantId: string, anio: number) {
  const [agg, plant] = await Promise.all([
    db.guiaTransporte.aggregate({ _max: { numero: true }, where: { plantId, anio } }),
    db.plant.findUnique({ where: { id: plantId }, select: { invimaRegistry: true } }),
  ]);
  const numero = (agg._max.numero ?? 0) + 1;
  return { numero, codigo: armarCodigo(codigoInvima(plant?.invimaRegistry), numero, anio) };
}

/** Crea la guía con el siguiente consecutivo del año de la planta (dentro de la transacción). */
export async function crearGuia(tx: Prisma.TransactionClient, ctx: AuthContext, dto: CreateGuiaTransporteDto) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:guia-transporte`}))`;
  const fecha = plantDateOnly(dto.fecha?.slice(0, 10));
  const anio = fecha.getUTCFullYear();
  const { numero, codigo } = await siguienteGuia(tx, ctx.plantId, anio);
  return tx.guiaTransporte.create({
    data: {
      plantId: ctx.plantId,
      numero,
      anio,
      codigo,
      fecha,
      tipoVehiculo: dto.tipoVehiculo,
      placa: dto.placa.replace(/\s+/g, ''),
      conductor: dto.conductor,
      cedula: dto.cedula || null,
      observacion: dto.observacion || null,
      createdById: ctx.userId,
    },
    select: { id: true, numero: true, codigo: true },
  });
}

@Injectable()
export class GuiaTransporteService {
  constructor(private readonly prisma: PrismaService) {}

  async nextNumber(ctx: AuthContext) {
    const { numero, codigo } = await siguienteGuia(this.prisma, ctx.plantId, anioActual());
    return { next: numero, codigo };
  }

  async list(ctx: AuthContext, q: QueryGuiasTransporteDto) {
    const buscar = q.buscar?.trim().toUpperCase();
    const numero = buscar?.match(/^(?:GM)?(\d+)$/)?.[1];
    const where: Prisma.GuiaTransporteWhereInput = {
      plantId: ctx.plantId,
      deletedAt: null,
      ...(q.desde || q.hasta
        ? {
            fecha: {
              ...(q.desde ? { gte: plantDateOnly(q.desde) } : {}),
              ...(q.hasta ? { lte: plantDateOnly(q.hasta) } : {}),
            },
          }
        : {}),
      ...(buscar
        ? {
            OR: [
              ...(numero ? [{ numero: Number(numero) }] : []),
              { codigo: { contains: buscar, mode: 'insensitive' as const } },
              { placa: { contains: buscar.replace(/\s+/g, ''), mode: 'insensitive' as const } },
              { conductor: { contains: buscar, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.guiaTransporte.findMany({
      where,
      orderBy: [{ anio: 'desc' }, { numero: 'desc' }],
      take: 200,
      select: guiaSelect,
    });
    return rows.map(guiaDto);
  }

  async create(ctx: AuthContext, dto: CreateGuiaTransporteDto) {
    const { id } = await this.prisma.$transaction((tx) => crearGuia(tx, ctx, dto));
    return this.uno(ctx, id);
  }

  async update(ctx: AuthContext, id: string, dto: UpdateGuiaTransporteDto) {
    await this.uno(ctx, id);
    await this.prisma.guiaTransporte.update({
      where: { id },
      data: {
        ...(dto.fecha ? { fecha: plantDateOnly(dto.fecha.slice(0, 10)) } : {}),
        ...(dto.tipoVehiculo !== undefined ? { tipoVehiculo: dto.tipoVehiculo } : {}),
        ...(dto.placa !== undefined ? { placa: dto.placa.replace(/\s+/g, '') } : {}),
        ...(dto.conductor !== undefined ? { conductor: dto.conductor } : {}),
        ...(dto.cedula !== undefined ? { cedula: dto.cedula || null } : {}),
        ...(dto.observacion !== undefined ? { observacion: dto.observacion || null } : {}),
      },
    });
    return this.uno(ctx, id);
  }

  async uno(ctx: AuthContext, id: string, db: Db = this.prisma) {
    const g = await db.guiaTransporte.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: guiaSelect,
    });
    if (!g) throw new NotFoundException('Guía de transporte no encontrada.');
    return guiaDto(g);
  }

  /** Órdenes de despacho de canales cerradas en el periodo (Informes de despacho). */
  async despachosCerrados(ctx: AuthContext, q: QueryGuiasTransporteDto) {
    const rango = {
      ...(q.desde ? { gte: inicioDia(q.desde) } : {}),
      ...(q.hasta ? { lt: diaSiguiente(q.hasta) } : {}),
    };
    const buscar = q.buscar?.trim();
    const numero = buscar?.toUpperCase().match(/^(?:DC|GM)?(\d+)$/)?.[1];
    const rows = await this.prisma.canalDispatchOrder.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        status: DispatchOrderStatus.facturado,
        OR: [{ cerradaAt: rango }, { cerradaAt: null, updatedAt: rango }],
        ...(buscar
          ? {
              AND: [
                {
                  OR: [
                    ...(numero
                      ? [
                          { dcNumber: Number(numero) },
                          { guiaTransporte: { numero: Number(numero) } },
                          { pickings: { some: { guiaTransporte: { numero: Number(numero) } } } },
                        ]
                      : []),
                    { cliente: { concepto: { contains: buscar, mode: 'insensitive' as const } } },
                    { tienda: { nombre: { contains: buscar, mode: 'insensitive' as const } } },
                    { tienda: { codigo: { contains: buscar, mode: 'insensitive' as const } } },
                    { guiaTransporte: { codigo: { contains: buscar, mode: 'insensitive' as const } } },
                    { pickings: { some: { guiaTransporte: { codigo: { contains: buscar, mode: 'insensitive' as const } } } } },
                    { puntoEnvio: { razonSocial: { contains: buscar, mode: 'insensitive' as const } } },
                    { guiaTransporte: { placa: { contains: buscar, mode: 'insensitive' as const } } },
                    { pickings: { some: { guiaTransporte: { placa: { contains: buscar, mode: 'insensitive' as const } } } } },
                    { pickings: { some: { tiendaNombre: { contains: buscar, mode: 'insensitive' as const } } } },
                  ],
                },
              ],
            }
          : {}),
      },
      orderBy: { dcNumber: 'desc' },
      take: 500,
      select: {
        id: true,
        dcNumber: true,
        tipo: true,
        processDate: true,
        cerradaAt: true,
        updatedAt: true,
        cliente: { select: { concepto: true, nit: true } },
        tienda: { select: { codigo: true, nombre: true, ciudad: true } },
        puntoEnvio: { select: { razonSocial: true, municipio: true } },
        guiaTransporte: { select: { numero: true, codigo: true, placa: true, conductor: true } },
        pickings: {
          where: { remisionNumero: { not: null } },
          orderBy: { remisionNumero: 'asc' },
          select: { guiaTransporte: { select: { id: true, numero: true, codigo: true, placa: true, conductor: true } } },
        },
      },
    });
    return rows.map((r) => {
      // Remisiones por tienda: guías distintas de sus pre-órdenes (en orden de remisión).
      const guiasTiendas = [
        ...new Map(r.pickings.flatMap((p) => (p.guiaTransporte ? [[p.guiaTransporte.id, p.guiaTransporte] as const] : []))).values(),
      ].map(({ id: _id, ...g }) => g);
      return {
        id: r.id,
        dcNumber: r.dcNumber,
        tipo: r.tipo,
        processDate: r.processDate.toISOString().slice(0, 10),
        cerradaAt: (r.cerradaAt ?? r.updatedAt).toISOString(),
        cliente: r.cliente.concepto,
        clienteNit: r.cliente.nit,
        tienda: r.tienda,
        puntoEnvio: r.puntoEnvio?.razonSocial ?? null,
        municipio: r.tienda?.ciudad ?? r.puntoEnvio?.municipio ?? null,
        guia: r.guiaTransporte ?? guiasTiendas[0] ?? null,
        guias: r.pickings.length ? guiasTiendas : r.guiaTransporte ? [r.guiaTransporte] : [],
        remisiones: r.pickings.length || 1,
        /** Remisiones que aún no tienen guía de movilización asociada. */
        sinGuia: r.pickings.length ? r.pickings.filter((p) => !p.guiaTransporte).length : r.guiaTransporte ? 0 : 1,
      };
    });
  }

  /** Órdenes de despacho cerradas con remisiones que aún no tienen guía de movilización. */
  async remisionesSinGuia(ctx: AuthContext) {
    const rows = await this.prisma.canalDispatchOrder.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        status: DispatchOrderStatus.facturado,
        OR: [
          { pickings: { some: { remisionNumero: { not: null }, guiaTransporteId: null } } },
          { guiaTransporteId: null, pickings: { none: { remisionNumero: { not: null } } } },
        ],
      },
      orderBy: { dcNumber: 'desc' },
      take: 200,
      select: {
        id: true,
        dcNumber: true,
        tipo: true,
        cerradaAt: true,
        updatedAt: true,
        cliente: { select: { concepto: true } },
        tienda: { select: { codigo: true, nombre: true } },
        puntoEnvio: { select: { razonSocial: true } },
        pickings: {
          where: { remisionNumero: { not: null }, guiaTransporteId: null },
          orderBy: { remisionNumero: 'asc' },
          select: { id: true, tiendaCodigo: true, tiendaNombre: true, remisionNumero: true },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      dcNumber: r.dcNumber,
      tipo: r.tipo,
      cerradaAt: (r.cerradaAt ?? r.updatedAt).toISOString(),
      cliente: r.cliente.concepto,
      tienda: r.tienda,
      puntoEnvio: r.puntoEnvio?.razonSocial ?? null,
      tiendas: r.pickings.map((p) => ({
        pickingId: p.id,
        remisionNumero: p.remisionNumero,
        nombre: [p.tiendaCodigo, p.tiendaNombre].filter(Boolean).join(' - ') || 'Pre-orden',
      })),
    }));
  }

  /**
   * Asocia la guía a una orden de despacho cerrada. Con remisiones por tienda, a las tiendas
   * elegidas (o a todas las que no tienen guía). Una guía sale con una sola orden de despacho.
   */
  async asociar(ctx: AuthContext, id: string, dto: AsociarGuiaDto) {
    const guia = await this.prisma.guiaTransporte.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: {
        numero: true,
        codigo: true,
        despachos: { where: { deletedAt: null }, select: { id: true } },
        remisiones: { where: { canalDispatchOrder: { deletedAt: null } }, select: { canalDispatchOrderId: true } },
      },
    });
    if (!guia) throw new NotFoundException('Guía de transporte no encontrada.');
    const otras = new Set([
      ...guia.despachos.map((d) => d.id),
      ...guia.remisiones.map((r) => r.canalDispatchOrderId),
    ]);
    otras.delete(dto.canalDispatchOrderId);
    if (otras.size) {
      throw new BadRequestException(`La guía ${guia.codigo ?? `GM${guia.numero}`} ya está asociada a otra orden de despacho. Crea una guía nueva.`);
    }
    const dc = await this.prisma.canalDispatchOrder.findFirst({
      where: { id: dto.canalDispatchOrderId, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        status: true,
        guiaTransporteId: true,
        pickings: { where: { remisionNumero: { not: null } }, select: { id: true, guiaTransporteId: true } },
      },
    });
    if (!dc) throw new NotFoundException('Orden de despacho no encontrada.');
    if (dc.status !== DispatchOrderStatus.facturado) {
      throw new BadRequestException('Solo se asocia la guía a órdenes de despacho cerradas.');
    }
    if (dc.pickings.length) {
      const libres = dc.pickings.filter((p) => !p.guiaTransporteId);
      const ids = dto.pickingIds?.length ? dto.pickingIds : libres.map((p) => p.id);
      if (!ids.length) throw new BadRequestException('Todas las remisiones de esta orden ya tienen guía.');
      for (const pid of ids) {
        const p = dc.pickings.find((x) => x.id === pid);
        if (!p) throw new BadRequestException('Una de las remisiones no es de esta orden.');
        if (p.guiaTransporteId && p.guiaTransporteId !== id) {
          throw new BadRequestException('Una de las remisiones ya tiene otra guía: desasóciala primero.');
        }
      }
      await this.prisma.picking.updateMany({ where: { id: { in: ids } }, data: { guiaTransporteId: id } });
    } else {
      if (dc.guiaTransporteId && dc.guiaTransporteId !== id) {
        throw new BadRequestException('La orden ya tiene otra guía: desasóciala primero.');
      }
      await this.prisma.canalDispatchOrder.update({ where: { id: dc.id }, data: { guiaTransporteId: id } });
    }
    return this.uno(ctx, id);
  }

  /** Quita la guía de una orden (o de la remisión de una tienda) para asociar otra. */
  async desasociar(ctx: AuthContext, id: string, dto: DesasociarGuiaDto) {
    const g = await this.uno(ctx, id);
    const ref = `${g.codigo ?? `GM${g.numero}`} (placa ${g.placa}, conductor ${g.conductor})`;
    if (dto.pickingId) {
      const { count } = await this.prisma.picking.updateMany({
        where: { id: dto.pickingId, canalDispatchOrderId: dto.canalDispatchOrderId, guiaTransporteId: id },
        data: { guiaTransporteId: null },
      });
      if (count) await this.anotarGuia(ctx, dto.canalDispatchOrderId, `Se quitó la guía de transporte ${ref} de una remisión por tienda.`);
    } else {
      const { count } = await this.prisma.canalDispatchOrder.updateMany({
        where: { id: dto.canalDispatchOrderId, plantId: ctx.plantId, guiaTransporteId: id },
        data: { guiaTransporteId: null },
      });
      const r = await this.prisma.picking.updateMany({
        where: { canalDispatchOrderId: dto.canalDispatchOrderId, guiaTransporteId: id },
        data: { guiaTransporteId: null },
      });
      if (count || r.count) await this.anotarGuia(ctx, dto.canalDispatchOrderId, `Se quitó la guía de transporte ${ref} de la orden.`);
    }
    return this.uno(ctx, id);
  }

  /** Bitácora de la orden de despacho: guarda qué guía tenía para poder consultarla después. */
  private anotarGuia(ctx: AuthContext, ordenId: string, detalle: string) {
    return this.prisma.ordenProduccionBitacora.create({
      data: { servicio: 'despacho', ordenId, accion: 'guia_desasociada', detalle, userId: ctx.userId },
    });
  }
}

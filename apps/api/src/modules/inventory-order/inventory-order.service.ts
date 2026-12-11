import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';
import { verificarPinSupervisor } from '../../common/auth/supervisor-pin';
import { tipoCodigoBarras } from '../../common/codigo-barras';
import { PLANT_DAY_CUTOFF_HOUR, plantDateOnly } from '../../common/plant-date';
import {
  AnularInventoryOrderDto,
  CreateInventoryOrderDto,
  QueryBodegasDto,
  QueryInventoryOrderDto,
  QueryOrdenesProduccionDto,
} from './inventory-order.dto';

const formatOI = (n: number) => `OI${n}`;
const formatOP = (n: number) => `OP${n}`;

/** Inicio de la jornada de hoy (5:00 a. m. en Colombia, UTC-5). */
const inicioJornada = () => new Date(plantDateOnly().getTime() + (PLANT_DAY_CUTOFF_HOUR + 5) * 3_600_000);

/*
 * Orden de inventario (O.I.) = punteo. Hay dos clases:
 *  - por O.P. (la original): las canastillas de desposte de una orden de producción cerrada;
 *  - por bodega (como FrigoAPP): toda la existencia de la bodega, es decir, las canastillas
 *    madre —de desposte y de acondicionamiento— cuyos empaques están en esa bodega.
 * En ambas la unidad que se puntea es la canastilla madre; pistolear un empaque puntea su madre.
 */

/** Canastilla de desposte cerrada que sigue en inventario: no está en ningún despacho ni traslado y no se eliminó (tiene empaques vigentes). */
const canastillaEnInventario = {
  cerradaAt: { not: null },
  codigo: { not: null },
  despacho: { is: null },
  traslado: { is: null },
  etiquetas: { some: { deletedAt: null } },
} satisfies Prisma.RotuladoCanastillaWhereInput;

/** Canastilla de acondicionamiento cerrada que sigue en inventario. */
const acondCanastillaEnInventario = {
  cerradaAt: { not: null },
  despacho: { is: null },
  traslado: { is: null },
  etiquetas: { some: { deletedAt: null } },
} satisfies Prisma.AcondicionamientoCanastillaWhereInput;

/** Ítem de la O.I. cuya canastilla sigue teniendo empaques: las eliminadas no se cuentan en el punteo. */
const itemVigente = {
  OR: [{ canastilla: { etiquetas: { some: { deletedAt: null } } } }, { acondCanastilla: { etiquetas: { some: { deletedAt: null } } } }],
} satisfies Prisma.InventoryOrderItemWhereInput;

/** Las canastillas no tienen bodega: están donde están sus empaques. */
const enBodega = (bodegaId: string) => ({ etiquetas: { some: { bodegaId, deletedAt: null } } });

const opSelect = {
  select: {
    id: true,
    opNumber: true,
    processDate: true,
    cliente: { select: { id: true, nit: true, concepto: true } },
  },
} as const;

const bodegaSelect = {
  select: {
    id: true,
    code: true,
    nombre: true,
    cliente: { select: { id: true, nit: true, concepto: true } },
  },
} as const;

const itemSelect = {
  id: true,
  punteadaAt: true,
  punteadaById: true,
  canastilla: {
    select: {
      id: true,
      codigo: true,
      numero: true,
      productId: true,
      taraKg: true,
      brutoKg: true,
      netoKg: true,
      unds: true,
      tienda: { select: { codigo: true, nombre: true } },
      productionOrder: { select: { opNumber: true, processDate: true } },
      despacho: { select: { canalDispatchOrder: { select: { dcNumber: true } } } },
      traslado: { select: { transferOrder: { select: { otNumber: true } } } },
      _count: { select: { etiquetas: { where: { deletedAt: null } } } },
    },
  },
  acondCanastilla: {
    select: {
      id: true,
      codigo: true,
      numero: true,
      productId: true,
      taraKg: true,
      brutoKg: true,
      netoKg: true,
      unds: true,
      tienda: { select: { codigo: true, nombre: true } },
      conditioningOrder: { select: { ocNumber: true, processDate: true } },
      despacho: { select: { canalDispatchOrder: { select: { dcNumber: true } } } },
      traslado: { select: { transferOrder: { select: { otNumber: true } } } },
      _count: { select: { etiquetas: { where: { deletedAt: null } } } },
    },
  },
} as const;

type ItemRow = Prisma.InventoryOrderItemGetPayload<{ select: typeof itemSelect }>;
type Madre = { tipo: 'desposte'; id: string; codigo: string } | { tipo: 'acondicionamiento'; id: string; codigo: string };

@Injectable()
export class InventoryOrderService {
  constructor(private readonly prisma: PrismaService) {}

  async nextNumber(ctx: AuthContext) {
    const agg = await this.prisma.inventoryOrder.aggregate({
      _max: { oiNumber: true },
      where: { plantId: ctx.plantId },
    });
    return { next: (agg._max.oiNumber ?? 0) + 1 };
  }

  /** Órdenes de producción con canastillas en inventario (para escoger al crear la O.I. por O.P.). */
  async ordenesProduccion(ctx: AuthContext, query: QueryOrdenesProduccionDto) {
    const conteo = await this.prisma.rotuladoCanastilla.groupBy({
      by: ['productionOrderId'],
      where: { plantId: ctx.plantId, ...canastillaEnInventario },
      _count: { _all: true },
      _sum: { netoKg: true },
      orderBy: { productionOrderId: 'asc' },
    });
    if (!conteo.length) return [];
    const q = query.search?.trim();
    const numero = q ? Number(q.toUpperCase().replace(/^OP/, '')) : NaN;
    const ops = await this.prisma.productionOrder.findMany({
      where: {
        plantId: ctx.plantId,
        deletedAt: null,
        cerradaAt: { not: null },
        id: { in: conteo.map((c) => c.productionOrderId) },
        ...(q
          ? {
              OR: [
                ...(Number.isInteger(numero) && numero > 0 ? [{ opNumber: numero }] : []),
                { cliente: { concepto: { contains: q, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: { opNumber: 'desc' },
      take: 50,
      select: {
        ...opSelect.select,
        ordenesInventario: {
          where: { deletedAt: null, status: { not: DispatchOrderStatus.facturado } },
          select: { oiNumber: true },
        },
      },
    });
    const porOp = new Map(conteo.map((c) => [c.productionOrderId, c]));
    return ops.map(({ ordenesInventario, ...op }) => {
      const c = porOp.get(op.id);
      return {
        ...op,
        canastillas: c?._count._all ?? 0,
        netoKg: Number(c?._sum.netoKg ?? 0),
        oiAbierta: ordenesInventario[0]?.oiNumber ?? null,
      };
    });
  }

  /** Bodegas (por cliente) con lo que tienen en inventario, para escoger al crear la O.I. por bodega. */
  async bodegas(ctx: AuthContext, query: QueryBodegasDto) {
    const bodegas = await this.prisma.bodega.findMany({
      where: { active: true, ...(query.clienteId ? { clienteId: query.clienteId } : {}), cliente: { active: true } },
      orderBy: [{ cliente: { concepto: 'asc' } }, { code: 'asc' }],
      select: {
        ...bodegaSelect.select,
        ordenesInventario: {
          where: { deletedAt: null, status: { not: DispatchOrderStatus.facturado } },
          select: { oiNumber: true },
        },
      },
    });
    const existencia = await Promise.all(
      bodegas.map(async (b) => {
        const [desposte, acond] = await Promise.all([
          this.prisma.rotuladoCanastilla.aggregate({ where: { plantId: ctx.plantId, ...canastillaEnInventario, ...enBodega(b.id) }, _count: { _all: true }, _sum: { netoKg: true } }),
          this.prisma.acondicionamientoCanastilla.aggregate({ where: { plantId: ctx.plantId, ...acondCanastillaEnInventario, ...enBodega(b.id) }, _count: { _all: true }, _sum: { netoKg: true } }),
        ]);
        return { canastillas: desposte._count._all + acond._count._all, netoKg: Number(desposte._sum.netoKg ?? 0) + Number(acond._sum.netoKg ?? 0) };
      }),
    );
    return bodegas.map(({ ordenesInventario, ...b }, k) => ({ ...b, ...existencia[k], oiAbierta: ordenesInventario[0]?.oiNumber ?? null }));
  }

  /** Crea la O.I. con la foto de las canastillas que siguen en inventario (de la O.P. o de la bodega). */
  async create(ctx: AuthContext, dto: CreateInventoryOrderDto) {
    if (!!dto.productionOrderId === !!dto.bodegaId) {
      throw new BadRequestException('Indica la orden de producción o la bodega que se va a puntear.');
    }
    const processDate = dto.processDate ? plantDateOnly(dto.processDate) : plantDateOnly();
    const status = dto.status ?? DispatchOrderStatus.activo;

    if (dto.productionOrderId) {
      const op = await this.prisma.productionOrder.findFirst({
        where: { id: dto.productionOrderId, plantId: ctx.plantId, deletedAt: null },
        select: { id: true, opNumber: true, cerradaAt: true },
      });
      if (!op) throw new BadRequestException('La orden de producción no existe.');
      if (!op.cerradaAt) {
        throw new BadRequestException(`La ${formatOP(op.opNumber)} no está cerrada: solo se puntean órdenes de producción cerradas.`);
      }
      return this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:oi`}))`;
        // Un lote se puede puntear las veces que haga falta: cada OI es una foto independiente.
        const canastillas = await tx.rotuladoCanastilla.findMany({ where: { productionOrderId: op.id, ...canastillaEnInventario }, select: { id: true } });
        if (!canastillas.length) throw new BadRequestException(`La ${formatOP(op.opNumber)} no tiene canastillas en inventario.`);
        const agg = await tx.inventoryOrder.aggregate({ _max: { oiNumber: true }, where: { plantId: ctx.plantId } });
        return tx.inventoryOrder.create({
          data: {
            plantId: ctx.plantId,
            oiNumber: (agg._max.oiNumber ?? 0) + 1,
            productionOrderId: op.id,
            processDate,
            status,
            createdById: ctx.userId,
            items: { create: canastillas.map((c) => ({ canastillaId: c.id })) },
          },
          select: { id: true, oiNumber: true },
        });
      });
    }

    const bodega = await this.prisma.bodega.findFirst({
      where: { id: dto.bodegaId, active: true },
      select: { id: true, code: true, nombre: true, cliente: { select: { active: true, concepto: true } } },
    });
    if (!bodega) throw new BadRequestException('La bodega no existe o está inactiva.');
    if (!bodega.cliente.active) throw new BadRequestException('El cliente de la bodega está inactivo.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:oi`}))`;
      // Una bodega se puede puntear las veces que haga falta, incluso con otra OI abierta.
      const [desposte, acond] = await Promise.all([
        tx.rotuladoCanastilla.findMany({ where: { plantId: ctx.plantId, ...canastillaEnInventario, ...enBodega(bodega.id) }, select: { id: true } }),
        tx.acondicionamientoCanastilla.findMany({ where: { plantId: ctx.plantId, ...acondCanastillaEnInventario, ...enBodega(bodega.id) }, select: { id: true } }),
      ]);
      if (!desposte.length && !acond.length) {
        throw new BadRequestException(`La bodega ${bodega.code} - ${bodega.nombre} no tiene canastillas en inventario.`);
      }
      const agg = await tx.inventoryOrder.aggregate({ _max: { oiNumber: true }, where: { plantId: ctx.plantId } });
      return tx.inventoryOrder.create({
        data: {
          plantId: ctx.plantId,
          oiNumber: (agg._max.oiNumber ?? 0) + 1,
          bodegaId: bodega.id,
          processDate,
          status,
          createdById: ctx.userId,
          items: { create: [...desposte.map((c) => ({ canastillaId: c.id })), ...acond.map((c) => ({ acondCanastillaId: c.id }))] },
        },
        select: { id: true, oiNumber: true },
      });
    });
  }

  async findAll(ctx: AuthContext, query: QueryInventoryOrderDto) {
    const q = query.search?.trim();
    const texto = q?.toUpperCase() ?? '';
    const numero = Number(texto.replace(/^O[IP]/, ''));
    const hasta = query.hasta ? new Date(new Date(query.hasta).getTime() + 86_400_000) : null;
    const base: Prisma.InventoryOrderWhereInput = {
      plantId: ctx.plantId,
      ...(query.desde || hasta
        ? {
            createdAt: {
              ...(query.desde ? { gte: new Date(query.desde) } : {}),
              ...(hasta ? { lt: hasta } : {}),
            },
          }
        : {}),
      ...(q
        ? {
            OR: [
              ...(Number.isInteger(numero) && numero > 0
                ? texto.startsWith('OP')
                  ? [{ productionOrder: { opNumber: numero } }]
                  : [{ oiNumber: numero }, { productionOrder: { opNumber: numero } }, { bodega: { code: numero } }]
                : []),
              { productionOrder: { cliente: { concepto: { contains: q, mode: 'insensitive' as const } } } },
              { bodega: { nombre: { contains: q, mode: 'insensitive' as const } } },
              { bodega: { cliente: { concepto: { contains: q, mode: 'insensitive' as const } } } },
            ],
          }
        : {}),
    };
    const where: Prisma.InventoryOrderWhereInput =
      query.estado === 'anulada'
        ? { ...base, deletedAt: { not: null } }
        : { ...base, deletedAt: null, ...(query.estado ? { status: query.estado } : {}) };
    const [total, data, porEstado, anuladas, cerradasHoy] = await this.prisma.$transaction([
      this.prisma.inventoryOrder.count({ where }),
      this.prisma.inventoryOrder.findMany({
        where,
        orderBy: { oiNumber: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { productionOrder: opSelect, bodega: bodegaSelect, createdBy: { select: { fullName: true } } },
      }),
      this.prisma.inventoryOrder.groupBy({
        by: ['status'],
        where: { ...base, deletedAt: null },
        orderBy: { status: 'asc' },
        _count: { _all: true },
      }),
      this.prisma.inventoryOrder.count({ where: { ...base, deletedAt: { not: null } } }),
      this.prisma.inventoryOrder.count({
        where: { plantId: ctx.plantId, deletedAt: null, closedAt: { gte: inicioJornada() } },
      }),
    ]);
    const ids = data.map((o) => o.id);
    const [totales, punteadas] = ids.length
      ? await Promise.all([
          this.prisma.inventoryOrderItem.groupBy({
            by: ['inventoryOrderId'],
            where: { inventoryOrderId: { in: ids } },
            _count: { _all: true },
            orderBy: { inventoryOrderId: 'asc' },
          }),
          this.prisma.inventoryOrderItem.groupBy({
            by: ['inventoryOrderId'],
            where: { inventoryOrderId: { in: ids }, punteadaAt: { not: null } },
            _count: { _all: true },
            orderBy: { inventoryOrderId: 'asc' },
          }),
        ])
      : [[], []];
    const cuenta = (rows: typeof totales, id: string) =>
      (rows.find((r) => r.inventoryOrderId === id)?._count as { _all: number } | undefined)?._all ?? 0;
    const conteo = (s: DispatchOrderStatus) =>
      (porEstado.find((p) => p.status === s)?._count as { _all: number } | undefined)?._all ?? 0;
    return {
      data: data.map(({ createdBy, ...o }) => ({
        ...o,
        cliente: this.clienteDe(o),
        creadaPor: createdBy.fullName,
        canastillas: cuenta(totales, o.id),
        punteadas: cuenta(punteadas, o.id),
      })),
      resumen: {
        activas: conteo(DispatchOrderStatus.activo),
        inactivas: conteo(DispatchOrderStatus.inactivo),
        cerradas: conteo(DispatchOrderStatus.facturado),
        anuladas,
        cerradasHoy,
      },
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  /** Hoja de la O.I.: encabezado y canastillas esperadas (punteadas, pendientes o que ya salieron). */
  async detalle(ctx: AuthContext, id: string) {
    const o = await this.prisma.inventoryOrder.findFirst({
      where: { id, plantId: ctx.plantId },
      include: { productionOrder: opSelect, bodega: bodegaSelect, items: { select: itemSelect } },
    });
    if (!o) throw new NotFoundException('Orden de inventario no encontrada.');
    const ids = [o.createdById, o.closedById, o.deletedById, ...o.items.map((i) => i.punteadaById)].filter(
      (x): x is string => !!x,
    );
    const [usuarios, productos] = await Promise.all([
      this.prisma.appUser.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, fullName: true } }),
      this.productos(o.items),
    ]);
    const nombre = (uid: string | null) => (uid ? (usuarios.find((u) => u.id === uid)?.fullName ?? '—') : null);
    const { items, ...orden } = o;
    // Canastillas eliminadas (sin empaques vigentes) después de tomar la foto: no se cuentan.
    const filas = items
      .filter((i) => ((i.canastilla ?? i.acondCanastilla)?._count.etiquetas ?? 0) > 0)
      .map((i) => ({ ...this.itemDto(i, productos), punteadaPor: nombre(i.punteadaById) }))
      .sort(
        (a, b) =>
          a.productoCodigo.localeCompare(b.productoCodigo, 'es', { numeric: true }) ||
          a.canastillaNumero - b.canastillaNumero,
      );
    return {
      ...orden,
      cliente: this.clienteDe(o),
      creadaPor: nombre(o.createdById),
      cerradaPor: nombre(o.closedById),
      anuladaPor: nombre(o.deletedById),
      items: filas,
    };
  }

  /**
   * Puntea (pistolea) una canastilla madre de la orden. Si se pistolea un empaque, se puntea la
   * canastilla a la que pertenece. Sirve para desposte y acondicionamiento.
   */
  async puntear(ctx: AuthContext, id: string, codigo: string) {
    const oi = await this.orden(ctx, id);
    if (oi.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException(`La orden ${formatOI(oi.oiNumber)} no está activa.`);
    }
    const madre = await this.canastillaMadre(ctx, codigo);
    const ahora = new Date();
    let itemId: string;

    if (madre.tipo === 'desposte') {
      const c = await this.prisma.rotuladoCanastilla.findUniqueOrThrow({
        where: { id: madre.id },
        select: { id: true, cerradaAt: true, productionOrder: { select: { id: true, opNumber: true } }, despacho: { select: { id: true } }, traslado: { select: { id: true } }, etiquetas: { where: { deletedAt: null }, select: { bodegaId: true }, take: 1 } },
      });
      if (oi.productionOrderId && c.productionOrder.id !== oi.productionOrderId) {
        throw new BadRequestException(`La canastilla es de la ${formatOP(c.productionOrder.opNumber)}, no de la orden que se está punteando.`);
      }
      const existente = await this.prisma.inventoryOrderItem.findFirst({ where: { inventoryOrderId: oi.id, canastillaId: c.id }, select: { id: true, punteadaAt: true } });
      if (existente) {
        itemId = await this.marcar(existente, madre.codigo, ctx, ahora);
      } else {
        // Cerrada después de crear la O.I.: se agrega si sigue en inventario (y, por bodega, si está en ella).
        if (!c.cerradaAt || c.despacho || c.traslado) {
          throw new BadRequestException(`La canastilla ${madre.codigo} no está en inventario (abierta, despachada o trasladada).`);
        }
        if (oi.bodegaId && c.etiquetas[0]?.bodegaId !== oi.bodegaId) {
          throw new BadRequestException(`La canastilla ${madre.codigo} no está en la bodega que se está punteando.`);
        }
        itemId = (await this.prisma.inventoryOrderItem.create({ data: { inventoryOrderId: oi.id, canastillaId: c.id, punteadaAt: ahora, punteadaById: ctx.userId }, select: { id: true } })).id;
      }
    } else {
      if (oi.productionOrderId) {
        throw new BadRequestException('La canastilla es de acondicionamiento; esta orden puntea una orden de producción de desposte.');
      }
      const c = await this.prisma.acondicionamientoCanastilla.findUniqueOrThrow({
        where: { id: madre.id },
        select: { id: true, cerradaAt: true, despacho: { select: { id: true } }, traslado: { select: { id: true } }, etiquetas: { where: { deletedAt: null }, select: { bodegaId: true }, take: 1 } },
      });
      const existente = await this.prisma.inventoryOrderItem.findFirst({ where: { inventoryOrderId: oi.id, acondCanastillaId: c.id }, select: { id: true, punteadaAt: true } });
      if (existente) {
        itemId = await this.marcar(existente, madre.codigo, ctx, ahora);
      } else {
        if (!c.cerradaAt || c.despacho || c.traslado) {
          throw new BadRequestException(`La canastilla ${madre.codigo} no está en inventario (abierta, despachada o trasladada).`);
        }
        if (oi.bodegaId && c.etiquetas[0]?.bodegaId !== oi.bodegaId) {
          throw new BadRequestException(`La canastilla ${madre.codigo} no está en la bodega que se está punteando.`);
        }
        itemId = (await this.prisma.inventoryOrderItem.create({ data: { inventoryOrderId: oi.id, acondCanastillaId: c.id, punteadaAt: ahora, punteadaById: ctx.userId }, select: { id: true } })).id;
      }
    }

    const [item, total, punteadas] = await Promise.all([
      this.prisma.inventoryOrderItem.findUniqueOrThrow({ where: { id: itemId }, select: itemSelect }),
      this.prisma.inventoryOrderItem.count({ where: { inventoryOrderId: oi.id, ...itemVigente } }),
      this.prisma.inventoryOrderItem.count({ where: { inventoryOrderId: oi.id, punteadaAt: { not: null }, ...itemVigente } }),
    ]);
    const productos = await this.productos([item]);
    return { item: this.itemDto(item, productos), total, punteadas };
  }

  private async marcar(existente: { id: string; punteadaAt: Date | null }, codigo: string, ctx: AuthContext, ahora: Date) {
    if (existente.punteadaAt) throw new ConflictException(`La canastilla ${codigo} ya fue punteada.`);
    const { count } = await this.prisma.inventoryOrderItem.updateMany({
      where: { id: existente.id, punteadaAt: null },
      data: { punteadaAt: ahora, punteadaById: ctx.userId },
    });
    if (!count) throw new ConflictException(`La canastilla ${codigo} ya fue punteada.`);
    return existente.id;
  }

  /** Resuelve el código pistoleado a su canastilla madre (desposte o acondicionamiento). */
  private async canastillaMadre(ctx: AuthContext, codigo: string): Promise<Madre> {
    const [canastilla, pieza, acondCanastilla, acondPieza] = await Promise.all([
      this.prisma.rotuladoCanastilla.findFirst({ where: { codigo, plantId: ctx.plantId }, select: { id: true, codigo: true } }),
      this.prisma.rotuladoEtiqueta.findFirst({ where: { codigo, plantId: ctx.plantId, deletedAt: null }, select: { canastilla: { select: { id: true, codigo: true } } } }),
      this.prisma.acondicionamientoCanastilla.findFirst({ where: { codigo, plantId: ctx.plantId }, select: { id: true, codigo: true } }),
      this.prisma.acondicionamientoEtiqueta.findFirst({ where: { codigo, plantId: ctx.plantId, deletedAt: null }, select: { canastilla: { select: { id: true, codigo: true } } } }),
    ]);
    if (canastilla) return { tipo: 'desposte', id: canastilla.id, codigo: canastilla.codigo ?? codigo };
    if (pieza) {
      if (!pieza.canastilla?.codigo) throw new BadRequestException('El empaque no tiene canastilla madre: pistolea la etiqueta de la canastilla.');
      return { tipo: 'desposte', id: pieza.canastilla.id, codigo: pieza.canastilla.codigo };
    }
    if (acondCanastilla) return { tipo: 'acondicionamiento', id: acondCanastilla.id, codigo: acondCanastilla.codigo };
    if (acondPieza) {
      if (!acondPieza.canastilla) throw new BadRequestException('El empaque de acondicionamiento va a granel (sin canastilla): no se puntea por separado.');
      return { tipo: 'acondicionamiento', id: acondPieza.canastilla.id, codigo: acondPieza.canastilla.codigo };
    }
    const tipo = await tipoCodigoBarras(this.prisma, ctx.plantId, codigo);
    throw new BadRequestException(
      tipo === 'pieza' || tipo === 'acondicionamiento'
        ? 'Es la etiqueta de una pieza borrada: pistolea la etiqueta de la canastilla.'
        : 'Código de barras no encontrado.',
    );
  }

  /** Quita el punteo de una canastilla (vuelve a pendiente). */
  async quitarPunteo(ctx: AuthContext, id: string, itemId: string) {
    const oi = await this.orden(ctx, id);
    if (oi.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException(`La orden ${formatOI(oi.oiNumber)} no está activa.`);
    }
    const { count } = await this.prisma.inventoryOrderItem.updateMany({
      where: { id: itemId, inventoryOrderId: oi.id },
      data: { punteadaAt: null, punteadaById: null },
    });
    if (!count) throw new NotFoundException('Canastilla no encontrada en la orden.');
    return { ok: true };
  }

  /** Cierra la O.I.; las canastillas sin puntear quedan registradas como faltantes. */
  async cerrar(ctx: AuthContext, id: string) {
    const oi = await this.orden(ctx, id);
    if (oi.status === DispatchOrderStatus.facturado) throw new BadRequestException('La orden ya está cerrada.');
    await this.prisma.inventoryOrder.update({
      where: { id: oi.id },
      data: { status: DispatchOrderStatus.facturado, closedAt: new Date(), closedById: ctx.userId },
    });
    // Faltantes: sin puntear, que no salieron (despacho/traslado) y no se eliminaron.
    const faltantes = await this.prisma.inventoryOrderItem.count({
      where: {
        inventoryOrderId: oi.id,
        punteadaAt: null,
        OR: [
          { canastilla: { despacho: { is: null }, traslado: { is: null }, etiquetas: { some: { deletedAt: null } } } },
          { acondCanastilla: { despacho: { is: null }, traslado: { is: null }, etiquetas: { some: { deletedAt: null } } } },
        ],
      },
    });
    return { ok: true, faltantes };
  }

  async anular(ctx: AuthContext, id: string, dto: AnularInventoryOrderDto) {
    const oi = await this.orden(ctx, id);
    if (oi.status === DispatchOrderStatus.facturado) {
      throw new BadRequestException('La orden está cerrada: reábrela antes de anularla.');
    }
    const supervisorId = await verificarPinSupervisor(this.prisma, ctx.plantId, dto.pin);
    await this.prisma.inventoryOrder.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        deletedById: supervisorId,
        motivoAnulacion: dto.motivo.trim(),
        status: DispatchOrderStatus.inactivo,
      },
    });
    return { ok: true };
  }

  async reabrir(ctx: AuthContext, id: string, pin: string) {
    const oi = await this.orden(ctx, id);
    if (oi.status !== DispatchOrderStatus.facturado) throw new BadRequestException('La orden no está cerrada.');
    await verificarPinSupervisor(this.prisma, ctx.plantId, pin);
    await this.prisma.inventoryOrder.update({
      where: { id },
      data: { status: DispatchOrderStatus.activo, closedAt: null, closedById: null },
    });
    return { ok: true };
  }

  private async orden(ctx: AuthContext, id: string) {
    const oi = await this.prisma.inventoryOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: { id: true, oiNumber: true, status: true, productionOrderId: true, bodegaId: true },
    });
    if (!oi) throw new NotFoundException('Orden de inventario no encontrada.');
    return oi;
  }

  private clienteDe(o: { productionOrder: { cliente: { id: string; nit: string | null; concepto: string } } | null; bodega: { cliente: { id: string; nit: string | null; concepto: string } } | null }) {
    return o.bodega?.cliente ?? o.productionOrder?.cliente ?? null;
  }

  private async productos(items: ItemRow[]) {
    const ids = [...new Set(items.map((i) => i.canastilla?.productId ?? i.acondCanastilla?.productId).filter((x): x is string => !!x))];
    const rows = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, codigo: true, nombre: true },
    });
    return new Map(rows.map((p) => [p.id, p]));
  }

  private itemDto(i: ItemRow, productos: Map<string, { codigo: string; nombre: string }>) {
    const c = i.canastilla ?? i.acondCanastilla;
    if (!c) throw new Error('Ítem de inventario sin canastilla.');
    const p = productos.get(c.productId);
    const salida = c.despacho
      ? `DC${c.despacho.canalDispatchOrder.dcNumber}`
      : c.traslado
        ? `OT${c.traslado.transferOrder.otNumber}`
        : null;
    return {
      id: i.id,
      canastillaId: c.id,
      tipo: i.canastilla ? ('desposte' as const) : ('acondicionamiento' as const),
      /** Orden de la que salió la canastilla (OP de desposte u OC de acondicionamiento). */
      orden: i.canastilla ? formatOP(i.canastilla.productionOrder.opNumber) : `OC${i.acondCanastilla!.conditioningOrder.ocNumber}`,
      codigo: c.codigo ?? '',
      canastillaNumero: c.numero,
      productoCodigo: p?.codigo ?? '',
      productoNombre: p?.nombre ?? '',
      tienda: `${c.tienda.codigo} - ${c.tienda.nombre}`,
      unds: c.unds ?? 0,
      netoKg: Number(c.netoKg ?? 0),
      taraKg: c.taraKg == null ? null : Number(c.taraKg),
      brutoKg: c.brutoKg == null ? null : Number(c.brutoKg),
      /** Fecha de proceso de la OP/OC (la F. EMPAQUE de la etiqueta), AAAA-MM-DD. */
      fechaEmpaque:
        (i.canastilla?.productionOrder.processDate ?? i.acondCanastilla?.conditioningOrder.processDate)?.toISOString().slice(0, 10) ?? null,
      punteadaAt: i.punteadaAt,
      estado: i.punteadaAt ? ('punteada' as const) : salida ? ('salio' as const) : ('pendiente' as const),
      salida,
    };
  }
}

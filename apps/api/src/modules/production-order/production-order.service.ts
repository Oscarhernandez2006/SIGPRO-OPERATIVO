import { DISENO_ETIQUETA } from '../../common/etiqueta-diseno';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { verificarPinSupervisor } from '../../common/auth/supervisor-pin';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';
import { agruparCanales, piezaRecibida } from '../../common/canales-traslado';
import { vistaEtiquetas } from '../../common/etiqueta-vista';
import { bodegaRetoma } from '../../common/bodega-retoma';
import { abiertaDeEstacion, estacionDe, validarDuenoCanastilla } from '../../common/canastilla-estacion';
import {
  estacionParaCodigo,
  normalizarCodigoBarras,
  numeroEstacion,
  partesCodigoEstacion,
  partesCodigoOrden,
  siguienteCodigoOrden,
  tipoCodigoBarras,
  ultimoCodigoEstacion,
  ultimoCodigoOrden,
} from '../../common/codigo-barras';
import {
  AsignarTiendaDto,
  CreateProductionOrderDto,
  GuardarEtiquetaDto,
  QueryEtiquetasDto,
  QueryProductionOrderDto,
  RegistrarReimpresionDto,
} from './production-order.dto';

const include = {
  cliente: { select: { id: true, nit: true, concepto: true } },
  dispatchOrder: { select: { id: true, odNumber: true } },
} as const;

const etiquetaSelect = {
  id: true,
  pieza: true,
  codigo: true,
  taraKg: true,
  brutoKg: true,
  netoKg: true,
  empaque: true,
  conservacion: true,
  temperatura: true,
  fechaSacrificio: true,
  fechaEmpaque: true,
  fechaVencimiento: true,
  ref: true,
  sobrante: true,
  retoma: true,
  diseno: true,
  createdAt: true,
  tienda: { select: { id: true, codigo: true, nombre: true } },
  canastilla: { select: { numero: true, cerradaAt: true } },
} as const;

type EtiquetaRow = Prisma.RotuladoEtiquetaGetPayload<{ select: typeof etiquetaSelect }>;

const dia = (d: Date) => d.toISOString().slice(0, 10);

const etiquetaDto = (e: EtiquetaRow) => ({
  id: e.id,
  pieza: e.pieza,
  codigo: e.codigo,
  taraKg: Number(e.taraKg),
  brutoKg: Number(e.brutoKg),
  netoKg: Number(e.netoKg),
  empaque: e.empaque,
  conservacion: e.conservacion,
  temperatura: e.temperatura,
  fechaSacrificio: dia(e.fechaSacrificio),
  fechaEmpaque: dia(e.fechaEmpaque),
  fechaVencimiento: e.fechaVencimiento ? dia(e.fechaVencimiento) : null,
  ref: e.ref,
  sobrante: e.sobrante,
  /** Hecha con RETOMA: se imprime como de Agropecuaria y su inventario está en la bodega 17. */
  retoma: e.retoma,
  tiendaId: e.tienda.id,
  tiendaCodigo: e.tienda.codigo,
  tiendaNombre: e.tienda.nombre,
  canastillaNumero: e.canastilla?.numero ?? null,
  canastillaCerrada: !!e.canastilla?.cerradaAt,
  diseno: e.diseno,
  createdAt: e.createdAt.toISOString(),
});

const canastillaSelect = {
  id: true,
  numero: true,
  codigo: true,
  productId: true,
  tiendaId: true,
  taraKg: true,
  brutoKg: true,
  cerradaAt: true,
  diseno: true,
  estacion: true,
  tienda: { select: { codigo: true, nombre: true } },
  etiquetas: {
    where: { deletedAt: null },
    orderBy: { createdAt: 'desc' },
    select: {
      netoKg: true,
      taraKg: true,
      sobrante: true,
      retoma: true,
      empaque: true,
      conservacion: true,
      temperatura: true,
      fechaSacrificio: true,
      fechaEmpaque: true,
      fechaVencimiento: true,
      ref: true,
    },
  },
} as const;

type CanastillaRow = Prisma.RotuladoCanastillaGetPayload<{ select: typeof canastillaSelect }>;

/** Canastilla con sus totales y los datos de la última pieza (para imprimir su etiqueta). */
const canastillaDto = (c: CanastillaRow) => {
  const ultima = c.etiquetas[0];
  const neto = c.etiquetas.reduce((s, e) => s + Number(e.netoKg), 0);
  return {
    id: c.id,
    numero: c.numero,
    codigo: c.codigo,
    tiendaId: c.tiendaId,
    tiendaCodigo: c.tienda.codigo,
    tiendaNombre: c.tienda.nombre,
    unds: c.etiquetas.length,
    sobrantes: c.etiquetas.filter((e) => e.sobrante).length,
    netoKg: Number(neto.toFixed(2)),
    // Todas las piezas de una canastilla se pesan con la misma tara (la de la canastilla).
    taraPiezas: ultima ? Number(ultima.taraKg) : null,
    taraKg: c.taraKg === null ? null : Number(c.taraKg),
    brutoKg: c.brutoKg === null ? null : Number(c.brutoKg),
    cerrada: c.cerradaAt !== null,
    cerradaAt: c.cerradaAt?.toISOString() ?? null,
    diseno: c.diseno,
    /** Estación dueña (null = anterior al embalaje por estación). */
    estacion: c.estacion,
    /** Canastilla hecha con RETOMA (sus piezas): se imprime como de Agropecuaria. */
    retoma: !!ultima?.retoma,
    datos: ultima
      ? {
          empaque: ultima.empaque,
          conservacion: ultima.conservacion,
          temperatura: ultima.temperatura,
          fechaSacrificio: dia(ultima.fechaSacrificio),
          fechaEmpaque: dia(ultima.fechaEmpaque),
          fechaVencimiento: ultima.fechaVencimiento ? dia(ultima.fechaVencimiento) : null,
          ref: ultima.ref,
        }
      : null,
  };
};

type Db = Prisma.TransactionClient;
type EstadoRotulado = Awaited<ReturnType<ProductionOrderService['estadoProducto']>>;

/**
 * El código de barras de piezas y canastillas lleva la estación como primer dígito y un
 * consecutivo propio de la estación (ver common/codigo-barras.ts). La pieza se numera aparte,
 * por estación: estación × 10000 + consecutivo de la estación.
 */

const PIEZAS_POR_ESTACION = 10000;
const formatOP = (n: number) => `OP${n}`;

export { numeroEstacion };

/** Si dos estaciones crean el contador a la vez, la segunda choca con la llave: se reintenta. */
async function conReintento<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return fn();
    throw err;
  }
}

@Injectable()
export class ProductionOrderService {
  constructor(private readonly prisma: PrismaService) {}

  /** Próximo número de O.P. (solo previsualización; el definitivo se asigna al guardar). */
  async nextNumber(ctx: AuthContext) {
    const agg = await this.prisma.productionOrder.aggregate({
      _max: { opNumber: true },
      where: { plantId: ctx.plantId },
    });
    return { next: (agg._max.opNumber ?? 0) + 1 };
  }

  async create(ctx: AuthContext, dto: CreateProductionOrderDto) {
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: dto.clienteId, active: true },
      select: { id: true },
    });
    if (!cliente) throw new BadRequestException('El cliente no existe o está inactivo.');

    const od = await this.prisma.dispatchOrder.findFirst({
      where: { id: dto.dispatchOrderId, plantId: ctx.plantId, deletedAt: null },
      select: { clienteId: true, status: true },
    });
    if (!od) throw new BadRequestException('La orden de despacho no existe.');
    if (od.clienteId !== dto.clienteId) {
      throw new BadRequestException('La orden de despacho no pertenece a ese cliente.');
    }
    // Cerrada en Canal Fría (facturado) también sirve: ya no recibe canales, pero se procesa.
    if (od.status === DispatchOrderStatus.inactivo) {
      throw new BadRequestException('La orden de despacho está inactiva.');
    }

    return this.prisma.$transaction(async (tx) => {
      // Serializa la numeración por planta.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:op`}))`;
      const agg = await tx.productionOrder.aggregate({
        _max: { opNumber: true },
        where: { plantId: ctx.plantId },
      });
      return tx.productionOrder.create({
        data: {
          plantId: ctx.plantId,
          opNumber: (agg._max.opNumber ?? 0) + 1,
          registrationDate: new Date(dto.registrationDate),
          processDate: new Date(dto.processDate),
          clienteId: dto.clienteId,
          dispatchOrderId: dto.dispatchOrderId,
          status: dto.status ?? DispatchOrderStatus.activo,
          createdById: ctx.userId,
        },
        include,
      });
    });
  }

  /**
   * Estado de un producto en Rotulado: piezas que le tocan a cada tienda preparada
   * (canales asignadas × piezas por canal), lo ya etiquetado y la canastilla abierta de la
   * estación (cada estación llena la suya; las tiendas se completan entre todas).
   */
  async estadoProducto(
    db: Db,
    ctx: AuthContext,
    productionOrderId: string,
    productId: string,
    estacion: string | null = null,
  ) {
    const order = await db.productionOrder.findFirst({
      where: { id: productionOrderId, plantId: ctx.plantId, deletedAt: null },
      select: { clienteId: true, status: true },
    });
    if (!order) throw new NotFoundException('Orden de producción no encontrada.');
    const cp = await db.clienteProducto.findFirst({
      where: { clienteId: order.clienteId, productId, product: { plantId: ctx.plantId } },
      select: { piezasPorCanal: true, undsPorCaja: true },
    });
    if (!cp) throw new BadRequestException('El producto no está en Piezas Desposte del cliente.');

    const [prep, conteo, abierta, ultimaCerrada] = await Promise.all([
      db.productionOrderTienda.findMany({
        where: { productionOrderId },
        select: { cantidad: true, tienda: { select: { id: true, codigo: true, nombre: true } } },
      }),
      db.rotuladoEtiqueta.groupBy({
        by: ['tiendaId', 'sobrante'],
        where: { productionOrderId, productId, deletedAt: null },
        _count: { _all: true },
      }),
      db.rotuladoCanastilla.findFirst({
        where: { productionOrderId, productId, ...abiertaDeEstacion(estacion).where },
        orderBy: abiertaDeEstacion(estacion).orderBy,
        select: canastillaSelect,
      }),
      db.rotuladoCanastilla.findFirst({
        where: {
          productionOrderId,
          productId,
          cerradaAt: { not: null },
          ...(estacion ? { estacion } : {}),
        },
        orderBy: { cerradaAt: 'desc' },
        select: canastillaSelect,
      }),
    ]);
    const contar = (tiendaId: string, sobrante: boolean) =>
      conteo.find((c) => c.tiendaId === tiendaId && c.sobrante === sobrante)?._count._all ?? 0;
    const tiendas = prep
      .sort((a, b) => a.tienda.codigo.localeCompare(b.tienda.codigo, 'es', { numeric: true }))
      .map((p) => ({
        tiendaId: p.tienda.id,
        codigo: p.tienda.codigo,
        nombre: p.tienda.nombre,
        canales: p.cantidad,
        requeridas: p.cantidad * cp.piezasPorCanal,
        etiquetadas: contar(p.tienda.id, false),
        sobrantes: contar(p.tienda.id, true),
      }));
    const siguiente = tiendas.find((t) => t.etiquetadas < t.requeridas) ?? null;
    const faltan = (tiendaId: string) => {
      const t = tiendas.find((x) => x.tiendaId === tiendaId);
      return t ? Math.max(t.requeridas - t.etiquetadas, 0) : 0;
    };
    const canastilla = abierta ? canastillaDto(abierta) : null;
    // La canastilla se llena hasta Unds x caja o hasta lo que aún le falta a su tienda
    // (lo que sea menor); las de sobrantes solo tienen el tope de la caja.
    const capacidadCanastilla =
      canastilla && canastilla.unds > 0
        ? canastilla.sobrantes > 0
          ? cp.undsPorCaja
          : Math.min(cp.undsPorCaja, canastilla.unds + faltan(canastilla.tiendaId))
        : siguiente
          ? Math.min(cp.undsPorCaja, faltan(siguiente.tiendaId))
          : cp.undsPorCaja;
    return {
      activa: order.status === DispatchOrderStatus.activo,
      clienteId: order.clienteId,
      piezasPorCanal: cp.piezasPorCanal,
      undsPorCaja: cp.undsPorCaja,
      capacidadCanastilla,
      tiendas,
      // Las tiendas se llenan en orden de código.
      siguienteTiendaId: siguiente?.tiendaId ?? null,
      canastilla,
      ultimaCanastilla: ultimaCerrada ? canastillaDto(ultimaCerrada) : null,
    };
  }

  async estado(ctx: AuthContext, productionOrderId: string, productId: string, estacion?: string) {
    const [estado, cerradas] = await Promise.all([
      this.estadoProducto(this.prisma, ctx, productionOrderId, productId, estacionDe(estacion)),
      this.prisma.rotuladoCanastilla.findMany({
        where: { productionOrderId, productId, plantId: ctx.plantId, cerradaAt: { not: null } },
        orderBy: { cerradaAt: 'desc' },
        select: canastillaSelect,
      }),
    ]);
    return { ...estado, canastillas: cerradas.map(canastillaDto) };
  }

  // Estaciones con Embalaje abierto, por orden (en memoria; se renuevan con latidos).
  private readonly presencias = new Map<
    string,
    Map<string, { productId: string; estacion: string; usuario: string; at: number }>
  >();
  private static readonly PRESENCIA_MS = 45_000;

  registrarPresencia(
    ctx: AuthContext,
    productionOrderId: string,
    dto: { productId: string; estacionId: string; estacion: string; usuario?: string },
  ) {
    const clave = `${ctx.plantId}:${productionOrderId}`;
    const porOrden = this.presencias.get(clave) ?? new Map();
    porOrden.set(dto.estacionId, {
      productId: dto.productId,
      estacion: dto.estacion,
      usuario: dto.usuario ?? '',
      at: Date.now(),
    });
    this.presencias.set(clave, porOrden);
    return { ok: true };
  }

  quitarPresencia(ctx: AuthContext, productionOrderId: string, estacionId: string) {
    this.presencias.get(`${ctx.plantId}:${productionOrderId}`)?.delete(estacionId);
    return { ok: true };
  }

  /**
   * Avance por producto de la orden: si ya completó todas las tiendas, por cuál tienda va
   * y qué estaciones lo tienen abierto ahora.
   */
  async avanceProductos(ctx: AuthContext, productionOrderId: string) {
    const order = await this.prisma.productionOrder.findFirst({
      where: { id: productionOrderId, plantId: ctx.plantId, deletedAt: null },
      select: { clienteId: true },
    });
    if (!order) throw new NotFoundException('Orden de producción no encontrada.');

    const ahora = Date.now();
    const clave = `${ctx.plantId}:${productionOrderId}`;
    const activas = [...(this.presencias.get(clave) ?? new Map()).entries()].filter(
      ([, p]) => ahora - p.at < ProductionOrderService.PRESENCIA_MS,
    );
    this.presencias.set(clave, new Map(activas));

    const [prep, conteo] = await Promise.all([
      this.prisma.productionOrderTienda.findMany({
        where: { productionOrderId },
        select: { cantidad: true, tienda: { select: { id: true, codigo: true, nombre: true } } },
      }),
      this.prisma.rotuladoEtiqueta.groupBy({
        by: ['productId', 'tiendaId'],
        where: { productionOrderId, deletedAt: null, sobrante: false },
        _count: { _all: true },
      }),
    ]);
    prep.sort((a, b) => a.tienda.codigo.localeCompare(b.tienda.codigo, 'es', { numeric: true }));
    const productIds = [
      ...new Set([...conteo.map((c) => c.productId), ...activas.map(([, p]) => p.productId)]),
    ];
    if (!productIds.length) return [];
    const piezas = await this.prisma.clienteProducto.findMany({
      where: { clienteId: order.clienteId, productId: { in: productIds } },
      select: { productId: true, piezasPorCanal: true },
    });

    return piezas.map((p) => {
      const hechas = (tiendaId: string) =>
        conteo.find((c) => c.productId === p.productId && c.tiendaId === tiendaId)?._count._all ??
        0;
      const pendiente = prep.find((t) => hechas(t.tienda.id) < t.cantidad * p.piezasPorCanal);
      return {
        productId: p.productId,
        iniciado: conteo.some((c) => c.productId === p.productId),
        completo: prep.length > 0 && !pendiente,
        tiendaActual: pendiente ? { codigo: pendiente.tienda.codigo, nombre: pendiente.tienda.nombre } : null,
        estaciones: activas
          .filter(([, e]) => e.productId === p.productId)
          .map(([estacionId, e]) => ({ estacionId, estacion: e.estacion, usuario: e.usuario })),
      };
    });
  }

  /** La pieza debe ir a la tienda que toca (o ser sobrante) y caber en la canastilla abierta. */
  private validarDestino(
    estado: EstadoRotulado,
    tiendaId: string,
    sobrante: boolean,
    taraKg?: number,
  ) {
    if (!estado.activa) throw new BadRequestException('La orden de producción no está activa.');
    if (!estado.tiendas.length) {
      throw new BadRequestException('La orden no tiene tiendas preparadas; no se puede despostar.');
    }
    const tienda = estado.tiendas.find((t) => t.tiendaId === tiendaId);
    if (!tienda) throw new BadRequestException('La tienda no está en la preparación de la orden.');
    const siguiente = estado.tiendas.find((t) => t.tiendaId === estado.siguienteTiendaId);
    if (sobrante) {
      if (siguiente) {
        throw new BadRequestException(`Aún faltan piezas para la tienda ${siguiente.codigo}; no es sobrante.`);
      }
    } else if (!siguiente) {
      throw new BadRequestException('Todas las tiendas completaron este producto.');
    } else if (siguiente.tiendaId !== tiendaId) {
      throw new BadRequestException(`Esta pieza le toca a la tienda ${siguiente.codigo}.`);
    }
    const c = estado.canastilla;
    if (c && c.unds > 0) {
      if (c.tiendaId !== tiendaId) {
        throw new BadRequestException(
          `La canastilla N.º ${c.numero} es de la tienda ${c.tiendaCodigo}. Ciérrala antes de seguir.`,
        );
      }
      if (c.unds >= estado.capacidadCanastilla) {
        throw new BadRequestException(
          estado.capacidadCanastilla < estado.undsPorCaja
            ? `La tienda ${c.tiendaCodigo} ya completó su pedido. Cierra la canastilla N.º ${c.numero} con el botón de caja.`
            : `La canastilla N.º ${c.numero} está llena (${c.unds}/${estado.undsPorCaja}). Ciérrala con el botón de caja.`,
        );
      }
      if (
        taraKg !== undefined &&
        c.taraPiezas !== null &&
        Math.abs(taraKg - c.taraPiezas) > 0.001
      ) {
        throw new BadRequestException(
          `La tara de la canastilla N.º ${c.numero} es ${c.taraPiezas.toFixed(2)} kg; todas sus piezas deben llevar la misma tara.`,
        );
      }
    }
  }

  async reservarEtiqueta(
    ctx: AuthContext,
    productionOrderId: string,
    dto: { productId: string; tiendaId: string; sobrante?: boolean; taraKg?: number; estacion?: string },
  ) {
    const estado = await this.estadoProducto(
      this.prisma,
      ctx,
      productionOrderId,
      dto.productId,
      estacionDe(dto.estacion),
    );
    this.validarDestino(estado, dto.tiendaId, dto.sobrante ?? false, dto.taraKg);

    // La estación (1-9, registrada en Parámetros estación) numera sus piezas y sus códigos de barras.
    const estacion = await estacionParaCodigo(this.prisma, ctx.plantId, dto.estacion);
    const llave = { plantId: ctx.plantId, productionOrderId, productId: dto.productId };
    const counter = await conReintento(() =>
      this.prisma.rotuladoConsecutivoEstacion.upsert({
        where: { plantId_productionOrderId_productId_estacion: { ...llave, estacion } },
        create: { ...llave, estacion, ultimo: 1 },
        update: { ultimo: { increment: 1 } },
        select: { ultimo: true },
      }),
    );
    if (counter.ultimo >= PIEZAS_POR_ESTACION) {
      throw new BadRequestException('Se agotó el consecutivo de etiquetas de esta estación para este producto.');
    }
    const pieza = estacion * PIEZAS_POR_ESTACION + counter.ultimo;
    const orden = await this.prisma.productionOrder.findUniqueOrThrow({ where: { id: productionOrderId }, select: { opNumber: true } });
    return {
      pieza,
      // Código por orden: OP{op}{estación}{pesada}; las piezas corren por estación en toda la OP (0001-4999).
      codigo: await siguienteCodigoOrden(this.prisma, ctx.plantId, 'OP', productionOrderId, orden.opNumber, dto.estacion, 'P'),
    };
  }

  /** Registra una etiqueta impresa; la pieza y el código deben haber sido reservados antes. */
  async guardarEtiqueta(ctx: AuthContext, productionOrderId: string, dto: GuardarEtiquetaDto) {
    const order = await this.prisma.productionOrder.findFirst({
      where: { id: productionOrderId, plantId: ctx.plantId, deletedAt: null },
      select: { clienteId: true, opNumber: true },
    });
    if (!order) throw new BadRequestException('La orden de producción no existe.');

    if (!dto.codigo) throw new BadRequestException('Falta el código de barras reservado de la etiqueta.');
    const codigo = normalizarCodigoBarras(dto.codigo);
    const estacion = Math.floor(dto.pieza / PIEZAS_POR_ESTACION);
    const consecutivoEstacion = dto.pieza % PIEZAS_POR_ESTACION;
    const porOrden = partesCodigoOrden(codigo);
    const codigoPartes = porOrden ?? partesCodigoEstacion(codigo);
    if (estacion < 1 || codigoPartes.estacion !== estacion || numeroEstacion(dto.estacion) !== estacion) {
      throw new BadRequestException(`La pieza #${dto.pieza} y el código ${codigo} no son de esta estación.`);
    }
    if (porOrden && (porOrden.prefijo !== 'OP' || porOrden.orden !== order.opNumber || porOrden.clase !== 'P')) {
      throw new BadRequestException(`El código ${codigo} no es de una pieza de la OP${order.opNumber}.`);
    }
    const llave = { plantId: ctx.plantId, productionOrderId, productId: dto.productId };
    // RETOMA: todo va a la bodega de retoma de Agropecuaria (17); la etiqueta sigue siendo de la orden.
    const retoma = dto.retoma ? await bodegaRetoma(this.prisma) : null;
    const bodegaId = retoma ? retoma.id : (dto.bodegaId ?? null);
    const [bodega, consecutivo, ultimoCodigo] = await Promise.all([
      dto.bodegaId && !retoma
        ? this.prisma.bodega.findFirst({
            where: { id: dto.bodegaId, clienteId: order.clienteId },
            select: { id: true },
          })
        : Promise.resolve(null),
      this.prisma.rotuladoConsecutivoEstacion.findUnique({
        where: { plantId_productionOrderId_productId_estacion: { ...llave, estacion } },
        select: { ultimo: true },
      }),
      porOrden ? ultimoCodigoOrden(this.prisma, productionOrderId, estacion) : ultimoCodigoEstacion(this.prisma, ctx.plantId, estacion),
    ]);
    if (dto.bodegaId && !retoma && !bodega) throw new BadRequestException('La bodega no pertenece al cliente de la orden.');
    if (!consecutivo || consecutivoEstacion < 1 || consecutivoEstacion > consecutivo.ultimo) {
      throw new BadRequestException(`La pieza #${dto.pieza} no fue reservada para este producto.`);
    }
    if (codigoPartes.consecutivo < 1 || codigoPartes.consecutivo > ultimoCodigo) {
      throw new BadRequestException(`El código de barras ${codigo} no fue reservado.`);
    }

    try {
      const creada = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rot:${productionOrderId}:${dto.productId}`}))`;
        const duena = estacionDe(dto.estacion);
        const estado = await this.estadoProducto(tx, ctx, productionOrderId, dto.productId, duena);
        this.validarDestino(estado, dto.tiendaId, dto.sobrante ?? false, dto.taraKg);

        let canastillaId = estado.canastilla?.id;
        if (
          canastillaId &&
          (estado.canastilla!.tiendaId !== dto.tiendaId || estado.canastilla!.estacion !== duena)
        ) {
          // Canastilla abierta pero vacía: pasa a la tienda que toca. Una sin dueño (anterior)
          // queda de esta estación.
          await tx.rotuladoCanastilla.update({
            where: { id: canastillaId },
            data: { tiendaId: dto.tiendaId, estacion: duena },
          });
        }
        if (!canastillaId) {
          const agg = await tx.rotuladoCanastilla.aggregate({
            _max: { numero: true },
            where: { productionOrderId, productId: dto.productId },
          });
          const numero = (agg._max.numero ?? 0) + 1;
          const nueva = await tx.rotuladoCanastilla.create({
            data: {
              plantId: ctx.plantId,
              productionOrderId,
              productId: dto.productId,
              tiendaId: dto.tiendaId,
              numero,
              codigo: await siguienteCodigoOrden(tx, ctx.plantId, 'OP', productionOrderId, order.opNumber, duena, 'C'),
              estacion: duena,
              createdById: ctx.userId,
            },
            select: { id: true },
          });
          canastillaId = nueva.id;
        }

        return tx.rotuladoEtiqueta.create({
          data: {
            plantId: ctx.plantId,
            productionOrderId,
            productId: dto.productId,
            tiendaId: dto.tiendaId,
            bodegaId,
            retoma: !!retoma,
            canastillaId,
            sobrante: dto.sobrante ?? false,
            pieza: dto.pieza,
            codigo,
            taraKg: dto.taraKg,
            brutoKg: dto.brutoKg,
            netoKg: dto.netoKg,
            empaque: dto.empaque,
            conservacion: dto.conservacion,
            temperatura: dto.temperatura,
            fechaSacrificio: new Date(dto.fechaSacrificio),
            fechaEmpaque: new Date(dto.fechaEmpaque),
            fechaVencimiento: dto.fechaVencimiento ? new Date(dto.fechaVencimiento) : null,
            ref: dto.ref || null,
            procesadoPara: dto.procesadoPara || null,
            impresa: dto.impresa,
            estacion: dto.estacion || null,
            diseno: DISENO_ETIQUETA,
            createdById: ctx.userId,
          },
          select: etiquetaSelect,
        });
      });
      return etiquetaDto(creada);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`La pieza #${dto.pieza} (código ${codigo}) ya está registrada.`);
      }
      throw err;
    }
  }

  /**
   * Cierra la canastilla abierta: guarda unds, neto, tara (la de sus piezas) y bruto (neto + tara).
   * Solo la cierra la estación dueña.
   */
  async cerrarCanastilla(ctx: AuthContext, canastillaId: string, taraKg?: number, estacion?: string) {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.rotuladoCanastilla.findFirst({
        where: { id: canastillaId, plantId: ctx.plantId },
        select: { productionOrderId: true, productId: true },
      });
      if (!actual) throw new NotFoundException('Canastilla no encontrada.');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rot:${actual.productionOrderId}:${actual.productId}`}))`;
      const c = await tx.rotuladoCanastilla.findUniqueOrThrow({
        where: { id: canastillaId },
        select: canastillaSelect,
      });
      if (c.cerradaAt) throw new BadRequestException(`La canastilla N.º ${c.numero} ya está cerrada.`);
      const dto = canastillaDto(c);
      if (!dto.unds) throw new BadRequestException('La canastilla está vacía.');
      const ultimaPieza = await tx.rotuladoEtiqueta.findFirst({
        where: { canastillaId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      validarDuenoCanastilla(c, estacionDe(estacion), ultimaPieza?.createdAt ?? null);
      const tara = dto.taraPiezas ?? 0;
      if (taraKg !== undefined && Math.abs(taraKg - tara) > 0.001) {
        throw new BadRequestException(
          `La tara de la canastilla N.º ${c.numero} es ${tara.toFixed(2)} kg (la de sus piezas).`,
        );
      }
      const cerrada = await tx.rotuladoCanastilla.update({
        where: { id: canastillaId },
        data: {
          unds: dto.unds,
          netoKg: dto.netoKg,
          taraKg: tara,
          brutoKg: Number((dto.netoKg + tara).toFixed(2)),
          cerradaAt: new Date(),
          cerradaById: ctx.userId,
          // La etiqueta de la canastilla se imprime al cerrarla.
          diseno: DISENO_ETIQUETA,
        },
        select: canastillaSelect,
      });
      return canastillaDto(cerrada);
    });
  }

  /** Reimpresión: busca la etiqueta (pieza o canastilla) por su código de barras de 8 dígitos. */
  async buscarEtiqueta(ctx: AuthContext, codigoBarras: string) {
    const valor = normalizarCodigoBarras(codigoBarras);
    const tipo = await tipoCodigoBarras(this.prisma, ctx.plantId, valor);
    if (tipo === 'acondicionamiento' || tipo === 'acondCanastilla') {
      throw new BadRequestException('Ese código es de una etiqueta de Acondicionamiento.');
    }
    const wherePieza: Prisma.RotuladoEtiquetaWhereInput | null =
      tipo === 'canastilla' ? null : { codigo: valor };
    const whereCanastilla: Prisma.RotuladoCanastillaWhereInput | null =
      tipo === 'canastilla' ? { codigo: valor } : null;
    const ordenSelect = {
      select: { opNumber: true, clienteId: true, cliente: { select: { concepto: true, nit: true } } },
    } as const;

    if (whereCanastilla) {
      const c = await this.prisma.rotuladoCanastilla.findFirst({
        where: { ...whereCanastilla, plantId: ctx.plantId },
        select: { ...canastillaSelect, productionOrder: ordenSelect },
      });
      if (!c) throw new NotFoundException('No se encontró la canastilla.');
      const dto = canastillaDto(c);
      if (!dto.cerrada || !dto.datos) {
        throw new BadRequestException(`La canastilla N.º ${dto.numero} aún no está cerrada.`);
      }
      const product = await this.prisma.product.findUniqueOrThrow({
        where: { id: c.productId },
        select: { id: true, codigo: true, nombre: true },
      });
      // En RETOMA la etiqueta sale como de Agropecuaria (su tienda y su vista del producto).
      const vistas = await vistaEtiquetas(this.prisma, c.productionOrder.clienteId, [product.id], dto.retoma);
      const vista = vistas.producto(product, dto.retoma);
      const tienda = vistas.tienda({ codigo: dto.tiendaCodigo, nombre: dto.tiendaNombre }, dto.retoma);
      return {
        tipo: 'canastilla' as const,
        codigo: dto.codigo,
        opNumber: c.productionOrder.opNumber,
        cliente: c.productionOrder.cliente.concepto,
        clienteNit: c.productionOrder.cliente.nit,
        productoCodigo: vista.codigo,
        productoNombre: vista.nombre,
        canastillaNumero: dto.numero,
        tiendaCodigo: tienda.codigo,
        tiendaNombre: tienda.nombre,
        retoma: dto.retoma,
        piezas: dto.unds,
        brutoKg: dto.brutoKg ?? 0,
        taraKg: dto.taraKg ?? 0,
        netoKg: dto.netoKg,
        diseno: dto.diseno,
        ...dto.datos,
      };
    }

    const e = await this.prisma.rotuladoEtiqueta.findFirst({
      where: { ...wherePieza, plantId: ctx.plantId, deletedAt: null },
      select: {
        ...etiquetaSelect,
        productionOrder: ordenSelect,
        product: { select: { id: true, codigo: true, nombre: true } },
      },
    });
    if (!e) throw new NotFoundException('No se encontró la etiqueta (o fue borrada).');
    const d = etiquetaDto(e);
    const vistas = await vistaEtiquetas(this.prisma, e.productionOrder.clienteId, [e.product.id], d.retoma);
    const vista = vistas.producto(e.product, d.retoma);
    const tienda = vistas.tienda(e.tienda, d.retoma);
    return {
      tipo: 'pieza' as const,
      codigo: d.codigo,
      opNumber: e.productionOrder.opNumber,
      cliente: e.productionOrder.cliente.concepto,
      clienteNit: e.productionOrder.cliente.nit,
      productoCodigo: vista.codigo,
      productoNombre: vista.nombre,
      canastillaNumero: d.canastillaNumero,
      tiendaCodigo: tienda.codigo,
      tiendaNombre: tienda.nombre,
      retoma: d.retoma,
      piezas: d.pieza,
      brutoKg: d.brutoKg,
      taraKg: d.taraKg,
      netoKg: d.netoKg,
      empaque: d.empaque,
      conservacion: d.conservacion,
      temperatura: d.temperatura,
      fechaSacrificio: d.fechaSacrificio,
      fechaEmpaque: d.fechaEmpaque,
      fechaVencimiento: d.fechaVencimiento,
      ref: d.ref,
      diseno: d.diseno,
    };
  }

  /** Reporte de Rotulado: todas las etiquetas vigentes de la orden con sus datos completos. */
  async reporteRotulado(ctx: AuthContext, productionOrderId: string) {
    const orden = await this.prisma.productionOrder.findFirst({
      where: { id: productionOrderId, plantId: ctx.plantId },
      select: { clienteId: true },
    });
    const rows = await this.prisma.rotuladoEtiqueta.findMany({
      where: { plantId: ctx.plantId, productionOrderId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        ...etiquetaSelect,
        procesadoPara: true,
        impresa: true,
        estacion: true,
        product: { select: { id: true, codigo: true, nombre: true } },
        bodega: { select: { code: true, nombre: true } },
        createdBy: { select: { fullName: true } },
        traslado: { select: { transferOrder: { select: { otNumber: true } } } },
        canastilla: {
          select: {
            numero: true,
            cerradaAt: true,
            traslado: { select: { transferOrder: { select: { otNumber: true } } } },
          },
        },
      },
    });
    const vistas = await vistaEtiquetas(this.prisma, orden?.clienteId, rows.map((e) => e.product.id), rows.some((e) => e.retoma));
    return rows.map((e) => ({
      ...etiquetaDto(e),
      tiendaCodigo: vistas.tienda(e.tienda, e.retoma).codigo,
      tiendaNombre: vistas.tienda(e.tienda, e.retoma).nombre,
      productoCodigo: vistas.producto(e.product, e.retoma).codigo,
      productoNombre: vistas.producto(e.product, e.retoma).nombre,
      bodega: e.bodega ? `${e.bodega.code} - ${e.bodega.nombre}` : null,
      procesadoPara: e.procesadoPara,
      impresa: e.impresa,
      estacion: e.estacion,
      usuario: e.createdBy.fullName,
      // Orden de traslado en la que está (sola o dentro de su canastilla): "en proceso".
      trasladoOt:
        e.traslado?.transferOrder.otNumber ?? e.canastilla?.traslado?.transferOrder.otNumber ?? null,
    }));
  }

  async listarEtiquetas(ctx: AuthContext, productionOrderId: string, query: QueryEtiquetasDto) {
    const rows = await this.prisma.rotuladoEtiqueta.findMany({
      where: {
        plantId: ctx.plantId,
        productionOrderId,
        productId: query.productId,
        deletedAt: null,
      },
      // Por hora de impresión: con varias estaciones la pieza ya no sigue un solo orden.
      orderBy: { createdAt: 'desc' },
      select: etiquetaSelect,
    });
    return rows.map(etiquetaDto);
  }

  /**
   * Anula la etiqueta (queda en la base con quién y cuándo la borró); la pieza vuelve a quedar
   * pendiente. Si su canastilla ya estaba cerrada, se reabre (hay que confirmarlo con `reabrir`).
   */
  async borrarEtiqueta(ctx: AuthContext, etiquetaId: string, reabrir = false) {
    const etiqueta = await this.prisma.rotuladoEtiqueta.findFirst({
      where: { id: etiquetaId, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        productionOrderId: true,
        productId: true,
        canastilla: { select: { id: true, numero: true, cerradaAt: true, estacion: true } },
      },
    });
    if (!etiqueta) throw new NotFoundException('Etiqueta no encontrada.');
    const cerrada = etiqueta.canastilla?.cerradaAt ? etiqueta.canastilla : null;
    if (cerrada && !reabrir) {
      throw new ConflictException(
        `La pieza está en la canastilla N.º ${cerrada.numero}, que ya se cerró. Confirma para borrarla y reabrir la canastilla.`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`rot:${etiqueta.productionOrderId}:${etiqueta.productId}`}))`;
      if (cerrada) {
        // Cada estación tiene una sola canastilla abierta por producto; la reabierta vuelve a su dueña.
        const abierta = await tx.rotuladoCanastilla.findFirst({
          where: {
            productionOrderId: etiqueta.productionOrderId,
            productId: etiqueta.productId,
            cerradaAt: null,
            estacion: cerrada.estacion,
          },
          select: { id: true, numero: true, _count: { select: { etiquetas: { where: { deletedAt: null } } } } },
        });
        if (abierta && abierta._count.etiquetas > 0) {
          throw new BadRequestException(
            `La canastilla N.º ${abierta.numero} está abierta. Ciérrala antes de reabrir la N.º ${cerrada.numero}.`,
          );
        }
        if (abierta) await tx.rotuladoCanastilla.delete({ where: { id: abierta.id } });
        await tx.rotuladoCanastilla.update({
          where: { id: cerrada.id },
          data: {
            cerradaAt: null,
            cerradaById: null,
            unds: null,
            netoKg: null,
            taraKg: null,
            brutoKg: null,
          },
        });
      }
      await tx.rotuladoEtiqueta.update({
        where: { id: etiquetaId },
        data: { deletedAt: new Date(), deletedById: ctx.userId },
      });
    });
    return { ok: true };
  }

  // ---- Preparar orden: distribución de canales por tienda ----

  private async ordenPreparacion(ctx: AuthContext, id: string) {
    const op = await this.prisma.productionOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        clienteId: true,
        dispatchOrder: {
          select: {
            items: { select: { canalPieza: { select: { pieza: true, eventoId: true } } } },
            canalesRecibidas: { select: { id: true, identificacion: true, productoExterno: true } },
          },
        },
      },
    });
    if (!op) throw new NotFoundException('Orden de producción no encontrada.');
    // Media izq + der del mismo animal cuentan como una canal (también las recibidas de despachos externos).
    const totalCanales = agruparCanales([
      ...op.dispatchOrder.items.map((i) => ({ ...i.canalPieza, kg: 0 })),
      ...op.dispatchOrder.canalesRecibidas.map((r) => ({ ...piezaRecibida(r), kg: 0 })),
    ]).total;
    return { id: op.id, clienteId: op.clienteId, totalCanales };
  }

  /** Total de canales (piezas despachadas en su OD) y lo ya repartido por tienda. */
  async preparacion(ctx: AuthContext, id: string) {
    const op = await this.ordenPreparacion(ctx, id);
    const filas = await this.prisma.productionOrderTienda.findMany({
      where: { productionOrderId: op.id },
      select: {
        id: true,
        cantidad: true,
        tienda: { select: { id: true, codigo: true, nombre: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const asignadas = filas.reduce((a, f) => a + f.cantidad, 0);
    const totalCanales = op.totalCanales;
    return {
      totalCanales,
      asignadas,
      disponibles: Math.max(totalCanales - asignadas, 0),
      tiendas: filas.map((f) => ({
        id: f.id,
        tiendaId: f.tienda.id,
        codigo: f.tienda.codigo,
        nombre: f.tienda.nombre,
        cantidad: f.cantidad,
      })),
    };
  }

  /** Asigna (o reemplaza) la cantidad de canales de una tienda sin pasarse del total. */
  async asignarTienda(ctx: AuthContext, id: string, dto: AsignarTiendaDto) {
    const op = await this.ordenPreparacion(ctx, id);
    const tienda = await this.prisma.clienteTienda.findFirst({
      where: { id: dto.tiendaId, clienteId: op.clienteId, active: true },
      select: { id: true },
    });
    if (!tienda) throw new BadRequestException('La tienda no pertenece al cliente de la orden.');

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`prep:${op.id}`}))`;
      const agg = await tx.productionOrderTienda.aggregate({
        _sum: { cantidad: true },
        where: { productionOrderId: op.id, tiendaId: { not: dto.tiendaId } },
      });
      const otras = agg._sum.cantidad ?? 0;
      const total = op.totalCanales;
      if (otras + dto.cantidad > total) {
        throw new BadRequestException(
          `Solo quedan ${Math.max(total - otras, 0)} canales por repartir (total ${total}).`,
        );
      }
      await tx.productionOrderTienda.upsert({
        where: { productionOrderId_tiendaId: { productionOrderId: op.id, tiendaId: dto.tiendaId } },
        create: {
          productionOrderId: op.id,
          tiendaId: dto.tiendaId,
          cantidad: dto.cantidad,
          createdById: ctx.userId,
        },
        update: { cantidad: dto.cantidad },
      });
    });
    return this.preparacion(ctx, id);
  }

  async quitarTienda(ctx: AuthContext, filaId: string) {
    const fila = await this.prisma.productionOrderTienda.findFirst({
      where: { id: filaId, productionOrder: { plantId: ctx.plantId } },
      select: { id: true, productionOrderId: true },
    });
    if (!fila) throw new NotFoundException('Distribución no encontrada.');
    await this.prisma.productionOrderTienda.delete({ where: { id: fila.id } });
    return this.preparacion(ctx, fila.productionOrderId);
  }

  async findAll(ctx: AuthContext, query: QueryProductionOrderDto) {
    const where: Prisma.ProductionOrderWhereInput = {
      plantId: ctx.plantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.fecha ? { processDate: new Date(query.fecha) } : {}),
    };
    const [total, data] = await this.prisma.$transaction([
      this.prisma.productionOrder.count({ where }),
      this.prisma.productionOrder.findMany({
        where,
        orderBy: { opNumber: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include,
      }),
    ]);
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total,
        totalPages: Math.ceil(total / query.pageSize),
      },
    };
  }

  /**
   * Cierre explícito de la orden de producción: deja de aceptar etiquetas y sale de
   * Rotulado. Exige al menos una etiqueta y ninguna canastilla abierta con piezas.
   */
  async cerrar(ctx: AuthContext, id: string, pin: string) {
    const order = await this.prisma.productionOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: { id: true, opNumber: true, status: true },
    });
    if (!order) throw new NotFoundException('Orden de producción no encontrada.');
    if (order.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException(`La orden ${formatOP(order.opNumber)} ya está cerrada.`);
    }
    const supervisorId = await verificarPinSupervisor(this.prisma, ctx.plantId, pin);
    const [etiquetas, abiertas] = await Promise.all([
      this.prisma.rotuladoEtiqueta.count({ where: { productionOrderId: id, deletedAt: null } }),
      this.prisma.rotuladoCanastilla.findMany({
        where: {
          productionOrderId: id,
          cerradaAt: null,
          etiquetas: { some: { deletedAt: null } },
        },
        select: { numero: true, productId: true },
        take: 3,
      }),
    ]);
    if (!etiquetas) throw new BadRequestException('La orden no tiene etiquetas; no hay nada que cerrar.');
    // Piezas sueltas (sin canastilla) tampoco dejan cerrar: no cuentan en inventario ni se despachan.
    const sueltas = await this.prisma.rotuladoEtiqueta.count({ where: { productionOrderId: id, deletedAt: null, canastillaId: null, despacho: null, traslado: null } });
    if (sueltas) {
      throw new BadRequestException(
        `Hay ${sueltas} ${sueltas === 1 ? 'pieza etiquetada sin canastilla' : 'piezas etiquetadas sin canastilla'}: encájalas en una canastilla y ciérrala, o elimínalas, antes de cerrar la orden.`,
      );
    }
    if (abiertas.length) {
      const productos = await this.prisma.product.findMany({
        where: { id: { in: abiertas.map((c) => c.productId) } },
        select: { id: true, codigo: true },
      });
      const codigoDe = new Map(productos.map((p) => [p.id, p.codigo]));
      const lista = abiertas
        .map((c) => `N.º ${c.numero} (${codigoDe.get(c.productId) ?? '?'})`)
        .join(', ');
      throw new BadRequestException(
        `Hay canastillas abiertas con piezas: ${lista}${abiertas.length === 3 ? ' y más' : ''}. Ciérralas antes de cerrar la orden.`,
      );
    }
    await this.prisma.productionOrder.update({
      where: { id },
      data: { status: DispatchOrderStatus.facturado, cerradaAt: new Date(), cerradaById: supervisorId },
    });
    return { ok: true };
  }

  /** Deja constancia de una reimpresión (pieza o canastilla, de desposte o de acondicionamiento) por su código de barras. */
  async registrarReimpresion(ctx: AuthContext, dto: RegistrarReimpresionDto) {
    const codigo = dto.codigo.trim();
    const etiqueta = await this.prisma.rotuladoEtiqueta.findFirst({
      where: { codigo, plantId: ctx.plantId },
      select: { id: true, productionOrderId: true },
    });
    const canastilla = etiqueta
      ? null
      : await this.prisma.rotuladoCanastilla.findFirst({
          where: { codigo, plantId: ctx.plantId },
          select: { id: true, productionOrderId: true },
        });
    const productionOrderId = etiqueta?.productionOrderId ?? canastilla?.productionOrderId;
    if (!productionOrderId) {
      // Acondicionamiento: misma constancia en su propia tabla (Consultar etiqueta 2.0 la muestra).
      const etiquetaAcond = await this.prisma.acondicionamientoEtiqueta.findFirst({
        where: { codigo, plantId: ctx.plantId },
        select: { id: true, conditioningOrderId: true },
      });
      const canastillaAcond = etiquetaAcond
        ? null
        : await this.prisma.acondicionamientoCanastilla.findFirst({
            where: { codigo, plantId: ctx.plantId },
            select: { id: true, conditioningOrderId: true },
          });
      const conditioningOrderId = etiquetaAcond?.conditioningOrderId ?? canastillaAcond?.conditioningOrderId;
      if (!conditioningOrderId) throw new NotFoundException('No se encontró la etiqueta reimpresa.');
      await this.prisma.acondicionamientoReimpresion.create({
        data: {
          plantId: ctx.plantId,
          conditioningOrderId,
          tipo: etiquetaAcond ? 'pieza' : 'canastilla',
          codigo,
          etiquetaId: etiquetaAcond?.id ?? null,
          canastillaId: canastillaAcond?.id ?? null,
          estacion: dto.estacion ?? null,
          userId: ctx.userId,
        },
      });
      return { ok: true };
    }
    await this.prisma.rotuladoReimpresion.create({
      data: {
        plantId: ctx.plantId,
        productionOrderId,
        tipo: etiqueta ? 'pieza' : 'canastilla',
        codigo,
        etiquetaId: etiqueta?.id ?? null,
        canastillaId: canastilla?.id ?? null,
        estacion: dto.estacion ?? null,
        userId: ctx.userId,
      },
    });
    return { ok: true };
  }

  async findOne(ctx: AuthContext, id: string) {
    const order = await this.prisma.productionOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      include,
    });
    if (!order) throw new NotFoundException('Orden de producción no encontrada.');
    return order;
  }
}

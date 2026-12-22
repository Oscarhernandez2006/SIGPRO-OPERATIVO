import { fechasEmpaque } from '../../common/fecha-empaque';
import { DISENO_ETIQUETA } from '../../common/etiqueta-diseno';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizarCodigoBarras, siguienteCodigoOrden } from '../../common/codigo-barras';
import { abiertaDeEstacion, estacionDe, validarDuenoCanastilla } from '../../common/canastilla-estacion';
import { vistaGlobal, vistaProductosCliente } from '../../common/producto-cliente';
import { vistaEtiquetas, type VistaEtiquetas } from '../../common/etiqueta-vista';

const VISTA_GLOBAL: VistaEtiquetas = { producto: (p) => vistaGlobal(p), tienda: (t) => ({ codigo: t.codigo, nombre: t.nombre }) };
import { bodegaRetoma } from '../../common/bodega-retoma';
import type { AuthContext } from '../../common/auth/auth-context';
import {
  CreateConditioningOrderDto,
  CrearEtiquetaAcondDto,
  QueryConditioningOrderDto,
} from './conditioning-order.dto';

const include = {
  cliente: { select: { id: true, nit: true, concepto: true } },
  transferOrder: { select: { id: true, otNumber: true } },
} as const;

@Injectable()
export class ConditioningOrderService {
  constructor(private readonly prisma: PrismaService) {}

  /** Próximo número de O.C. (solo previsualización; el definitivo se asigna al guardar). */
  async nextNumber(ctx: AuthContext) {
    const agg = await this.prisma.conditioningOrder.aggregate({
      _max: { ocNumber: true },
      where: { plantId: ctx.plantId },
    });
    return { next: (agg._max.ocNumber ?? 0) + 1 };
  }

  async create(ctx: AuthContext, dto: CreateConditioningOrderDto) {
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: dto.clienteId, active: true },
      select: { id: true },
    });
    if (!cliente) throw new BadRequestException('El cliente no existe o está inactivo.');

    const ot = await this.prisma.transferOrder.findFirst({
      where: { id: dto.transferOrderId, plantId: ctx.plantId, deletedAt: null },
      select: { clienteId: true, status: true },
    });
    if (!ot) throw new BadRequestException('La orden de traslado no existe.');
    if (ot.clienteId !== dto.clienteId) {
      throw new BadRequestException('La orden de traslado no pertenece a ese cliente.');
    }
    // Una OT cerrada queda finalizada (facturado).
    if (ot.status !== DispatchOrderStatus.facturado) {
      throw new BadRequestException('La orden de traslado aún no está cerrada.');
    }

    return this.prisma.$transaction(async (tx) => {
      // Serializa la numeración por planta.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:oc`}))`;
      const agg = await tx.conditioningOrder.aggregate({
        _max: { ocNumber: true },
        where: { plantId: ctx.plantId },
      });
      return tx.conditioningOrder.create({
        data: {
          plantId: ctx.plantId,
          ocNumber: (agg._max.ocNumber ?? 0) + 1,
          registrationDate: new Date(dto.registrationDate),
          processDate: new Date(dto.processDate),
          clienteId: dto.clienteId,
          transferOrderId: dto.transferOrderId,
          proceso: dto.proceso,
          status: dto.status ?? DispatchOrderStatus.activo,
          createdById: ctx.userId,
        },
        include,
      });
    });
  }

  async findAll(ctx: AuthContext, query: QueryConditioningOrderDto) {
    const where: Prisma.ConditioningOrderWhereInput = {
      plantId: ctx.plantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.paraRotulado ? { transferOrder: { status: DispatchOrderStatus.facturado } } : {}),
    };
    const [total, data] = await this.prisma.$transaction([
      this.prisma.conditioningOrder.count({ where }),
      this.prisma.conditioningOrder.findMany({
        where,
        orderBy: { ocNumber: 'desc' },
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

  // ---- Rotulado Acondicionamiento ----

  private async orden(ctx: AuthContext, id: string) {
    const oc = await this.prisma.conditioningOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        ocNumber: true,
        clienteId: true,
        proceso: true,
        status: true,
        registrationDate: true,
        fechaSacrificio: true,
        transferOrderId: true,
        transferOrder: { select: { otNumber: true } },
      },
    });
    if (!oc) throw new NotFoundException('Orden de acondicionamiento no encontrada.');
    return oc;
  }

  /** Lo trasladado en la OT de la orden (materia prima del acondicionamiento), con su origen. */
  private async origen(transferOrderId: string, clienteId?: string | null) {
    const items = await this.prisma.transferOrderItem.findMany({
      where: { transferOrderId },
      orderBy: { createdAt: 'asc' },
      select: {
        codigo: true,
        unds: true,
        netoKg: true,
        productId: true,
        product: { select: { id: true, codigo: true, nombre: true } },
        etiqueta: {
          select: { fechaSacrificio: true, productionOrder: { select: { opNumber: true } } },
        },
        canastilla: {
          select: {
            numero: true,
            productionOrder: { select: { opNumber: true } },
            etiquetas: {
              where: { deletedAt: null },
              orderBy: { fechaSacrificio: 'asc' },
              take: 1,
              select: { fechaSacrificio: true },
            },
          },
        },
        // Re-acondicionamiento: la M.P. viene de una OC anterior; conserva su fecha de sacrificio.
        acondEtiqueta: { select: { fechaSacrificio: true, conditioningOrder: { select: { ocNumber: true } } } },
        acondCanastilla: {
          select: {
            numero: true,
            conditioningOrder: { select: { ocNumber: true } },
            etiquetas: { where: { deletedAt: null }, orderBy: { fechaSacrificio: 'asc' }, take: 1, select: { fechaSacrificio: true } },
          },
        },
        // Producto recibido en posta (cargado de FrigoAPP): trae su propia fecha de sacrificio.
        postaItem: { select: { fechaSacrificio: true } },
      },
    });
    const ver = await vistaProductosCliente(this.prisma, clienteId, items.map((i) => i.productId));
    return items.map((i) => ({
      codigo: i.codigo,
      tipo: i.canastilla || i.acondCanastilla ? ('canastilla' as const) : ('pieza' as const),
      productId: i.productId,
      productoCodigo: ver(i.product).codigo,
      productoNombre: ver(i.product).nombre,
      unds: i.unds,
      netoKg: Number(i.netoKg),
      opNumber: i.etiqueta?.productionOrder.opNumber ?? i.canastilla?.productionOrder.opNumber ?? null,
      ocOrigen: i.acondEtiqueta?.conditioningOrder.ocNumber ?? i.acondCanastilla?.conditioningOrder.ocNumber ?? null,
      sacrificio:
        i.etiqueta?.fechaSacrificio ??
        i.canastilla?.etiquetas[0]?.fechaSacrificio ??
        i.acondEtiqueta?.fechaSacrificio ??
        i.acondCanastilla?.etiquetas[0]?.fechaSacrificio ??
        i.postaItem?.fechaSacrificio ??
        null,
    }));
  }

  /** Reporte: lo recibido por traslado, lo producido (etiquetado) y la merma. */
  async resumen(ctx: AuthContext, id: string) {
    const oc = await this.orden(ctx, id);
    const [origen, producidos] = await Promise.all([
      this.origen(oc.transferOrderId, oc.clienteId),
      this.prisma.acondicionamientoEtiqueta.groupBy({
        by: ['productId'],
        where: { conditioningOrderId: oc.id, deletedAt: null },
        _count: { _all: true },
        _sum: { netoKg: true },
      }),
    ]);
    const recibido = new Map<
      string,
      { productId: string; productoCodigo: string; productoNombre: string; empaques: number; unds: number; netoKg: number }
    >();
    for (const i of origen) {
      const g = recibido.get(i.productId) ?? {
        productId: i.productId,
        productoCodigo: i.productoCodigo,
        productoNombre: i.productoNombre,
        empaques: 0,
        unds: 0,
        netoKg: 0,
      };
      g.empaques += 1;
      g.unds += i.unds;
      g.netoKg += i.netoKg;
      recibido.set(i.productId, g);
    }
    const productos = producidos.length
      ? await this.prisma.product.findMany({
          where: { id: { in: producidos.map((p) => p.productId) } },
          select: { id: true, codigo: true, nombre: true },
        })
      : [];
    const ver = await vistaProductosCliente(this.prisma, oc.clienteId, productos.map((p) => p.id));
    const recibidoKg = round(origen.reduce((s, i) => s + i.netoKg, 0));
    const procesadoKg = round(producidos.reduce((s, p) => s + Number(p._sum.netoKg ?? 0), 0));
    const mermaKg = round(recibidoKg - procesadoKg);
    const fechas = origen.map((i) => i.sacrificio).filter((d): d is Date => !!d);
    // Fijada a mano en SIGPRO Web manda; si no, la más antigua de las postas que entraron.
    const sacrificio = oc.fechaSacrificio
      ? oc.fechaSacrificio.toISOString().slice(0, 10)
      : fechas.length
        ? new Date(Math.min(...fechas.map((d) => d.getTime()))).toISOString().slice(0, 10)
        : null;
    return {
      ocNumber: oc.ocNumber,
      otNumber: oc.transferOrder.otNumber,
      proceso: oc.proceso,
      activa: oc.status === DispatchOrderStatus.activo,
      sacrificio,
      recibido: [...recibido.values()]
        .map((g) => ({ ...g, netoKg: round(g.netoKg) }))
        .sort((a, b) => a.productoCodigo.localeCompare(b.productoCodigo, 'es', { numeric: true })),
      productos: producidos
        .map((p) => {
          const prod = productos.find((x) => x.id === p.productId);
          const vista = prod ? ver(prod) : null;
          return {
            productoCodigo: vista?.codigo ?? '',
            productoNombre: vista?.nombre ?? '',
            unds: p._count._all,
            netoKg: round(Number(p._sum.netoKg ?? 0)),
          };
        })
        .sort((a, b) => a.productoCodigo.localeCompare(b.productoCodigo, 'es', { numeric: true })),
      recibidoKg,
      procesadoKg,
      mermaKg,
      mermaPct: recibidoKg > 0 ? round((mermaKg / recibidoKg) * 100) : 0,
    };
  }

  async etiquetas(ctx: AuthContext, id: string, productId?: string) {
    const oc = await this.orden(ctx, id);
    const rows = await this.prisma.acondicionamientoEtiqueta.findMany({
      where: { conditioningOrderId: id, deletedAt: null, ...(productId ? { productId } : {}) },
      orderBy: { createdAt: 'desc' },
      select: etiquetaSelect,
    });
    const vistas = await vistaEtiquetas(this.prisma, oc.clienteId, rows.map((r) => r.product.id), rows.some((r) => r.retoma));
    return rows.map((r) => etiquetaDto(r, vistas));
  }

  /** Reserva un código único para una etiqueta genérica, sin registrar inventario. */
  async codigoCanastillaTirilla(ctx: AuthContext, id: string, estacion?: string) {
    const oc = await this.orden(ctx, id);
    if (oc.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de acondicionamiento no está activa.');
    }
    const codigo = await this.prisma.$transaction((tx) =>
      siguienteCodigoOrden(tx, ctx.plantId, 'OC', oc.id, oc.ocNumber, estacion, 'C'),
    );
    return { codigo };
  }

  /** Etiqueta el producto nuevo: el servidor asigna la pieza y el código de barras. */
  async crearEtiqueta(ctx: AuthContext, id: string, dto: CrearEtiquetaAcondDto) {
    const oc = await this.orden(ctx, id);
    if (oc.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de acondicionamiento no está activa.');
    }
    const [cp, tienda, bodega, product, resumen] = await Promise.all([
      this.prisma.clienteProducto.findFirst({
        where: { clienteId: oc.clienteId, productId: dto.productId, product: { plantId: ctx.plantId } },
        select: { productId: true, undsPorCaja: true },
      }),
      this.prisma.clienteTienda.findFirst({
        where: { id: dto.tiendaId, clienteId: oc.clienteId, active: true },
        select: { id: true },
      }),
      dto.bodegaId && !dto.retoma
        ? this.prisma.bodega.findFirst({
            where: { id: dto.bodegaId, clienteId: oc.clienteId },
            select: { id: true },
          })
        : Promise.resolve(null),
      this.prisma.product.findUnique({ where: { id: dto.productId }, select: { codigo: true } }),
      this.resumen(ctx, id),
    ]);
    if (!cp || !product) throw new BadRequestException('El producto no está en la conservación del cliente.');
    if (!tienda) throw new BadRequestException('Escoge una tienda del cliente de la orden.');
    if (dto.bodegaId && !dto.retoma && !bodega) throw new BadRequestException('La bodega no pertenece al cliente de la orden.');
    // RETOMA: todo va a la bodega de retoma de Agropecuaria (17); la etiqueta sigue siendo de la OC.
    const retoma = dto.retoma ? await bodegaRetoma(this.prisma) : null;
    if (!resumen.recibido.length || !resumen.sacrificio) {
      throw new BadRequestException(
        `La orden de traslado ${formatOT(resumen.otNumber)} no tiene productos trasladados.`,
      );
    }

    try {
      const creada = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acond:${oc.id}:${dto.productId}`}))`;
        // Las borradas también cuentan: su código no se reutiliza.
        const agg = await tx.acondicionamientoEtiqueta.aggregate({
          _max: { pieza: true },
          where: { conditioningOrderId: oc.id, productId: dto.productId },
        });
        const pieza = (agg._max.pieza ?? 0) + 1;
        if (pieza > 9999) throw new BadRequestException('Se agotó el consecutivo de etiquetas para este producto.');
        // Igual que desposte: toda etiqueta va en la canastilla abierta del producto. Al vacío
        // se cierra a mano; a granel la pantalla la cierra enseguida (una caja = una pieza).
        const canastillaId = await this.canastillaParaPaquete(
          tx,
          ctx,
          oc.id,
          oc.ocNumber,
          dto,
          dto.empaque === 'AL VACIO' ? capacidadCanastilla(cp.undsPorCaja) : 1,
        );
        return tx.acondicionamientoEtiqueta.create({
          data: {
            plantId: ctx.plantId,
            conditioningOrderId: oc.id,
            productId: dto.productId,
            tiendaId: dto.tiendaId,
            bodegaId: retoma ? retoma.id : (dto.bodegaId ?? null),
            retoma: !!retoma,
            canastillaId,
            pieza,
            // Código por orden: OC{oc}{estación}{pesada}; los paquetes corren por estación en toda la OC (0001-4999).
            codigo: await siguienteCodigoOrden(tx, ctx.plantId, 'OC', oc.id, oc.ocNumber, dto.estacion, 'P'),
            taraKg: dto.taraKg,
            brutoKg: dto.brutoKg,
            netoKg: dto.netoKg,
            empaque: dto.empaque,
            conservacion: dto.conservacion,
            temperatura: dto.temperatura,
            fechaSacrificio: new Date(resumen.sacrificio!),
            ...fechasEmpaque(oc.registrationDate, dto),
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
      return etiquetaDto(creada, await vistaEtiquetas(this.prisma, oc.clienteId, [creada.product.id], creada.retoma));
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('La etiqueta ya está registrada; intenta de nuevo.');
      }
      throw err;
    }
  }

  /** Canastilla abierta de la estación para el producto donde va el paquete (la crea si no hay). */
  private async canastillaParaPaquete(
    tx: Prisma.TransactionClient,
    ctx: AuthContext,
    conditioningOrderId: string,
    ocNumber: number,
    dto: CrearEtiquetaAcondDto,
    capacidad: number,
  ) {
    const duena = estacionDe(dto.estacion);
    const propia = abiertaDeEstacion(duena);
    const abierta = await tx.acondicionamientoCanastilla.findFirst({
      where: { conditioningOrderId, productId: dto.productId, ...propia.where },
      orderBy: propia.orderBy,
      select: {
        id: true,
        numero: true,
        tiendaId: true,
        estacion: true,
        tienda: { select: { codigo: true } },
        etiquetas: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          select: { taraKg: true, empaque: true },
        },
      },
    });
    if (abierta && abierta.etiquetas.length) {
      if (abierta.tiendaId !== dto.tiendaId) {
        throw new BadRequestException(
          `La canastilla N.º ${abierta.numero} es de la tienda ${abierta.tienda.codigo}. Ciérrala antes de seguir.`,
        );
      }
      if (abierta.etiquetas[0].empaque !== dto.empaque) {
        throw new BadRequestException(
          `La canastilla N.º ${abierta.numero} es ${abierta.etiquetas[0].empaque}. Ciérrala antes de seguir.`,
        );
      }
      if (abierta.etiquetas.length >= capacidad) {
        throw new BadRequestException(
          `La canastilla N.º ${abierta.numero} está llena (${abierta.etiquetas.length}/${capacidad}). Ciérrala antes de seguir.`,
        );
      }
      const tara = Number(abierta.etiquetas[0].taraKg);
      if (Math.abs(dto.taraKg - tara) > 0.001) {
        throw new BadRequestException(
          `La tara de la canastilla N.º ${abierta.numero} es ${tara.toFixed(2)} kg; todos sus paquetes deben llevar la misma tara.`,
        );
      }
      // Una sin dueño (anterior al cambio) queda de esta estación.
      if (abierta.estacion !== duena) {
        await tx.acondicionamientoCanastilla.update({ where: { id: abierta.id }, data: { estacion: duena } });
      }
      return abierta.id;
    }
    if (abierta) {
      // Abierta pero vacía (se borraron sus paquetes): pasa a la tienda actual.
      if (abierta.tiendaId !== dto.tiendaId || abierta.estacion !== duena) {
        await tx.acondicionamientoCanastilla.update({
          where: { id: abierta.id },
          data: { tiendaId: dto.tiendaId, estacion: duena },
        });
      }
      return abierta.id;
    }
    const agg = await tx.acondicionamientoCanastilla.aggregate({
      _max: { numero: true },
      where: { conditioningOrderId, productId: dto.productId },
    });
    const nueva = await tx.acondicionamientoCanastilla.create({
      data: {
        plantId: ctx.plantId,
        conditioningOrderId,
        productId: dto.productId,
        tiendaId: dto.tiendaId,
        numero: (agg._max.numero ?? 0) + 1,
        codigo: await siguienteCodigoOrden(tx, ctx.plantId, 'OC', conditioningOrderId, ocNumber, duena, 'C'),
        estacion: duena,
        createdById: ctx.userId,
      },
      select: { id: true },
    });
    return nueva.id;
  }

  /** Canastilla abierta de la estación para el producto (al vacío), su capacidad y las cerradas. */
  async estado(ctx: AuthContext, id: string, productId: string, estacion?: string) {
    const oc = await this.orden(ctx, id);
    const duena = estacionDe(estacion);
    const propia = abiertaDeEstacion(duena);
    const [cp, abierta, cerradas] = await Promise.all([
      this.prisma.clienteProducto.findFirst({
        where: { clienteId: oc.clienteId, productId },
        select: { undsPorCaja: true },
      }),
      this.prisma.acondicionamientoCanastilla.findFirst({
        where: { conditioningOrderId: oc.id, productId, ...propia.where },
        orderBy: propia.orderBy,
        select: canastillaSelect,
      }),
      this.prisma.acondicionamientoCanastilla.findMany({
        where: { conditioningOrderId: oc.id, productId, cerradaAt: { not: null } },
        orderBy: { cerradaAt: 'desc' },
        select: canastillaSelect,
      }),
    ]);
    const canastillas = cerradas.map(canastillaDto);
    return {
      activa: oc.status === DispatchOrderStatus.activo,
      undsPorCaja: capacidadCanastilla(cp?.undsPorCaja),
      canastilla: abierta ? canastillaDto(abierta) : null,
      ultimaCanastilla: (duena ? canastillas.find((c) => c.estacion === duena) : canastillas[0]) ?? null,
      canastillas,
    };
  }

  /**
   * Cierra la canastilla: guarda unds, neto (suma de paquetes), tara y bruto (neto + tara).
   * Solo la cierra la estación dueña.
   */
  async cerrarCanastilla(ctx: AuthContext, canastillaId: string, estacion?: string) {
    return this.prisma.$transaction(async (tx) => {
      const actual = await tx.acondicionamientoCanastilla.findFirst({
        where: { id: canastillaId, plantId: ctx.plantId },
        select: { conditioningOrderId: true, productId: true },
      });
      if (!actual) throw new NotFoundException('Canastilla no encontrada.');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acond:${actual.conditioningOrderId}:${actual.productId}`}))`;
      const c = await tx.acondicionamientoCanastilla.findUniqueOrThrow({
        where: { id: canastillaId },
        select: canastillaSelect,
      });
      if (c.cerradaAt) throw new BadRequestException(`La canastilla N.º ${c.numero} ya está cerrada.`);
      const dto = canastillaDto(c);
      if (!dto.unds) throw new BadRequestException('La canastilla está vacía.');
      const ultimaPieza = await tx.acondicionamientoEtiqueta.findFirst({
        where: { canastillaId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      validarDuenoCanastilla(c, estacionDe(estacion), ultimaPieza?.createdAt ?? null);
      const tara = dto.taraPaquetes ?? 0;
      const cerrada = await tx.acondicionamientoCanastilla.update({
        where: { id: canastillaId },
        data: {
          unds: dto.unds,
          netoKg: dto.netoKg,
          taraKg: tara,
          brutoKg: round(dto.netoKg + tara),
          cerradaAt: new Date(),
          cerradaById: ctx.userId,
          diseno: DISENO_ETIQUETA,
        },
        select: canastillaSelect,
      });
      return canastillaDto(cerrada);
    });
  }

  /**
   * Anula la etiqueta. Si su canastilla ya estaba cerrada se reabre (hay que confirmarlo con
   * `reabrir`); si la canastilla ya está en un despacho no se puede borrar.
   */
  async borrarEtiqueta(ctx: AuthContext, etiquetaId: string, reabrir = false) {
    const e = await this.prisma.acondicionamientoEtiqueta.findFirst({
      where: { id: etiquetaId, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        conditioningOrderId: true,
        productId: true,
        conditioningOrder: { select: { status: true } },
        despacho: { select: { id: true } },
        canastilla: {
          select: { id: true, numero: true, cerradaAt: true, estacion: true, despacho: { select: { id: true } } },
        },
      },
    });
    if (!e) throw new NotFoundException('Etiqueta no encontrada.');
    if (e.conditioningOrder.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de acondicionamiento ya está cerrada.');
    }
    if (e.despacho || e.canastilla?.despacho) {
      throw new BadRequestException('El paquete ya está en un despacho; no se puede borrar.');
    }
    const cerrada = e.canastilla?.cerradaAt ? e.canastilla : null;
    if (cerrada && !reabrir) {
      throw new ConflictException(
        `El paquete está en la canastilla N.º ${cerrada.numero}, que ya se cerró. Confirma para borrarlo y reabrir la canastilla.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acond:${e.conditioningOrderId}:${e.productId}`}))`;
      if (cerrada) {
        // Cada estación tiene una sola canastilla abierta por producto; la reabierta vuelve a su dueña.
        const abierta = await tx.acondicionamientoCanastilla.findFirst({
          where: {
            conditioningOrderId: e.conditioningOrderId,
            productId: e.productId,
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
        if (abierta) {
          await tx.acondicionamientoEtiqueta.updateMany({ where: { canastillaId: abierta.id }, data: { canastillaId: null } });
          await tx.acondicionamientoCanastilla.delete({ where: { id: abierta.id } });
        }
        await tx.acondicionamientoCanastilla.update({
          where: { id: cerrada.id },
          data: { cerradaAt: null, cerradaById: null, unds: null, netoKg: null, taraKg: null, brutoKg: null },
        });
      }
      await tx.acondicionamientoEtiqueta.update({
        where: { id: e.id },
        data: { deletedAt: new Date(), deletedById: ctx.userId },
      });
    });
    return { ok: true };
  }

  /** Cierra la orden: lo trasladado queda transformado en lo etiquetado. */
  async cerrar(ctx: AuthContext, id: string) {
    const oc = await this.orden(ctx, id);
    if (oc.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de acondicionamiento no está activa.');
    }
    const [hechas, abierta] = await Promise.all([
      this.prisma.acondicionamientoEtiqueta.count({
        where: { conditioningOrderId: oc.id, deletedAt: null },
      }),
      this.prisma.acondicionamientoCanastilla.findFirst({
        where: { conditioningOrderId: oc.id, cerradaAt: null, etiquetas: { some: { deletedAt: null } } },
        select: { numero: true, productId: true },
      }),
    ]);
    if (!hechas) throw new BadRequestException('La orden no tiene productos etiquetados.');
    // Paquetes sueltos (sin canastilla) tampoco dejan cerrar: no cuentan en inventario ni se despachan.
    const sueltos = await this.prisma.acondicionamientoEtiqueta.count({ where: { conditioningOrderId: oc.id, deletedAt: null, canastillaId: null, despacho: null, traslado: null } });
    if (sueltos) {
      throw new BadRequestException(
        `Hay ${sueltos} ${sueltos === 1 ? 'paquete etiquetado sin canastilla' : 'paquetes etiquetados sin canastilla'}: encájalos en una canastilla y ciérrala, o elimínalos, antes de cerrar la orden.`,
      );
    }
    if (abierta) {
      const p = await this.prisma.product.findUnique({ where: { id: abierta.productId }, select: { codigo: true } });
      throw new BadRequestException(
        `La canastilla N.º ${abierta.numero} del producto ${p?.codigo ?? ''} sigue abierta. Ciérrala antes de cerrar la orden.`,
      );
    }
    await this.prisma.conditioningOrder.update({
      where: { id: oc.id },
      data: { status: DispatchOrderStatus.facturado, cerradaAt: new Date(), cerradaById: ctx.userId },
    });
    return { ok: true };
  }

  /** Reimpresión y trazabilidad: la etiqueta (o canastilla) con la OC, su OT y los productos de origen. */
  async buscarEtiqueta(ctx: AuthContext, codigo: string) {
    const valor = normalizarCodigoBarras(codigo);
    const ordenSelect = {
      select: {
        ocNumber: true,
        clienteId: true,
        transferOrderId: true,
        transferOrder: { select: { otNumber: true } },
        cliente: { select: { concepto: true, nit: true } },
      },
    } as const;
    const [e, c] = await Promise.all([
      this.prisma.acondicionamientoEtiqueta.findFirst({
        where: { codigo: valor, plantId: ctx.plantId, deletedAt: null },
        select: { ...etiquetaSelect, conditioningOrder: ordenSelect },
      }),
      this.prisma.acondicionamientoCanastilla.findFirst({
        where: { codigo: valor, plantId: ctx.plantId },
        select: {
          id: true,
          numero: true,
          codigo: true,
          taraKg: true,
          brutoKg: true,
          netoKg: true,
          unds: true,
          cerradaAt: true,
          diseno: true,
          conditioningOrder: ordenSelect,
          etiquetas: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: etiquetaSelect },
        },
      }),
    ]);
    let base: ReturnType<typeof etiquetaDto> & { canastilla: { numero: number; unds: number } | null };
    let orden: Prisma.ConditioningOrderGetPayload<typeof ordenSelect>;
    if (e) {
      const vistas = await vistaEtiquetas(this.prisma, e.conditioningOrder.clienteId, [e.product.id], e.retoma);
      base = { ...etiquetaDto(e, vistas), canastilla: null };
      orden = e.conditioningOrder;
    } else if (c) {
      if (!c.cerradaAt) throw new BadRequestException(`La canastilla N.º ${c.numero} aún no está cerrada.`);
      if (!c.etiquetas[0]) throw new BadRequestException(`La canastilla N.º ${c.numero} no tiene paquetes.`);
      const unds = c.unds ?? 0;
      const vistas = await vistaEtiquetas(this.prisma, c.conditioningOrder.clienteId, [c.etiquetas[0].product.id], c.etiquetas[0].retoma);
      base = {
        ...etiquetaDto(c.etiquetas[0], vistas),
        id: c.id,
        codigo: c.codigo,
        pieza: unds,
        taraKg: Number(c.taraKg ?? 0),
        brutoKg: Number(c.brutoKg ?? 0),
        netoKg: Number(c.netoKg ?? 0),
        diseno: c.diseno,
        canastillaNumero: c.numero,
        canastillaCerrada: true,
        canastilla: { numero: c.numero, unds },
      };
      orden = c.conditioningOrder;
    } else {
      throw new NotFoundException('No se encontró la etiqueta (o fue borrada).');
    }
    const origen = await this.origen(orden.transferOrderId, orden.clienteId);
    return {
      ...base,
      ocNumber: orden.ocNumber,
      otNumber: orden.transferOrder.otNumber,
      cliente: orden.cliente.concepto,
      clienteNit: orden.cliente.nit,
      origen: origen.map(({ productId: _p, sacrificio, ...o }) => ({
        ...o,
        sacrificio: sacrificio ? sacrificio.toISOString().slice(0, 10) : null,
      })),
    };
  }
}

const round = (n: number) => Number(n.toFixed(2));
const formatOT = (n: number) => `OT${n}`;
const dia = (d: Date) => d.toISOString().slice(0, 10);
/** Paquetes por canastilla: las Unds x caja del producto (mínimo 1). */
const capacidadCanastilla = (undsPorCaja?: number | null) => Math.max(undsPorCaja ?? 1, 1);

const canastillaSelect = {
  id: true,
  numero: true,
  codigo: true,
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

/** Canastilla con sus totales y los datos del último paquete (para imprimir su etiqueta). */
const canastillaDto = (c: Prisma.AcondicionamientoCanastillaGetPayload<{ select: typeof canastillaSelect }>) => {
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
    netoKg: round(neto),
    // Todos los paquetes de una canastilla se pesan con la misma tara (la de la canastilla).
    taraPaquetes: ultima ? Number(ultima.taraKg) : null,
    taraKg: c.taraKg === null ? null : Number(c.taraKg),
    brutoKg: c.brutoKg === null ? null : Number(c.brutoKg),
    cerrada: c.cerradaAt !== null,
    cerradaAt: c.cerradaAt?.toISOString() ?? null,
    diseno: c.diseno,
    /** Estación dueña (null = anterior al embalaje por estación). */
    estacion: c.estacion,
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
  procesadoPara: true,
  impresa: true,
  retoma: true,
  estacion: true,
  diseno: true,
  createdAt: true,
  product: { select: { id: true, codigo: true, nombre: true } },
  tienda: { select: { id: true, codigo: true, nombre: true } },
  bodega: { select: { code: true, nombre: true } },
  createdBy: { select: { fullName: true } },
  canastilla: { select: { numero: true, cerradaAt: true } },
} as const;

const etiquetaDto = (
  e: Prisma.AcondicionamientoEtiquetaGetPayload<{ select: typeof etiquetaSelect }>,
  vistas: VistaEtiquetas = VISTA_GLOBAL,
) => ({
  id: e.id,
  pieza: e.pieza,
  codigo: e.codigo,
  productId: e.product.id,
  // En RETOMA la etiqueta sale como de Agropecuaria (su tienda y su vista del producto).
  productoCodigo: vistas.producto(e.product, e.retoma).codigo,
  productoNombre: vistas.producto(e.product, e.retoma).nombre,
  retoma: e.retoma,
  tiendaId: e.tienda.id,
  tiendaCodigo: vistas.tienda(e.tienda, e.retoma).codigo,
  tiendaNombre: vistas.tienda(e.tienda, e.retoma).nombre,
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
  procesadoPara: e.procesadoPara,
  impresa: e.impresa,
  estacion: e.estacion,
  diseno: e.diseno,
  bodega: e.bodega ? `${e.bodega.code} - ${e.bodega.nombre}` : null,
  usuario: e.createdBy.fullName,
  createdAt: e.createdAt.toISOString(),
  canastillaNumero: e.canastilla?.numero ?? null,
  canastillaCerrada: e.canastilla ? e.canastilla.cerradaAt !== null : false,
});

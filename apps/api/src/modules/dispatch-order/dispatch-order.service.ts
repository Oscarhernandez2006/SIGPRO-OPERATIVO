import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';
import { barcodeCanal, parseCanalBarcode } from '../../common/canal-barcode';
import {
  canalRecibidaDisponible,
  canalRecibidaRow,
  canalRecibidaSelect,
  parseReciboCanal,
  resolverBarcodeExterno,
} from '../canal-receipt/recibo-despacho';
import { CreateDispatchOrderDto } from './dto/create-dispatch-order.dto';
import { QueryDispatchOrderDto } from './dto/query-dispatch-order.dto';

const clienteSelect = {
  select: { id: true, nit: true, concepto: true },
} as const;

export const itemInclude = {
  canalPieza: {
    include: {
      evento: {
        include: {
          ordenBeneficio: { select: { reference: true, cliente: true, date: true } },
        },
      },
    },
  },
} as const;

// Estructural: sirve para ítems de OD a proceso y de despacho de canales (DC).
type ItemConPieza = Pick<
  Prisma.DispatchOrderItemGetPayload<{ include: typeof itemInclude }>,
  'id' | 'cavaOrigen' | 'pesoCalienteKg' | 'despachoKg' | 'createdAt' | 'canalPieza'
>;

export function itemRow(i: ItemConPieza, barcode: string) {
  const p = i.canalPieza;
  return {
    itemId: i.id,
    piezaId: p.id,
    barcode,
    reference: p.evento.ordenBeneficio.reference,
    cliente: p.evento.ordenBeneficio.cliente,
    date: p.evento.ordenBeneficio.date.toISOString().slice(0, 10),
    canalAnimalTipo: p.evento.canalAnimalTipo,
    canalTipo: p.evento.canalTipo,
    pieza: p.pieza,
    destino: p.destino,
    observaciones: p.observaciones,
    sequence: p.evento.sequence,
    turno: p.turno,
    cavaOrigen: i.cavaOrigen,
    pesoKg: Number(i.pesoCalienteKg),
    despachoKg: i.despachoKg === null ? null : Number(i.despachoKg),
    despachadoAt: i.createdAt.toISOString(),
  };
}

/** Código de barras del presinto a partir de los datos de la pieza (mismo formato que Canal Caliente). */
export function barcodeDe(i: ItemConPieza) {
  return barcodeCanal(i.canalPieza);
}

@Injectable()
export class DispatchOrderService {
  constructor(private readonly prisma: PrismaService) {}

  /** Próximo número de O.D. (solo previsualización; el definitivo se asigna al guardar). */
  async nextNumber(ctx: AuthContext) {
    const agg = await this.prisma.dispatchOrder.aggregate({
      _max: { odNumber: true },
      where: { plantId: ctx.plantId },
    });
    return { next: (agg._max.odNumber ?? 0) + 1 };
  }

  async create(ctx: AuthContext, dto: CreateDispatchOrderDto) {
    const cliente = await this.prisma.cliente.findFirst({
      where: { id: dto.clienteId, active: true },
      select: { id: true },
    });
    if (!cliente) throw new BadRequestException('El cliente no existe o está inactivo.');

    return this.prisma.$transaction(async (tx) => {
      // Serializa la numeración por planta.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${ctx.plantId}:od`}))`;
      const agg = await tx.dispatchOrder.aggregate({
        _max: { odNumber: true },
        where: { plantId: ctx.plantId },
      });
      const odNumber = (agg._max.odNumber ?? 0) + 1;

      return tx.dispatchOrder.create({
        data: {
          plantId: ctx.plantId,
          odNumber,
          registrationDate: new Date(dto.registrationDate),
          processDate: new Date(dto.processDate),
          clienteId: dto.clienteId,
          status: dto.status ?? DispatchOrderStatus.activo,
          createdById: ctx.userId,
        },
        include: { cliente: clienteSelect },
      });
    });
  }

  async findAll(ctx: AuthContext, query: QueryDispatchOrderDto) {
    const where: Prisma.DispatchOrderWhereInput = {
      plantId: ctx.plantId,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.paraProduccion
        ? {
            OR: [
              { status: DispatchOrderStatus.activo },
              {
                status: DispatchOrderStatus.facturado,
                productionOrders: { none: { deletedAt: null } },
              },
            ],
          }
        : {}),
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.dispatchOrder.count({ where }),
      this.prisma.dispatchOrder.findMany({
        where,
        orderBy: { odNumber: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          cliente: clienteSelect,
          items: { select: { pesoCalienteKg: true, despachoKg: true } },
          canalesRecibidas: { select: { pesoKg: true, despachoKg: true } },
        },
      }),
    ]);

    // Resumen por orden: piezas, kg caliente/frío y merma de las ya pesadas en frío.
    const data = rows.map(({ items: propias, canalesRecibidas, ...o }) => {
      const items = [
        ...propias,
        ...canalesRecibidas.map((r) => ({ pesoCalienteKg: r.pesoKg, despachoKg: r.despachoKg })),
      ];
      const pesadas = items.filter((i) => i.despachoKg != null);
      const calientePesadas = pesadas.reduce((s, i) => s + Number(i.pesoCalienteKg), 0);
      const frioKg = pesadas.reduce((s, i) => s + Number(i.despachoKg), 0);
      return {
        ...o,
        piezas: items.length,
        calienteKg: Math.round(items.reduce((s, i) => s + Number(i.pesoCalienteKg), 0) * 100) / 100,
        frioKg: Math.round(frioKg * 100) / 100,
        mermaPct:
          calientePesadas > 0
            ? Math.round(((calientePesadas - frioKg) / calientePesadas) * 10000) / 100
            : null,
      };
    });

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

  async findOne(ctx: AuthContext, id: string) {
    const order = await this.prisma.dispatchOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      include: { cliente: clienteSelect },
    });
    if (!order) throw new NotFoundException('Orden de despacho no encontrada.');
    return order;
  }

  // ---- Piezas despachadas (salen de la cava y quedan en la orden) ----

  async items(ctx: AuthContext, orderId: string) {
    await this.findOne(ctx, orderId);
    const [items, recibidas] = await Promise.all([
      this.prisma.dispatchOrderItem.findMany({
        where: { dispatchOrderId: orderId },
        include: itemInclude,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.canalReceiptItem.findMany({
        where: { dispatchOrderId: orderId },
        select: canalRecibidaSelect,
        orderBy: { despachadoAt: 'asc' },
      }),
    ]);
    return [...items.map((i) => itemRow(i, barcodeDe(i))), ...recibidas.map(canalRecibidaRow)];
  }

  /** Canal recibida de un tercero (RC#-NN): sale de su cava hacia la orden. */
  private async addRecibida(ctx: AuthContext, orderId: string, barcode: string, despachoKg?: number) {
    return this.prisma.$transaction(async (tx) => {
      const id = await canalRecibidaDisponible(tx, ctx, barcode);
      const n = await tx.canalReceiptItem.updateMany({
        where: { id, dispatchOrderId: null, canalDispatchOrderId: null },
        data: {
          dispatchOrderId: orderId,
          despachoKg: despachoKg != null ? new Prisma.Decimal(despachoKg) : null,
          despachadoAt: new Date(),
          despachadoById: ctx.userId,
        },
      });
      if (!n.count) throw new ConflictException('La canal ya fue despachada.');
      return canalRecibidaRow(await tx.canalReceiptItem.findUniqueOrThrow({ where: { id }, select: canalRecibidaSelect }));
    });
  }

  /** Canal recibida activa en una OD de esta planta (para pesar o quitar). */
  private async recibidaEnOrden(ctx: AuthContext, itemId: string) {
    return this.prisma.canalReceiptItem.findFirst({
      where: { id: itemId, plantId: ctx.plantId, dispatchOrder: { deletedAt: null } },
      select: { id: true, dispatchOrder: { select: { status: true } } },
    });
  }

  /**
   * Despacha la pieza del presinto: sale de su cava y queda asociada a la orden. Si llega el
   * peso en frío (báscula leída antes de pistolear), se guarda en el mismo paso.
   */
  async addItem(ctx: AuthContext, orderId: string, barcode: string, despachoKg?: number) {
    const order = await this.findOne(ctx, orderId);
    if (order.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    barcode = await resolverBarcodeExterno(this.prisma, ctx, barcode);
    if (parseReciboCanal(barcode)) return this.addRecibida(ctx, orderId, barcode, despachoKg);
    const codigo = parseCanalBarcode(barcode);
    if (!codigo) throw new BadRequestException('Código de barras no válido.');

    const pieza = await this.prisma.canalPieza.findFirst({
      where: {
        pieza: codigo.pieza,
        turno: codigo.turno,
        evento: {
          ordenBeneficio: { plantId: ctx.plantId, deletedAt: null, reference: codigo.lote },
        },
      },
      orderBy: { weighedAt: 'desc' },
      select: {
        id: true,
        cava: true,
        pesoKg: true,
        despacho: { select: { dispatchOrder: { select: { odNumber: true } } } },
        despachoCanal: { select: { canalDispatchOrder: { select: { dcNumber: true } } } },
      },
    });
    const etiqueta = barcode.trim().toUpperCase();
    if (!pieza) throw new NotFoundException(`No se encontró la canal ${etiqueta}.`);
    if (pieza.despacho) {
      const od = `OD${pieza.despacho.dispatchOrder.odNumber}`;
      throw new ConflictException(`La canal ${etiqueta} ya fue despachada en la orden ${od}.`);
    }
    if (pieza.despachoCanal) {
      const dc = `DC${pieza.despachoCanal.canalDispatchOrder.dcNumber}`;
      throw new ConflictException(`La canal ${etiqueta} ya fue despachada en la orden ${dc}.`);
    }
    if (!pieza.cava) {
      throw new BadRequestException(`La canal ${etiqueta} no está en ninguna cava.`);
    }

    try {
      const item = await this.prisma.$transaction(async (tx) => {
        const creado = await tx.dispatchOrderItem.create({
          data: {
            dispatchOrderId: orderId,
            canalPiezaId: pieza.id,
            cavaOrigen: pieza.cava!,
            pesoCalienteKg: pieza.pesoKg,
            despachoKg: despachoKg != null ? new Prisma.Decimal(despachoKg) : null,
            createdById: ctx.userId,
          },
          include: itemInclude,
        });
        await tx.canalPieza.update({ where: { id: pieza.id }, data: { cava: null } });
        return creado;
      });
      return itemRow(item, etiqueta);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`La canal ${etiqueta} ya fue despachada.`);
      }
      throw e;
    }
  }

  /** Registra el peso en frío (despacho) de una pieza; la merma es caliente - despacho. */
  async pesarItem(ctx: AuthContext, itemId: string, despachoKg: number) {
    const item = await this.prisma.dispatchOrderItem.findFirst({
      where: { id: itemId, dispatchOrder: { plantId: ctx.plantId, deletedAt: null } },
      select: { id: true, dispatchOrder: { select: { status: true } } },
    });
    if (!item) {
      const r = await this.recibidaEnOrden(ctx, itemId);
      if (!r) throw new NotFoundException('Registro no encontrado.');
      if (r.dispatchOrder?.status !== DispatchOrderStatus.activo) {
        throw new BadRequestException('La orden de despacho no está activa.');
      }
      const act = await this.prisma.canalReceiptItem.update({
        where: { id: r.id },
        data: { despachoKg: new Prisma.Decimal(despachoKg) },
        select: canalRecibidaSelect,
      });
      return canalRecibidaRow(act);
    }
    if (item.dispatchOrder.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    const actualizado = await this.prisma.dispatchOrderItem.update({
      where: { id: item.id },
      data: { despachoKg: new Prisma.Decimal(despachoKg) },
      include: itemInclude,
    });
    return itemRow(actualizado, barcodeDe(actualizado));
  }

  /**
   * Cierra la orden cuando ya se pistolearon todas sus canales: no se pueden agregar ni quitar
   * más, pero aún se le puede crear la orden de producción y rotular.
   */
  async cerrar(ctx: AuthContext, id: string) {
    const order = await this.findOne(ctx, id);
    if (order.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    const items = await this.prisma.dispatchOrderItem.count({ where: { dispatchOrderId: id } });
    const recibidas = await this.prisma.canalReceiptItem.count({ where: { dispatchOrderId: id } });
    if (!items && !recibidas) throw new BadRequestException('La orden no tiene canales registradas.');
    await this.prisma.dispatchOrder.update({
      where: { id },
      data: { status: DispatchOrderStatus.facturado },
    });
    return { ok: true };
  }

  /** Deshace un despacho por error: la pieza vuelve a su cava de origen. */
  async removeItem(ctx: AuthContext, itemId: string) {
    const item = await this.prisma.dispatchOrderItem.findFirst({
      where: { id: itemId, dispatchOrder: { plantId: ctx.plantId, deletedAt: null } },
      select: {
        id: true,
        canalPiezaId: true,
        cavaOrigen: true,
        dispatchOrder: { select: { status: true } },
      },
    });
    if (!item) {
      // Canal recibida: vuelve a su cava (deja de estar en la orden).
      const r = await this.recibidaEnOrden(ctx, itemId);
      if (!r) throw new NotFoundException('Registro no encontrado.');
      if (r.dispatchOrder?.status !== DispatchOrderStatus.activo) {
        throw new BadRequestException('La orden de despacho no está activa.');
      }
      await this.prisma.canalReceiptItem.update({
        where: { id: r.id },
        data: { dispatchOrderId: null, despachoKg: null, despachadoAt: null, despachadoById: null },
      });
      return { ok: true };
    }
    if (item.dispatchOrder.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    await this.prisma.$transaction([
      this.prisma.dispatchOrderItem.delete({ where: { id: item.id } }),
      this.prisma.canalPieza.update({
        where: { id: item.canalPiezaId },
        data: { cava: item.cavaOrigen },
      }),
    ]);
    return { ok: true };
  }
}

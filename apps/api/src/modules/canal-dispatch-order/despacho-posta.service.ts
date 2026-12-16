import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { normalizarCodigoBarras, tipoCodigoBarras } from '../../common/codigo-barras';
import type { AuthContext } from '../../common/auth/auth-context';
import { asegurarAccion } from '../../common/auth/acciones';
import { parseCanalBarcode } from '../../common/canal-barcode';
import { elegirPosta, parseReciboCanal, parseReciboPosta, piezaRP, wherePostaPorCodigo } from '../canal-receipt/recibo-despacho';
import { advertenciaAntiguedad } from '../inventarios/advertencia-antiguedad';
import { validarEnPicking } from '../picking/validar-picking';
import { bloquearOrdenPosta, reabrirArrumeAlQuitar } from '../picking/arrume';

type Db = Prisma.TransactionClient;
type OrdenPosta = { id: string; clienteId: string; status: DispatchOrderStatus; tiendaId: string | null };

const numero = (prefijo: string) => (n: number) => `${prefijo}${n}`;
const formatOT = numero('OT');
const formatDC = numero('DC');

const otSelect = { select: { transferOrder: { select: { otNumber: true } } } } as const;
const dcSelect = { select: { canalDispatchOrder: { select: { dcNumber: true } } } } as const;

/** Código de error para que la pantalla pida a qué tienda (pre-orden) va el producto. */
export const ELEGIR_TIENDA = 'ELEGIR_TIENDA';

/**
 * Pre-orden (tienda) a la que va el producto, que define su remisión: la del picking donde se
 * alistó; si entró con PIN (no se alistó), la elegida en pantalla, o la única de la orden.
 */
async function preordenDestino(db: Db, dcId: string, codigo: string, elegida?: string) {
  const alistado = await db.pickingItem.findFirst({
    where: { codigo, picking: { canalDispatchOrderId: dcId } },
    select: { pickingId: true },
  });
  if (alistado) return alistado.pickingId;
  const preordenes = await db.picking.findMany({ where: { canalDispatchOrderId: dcId }, select: { id: true } });
  if (elegida) {
    if (!preordenes.some((p) => p.id === elegida)) throw new BadRequestException('La tienda elegida no es de esta orden.');
    return elegida;
  }
  if (preordenes.length <= 1) return preordenes[0]?.id ?? null;
  throw new BadRequestException({
    statusCode: 400,
    error: ELEGIR_TIENDA,
    message: `${codigo} no se alistó en ninguna pre-orden: elige a qué tienda va.`,
  });
}

const itemSelect = {
  id: true,
  codigo: true,
  etiquetaId: true,
  canastillaId: true,
  acondCanastillaId: true,
  unds: true,
  pesoKg: true,
  taraKg: true,
  netoKg: true,
  netoEtiquetaKg: true,
  lote: true,
  loteEsperado: true,
  createdAt: true,
  product: { select: { codigo: true, nombre: true } },
  arrume: { select: { terminadoAt: true } },
} as const;

const itemDto = (i: Prisma.DispatchProductItemGetPayload<{ select: typeof itemSelect }>) => ({
  id: i.id,
  codigo: i.codigo,
  tipo: i.canastillaId || i.acondCanastillaId ? ('canastilla' as const) : ('pieza' as const),
  productoCodigo: i.product.codigo,
  productoNombre: i.product.nombre,
  unds: i.unds,
  pesoKg: Number(i.pesoKg),
  taraKg: Number(i.taraKg),
  netoKg: Number(i.netoKg),
  netoEtiquetaKg: Number(i.netoEtiquetaKg),
  lote: i.lote,
  loteEsperado: i.loteEsperado,
  createdAt: i.createdAt.toISOString(),
  pendienteArrume: !!i.arrume && !i.arrume.terminadoAt,
});

/**
 * Despacho Posta: se despachan productos rotulados (piezas, canastillas o etiquetas de
 * acondicionamiento) de la orden DC; las canales no se despachan aquí.
 */
@Injectable()
export class DespachoPostaService {
  constructor(private readonly prisma: PrismaService) {}

  private async orden(ctx: AuthContext, id: string): Promise<OrdenPosta> {
    const dc = await this.prisma.canalDispatchOrder.findFirst({
      where: { id, plantId: ctx.plantId, deletedAt: null },
      select: { id: true, clienteId: true, status: true, tipo: true, tiendaId: true },
    });
    if (!dc) throw new NotFoundException('Orden de despacho no encontrada.');
    if (dc.tipo !== 'posta') throw new BadRequestException('La orden no es de despacho posta.');
    return dc;
  }

  /** Registro de un recibo en posta como pieza despachable (o por qué no se puede). */
  private piezaRecibida(
    p: {
      id: string;
      codigo: number;
      netoKg: Prisma.Decimal;
      taraKg: Prisma.Decimal;
      piezas: number;
      lote: string | null;
      productId: string;
      product: { codigo: string; nombre: string };
      receiptOrder: { receiptNumber: number; status: DispatchOrderStatus; bodegaId: string | null };
      despacho: { canalDispatchOrder: { dcNumber: number } } | null;
    },
    ya: (n: number) => string,
  ) {
    const etiqueta = piezaRP(p.receiptOrder.receiptNumber, p.codigo);
    if (p.receiptOrder.status !== DispatchOrderStatus.facturado || !p.receiptOrder.bodegaId) {
      throw new BadRequestException(
        `${etiqueta} aún no está en inventario: primero se debe cerrar su orden de recibo RP${p.receiptOrder.receiptNumber}.`,
      );
    }
    if (p.despacho) throw new ConflictException(`${etiqueta} ${ya(p.despacho.canalDispatchOrder.dcNumber)}.`);
    return {
      tipo: 'pieza' as const,
      etiquetaId: null,
      canastillaId: null,
      acondEtiquetaId: null,
      acondCanastillaId: null,
      postaItemId: p.id,
      codigo: etiqueta,
      productId: p.productId,
      productoCodigo: p.product.codigo,
      productoNombre: p.product.nombre,
      pieza: p.codigo,
      canastillaNumero: null,
      unds: p.piezas,
      netoEtiquetaKg: Number(p.netoKg),
      taraEtiquetaKg: Number(p.taraKg),
      lote: p.lote || `RP${p.receiptOrder.receiptNumber}`,
    };
  }

  private async resolver(db: Db, ctx: AuthContext, dc: OrdenPosta, codigo: string) {
    const valor = codigo.trim().toUpperCase();
    const ya = (n: number) => `ya está en la orden de despacho ${formatDC(n)}`;
    const enProceso = (n: number) => `está en proceso en la orden de traslado ${formatOT(n)}`;

    // Producto recibido en posta: por su rótulo RP#-NN o por el de FrigoAPP (lote del registro), con
    // o sin guion. Entra al inventario al cerrar su recibo.
    const rp = parseReciboPosta(valor);
    const wherePosta = wherePostaPorCodigo(ctx.plantId, valor);
    if (wherePosta) {
      const p = elegirPosta(
        await db.postaReceiptItem.findMany({
          where: wherePosta,
          select: {
            id: true,
            codigo: true,
            netoKg: true,
            taraKg: true,
            piezas: true,
            lote: true,
            productId: true,
            product: { select: { codigo: true, nombre: true } },
            receiptOrder: { select: { receiptNumber: true, status: true, bodegaId: true, clienteId: true } },
            despacho: dcSelect,
            traslado: { select: { transferOrder: { select: { otNumber: true } } } },
            deletedAt: true,
            motivoEliminacion: true,
          },
        }),
      );
      if (p?.deletedAt) throw new BadRequestException(`El producto ${valor} fue eliminado del inventario${p.motivoEliminacion ? ` (${p.motivoEliminacion})` : ''}: no se puede despachar.`);
      if (p?.traslado) throw new ConflictException(`El producto ${valor} ${enProceso(p.traslado.transferOrder.otNumber)}.`);
      if (p) return this.piezaRecibida(p, ya);
      if (rp) throw new NotFoundException(`No se encontró el producto recibido ${piezaRP(rp.receiptNumber, rp.codigo)}.`);
      throw new NotFoundException(`No se encontró el rótulo de FrigoAPP ${valor} en los recibos posta.`);
    }

    if (parseCanalBarcode(valor) || parseReciboCanal(valor)) {
      throw new BadRequestException('Las canales no se despachan en Despacho Posta; usa Despacho Caliente o Frío.');
    }

    const codigoNormalizado = normalizarCodigoBarras(valor);
    const tipo = await tipoCodigoBarras(db, ctx.plantId, codigoNormalizado);

    // Etiqueta de Rotulado Acondicionamiento.
    if (tipo === 'acondicionamiento') {
      const e = await db.acondicionamientoEtiqueta.findFirst({
        where: { codigo: valor, plantId: ctx.plantId, deletedAt: null },
        select: {
          id: true,
          pieza: true,
          netoKg: true,
          taraKg: true,
          productId: true,
          conditioningOrder: { select: { clienteId: true, ocNumber: true } },
          despacho: dcSelect,
          traslado: otSelect,
          canastilla: { select: { numero: true, despacho: dcSelect, traslado: otSelect } },
          product: { select: { codigo: true, nombre: true } },
        },
      });
      if (!e) throw new NotFoundException(`No se encontró la etiqueta ${valor} (o fue borrada).`);
      if (e.despacho) throw new ConflictException(`La pieza #${e.pieza} ${ya(e.despacho.canalDispatchOrder.dcNumber)}.`);
      if (e.canastilla?.despacho) {
        throw new ConflictException(
          `El paquete #${e.pieza} va en la canastilla N.º ${e.canastilla.numero}, que ${ya(e.canastilla.despacho.canalDispatchOrder.dcNumber)}.`,
        );
      }
      if (e.traslado) throw new ConflictException(`El paquete #${e.pieza} ${enProceso(e.traslado.transferOrder.otNumber)}.`);
      if (e.canastilla?.traslado) {
        throw new ConflictException(`El paquete #${e.pieza} va en la canastilla N.º ${e.canastilla.numero}, que ${enProceso(e.canastilla.traslado.transferOrder.otNumber)}.`);
      }
      return {
        tipo: 'pieza' as const,
        etiquetaId: null,
        canastillaId: null,
        acondEtiquetaId: e.id,
        acondCanastillaId: null,
        postaItemId: null,
        codigo: valor,
        productId: e.productId,
        productoCodigo: e.product.codigo,
        productoNombre: e.product.nombre,
        pieza: e.pieza,
        canastillaNumero: e.canastilla?.numero ?? null,
        unds: 1,
        netoEtiquetaKg: Number(e.netoKg),
        taraEtiquetaKg: Number(e.taraKg),
        lote: `OC${e.conditioningOrder.ocNumber}`,
      };
    }

    // Canastilla de Rotulado Acondicionamiento (al vacío): se despacha con todos sus paquetes.
    if (tipo === 'acondCanastilla') {
      const c = await db.acondicionamientoCanastilla.findFirst({
        where: { codigo: valor, plantId: ctx.plantId },
        select: {
          id: true,
          numero: true,
          cerradaAt: true,
          productId: true,
          unds: true,
          netoKg: true,
          taraKg: true,
          conditioningOrder: { select: { clienteId: true, ocNumber: true } },
          despacho: dcSelect,
          traslado: otSelect,
          etiquetas: {
            where: { deletedAt: null, OR: [{ traslado: { isNot: null } }, { despacho: { isNot: null } }] },
            select: { pieza: true, traslado: otSelect, despacho: dcSelect },
            take: 1,
          },
        },
      });
      if (!c) throw new NotFoundException(`No se encontró la canastilla ${valor}.`);
      if (!c.cerradaAt) throw new BadRequestException(`La canastilla N.º ${c.numero} aún no está cerrada.`);
      if (!c.unds) throw new BadRequestException(`La canastilla N.º ${c.numero} no tiene paquetes (fue eliminada).`);
      if (c.despacho) throw new ConflictException(`La canastilla ${ya(c.despacho.canalDispatchOrder.dcNumber)}.`);
      if (c.traslado) throw new ConflictException(`La canastilla ${enProceso(c.traslado.transferOrder.otNumber)}.`);
      const paquete = c.etiquetas[0];
      if (paquete?.traslado) throw new ConflictException(`El paquete #${paquete.pieza} de esta canastilla ${enProceso(paquete.traslado.transferOrder.otNumber)}.`);
      if (paquete?.despacho) {
        throw new ConflictException(
          `El paquete #${paquete.pieza} de esta canastilla ${ya(paquete.despacho.canalDispatchOrder.dcNumber)}.`,
        );
      }
      const product = await db.product.findUniqueOrThrow({
        where: { id: c.productId },
        select: { codigo: true, nombre: true },
      });
      return {
        tipo: 'canastilla' as const,
        etiquetaId: null,
        canastillaId: null,
        acondEtiquetaId: null,
        acondCanastillaId: c.id,
        postaItemId: null,
        codigo: valor,
        productId: c.productId,
        productoCodigo: product.codigo,
        productoNombre: product.nombre,
        pieza: null,
        canastillaNumero: c.numero,
        unds: c.unds ?? 0,
        netoEtiquetaKg: Number(c.netoKg ?? 0),
        taraEtiquetaKg: Number(c.taraKg ?? 0),
        lote: `OC${c.conditioningOrder.ocNumber}`,
      };
    }

    if (tipo === 'canastilla') {
      const c = await db.rotuladoCanastilla.findFirst({
        where: { codigo: valor, plantId: ctx.plantId },
        select: {
          id: true,
          numero: true,
          cerradaAt: true,
          productId: true,
          unds: true,
          netoKg: true,
          taraKg: true,
          productionOrder: { select: { clienteId: true, opNumber: true } },
          traslado: otSelect,
          despacho: dcSelect,
          etiquetas: {
            where: {
              deletedAt: null,
              OR: [{ traslado: { isNot: null } }, { despacho: { isNot: null } }],
            },
            select: { pieza: true, traslado: otSelect, despacho: dcSelect },
            take: 1,
          },
        },
      });
      if (!c) throw new NotFoundException(`No se encontró la canastilla ${valor}.`);
      if (!c.cerradaAt) throw new BadRequestException(`La canastilla N.º ${c.numero} aún no está cerrada.`);
      if (!c.unds) throw new BadRequestException(`La canastilla N.º ${c.numero} no tiene piezas (fue eliminada).`);
      if (c.despacho) throw new ConflictException(`La canastilla ${ya(c.despacho.canalDispatchOrder.dcNumber)}.`);
      if (c.traslado) throw new ConflictException(`La canastilla ${enProceso(c.traslado.transferOrder.otNumber)}.`);
      const pieza = c.etiquetas[0];
      if (pieza?.despacho) {
        throw new ConflictException(`La pieza #${pieza.pieza} de esta canastilla ${ya(pieza.despacho.canalDispatchOrder.dcNumber)}.`);
      }
      if (pieza?.traslado) {
        throw new ConflictException(`La pieza #${pieza.pieza} de esta canastilla ${enProceso(pieza.traslado.transferOrder.otNumber)}.`);
      }
      const product = await db.product.findUniqueOrThrow({
        where: { id: c.productId },
        select: { codigo: true, nombre: true },
      });
      return {
        tipo: 'canastilla' as const,
        etiquetaId: null,
        canastillaId: c.id,
        acondEtiquetaId: null,
        acondCanastillaId: null,
        postaItemId: null,
        codigo: valor,
        productId: c.productId,
        productoCodigo: product.codigo,
        productoNombre: product.nombre,
        pieza: null,
        canastillaNumero: c.numero,
        unds: c.unds ?? 0,
        netoEtiquetaKg: Number(c.netoKg ?? 0),
        taraEtiquetaKg: Number(c.taraKg ?? 0),
        lote: `OP${c.productionOrder.opNumber}`,
      };
    }

    const e = await db.rotuladoEtiqueta.findFirst({
      where: { codigo: valor, plantId: ctx.plantId, deletedAt: null },
      select: {
        id: true,
        pieza: true,
        netoKg: true,
        taraKg: true,
        productId: true,
        productionOrder: { select: { clienteId: true, opNumber: true } },
        traslado: otSelect,
        despacho: dcSelect,
        canastilla: { select: { numero: true, traslado: otSelect, despacho: dcSelect } },
        product: { select: { codigo: true, nombre: true } },
      },
    });
    if (!e) throw new NotFoundException(`No se encontró la etiqueta ${valor} (o fue borrada).`);
    if (e.despacho) throw new ConflictException(`La pieza #${e.pieza} ${ya(e.despacho.canalDispatchOrder.dcNumber)}.`);
    if (e.traslado) throw new ConflictException(`La pieza #${e.pieza} ${enProceso(e.traslado.transferOrder.otNumber)}.`);
    if (e.canastilla?.despacho) {
      throw new ConflictException(
        `La pieza #${e.pieza} va en la canastilla N.º ${e.canastilla.numero}, que ${ya(e.canastilla.despacho.canalDispatchOrder.dcNumber)}.`,
      );
    }
    if (e.canastilla?.traslado) {
      throw new ConflictException(
        `La pieza #${e.pieza} va en la canastilla N.º ${e.canastilla.numero}, que ${enProceso(e.canastilla.traslado.transferOrder.otNumber)}.`,
      );
    }
    return {
      tipo: 'pieza' as const,
      etiquetaId: e.id,
      canastillaId: null,
      acondEtiquetaId: null,
      acondCanastillaId: null,
      postaItemId: null,
      codigo: valor,
      productId: e.productId,
      productoCodigo: e.product.codigo,
      productoNombre: e.product.nombre,
      pieza: e.pieza,
      canastillaNumero: e.canastilla?.numero ?? null,
      unds: 1,
      netoEtiquetaKg: Number(e.netoKg),
      taraEtiquetaKg: Number(e.taraKg),
      lote: `OP${e.productionOrder.opNumber}`,
    };
  }

  async buscar(ctx: AuthContext, id: string, codigo: string) {
    const dc = await this.orden(ctx, id);
    const info = await this.resolver(this.prisma, ctx, dc, codigo);
    return { ...info, advertenciaInventario: await advertenciaAntiguedad(this.prisma, ctx.plantId, dc.clienteId, info) };
  }

  /** Lectura en el despacho: además exige que la etiqueta esté en el picking (o el PIN del supervisor). */
  async buscarParaDespacho(ctx: AuthContext, id: string, codigo: string, pin?: string) {
    const info = await this.buscar(ctx, id, codigo);
    await validarEnPicking(this.prisma, this.prisma, ctx.plantId, { canalDispatchOrderId: id }, info.codigo, pin);
    return info;
  }

  /** Registra el producto con el peso nuevo (neto = peso - tara). */
  async registrar(
    ctx: AuthContext,
    id: string,
    dto: { codigo: string; pesoKg: number; taraKg: number; pin?: string; pickingId?: string; loteEsperado?: string },
  ) {
    // Posta registra cualquier etiqueta aunque no esté en el picking (sin clave del supervisor).
    const [item] = await this.registrarVarios(ctx, id, [dto]);
    return item;
  }

  /** Registra varios productos en una sola transacción (todo o nada), p. ej. un arrume pesado junto. */
  async registrarVarios(
    ctx: AuthContext,
    id: string,
    lineas: { codigo: string; pesoKg: number; taraKg: number; pin?: string; pickingId?: string; loteEsperado?: string }[],
    opciones: { validarPicking?: boolean; arrumeId?: string } = {},
  ) {
    const dc = await this.orden(ctx, id);
    if (dc.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    const netos = lineas.map((l) => {
      if (dc.tiendaId && l.pickingId) {
        throw new BadRequestException('La orden se carga directamente por tienda y no admite picking.');
      }
      const neto = Number((l.pesoKg - l.taraKg).toFixed(2));
      if (neto <= 0) throw new BadRequestException(`El peso neto de ${l.codigo} debe ser mayor que cero.`);
      return neto;
    });

    let actual = '';
    try {
      const items = await this.prisma.$transaction(
        async (tx) => {
          // Comparte el candado con Traslado: una pieza no puede ir a los dos a la vez.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`traslado:${ctx.plantId}`}))`;
          await bloquearOrdenPosta(tx, ctx, id);
          if (opciones.arrumeId) {
            const abierto = await tx.arrume.findFirst({
              where: { id: opciones.arrumeId, canalDispatchOrderId: id, plantId: ctx.plantId, createdById: ctx.userId, terminadoAt: null },
              select: { id: true },
            });
            if (!abierto) throw new BadRequestException('El arrume ya no está abierto o pertenece a otro operario.');
          }
          const creados = [];
          for (const [i, l] of lineas.entries()) {
            actual = l.codigo;
            const info = await this.resolver(tx, ctx, dc, l.codigo);
            if (opciones.validarPicking) {
              await validarEnPicking(tx, this.prisma, ctx.plantId, { canalDispatchOrderId: dc.id }, info.codigo, l.pin);
            }
            const pickingId = dc.tiendaId ? null : await preordenDestino(tx, dc.id, info.codigo, l.pickingId);
            creados.push(
              await tx.dispatchProductItem.create({
                data: {
                  canalDispatchOrderId: dc.id,
                  pickingId,
                  etiquetaId: info.etiquetaId,
                  canastillaId: info.canastillaId,
                  acondEtiquetaId: info.acondEtiquetaId,
                  acondCanastillaId: info.acondCanastillaId,
                  postaItemId: info.postaItemId,
                  codigo: info.codigo,
                  productId: info.productId,
                  unds: info.unds,
                  pesoKg: l.pesoKg,
                  taraKg: l.taraKg,
                  netoKg: netos[i],
                  netoEtiquetaKg: info.netoEtiquetaKg,
                  lote: info.lote,
                  loteEsperado: l.loteEsperado?.trim().toUpperCase() || null,
                  arrumeId: opciones.arrumeId ?? null,
                  createdById: ctx.userId,
                },
                select: itemSelect,
              }),
            );
          }
          return creados;
        },
        { timeout: 60000 },
      );
      return items.map(itemDto);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`El código ${actual} ya fue despachado.`);
      }
      throw err;
    }
  }

  async items(ctx: AuthContext, id: string) {
    await this.orden(ctx, id);
    const rows = await this.prisma.dispatchProductItem.findMany({
      where: { canalDispatchOrderId: id },
      orderBy: { createdAt: 'desc' },
      select: itemSelect,
    });
    return rows.map(itemDto);
  }

  async quitar(ctx: AuthContext, itemId: string) {
    await asegurarAccion(this.prisma, ctx, '/despacho-posta', 'eliminar');
    const item = await this.prisma.dispatchProductItem.findFirst({
      where: { id: itemId, canalDispatchOrder: { plantId: ctx.plantId, deletedAt: null } },
      select: { id: true, arrumeId: true, canalDispatchOrderId: true, canalDispatchOrder: { select: { status: true } } },
    });
    if (!item) throw new NotFoundException('Registro no encontrado.');
    if (item.canalDispatchOrder.status !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden de despacho no está activa.');
    }
    await this.prisma.$transaction(async (tx) => {
      await bloquearOrdenPosta(tx, ctx, item.canalDispatchOrderId);
      await reabrirArrumeAlQuitar(tx, item.arrumeId, { canalDispatchOrderId: item.canalDispatchOrderId }, ctx);
      await tx.dispatchProductItem.delete({ where: { id: item.id } });
    });
    return { ok: true };
  }
}

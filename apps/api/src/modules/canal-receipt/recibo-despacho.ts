import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth-context';

type Db = Prisma.TransactionClient;

/** Rótulo de Recibo de Canales: `RC{orden}-{pieza}` (RC1-01). */
export function parseReciboCanal(barcode: string) {
  const m = barcode.trim().toUpperCase().match(/^RC(\d+)-(\d+)$/);
  return m ? { receiptNumber: Number(m[1]), codigo: Number(m[2]) } : null;
}

/** Rótulo de Recibo en Posta: `RP{orden}-{registro}` (RP1-01). El lector puede cambiar el guion por otro signo. */
export function parseReciboPosta(barcode: string) {
  const m = barcode.trim().toUpperCase().match(/^RP(\d+)[^0-9A-Z](\d+)$/);
  return m ? { receiptNumber: Number(m[1]), codigo: Number(m[2]) } : null;
}

/**
 * Rótulo de FrigoAPP: el código impreso en los productos que se cargaron desde FrigoAPP, guardado
 * como lote del registro del recibo posta (25622-3021). El lector puede mandarlo con el guion, sin
 * él o con otro signo en su lugar (25622'3021, 256223021): devuelve los lotes con que puede estar
 * guardado, o null si no tiene forma de rótulo de FrigoAPP. Los códigos del software no chocan:
 * son de 8 dígitos o empiezan por OP/OC/RP/RC.
 */
export function lotesFrigoApp(barcode: string): string[] | null {
  const v = barcode.trim().toUpperCase();
  const conSigno = /^(\d{4,6})[^0-9A-Z](\d{3,5})$/.exec(v);
  if (conSigno) return [`${conSigno[1]}-${conSigno[2]}`];
  if (!/^\d{9,11}$/.test(v)) return null;
  const lotes: string[] = [];
  for (let k = 4; k <= 6; k++) if (v.length - k >= 3 && v.length - k <= 5) lotes.push(`${v.slice(0, k)}-${v.slice(k)}`);
  return lotes;
}

/** Producto recibido en posta por su rótulo RP o por el de FrigoAPP (null si el código no es de ninguno). */
export function wherePostaPorCodigo(plantId: string, barcode: string): Prisma.PostaReceiptItemWhereInput | null {
  const rp = parseReciboPosta(barcode);
  if (rp) return { plantId, codigo: rp.codigo, receiptOrder: { receiptNumber: rp.receiptNumber, plantId, deletedAt: null } };
  const lotes = lotesFrigoApp(barcode);
  if (lotes) return { plantId, lote: { in: lotes }, receiptOrder: { plantId, deletedAt: null } };
  return null;
}

/** Si un rótulo de FrigoAPP quedó repetido, se toma el registro que sigue en inventario. */
export function elegirPosta<T extends { deletedAt: Date | null; despacho: unknown; traslado?: unknown }>(xs: T[]): T | null {
  return xs.find((x) => !x.deletedAt && !x.despacho && !x.traslado) ?? xs.find((x) => !x.deletedAt) ?? xs[0] ?? null;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const piezaRC = (orden: number, codigo: number) => `RC${orden}-${pad(codigo)}`;
export const piezaRP = (orden: number, codigo: number) => `RP${orden}-${pad(codigo)}`;

/** Código visible de una canal recibida: el barcode del despacho externo o su rótulo RC. */
export const etiquetaRecibida = (orden: number, i: { codigo: number; barcodeExterno?: string | null }) =>
  i.barcodeExterno ?? piezaRC(orden, i.codigo);

export const normalizarBarcode = (b: string) => b.trim().toUpperCase();

/**
 * Las canales cargadas desde el Excel de un despacho externo se pistolean con su barcode
 * original. Si el código corresponde a una de ellas, devuelve su rótulo RC para seguir el
 * mismo flujo de las canales recibidas; si no, devuelve el código tal cual.
 */
export async function resolverBarcodeExterno(db: Db, ctx: AuthContext, barcode: string) {
  if (parseReciboCanal(barcode) || parseReciboPosta(barcode)) return barcode;
  const items = await db.canalReceiptItem.findMany({
    where: {
      plantId: ctx.plantId,
      barcodeExterno: normalizarBarcode(barcode),
      receiptOrder: { plantId: ctx.plantId, deletedAt: null },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      codigo: true,
      dispatchOrderId: true,
      canalDispatchOrderId: true,
      receiptOrder: { select: { receiptNumber: true } },
    },
  });
  // Si llegó más de una vez, la que sigue en planta.
  const i = items.find((x) => !x.dispatchOrderId && !x.canalDispatchOrderId) ?? items[0];
  return i ? piezaRC(i.receiptOrder.receiptNumber, i.codigo) : barcode;
}

export function canalRecibidaEnBodega(bodegaId: string): Prisma.CanalReceiptItemWhereInput {
  return { OR: [{ bodegaId }, { bodegaId: null, receiptOrder: { bodegaId } }] };
}

export const canalRecibidaSelect = {
  id: true,
  codigo: true,
  cava: true,
  pesoKg: true,
  guia: true,
  lote: true,
  identificacion: true,
  barcodeExterno: true,
  productoExterno: true,
  despachoKg: true,
  despachadoAt: true,
  createdAt: true,
  receiptOrder: {
    select: { receiptNumber: true, processDate: true, cliente: { select: { concepto: true } } },
  },
} as const;

type CanalRecibida = Prisma.CanalReceiptItemGetPayload<{ select: typeof canalRecibidaSelect }>;

/** Misma forma que las filas de canales de OD/DC (`itemRow`), marcada como recibida. */
export function canalRecibidaRow(i: CanalRecibida) {
  const o = i.receiptOrder;
  return {
    itemId: i.id,
    piezaId: i.id,
    barcode: etiquetaRecibida(o.receiptNumber, i),
    reference: o.receiptNumber,
    cliente: o.cliente.concepto,
    date: o.processDate.toISOString().slice(0, 10),
    // Las pantallas de despacho muestran este campo como tipo: identifica la canal de tercero.
    canalAnimalTipo: 'RECIBIDA',
    canalTipo: null,
    pieza: 'canal' as const,
    destino: null,
    observaciones: [
      i.productoExterno,
      i.guia && `GUÍA ${i.guia}`,
      i.lote && `LOTE ${i.lote}`,
      i.identificacion && `IDENT. ${i.identificacion}`,
    ]
      .filter(Boolean)
      .join(' · ') || null,
    sequence: i.codigo,
    turno: null,
    cavaOrigen: `CAVA ${i.cava}`,
    pesoKg: Number(i.pesoKg),
    despachoKg: i.despachoKg === null ? null : Number(i.despachoKg),
    despachadoAt: (i.despachadoAt ?? i.createdAt).toISOString(),
    recibida: true as const,
  };
}

/**
 * Canal recibida lista para salir: su recibo está cerrado (ya entró a la bodega) y no ha salido
 * en otra orden. Puede despacharse a cualquier cliente.
 */
export async function canalRecibidaDisponible(db: Db, ctx: AuthContext, barcode: string) {
  const ref = parseReciboCanal(barcode)!;
  let etiqueta = piezaRC(ref.receiptNumber, ref.codigo);
  const item = await db.canalReceiptItem.findFirst({
    where: {
      plantId: ctx.plantId,
      codigo: ref.codigo,
      receiptOrder: { receiptNumber: ref.receiptNumber, plantId: ctx.plantId, deletedAt: null },
    },
    select: {
      id: true,
      barcodeExterno: true,
      receiptOrder: { select: { status: true, bodegaId: true } },
      dispatchOrder: { select: { odNumber: true } },
      canalDispatchOrder: { select: { dcNumber: true } },
    },
  });
  if (!item) throw new NotFoundException(`No se encontró la canal recibida ${etiqueta}.`);
  if (item.barcodeExterno) etiqueta = `${item.barcodeExterno} (${etiqueta})`;
  if (item.receiptOrder.status !== DispatchOrderStatus.facturado || !item.receiptOrder.bodegaId) {
    throw new BadRequestException(
      `La canal ${etiqueta} aún no está en inventario: primero se debe cerrar su orden de recibo RC${ref.receiptNumber}.`,
    );
  }
  if (item.dispatchOrder) {
    throw new ConflictException(`La canal ${etiqueta} ya está en la orden de despacho a proceso OD${item.dispatchOrder.odNumber}.`);
  }
  if (item.canalDispatchOrder) {
    throw new ConflictException(`La canal ${etiqueta} ya fue despachada en la orden DC${item.canalDispatchOrder.dcNumber}.`);
  }
  return item.id;
}

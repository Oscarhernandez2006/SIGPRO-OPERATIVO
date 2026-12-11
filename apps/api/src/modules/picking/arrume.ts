import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';

type Db = Prisma.TransactionClient | PrismaService;

/** Diferencia de referencia (kg) que se informa a la pantalla junto al arrume. */
export const TOLERANCIA_ARRUME_KG = 1;
/** Código de error para que la pantalla muestre la alerta del arrume sin terminar al cerrar. */
export const DIFERENCIA_ARRUME = 'DIFERENCIA_ARRUME';

export type OrdenArrume = { canalDispatchOrderId: string } | { transferOrderId: string };

const r2 = (n: number) => Math.round(n * 100) / 100;

const lineaSelect = {
  id: true,
  codigo: true,
  unds: true,
  netoEtiquetaKg: true,
  taraKg: true,
  createdAt: true,
  product: { select: { codigo: true, nombre: true } },
} as const;

export const arrumeSelect = {
  id: true,
  canalDispatchOrderId: true,
  transferOrderId: true,
  numero: true,
  createdById: true,
  pesoBrutoKg: true,
  taraCanastillaKg: true,
  taraEstibaKg: true,
  terminadoAt: true,
  createdAt: true,
  despachoItems: { orderBy: { createdAt: 'desc' }, select: lineaSelect },
  trasladoItems: { orderBy: { createdAt: 'desc' }, select: lineaSelect },
} as const satisfies Prisma.ArrumeSelect;

export type ArrumeRow = Prisma.ArrumeGetPayload<{ select: typeof arrumeSelect }>;

/**
 * Totales del arrume (Despacho Posta y Traslado Porcionado): tara = tara de cada etiqueta
 * pistoleada (0 si se pistoleó con el cero activo) + tara base del arrume; la diferencia entre el
 * neto pesado y el neto de las etiquetas es la merma.
 */
export function calcularArrume(a: ArrumeRow) {
  const items = [...a.despachoItems, ...a.trasladoItems];
  const canastillas = items.length;
  const taraEtiquetasKg = r2(items.reduce((s, i) => s + Number(i.taraKg), 0));
  const taraTotalKg = r2(taraEtiquetasKg + Number(a.taraEstibaKg));
  const netoEtiquetasKg = r2(items.reduce((s, i) => s + Number(i.netoEtiquetaKg), 0));
  // Sin báscula (bruto 0): se conserva el neto de las etiquetas y no se calcula diferencia.
  const sinPesar = Number(a.pesoBrutoKg) === 0;
  const netoKg = sinPesar ? netoEtiquetasKg : r2(Number(a.pesoBrutoKg) - taraTotalKg);
  const diferenciaKg = sinPesar ? 0 : r2(netoKg - netoEtiquetasKg);
  return { items, canastillas, taraEtiquetasKg, taraTotalKg, netoKg, netoEtiquetasKg, diferenciaKg };
}

export function arrumeAbierto(db: Db, orden: OrdenArrume, operarioId?: string) {
  return db.arrume.findFirst({ where: { ...orden, terminadoAt: null, ...(operarioId ? { createdById: operarioId } : {}) }, select: arrumeSelect });
}

/** Serializa las operaciones de arrumes y el cierre con la fila de la orden. */
export async function bloquearOrdenPosta(tx: Prisma.TransactionClient, ctx: AuthContext, id: string) {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM canal_dispatch_order
    WHERE id = ${id}::uuid AND plant_id = ${ctx.plantId}::uuid AND deleted_at IS NULL AND tipo = 'posta'
    FOR UPDATE`;
  if (!rows.length) throw new NotFoundException('Orden de despacho posta no encontrada.');
  if (rows[0].status !== 'activo') throw new BadRequestException('La orden de despacho no está activa.');
}

export async function bloquearOrdenTraslado(tx: Prisma.TransactionClient, ctx: AuthContext, id: string) {
  const rows = await tx.$queryRaw<{ status: string }[]>`
    SELECT status::text AS status FROM transfer_order
    WHERE id = ${id}::uuid AND plant_id = ${ctx.plantId}::uuid AND deleted_at IS NULL
    FOR UPDATE`;
  if (!rows.length) throw new NotFoundException('Orden de traslado no encontrada.');
  if (rows[0].status !== 'activo') throw new BadRequestException('La orden de traslado no está activa.');
}

export function exigirOperarioArrume(a: { canalDispatchOrderId: string | null; createdById: string }, ctx: AuthContext) {
  if (a.createdById !== ctx.userId) {
    throw new BadRequestException('Este arrume pertenece a otro operario.');
  }
}

/** Al cerrar la orden: no puede quedar un arrume sin confirmar. */
export async function exigirSinArrumeAbierto(db: Db, orden: OrdenArrume) {
  const a = await arrumeAbierto(db, orden);
  if (!a) return;
  throw new BadRequestException({
    statusCode: 400,
    error: DIFERENCIA_ARRUME,
    message: 'No se puede cerrar la orden: hay un arrume sin terminar. Termínalo o cancélalo.',
  });
}

/**
 * Al quitar una etiqueta de un arrume ya terminado, el arrume se reabre para volver a pesarlo
 * (su peso ya no cuadra). Cada operario mantiene su propio arrume abierto.
 */
export async function reabrirArrumeAlQuitar(db: Db, arrumeId: string | null, orden: OrdenArrume, ctx?: AuthContext) {
  if (!arrumeId) return;
  const a = await db.arrume.findUnique({ where: { id: arrumeId }, select: { terminadoAt: true, createdById: true, canalDispatchOrderId: true } });
  if (!a) return;
  if (ctx) exigirOperarioArrume(a, ctx);
  if (!a.terminadoAt) return;
  const otro = await db.arrume.findFirst({ where: { ...orden, createdById: a.createdById, terminadoAt: null }, select: { id: true } });
  if (otro) {
    throw new BadRequestException('Termina o cancela el arrume abierto antes de quitar etiquetas de un arrume ya pesado.');
  }
  await db.arrume.update({ where: { id: arrumeId }, data: { terminadoAt: null } });
}

import { BadRequestException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';

/**
 * RETOMA (Etiquetado desposte / acondicionamiento): con el interruptor activo todo lo que se
 * etiqueta va a la bodega de retoma de Agropecuaria Santacruz (código 17) en vez de la bodega
 * escogida del cliente. La etiqueta sigue siendo de la orden y del cliente de la orden (el
 * informe y la merma no cambian); solo cambia dónde queda el inventario.
 */
export const RETOMA_CLIENTE = 'AGROPECUARIA SANTACRUZ';
export const RETOMA_BODEGA_CODE = 17;

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'bodega' | 'clienteTienda' | 'cliente'>;

export async function bodegaRetoma(db: Pick<Db, 'bodega'>) {
  const b = await db.bodega.findFirst({
    where: { code: RETOMA_BODEGA_CODE, cliente: { concepto: RETOMA_CLIENTE } },
    select: { id: true, code: true, nombre: true, active: true, cliente: { select: { id: true, concepto: true } } },
  });
  if (!b) {
    throw new BadRequestException(`No existe la bodega de retoma (${RETOMA_BODEGA_CODE} de ${RETOMA_CLIENTE}). Créala en el administrativo.`);
  }
  if (!b.active) throw new BadRequestException(`La bodega de retoma ${b.code} - ${b.nombre} está inactiva.`);
  return b;
}

/**
 * Datos con que se imprime una etiqueta en RETOMA: la etiqueta sale como si se despostara para
 * Agropecuaria (su tienda principal y su vista del producto), aunque la orden sea de otro cliente.
 */
export async function datosRetoma(db: Db) {
  const bodega = await bodegaRetoma(db);
  const tienda = await db.clienteTienda.findFirst({
    where: { clienteId: bodega.cliente.id, active: true },
    orderBy: { codigo: 'asc' },
    select: { id: true, codigo: true, nombre: true },
  });
  return { bodega, clienteId: bodega.cliente.id, cliente: bodega.cliente.concepto, tienda };
}

/** Id del cliente de retoma (Agropecuaria) o null si no existe; para resolver vistas de etiquetas en retoma. */
export async function clienteRetomaId(db: Pick<Db, 'cliente'>) {
  const c = await db.cliente.findUnique({ where: { concepto: RETOMA_CLIENTE }, select: { id: true } });
  return c?.id ?? null;
}

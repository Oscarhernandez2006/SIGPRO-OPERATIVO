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

type Db = Pick<PrismaClient | Prisma.TransactionClient, 'bodega'>;

export async function bodegaRetoma(db: Db) {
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

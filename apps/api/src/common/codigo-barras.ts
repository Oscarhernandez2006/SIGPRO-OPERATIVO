import { BadRequestException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Código de barras de etiquetas de Rotulado (piezas y canastillas) y de Acondicionamiento.
 *
 * Formato vigente (por orden): la orden, la estación y un consecutivo único de esa estación en la
 * orden, compartido por piezas y canastillas (una canastilla toma el siguiente número de la serie):
 *   pieza o canastilla → OP{orden}{estación}{n:4}   OP4130004 = OP41, estación 3, n.º 4
 * (OC… en acondicionamiento). Qué es (pieza o canastilla) lo dice la tabla donde está el código.
 * Se lee de derecha a izquierda: 4 dígitos de consecutivo, 1 de estación (1-9) y el resto es el
 * número de la orden.
 *
 * Formatos anteriores, que siguen siendo válidos para leer (hay miles impresos):
 *   - por orden con letra: OP{orden}{estación}C{n:4} para canastillas (OP41C0003);
 *   - por estación: 8 dígitos, el primero la estación y los otros 7 su consecutivo (30000012);
 *   - contador general: 8 dígitos "mezclados" (71803401) a partir de una secuencia por planta.
 */
export const CODIGO_BARRAS_LARGO = 8;
export const CODIGO_BARRAS_RE = /^(?:[1-9]\d{7}|O[PC]\d{1,7}[1-9]C?\d{4})$/;
const BASE = 10_000_000n;
const RANGO = 90_000_000n;
const MULT = 61_803_401n;
const MULT_INV = inversoModular(MULT, RANGO);
const MAX_SECUENCIA = Number(RANGO) - 1;

export type TipoCodigoBarras = 'pieza' | 'canastilla' | 'acondicionamiento' | 'acondCanastilla';

function inversoModular(a: bigint, m: bigint): bigint {
  let [g, r] = [m, a % m];
  let [x, s] = [0n, 1n];
  while (r !== 0n) {
    const q = g / r;
    [g, r] = [r, g - q * r];
    [x, s] = [s, x - q * s];
  }
  if (g !== 1n) throw new Error('MULT no es coprimo con el rango de códigos.');
  return ((x % m) + m) % m;
}

export function codigoDesdeSecuencia(n: number): string {
  return String(BASE + (BigInt(n) * MULT) % RANGO);
}

export function secuenciaDesdeCodigo(codigo: string): number {
  return Number(((BigInt(codigo) - BASE) * MULT_INV) % RANGO);
}

/** Reserva y devuelve el siguiente código disponible de la planta. */
export async function siguienteCodigoBarras(db: Db, plantId: string): Promise<string> {
  const { ultimo } = await db.codigoBarrasSecuencia.upsert({
    where: { plantId },
    create: { plantId, ultimo: 1 },
    update: { ultimo: { increment: 1 } },
    select: { ultimo: true },
  });
  if (ultimo > MAX_SECUENCIA) {
    throw new BadRequestException('Se agotaron los códigos de barras de la planta.');
  }
  return codigoDesdeSecuencia(ultimo);
}

/** Último código entregado (para validar que un código enviado por el cliente fue reservado). */
export async function ultimoCodigoBarras(db: Db, plantId: string): Promise<number> {
  const s = await db.codigoBarrasSecuencia.findUnique({ where: { plantId }, select: { ultimo: true } });
  return s?.ultimo ?? 0;
}

export function normalizarCodigoBarras(codigo: string): string {
  const valor = codigo.trim().toUpperCase();
  if (!CODIGO_BARRAS_RE.test(valor)) throw new BadRequestException('Código de barras no válido.');
  return valor;
}

// ---- Formato por orden: OP{orden}{estación}{n}. Piezas 0001-4999 y canastillas 5001-9999 ----

export type PrefijoOrden = 'OP' | 'OC';
/** Clase del código: P pieza, C canastilla. Los anteriores de canastilla llevan la C impresa (OP41C0003). */
export type ClaseCodigo = 'P' | 'C';
const DIGITOS_PESADA = 4;
/**
 * Cada orden y estación lleva dos contadores independientes (no se intercalan): piezas desde 0001
 * y canastillas desde 5001 (BASE_CANASTILLA + n), sin letra y del mismo largo. Los códigos
 * anteriores (serie compartida < 5000 o con C) se siguen leyendo igual.
 */
const BASE_CANASTILLA = 5000;
const MAX_POR_CLASE = BASE_CANASTILLA - 1;

export interface PartesCodigoOrden {
  prefijo: PrefijoOrden;
  orden: number;
  estacion: number;
  /** C si lleva la letra (anteriores) o si el consecutivo es del rango de canastillas (5001+). */
  clase: ClaseCodigo;
  consecutivo: number;
}

export function codigoDeOrden(prefijo: PrefijoOrden, orden: number, estacion: number, consecutivo: number): string {
  return `${prefijo}${orden}${estacion}${String(consecutivo).padStart(DIGITOS_PESADA, '0')}`;
}

/** Descompone un código del formato por orden; null si es de un formato anterior. */
export function partesCodigoOrden(codigo: string): PartesCodigoOrden | null {
  const m = /^(OP|OC)(\d{1,7})([1-9])(C?)(\d{4})$/.exec(codigo.trim().toUpperCase());
  if (!m) return null;
  const consecutivo = Number(m[5]);
  return { prefijo: m[1] as PrefijoOrden, orden: Number(m[2]), estacion: Number(m[3]), clase: m[4] || consecutivo > BASE_CANASTILLA ? 'C' : 'P', consecutivo };
}

/**
 * Reserva el siguiente código de la orden para la estación: pieza (0001-4999) o canastilla
 * (5001-9999), cada una con su propio contador. `ordenId` es el id de la OP o de la OC.
 */
export async function siguienteCodigoOrden(
  db: Db,
  plantId: string,
  prefijo: PrefijoOrden,
  ordenId: string,
  orden: number,
  estacionNombre: string | null | undefined,
  clase: ClaseCodigo,
): Promise<string> {
  const estacion = await estacionParaCodigo(db, plantId, estacionNombre);
  const { ultimo } = await db.codigoBarrasSecuenciaOrden.upsert({
    where: { ordenId_estacion_clase: { ordenId, estacion, clase } },
    create: { ordenId, estacion, clase, ultimo: 1 },
    update: { ultimo: { increment: 1 } },
    select: { ultimo: true },
  });
  if (ultimo > MAX_POR_CLASE) {
    throw new BadRequestException(
      `La estación ${estacion} agotó los ${MAX_POR_CLASE} códigos de ${clase === 'C' ? 'canastilla' : 'pieza'} de la ${prefijo}${orden}.`,
    );
  }
  return codigoDeOrden(prefijo, orden, estacion, clase === 'C' ? BASE_CANASTILLA + ultimo : ultimo);
}

/** Último consecutivo de pieza entregado a la estación en la orden (para validar un código reservado por el cliente). */
export async function ultimoCodigoOrden(db: Db, ordenId: string, estacion: number): Promise<number> {
  const s = await db.codigoBarrasSecuenciaOrden.findUnique({ where: { ordenId_estacion_clase: { ordenId, estacion, clase: 'P' } }, select: { ultimo: true } });
  return s?.ultimo ?? 0;
}

/*
 * Códigos por estación (formato actual): el primer dígito es el número de la estación (1-9)
 * y los otros 7 un consecutivo propio de esa estación: 30000012 = estación 3, código 12.
 * Así se sabe de qué estación salió una etiqueta y dos estaciones nunca generan el mismo
 * código. Los códigos anteriores (contador general) siguen siendo válidos para leer.
 */
export const MAX_ESTACION_CODIGO = 9;
const DIGITOS_CONSECUTIVO = CODIGO_BARRAS_LARGO - 1;
const MAX_CONSECUTIVO_ESTACION = 10 ** DIGITOS_CONSECUTIVO - 1;

/** Número de la estación: los dígitos al final de su nombre (BOV-DESPOSTE3 → 3); sin número = 0. */
export function numeroEstacion(nombre?: string | null): number {
  const m = nombre?.trim().match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

export const SIN_NUMERO_ESTACION =
  'Esta estación no tiene número (1 a 9). Asígnalo en Parámetros estación (⚙ en la pantalla de ingreso).';

/**
 * Valida y devuelve el número de estación con el que se generan los códigos. El número tiene que
 * estar registrado (tabla estacion) a nombre de este equipo: el nombre que manda la app es el del
 * PC (BOV-DESPOSTE3) o el del PC más el número asignado (PC-OFICINA-3).
 */
export async function estacionParaCodigo(db: Db, plantId: string, nombre?: string | null): Promise<number> {
  const n = numeroEstacion(nombre);
  if (n < 1) throw new BadRequestException(SIN_NUMERO_ESTACION);
  if (n > MAX_ESTACION_CODIGO) {
    throw new BadRequestException(
      `La estación ${nombre} tiene el número ${n}; el máximo es ${MAX_ESTACION_CODIGO}.`,
    );
  }
  const registro = await db.estacion.findUnique({
    where: { plantId_numero: { plantId, numero: n } },
    select: { equipo: true },
  });
  const estacion = nombre!.trim().toUpperCase();
  const equipo = registro?.equipo.toUpperCase();
  if (!registro || (estacion !== equipo && estacion !== `${equipo}-${n}`)) {
    throw new BadRequestException(
      registro
        ? `El número ${n} está registrado para la estación ${registro.equipo}, no para ${nombre}. Asigna otro número en Parámetros estación.`
        : `La estación ${nombre} no está registrada con el número ${n}. Asígnalo en Parámetros estación (⚙ en la pantalla de ingreso).`,
    );
  }
  return n;
}

export function codigoDeEstacion(estacion: number, consecutivo: number): string {
  return `${estacion}${String(consecutivo).padStart(DIGITOS_CONSECUTIVO, '0')}`;
}

/** Descompone un código del formato por estación: { estacion, consecutivo }. */
export function partesCodigoEstacion(codigo: string) {
  return { estacion: Number(codigo[0]), consecutivo: Number(codigo.slice(1)) };
}

async function codigoExiste(db: Db, plantId: string, codigo: string) {
  return (await tipoCodigoBarras(db, plantId, codigo)) !== null;
}

/**
 * Reserva y devuelve el siguiente código de la estación. Si por casualidad coincide con un
 * código del contador general anterior, salta al siguiente.
 */
export async function siguienteCodigoEstacion(
  db: Db,
  plantId: string,
  estacionNombre: string | null | undefined,
): Promise<string> {
  const estacion = await estacionParaCodigo(db, plantId, estacionNombre);
  for (;;) {
    const { ultimo } = await db.codigoBarrasSecuenciaEstacion.upsert({
      where: { plantId_estacion: { plantId, estacion } },
      create: { plantId, estacion, ultimo: 1 },
      update: { ultimo: { increment: 1 } },
      select: { ultimo: true },
    });
    if (ultimo > MAX_CONSECUTIVO_ESTACION) {
      throw new BadRequestException(`Se agotaron los códigos de barras de la estación ${estacion}.`);
    }
    const codigo = codigoDeEstacion(estacion, ultimo);
    if (!(await codigoExiste(db, plantId, codigo))) return codigo;
  }
}

/** Último consecutivo entregado a la estación (para validar un código reservado por el cliente). */
export async function ultimoCodigoEstacion(db: Db, plantId: string, estacion: number): Promise<number> {
  const s = await db.codigoBarrasSecuenciaEstacion.findUnique({
    where: { plantId_estacion: { plantId, estacion } },
    select: { ultimo: true },
  });
  return s?.ultimo ?? 0;
}

/**
 * Dice a qué tabla pertenece un código. Como todos salen del mismo contador,
 * a lo sumo una de las cuatro lo tiene. Las piezas borradas (soft-delete) se
 * siguen reconociendo como tales para dar el mensaje correcto.
 */
export async function tipoCodigoBarras(
  db: Db,
  plantId: string,
  codigo: string,
): Promise<TipoCodigoBarras | null> {
  const [pieza, canastilla, acond, acondCanastilla] = await Promise.all([
    db.rotuladoEtiqueta.findFirst({ where: { codigo, plantId }, select: { id: true } }),
    db.rotuladoCanastilla.findFirst({ where: { codigo, plantId }, select: { id: true } }),
    db.acondicionamientoEtiqueta.findFirst({ where: { codigo, plantId }, select: { id: true } }),
    db.acondicionamientoCanastilla.findFirst({ where: { codigo, plantId }, select: { id: true } }),
  ]);
  if (pieza) return 'pieza';
  if (canastilla) return 'canastilla';
  if (acond) return 'acondicionamiento';
  if (acondCanastilla) return 'acondCanastilla';
  return null;
}

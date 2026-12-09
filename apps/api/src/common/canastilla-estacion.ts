import { BadRequestException } from '@nestjs/common';

/**
 * Varias estaciones pueden embalar el mismo producto a la vez: cada una llena su propia
 * canastilla abierta (la estación es el nombre del equipo) y solo ella la cierra.
 */

/** Sin piezas nuevas en este tiempo, otra estación puede cerrarla (equipo apagado o dañado). */
export const CANASTILLA_INACTIVA_MIN = 30;

export const estacionDe = (estacion?: string | null) => estacion?.trim() || null;

/**
 * Filtro de la canastilla abierta de la estación: la suya o, si no tiene, una abierta sin dueño
 * (anteriores al cambio), que la estación adopta al poner su siguiente pieza.
 */
export function abiertaDeEstacion(estacion: string | null) {
  return {
    where: {
      cerradaAt: null,
      ...(estacion ? { OR: [{ estacion }, { estacion: null }] } : { estacion: null }),
    },
    orderBy: { estacion: { sort: 'asc' as const, nulls: 'last' as const } },
  };
}

/** Solo la estación dueña cierra su canastilla, salvo que lleve un rato sin piezas nuevas. */
export function validarDuenoCanastilla(
  canastilla: { numero: number; estacion: string | null },
  estacion: string | null,
  ultimaPiezaAt: Date | null,
) {
  if (!canastilla.estacion || canastilla.estacion === estacion) return;
  const inactiva =
    !ultimaPiezaAt || Date.now() - ultimaPiezaAt.getTime() >= CANASTILLA_INACTIVA_MIN * 60_000;
  if (inactiva) return;
  throw new BadRequestException(
    `La canastilla N.º ${canastilla.numero} es de la estación ${canastilla.estacion}; solo esa estación puede cerrarla ` +
      `(si esa estación no sigue, se puede cerrar desde otra tras ${CANASTILLA_INACTIVA_MIN} min sin piezas nuevas).`,
  );
}

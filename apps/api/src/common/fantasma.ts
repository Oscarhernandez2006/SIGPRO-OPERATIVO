/* El rol desarrollador es mantenimiento del sistema: sus acciones quedan en la base de datos pero
 * no existen para la trazabilidad ni los historiales (no se listan, no cuentan y donde diga
 * "quién" queda vacío). */

export const ROL_FANTASMA = 'desarrollador';

export const esFantasma = (u: { role?: string | null } | null | undefined) => u?.role === ROL_FANTASMA;

/** Nombre que se muestra para un usuario: vacío si es desarrollador. */
export const nombreVisible = (u: { fullName: string; role?: string | null } | null | undefined, porDefecto = '—') => (!u || esFantasma(u) ? porDefecto : u.fullName);
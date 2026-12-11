/**
 * Rutas (claves de permiso en AppUser.modulos) de los módulos del operativo de estaciones.
 * Deben coincidir con `to` en apps/web/src/components/layout/nav-config.tsx. Un usuario sin
 * acceso a ninguno de ellos no puede iniciar sesión en SIGPRO Operativo.
 */
export const MODULOS_OPERATIVOS = [
  '/peso-en-camion',
  '/peso-en-pie',
  '/sacrificio',
  '/pieles',
  '/canal-caliente',
  '/rotulado-desposte',
  '/rotulado-acondicionamiento',
  '/canal-fria',
  '/traslado',
  '/traslado-inyectado',
  '/despacho-caliente',
  '/despacho-frio',
  '/despacho-posta',
] as const;

export function tieneAlgunModuloOperativo(user: { accesoTotal: boolean; modulos: string[] }) {
  return user.accesoTotal || user.modulos.some((m) => (MODULOS_OPERATIVOS as readonly string[]).includes(m));
}

export const SIN_MODULOS_OPERATIVOS =
  'Tu usuario no tiene acceso a ningún módulo del operativo. Pide en Administrativo → Permisos que te asignen los módulos de tu estación.';

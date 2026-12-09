import { navGroups } from '@/components/layout/nav-config';
import { useAuth } from '@/features/auth/auth-context';

/** Lo mínimo del usuario que hace falta para evaluar permisos. */
export interface UsuarioPermisos {
  accesoTotal?: boolean;
  modulos?: string[];
}

/** Ruta del propio módulo de permisos. */
export const MODULO_PERMISOS = '/configuracion/permisos';

/** Ruta de módulo (clave de permiso) a la que pertenece una URL, o null si no es un módulo del menú. */
export function moduloDeRuta(pathname: string): string | null {
  for (const g of navGroups) {
    for (const item of g.items) {
      if (pathname === item.to || pathname.startsWith(`${item.to}/`)) return item.to;
    }
  }
  return null;
}

/** ¿El usuario puede ver/usar el módulo? Las páginas fuera del menú (inicio) siempre se permiten. */
export function tieneModulo(user: UsuarioPermisos | null | undefined, modulo: string | null) {
  if (!modulo) return true;
  if (!user) return false;
  return !!user.accesoTotal || (user.modulos ?? []).includes(modulo);
}

export type Accion = 'editar' | 'eliminar' | 'deshacer' | 'cerrar' | 'anular' | 'reabrir' | 'reimprimir';

/**
 * Acciones de cada módulo (Configuración → Permisos). Tener el módulo da todas
 * sus acciones; las quitadas se guardan en `modulos` como `-<ruta>:<accion>`.
 * El servidor valida las mismas claves (apps/api/src/common/auth/acciones.ts),
 * salvo `reimprimir`, que es solo de pantalla.
 *
 * Cada módulo que se migre desde PLANTA trae aquí sus acciones con las mismas
 * claves, para que los permisos ya guardados en AppUser.modulos sigan valiendo.
 */
export const ACCIONES_MODULO: Record<string, { accion: Accion; label: string }[]> = {
  '/peso-en-camion': [
    { accion: 'editar', label: 'Editar guía' },
    { accion: 'eliminar', label: 'Eliminar guía' },
    { accion: 'cerrar', label: 'Cerrar guía' },
  ],
  '/peso-en-pie': [
    { accion: 'editar', label: 'Editar pesaje' },
    { accion: 'eliminar', label: 'Eliminar pesaje' },
    { accion: 'cerrar', label: 'Cerrar guía' },
  ],
  '/sacrificio': [
    { accion: 'deshacer', label: 'Deshacer animal' },
    { accion: 'cerrar', label: 'Cerrar orden' },
  ],
  '/pieles': [
    { accion: 'editar', label: 'Editar peso de piel' },
    { accion: 'cerrar', label: 'Cerrar lote' },
  ],
  '/canal-caliente': [
    { accion: 'editar', label: 'Editar pieza' },
    { accion: 'reimprimir', label: 'Reimprimir precintos' },
    { accion: 'cerrar', label: 'Cerrar lote' },
  ],
  '/rotulado-desposte': [
    { accion: 'eliminar', label: 'Borrar etiqueta' },
    { accion: 'reimprimir', label: 'Reimprimir etiquetas' },
    { accion: 'cerrar', label: 'Cerrar orden de producción' },
  ],
  '/rotulado-acondicionamiento': [
    { accion: 'eliminar', label: 'Borrar etiqueta' },
    { accion: 'reimprimir', label: 'Reimprimir etiquetas' },
    { accion: 'cerrar', label: 'Cerrar orden de acondicionamiento' },
  ],
  '/canal-fria': [
    { accion: 'eliminar', label: 'Quitar canal del despacho' },
    { accion: 'cerrar', label: 'Cerrar orden' },
  ],
  '/despacho-caliente': [
    { accion: 'eliminar', label: 'Quitar del despacho' },
    { accion: 'cerrar', label: 'Cerrar despacho' },
  ],
  '/despacho-frio': [
    { accion: 'eliminar', label: 'Quitar del despacho' },
    { accion: 'cerrar', label: 'Cerrar despacho' },
  ],
  '/despacho-posta': [
    { accion: 'eliminar', label: 'Quitar del despacho' },
    { accion: 'cerrar', label: 'Cerrar despacho' },
  ],
};

export const accionDenegada = (modulo: string, accion: Accion) => `-${modulo}:${accion}`;

/** ¿El usuario puede hacer esa acción en el módulo? */
export function tieneAccion(user: UsuarioPermisos | null | undefined, modulo: string, accion: Accion) {
  if (!user) return false;
  if (user.accesoTotal) return true;
  const modulos = user.modulos ?? [];
  return modulos.includes(modulo) && !modulos.includes(accionDenegada(modulo, accion));
}

/** Acciones del usuario actual en un módulo: `const puede = usePuede('/canal-caliente'); puede('editar')`. */
export function usePuede(modulo: string) {
  const { user } = useAuth();
  return (accion: Accion) => tieneAccion(user, modulo, accion);
}

/** Nombre del módulo y del permiso tal como aparecen en Configuración → Permisos. */
export function nombrePermiso(modulo: string, accion?: string) {
  const grupo = navGroups.find((g) => g.items.some((i) => i.to === modulo));
  const item = grupo?.items.find((i) => i.to === modulo);
  return {
    grupo: grupo?.title ?? null,
    modulo: item?.label ?? modulo,
    accion: accion ? (ACCIONES_MODULO[modulo]?.find((a) => a.accion === accion)?.label ?? accion) : null,
  };
}

export interface PermisoFaltante {
  modulo: string;
  accion?: string;
}

const EVENTO_SIN_PERMISO = 'sigpro:sin-permiso';

/** Abre el aviso "Para realizar esta acción debes tener el permiso…" (lo muestra AvisoPermiso). */
export function avisarSinPermiso(permiso: PermisoFaltante) {
  window.dispatchEvent(new CustomEvent<PermisoFaltante>(EVENTO_SIN_PERMISO, { detail: permiso }));
}

export function escucharSinPermiso(cb: (p: PermisoFaltante) => void) {
  const h = (e: Event) => cb((e as CustomEvent<PermisoFaltante>).detail);
  window.addEventListener(EVENTO_SIN_PERMISO, h);
  return () => window.removeEventListener(EVENTO_SIN_PERMISO, h);
}

/**
 * Como usePuede, pero `exigir(accion)` además avisa qué permiso falta cuando no lo tiene:
 * `onClick={() => exigir('editar') && abrirEdicion()}`. Los botones se muestran siempre.
 */
export function usePermiso(modulo: string) {
  const puede = usePuede(modulo);
  const exigir = (accion: Accion) => {
    if (puede(accion)) return true;
    avisarSinPermiso({ modulo, accion });
    return false;
  };
  return { puede, exigir };
}

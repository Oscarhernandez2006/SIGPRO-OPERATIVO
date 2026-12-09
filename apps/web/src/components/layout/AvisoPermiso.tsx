import { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { setSinPermisoHandler } from '@/lib/api';
import { escucharSinPermiso, nombrePermiso, type PermisoFaltante } from '@/lib/permisos';

/**
 * Aviso global cuando el usuario intenta algo sin permiso: dice exactamente qué permiso
 * (y de qué módulo) debe pedir que le activen en Configuración → Permisos.
 */
export function AvisoPermiso() {
  const [permiso, setPermiso] = useState<PermisoFaltante | null>(null);

  useEffect(() => escucharSinPermiso(setPermiso), []);

  useEffect(() => {
    setSinPermisoHandler(setPermiso);
    return () => setSinPermisoHandler(null);
  }, []);

  useEffect(() => {
    if (!permiso) return;
    // En captura para que Escape cierre solo este aviso y no el diálogo que esté debajo.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setPermiso(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [permiso]);

  if (!permiso) return null;
  const n = nombrePermiso(permiso.modulo, permiso.accion);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm" onClick={() => setPermiso(null)} aria-hidden />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="aviso-permiso-titulo"
        className="relative z-10 w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl duration-200 animate-in fade-in-0 zoom-in-95"
      >
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <ShieldAlert className="size-5" />
          </div>
          <div className="min-w-0 space-y-2">
            <h2 id="aviso-permiso-titulo" className="text-base font-semibold">Permiso requerido</h2>
            <p className="text-sm text-muted-foreground">
              {n.accion ? 'Para realizar esta acción' : 'Para entrar a este módulo'} debes tener el permiso:
            </p>
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
              {n.grupo && <p className="text-xs text-amber-800">{n.grupo}</p>}
              <p className="font-semibold text-amber-900">
                {n.modulo}
                {n.accion && <> → {n.accion}</>}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">
              Solicita a un administrador que te lo active en Configuración → Permisos.
            </p>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button autoFocus onClick={() => setPermiso(null)}>Entendido</Button>
        </div>
      </div>
    </div>
  );
}

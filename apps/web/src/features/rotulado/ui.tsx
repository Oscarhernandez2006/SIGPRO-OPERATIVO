import { useEffect, useState } from 'react';
import { ChevronDown, Inbox, LoaderCircle, Settings, TriangleAlert } from 'lucide-react';
import { getSavedPrinterName, listPrinters } from '@/lib/device';
import { cn } from '@/lib/utils';

// Clave antigua propia de Rotulado; ahora se usa la impresora de Parámetros estación.
const PRINTER_KEY = 'frigo.rotulado.printer.name';
export const SIN_IMPRESORA = 'No se encontró la impresora de etiquetas (Zebra) en este equipo.';

/**
 * Impresora de etiquetas. Prioridad:
 * 1. La configurada en Configuración → Parámetros estación (vale para todos los módulos).
 * 2. La guardada antes por el propio Rotulado (compatibilidad).
 * 3. La predeterminada del equipo; si no hay, una Zebra/ZDesigner por el nombre.
 */
export function useImpresoraEtiquetas() {
  const [impresora, setImpresora] = useState(
    () => getSavedPrinterName() ?? localStorage.getItem(PRINTER_KEY) ?? '',
  );
  useEffect(() => {
    void listPrinters().then((lista) => {
      const estacion = getSavedPrinterName();
      const propia = localStorage.getItem(PRINTER_KEY);
      const elegida =
        lista.find((p) => p.name === estacion) ??
        lista.find((p) => p.name === propia) ??
        lista.find((p) => p.isDefault) ??
        lista.find((p) => /zebra|zdesigner|zpl|\bz[td]\d/i.test(p.name));
      if (elegida) setImpresora(elegida.name);
    });
  }, []);
  return impresora;
}

/** Caja con la etiqueta sobre el borde. */
export function FieldBox({
  label,
  children,
  className,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative rounded-lg border border-input bg-card px-3 pb-1 pt-2 transition-colors focus-within:border-primary',
        className,
      )}
    >
      <span className="absolute -top-2 left-2.5 max-w-[90%] truncate bg-card px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {typeof label === 'string' ? label.replace(/:\s*$/, '') : label}
      </span>
      {children}
    </div>
  );
}

/** Bodega destino de la etiqueta como lista desplegable (ocupa poco alto en pantallas táctiles). */
export function SelectBodega({
  bodegas,
  cargando,
  value,
  onChange,
  className,
}: {
  bodegas: { id: string; code: number | string; nombre: string }[];
  cargando?: boolean;
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bodega</span>
      {cargando ? (
        <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
      ) : !bodegas.length ? (
        <p className="text-sm text-muted-foreground">
          El cliente no tiene bodegas activas (Administrativo → Clientes → Bodegas).
        </p>
      ) : (
        <div className="relative">
          <select
            value={value}
            onChange={(e) => onChange(e.target.value)}
            aria-label="Bodega"
            className="h-10 w-full appearance-none rounded-lg border border-border bg-card pl-3 pr-9 text-sm font-semibold uppercase outline-none transition-colors focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20"
          >
            {bodegas.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} - {b.nombre}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
      )}
    </div>
  );
}

/** Aviso cuando el equipo no tiene número de estación: el servidor no deja etiquetar sin él. */
export function AvisoSinEstacion({ hostname }: { hostname: string | null }) {
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
      <TriangleAlert className="size-5 shrink-0 text-amber-500" />
      <span>
        El equipo {hostname ?? 'sin nombre'} no tiene número de estación (1 a 9), así que no puede etiquetar. Asígnalo
        en Parámetros estación: botón <Settings className="inline size-4 align-text-bottom" /> arriba a la derecha en la
        pantalla de ingreso.
      </span>
    </div>
  );
}

export function Mensaje({ text }: { text: string }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
      <Inbox className="size-8" />
      <p className="max-w-sm text-sm">{text}</p>
    </div>
  );
}

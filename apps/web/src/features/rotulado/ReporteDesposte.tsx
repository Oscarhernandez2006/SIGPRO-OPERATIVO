import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, Lock, Store } from 'lucide-react';
import { usePermiso } from '@/lib/permisos';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Numpad } from '@/components/ui/numpad';
import {
  useCerrarOrdenProduccion,
  usePreparacion,
  useReporteRotulado,
  type EtiquetaReporte,
  type OrdenProduccion,
} from '../registrar/orden-produccion-api';
import { Mensaje } from './ui';

const kg = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const COLUMNAS = ['Código', 'Producto', 'Empaque', 'Conservación', 'Piezas', 'Canast.', 'Bruto (kg)', 'Tara (kg)', 'Neto (kg)'];

type FilaProducto = {
  clave: string;
  codigo: string;
  nombre: string;
  empaque: string;
  conservacion: string;
  piezas: number;
  canastillas: number;
  sobrantes: number;
  brutoKg: number;
  taraKg: number;
  netoKg: number;
};

/** Consolida las etiquetas de una tienda por producto. */
function porProducto(filas: EtiquetaReporte[]): FilaProducto[] {
  const mapa = new Map<string, FilaProducto & { canast: Set<number> }>();
  for (const e of filas) {
    const clave = `${e.productoCodigo}|${e.empaque}|${e.conservacion} ${e.temperatura}`;
    const p = mapa.get(clave) ?? {
      clave,
      codigo: e.productoCodigo,
      nombre: e.productoNombre,
      empaque: e.empaque,
      conservacion: `${e.conservacion} ${e.temperatura}`.trim(),
      piezas: 0,
      canastillas: 0,
      sobrantes: 0,
      brutoKg: 0,
      taraKg: 0,
      netoKg: 0,
      canast: new Set<number>(),
    };
    p.piezas += 1;
    if (e.sobrante) p.sobrantes += 1;
    if (e.canastillaNumero !== null) p.canast.add(e.canastillaNumero);
    p.brutoKg += e.brutoKg;
    p.taraKg += e.taraKg;
    p.netoKg += e.netoKg;
    mapa.set(clave, p);
  }
  return [...mapa.values()]
    .map(({ canast, ...p }) => ({ ...p, canastillas: canast.size }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}
/** Reporte de Rotulado Desposte: lo etiquetado de la orden, por tienda y consolidado por producto. */
export function ReporteDesposte({
  orden,
  prefijo,
  onCerrada,
}: {
  orden: OrdenProduccion;
  prefijo: string;
  /** Se invoca tras cerrar la orden para salir de ella en la página. */
  onCerrada?: () => void;
}) {
  const reporte = useReporteRotulado(orden.id);
  const prep = usePreparacion(orden.id);
  const cerrar = useCerrarOrdenProduccion();
  const { exigir } = usePermiso('/rotulado-desposte');
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [pidiendoAuth, setPidiendoAuth] = useState(false);
  const [pin, setPin] = useState('');
  const [errorPin, setErrorPin] = useState<string | null>(null);
  const [errorCierre, setErrorCierre] = useState<string | null>(null);

  async function cerrarOrden() {
    if (pin.length < 4 || cerrar.isPending) return;
    setErrorPin(null);
    setErrorCierre(null);
    try {
      await cerrar.mutateAsync({ id: orden.id, pin });
      setPidiendoAuth(false);
      setPin('');
      onCerrada?.();
    } catch (error) {
      const msg = (error as { response?: { data?: { message?: string | string[] } } }).response?.data?.message;
      const texto = (Array.isArray(msg) ? msg.join(' ') : msg) || 'No se pudo cerrar la orden.';
      setPin('');
      // Un PIN equivocado se muestra en el diálogo; otros errores (canastillas abiertas…) abajo.
      if (/PIN/i.test(texto)) setErrorPin(texto);
      else {
        setPidiendoAuth(false);
        setErrorCierre(texto);
      }
    }
  }

  const grupos = useMemo(() => {
    const porTienda = new Map<string, { codigo: string; nombre: string; filas: EtiquetaReporte[] }>();
    // Primero las tiendas preparadas (aunque aún no tengan etiquetas).
    for (const t of prep.data?.tiendas ?? []) {
      porTienda.set(t.tiendaId, { codigo: t.codigo, nombre: t.nombre, filas: [] });
    }
    for (const e of reporte.data ?? []) {
      const g = porTienda.get(e.tiendaId) ?? { codigo: e.tiendaCodigo, nombre: e.tiendaNombre, filas: [] };
      g.filas.push(e);
      porTienda.set(e.tiendaId, g);
    }
    return [...porTienda.entries()]
      .map(([tiendaId, g]) => ({ tiendaId, ...g }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }));
  }, [reporte.data, prep.data]);

  if (reporte.isLoading || prep.isLoading) {
    return (
      <div className="flex h-full min-h-40 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    );
  }
  if (!grupos.length) return <Mensaje text="La orden no tiene tiendas preparadas ni productos etiquetados." />;

  function toggle(id: string) {
    setAbiertas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const totalEtiquetas = reporte.data?.length ?? 0;

  return (
    <div className="flex flex-col">
    <ul className="flex flex-col gap-2 p-2">
      {grupos.map((g) => {
        const abierta = abiertas.has(g.tiendaId);
        const netoTotal = g.filas.reduce((s, e) => s + e.netoKg, 0);
        const canastillas = new Set(g.filas.map((e) => e.canastillaNumero).filter((n) => n !== null)).size;
        const productos = new Set(g.filas.map((e) => e.productoCodigo)).size;
        return (
          <li key={g.tiendaId} className="rounded-sm border-2 border-border">
            <button
              onClick={() => toggle(g.tiendaId)}
              className={cn(
                'flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 text-left text-base font-medium transition-colors sm:px-4 sm:text-lg',
                abierta ? 'bg-sky-100' : 'bg-card hover:bg-muted/50',
              )}
            >
              {abierta ? <ChevronDown className="size-5 shrink-0" /> : <ChevronRight className="size-5 shrink-0" />}
              <Store className="size-5 shrink-0 text-muted-foreground" />
              <span className="font-bold tabular-nums">
                {prefijo}-{g.codigo}
              </span>
              <span className="uppercase">{g.nombre}</span>
              <span className="ml-auto flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold tabular-nums text-muted-foreground">
                <span>{productos} prod.</span>
                <span>{g.filas.length} pzs</span>
                <span>{canastillas} canast.</span>
                <span className="text-emerald-700">{kg(netoTotal)} kg</span>
              </span>
            </button>
            {abierta &&
              (g.filas.length === 0 ? (
                <p className="border-t-2 border-border px-4 py-4 text-sm text-muted-foreground">
                  Aún no hay productos etiquetados para esta tienda.
                </p>
              ) : (
                <div className="scrollbar-app max-h-[420px] overflow-auto border-t-2 border-border">
                  <table className="w-full border-collapse whitespace-nowrap text-xs tabular-nums">
                    <thead className="sticky top-0 z-10 bg-muted">
                      <tr className="text-left font-semibold uppercase text-muted-foreground">
                        {COLUMNAS.map((c) => (
                          <th key={c} className="px-2 py-1.5">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {porProducto(g.filas).map((p) => (
                        <tr key={p.clave} className="border-b border-border odd:bg-muted/30">
                          <td className="px-2 py-1.5 font-semibold">{p.codigo}</td>
                          <td className="px-2 py-1.5 font-medium uppercase">
                            {p.nombre}
                            {p.sobrantes > 0 && (
                              <span className="ml-1.5 rounded-sm bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">
                                {p.sobrantes} SOBRANTE{p.sobrantes > 1 ? 'S' : ''}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5">{p.empaque}</td>
                          <td className="px-2 py-1.5 uppercase">{p.conservacion}</td>
                          <td className="px-2 py-1.5 text-right font-semibold">{p.piezas}</td>
                          <td className="px-2 py-1.5 text-right">{p.canastillas || '—'}</td>
                          <td className="px-2 py-1.5 text-right">{kg(p.brutoKg)}</td>
                          <td className="px-2 py-1.5 text-right">{kg(p.taraKg)}</td>
                          <td className="px-2 py-1.5 text-right font-bold text-emerald-700">{kg(p.netoKg)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="sticky bottom-0 bg-muted font-bold">
                      <tr>
                        <td className="px-2 py-1.5 uppercase" colSpan={4}>
                          Total tienda
                        </td>
                        <td className="px-2 py-1.5 text-right">{g.filas.length}</td>
                        <td className="px-2 py-1.5 text-right">{canastillas || '—'}</td>
                        <td className="px-2 py-1.5 text-right">{kg(g.filas.reduce((s, e) => s + e.brutoKg, 0))}</td>
                        <td className="px-2 py-1.5 text-right">{kg(g.filas.reduce((s, e) => s + e.taraKg, 0))}</td>
                        <td className="px-2 py-1.5 text-right text-emerald-700">{kg(netoTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ))}
          </li>
        );
      })}
    </ul>

    {/* Cierre explícito de la orden: requiere código de autorización. */}
    <div className="mx-2 mb-2 flex flex-col gap-2 rounded-sm border-2 border-border bg-card p-3">
      {errorCierre && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          {errorCierre}
        </p>
      )}
      <button
        type="button"
        disabled={cerrar.isPending || !totalEtiquetas}
        onClick={() => exigir('cerrar') && setPidiendoAuth(true)}
        className={cn(
          'flex h-14 w-full items-center justify-center gap-3 rounded-sm text-lg font-semibold text-white transition-colors',
          'bg-red-700 hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50',
        )}
      >
        {cerrar.isPending ? <LoaderCircle className="size-5 animate-spin" /> : <Lock className="size-5" />}
        Cerrar orden
      </button>
      <p className="text-center text-xs text-muted-foreground">
        La orden deja de aceptar etiquetas y sale de Rotulado. Solo la cierra un supervisor con su PIN.
      </p>
    </div>

    <Dialog
      open={pidiendoAuth}
      onClose={() => {
        if (cerrar.isPending) return;
        setPidiendoAuth(false);
        setPin('');
        setErrorPin(null);
      }}
      title="Cerrar orden de producción"
      className="max-w-2xl"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void cerrarOrden();
        }}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Se cerrará la orden con <b className="text-foreground">{totalEtiquetas}</b> etiqueta(s). Ingresa el PIN de
            un <b className="text-foreground">supervisor</b>; quedará registrado quién y cuándo la cerró.
          </p>
          <Input
            autoFocus
            type="password"
            inputMode="numeric"
            autoComplete="off"
            aria-label="PIN de supervisor"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 12))}
            placeholder="PIN"
            className="h-12 text-center text-2xl tracking-[0.5em]"
          />
          {errorPin && <p className="text-sm font-medium text-destructive">{errorPin}</p>}
          <div className="mt-auto flex gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-12 flex-1"
              disabled={cerrar.isPending}
              onClick={() => {
                setPidiendoAuth(false);
                setPin('');
                setErrorPin(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" className="h-12 flex-1" disabled={cerrar.isPending || pin.length < 4}>
              {cerrar.isPending ? <LoaderCircle className="size-4 animate-spin" /> : <Lock className="size-4" />}
              Cerrar orden
            </Button>
          </div>
        </div>
        <Numpad
          disabled={cerrar.isPending}
          onDigit={(dg) => setPin((p) => (p + dg).slice(0, 12))}
          onBackspace={() => setPin((p) => p.slice(0, -1))}
          onClear={() => setPin('')}
        />
      </form>
    </Dialog>
    </div>
  );
}

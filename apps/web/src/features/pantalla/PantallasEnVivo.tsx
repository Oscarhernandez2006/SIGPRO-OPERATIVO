import { useEffect, useRef, useState } from 'react';
import { Expand, LoaderCircle, Maximize2, MonitorOff, MonitorPlay, Pause, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { EstacionRegistrada } from '@/features/device/device-context';
import { usePantallas } from './PantallasProvider';

const key = (e: string) => e.trim().toUpperCase();

function Video({ stream, className, controls }: { stream: MediaStream | undefined; className?: string; controls?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== (stream ?? null)) ref.current.srcObject = stream ?? null;
  }, [stream]);
  return <video ref={ref} autoPlay muted playsInline controls={controls} className={className} />;
}

/** Una pantalla: video en vivo con estado, nombre y botón para expandir. */
export function PantallaTile({
  estacion,
  onExpandir,
  grande,
  autoIniciar = true,
}: {
  estacion: EstacionRegistrada;
  onExpandir?: () => void;
  grande?: boolean;
  autoIniciar?: boolean;
}) {
  const api = usePantallas();
  const k = key(estacion.equipo);
  const enLinea = !!api?.enLinea.includes(k);
  const stream = api?.streams[k];
  const estado = api?.estados[k];
  const activa = !!estado && estado.estado !== 'error';

  const estadoActual = estado?.estado;
  useEffect(() => {
    if (autoIniciar && api && enLinea && !estadoActual) api.ver(k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoIniciar, enLinea, api?.conectado, estadoActual]);

  // Al desmontar el tile deja de pedir la pantalla (ahorra red en la estación). Solo al desmontar:
  // el objeto `api` cambia con cada estado y no debe disparar esta limpieza.
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => () => apiRef.current?.dejar(k), [k]);

  return (
    <div className={cn('group relative overflow-hidden rounded-xl border border-border bg-slate-950 text-white', grande ? 'aspect-video' : 'aspect-video')}>
      {stream ? (
        <Video stream={stream} className="size-full object-contain" />
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-2 text-slate-400">
          {!api?.conectado ? (
            <><LoaderCircle className="size-6 animate-spin" /><span className="text-xs">Conectando al servidor…</span></>
          ) : !enLinea ? (
            <><MonitorOff className="size-7" /><span className="text-xs">Sin app abierta en la estación</span></>
          ) : estado?.estado === 'error' ? (
            <><MonitorOff className="size-7 text-red-400" /><span className="px-3 text-center text-xs text-red-300">{estado.error}</span></>
          ) : (
            <><LoaderCircle className="size-6 animate-spin" /><span className="text-xs">Pidiendo pantalla…</span></>
          )}
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/70 to-transparent px-3 py-2 text-xs">
        <span className="inline-flex size-6 items-center justify-center rounded bg-white/15 font-bold tabular-nums">{estacion.numero}</span>
        <span className="truncate font-semibold">{estacion.equipo}</span>
        {stream && <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase"><span className="size-1.5 animate-pulse rounded-full bg-white" /> En vivo</span>}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 bg-gradient-to-t from-black/70 to-transparent px-2 py-2 opacity-0 transition-opacity group-hover:opacity-100">
        {enLinea && (
          <Button size="sm" variant="ghost" className="h-8 text-white hover:bg-white/15 hover:text-white" onClick={() => (activa ? api?.dejar(k) : api?.ver(k))}>
            {activa ? <Pause className="size-4" /> : <Play className="size-4" />}
            {activa ? 'Pausar' : 'Ver'}
          </Button>
        )}
        {onExpandir && stream && (
          <Button size="sm" variant="ghost" className="h-8 text-white hover:bg-white/15 hover:text-white" onClick={onExpandir}>
            <Expand className="size-4" /> Expandir
          </Button>
        )}
      </div>
      {onExpandir && stream && <button type="button" aria-label={`Expandir pantalla de ${estacion.equipo}`} onClick={onExpandir} className="absolute inset-0 cursor-zoom-in" />}
    </div>
  );
}

/** Pantalla expandida a toda la ventana (Esc o X para cerrar). */
export function PantallaExpandida({ estacion, onCerrar }: { estacion: EstacionRegistrada; onCerrar: () => void }) {
  const api = usePantallas();
  const k = key(estacion.equipo);
  const stream = api?.streams[k];
  const [pantallaCompleta, setPantallaCompleta] = useState(false);
  const cont = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCerrar();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCerrar]);

  async function alternarPantallaCompleta() {
    if (!document.fullscreenElement) {
      await cont.current?.requestFullscreen?.().catch(() => {});
      setPantallaCompleta(true);
    } else {
      await document.exitFullscreen().catch(() => {});
      setPantallaCompleta(false);
    }
  }

  return (
    <div ref={cont} className="fixed inset-0 z-[60] flex flex-col bg-black text-white">
      <div className="flex h-12 shrink-0 items-center gap-3 bg-black/80 px-4">
        <MonitorPlay className="size-5 text-red-500" />
        <span className="inline-flex size-7 items-center justify-center rounded bg-white/15 font-bold tabular-nums">{estacion.numero}</span>
        <span className="font-semibold">{estacion.equipo}</span>
        <span className="font-mono text-xs text-slate-400">{estacion.ip ?? ''}</span>
        {stream && <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase"><span className="size-1.5 animate-pulse rounded-full bg-white" /> En vivo</span>}
        <div className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/15 hover:text-white" onClick={() => void alternarPantallaCompleta()}>
            <Maximize2 className="size-4" /> {pantallaCompleta ? 'Salir de pantalla completa' : 'Pantalla completa'}
          </Button>
          <Button size="sm" variant="ghost" className="text-white hover:bg-white/15 hover:text-white" onClick={onCerrar}>
            <X className="size-4" /> Cerrar
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {stream ? (
          <Video stream={stream} className="size-full object-contain" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 text-slate-400">
            <LoaderCircle className="size-8 animate-spin" />
            <span className="text-sm">{api?.estados[k]?.estado === 'error' ? api.estados[k].error : 'Conectando con la estación…'}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Cuadrícula con las pantallas de las estaciones; clic en una para expandirla. */
export function PantallasEnVivo({ estaciones, onSeleccionar }: { estaciones: EstacionRegistrada[]; onSeleccionar?: (numero: number) => void }) {
  const api = usePantallas();
  const [expandida, setExpandida] = useState<EstacionRegistrada | null>(null);
  const [verTodas, setVerTodas] = useState(false);
  const disponibles = estaciones.filter((e) => api?.enLinea.includes(key(e.equipo)));
  const MAX_AUTO = 8;
  const mostrar = verTodas ? disponibles : disponibles.slice(0, MAX_AUTO);

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <MonitorPlay className="size-5" />
        <h2 className="text-lg font-semibold">Pantallas en vivo</h2>
        <span className="text-sm text-muted-foreground">
          {api?.conectado ? `${disponibles.length} estación(es) transmitiendo` : 'Conectando…'}
        </span>
        {disponibles.length > MAX_AUTO && (
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => setVerTodas((v) => !v)}>
            {verTodas ? `Mostrar solo ${MAX_AUTO}` : `Ver todas (${disponibles.length})`}
          </Button>
        )}
      </div>
      {disponibles.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          Ninguna estación tiene la app abierta en este momento. En cuanto alguien abra SIGPRO en una estación, su pantalla aparece aquí.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {mostrar.map((e) => (
            <div key={e.numero} className="space-y-1">
              <PantallaTile estacion={e} onExpandir={() => setExpandida(e)} />
              {onSeleccionar && (
                <button type="button" onClick={() => onSeleccionar(e.numero)} className="text-xs text-primary hover:underline">
                  Ver ficha de la estación
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        El video va directo de la estación a este equipo por la red de la planta. En la estación aparece un aviso de que su pantalla está siendo vista.
      </p>
      {expandida && <PantallaExpandida estacion={expandida} onCerrar={() => setExpandida(null)} />}
    </Card>
  );
}

/** Pantalla de una sola estación (ficha remota), con botón de expandir. */
export function PantallaDeEstacion({ estacion }: { estacion: EstacionRegistrada }) {
  const [expandida, setExpandida] = useState(false);
  return (
    <Card className="space-y-3 p-5">
      <div className="flex items-center gap-2">
        <MonitorPlay className="size-5" />
        <h2 className="text-lg font-semibold">Pantalla en vivo</h2>
      </div>
      <div className="mx-auto max-w-3xl">
        <PantallaTile estacion={estacion} grande onExpandir={() => setExpandida(true)} />
      </div>
      {expandida && <PantallaExpandida estacion={estacion} onCerrar={() => setExpandida(false)} />}
    </Card>
  );
}

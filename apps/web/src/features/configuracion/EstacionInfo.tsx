import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Globe,
  LoaderCircle,
  MonitorSmartphone,
  Network,
  Power,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { API_BASE_URL, api } from '@/lib/api';
import { fmtRustdeskId, getSavedPrinterName, getSavedScaleBaud, getSavedScalePort, type LocalDeviceInfo, type RustdeskInfo } from '@/lib/device';
import { cn } from '@/lib/utils';
import { ENCENDIDA_HASTA_MS, numeroDeNombre, useDevice, type EstacionRegistrada, type InfoReporte } from '@/features/device/device-context';

// ---------- utilidades ----------

const fmtFecha = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'medium' }) : '—';

/** RustDesk que reportó una estación (lo que viaja en Estacion.info.rustdesk). */
type RustdeskReporte = Pick<RustdeskInfo, 'id' | 'version' | 'servicio'> | null | undefined;
/** undefined = la estación reporta con una app antigua que aún no manda el dato; null = sin RustDesk. */
const rustdeskDe = (i: InfoReporte) => i.rustdesk as RustdeskReporte;

/** Solo el ID (o un estado corto) para cabeceras y tablas. */
function rustdeskIdCorto(r: RustdeskReporte | RustdeskInfo | null | undefined) {
  if (r === undefined) return '—';
  if (r === null || ('instalado' in r && !r.instalado)) return 'no instalado';
  return fmtRustdeskId(r.id) ?? 'sin ID aún';
}

/** Texto corto del estado de RustDesk para fichas e informes. */
function rustdeskTexto(r: RustdeskReporte | RustdeskInfo | null | undefined, reporto: boolean) {
  if (r === undefined) return reporto ? 'Sin dato (app de escritorio antigua)' : '—';
  if (r === null || ('instalado' in r && !r.instalado)) return 'No instalado';
  if (!r.id) return r.servicio && r.servicio !== 'Running' ? `Instalado · servicio ${r.servicio}` : 'Instalado · sin ID aún';
  return `${fmtRustdeskId(r.id)}${r.version ? ` · v${r.version}` : ''}${r.servicio && r.servicio !== 'Running' ? ` · servicio ${r.servicio}` : ''}`;
}

function haceCuanto(iso: string | null | undefined) {
  if (!iso) return 'nunca';
  const seg = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seg < 60) return `hace ${seg} s`;
  const min = Math.round(seg / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

function duracion(seg: number | undefined) {
  if (seg == null) return '—';
  const d = Math.floor(seg / 86400);
  const h = Math.floor((seg % 86400) / 3600);
  const m = Math.floor((seg % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

const mb = (v: number | undefined) => (v == null ? '—' : v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${v} MB`);

/** Mide la conexión con el API: estado, latencia y hora del servidor. */
export async function probarServidor() {
  const inicio = performance.now();
  try {
    const r = await api.get<{ servidor?: { hora: string } }>('/estaciones', { timeout: 5000 });
    const ms = Math.round(performance.now() - inicio);
    const hora = r.data?.servidor?.hora ?? null;
    return { ok: true as const, ms, hora, desfaseMs: hora ? new Date(hora).getTime() - Date.now() + ms / 2 : null };
  } catch (err) {
    return { ok: false as const, ms: Math.round(performance.now() - inicio), error: (err as Error)?.message ?? 'error' };
  }
}

// ---------- piezas visuales ----------

function Dato({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={cn('truncate text-sm font-medium text-foreground', mono && 'font-mono')} title={typeof children === 'string' ? children : undefined}>
        {children ?? '—'}
      </dd>
    </div>
  );
}

function Chip({ tono, children }: { tono: 'ok' | 'aviso' | 'error' | 'neutro'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold',
        tono === 'ok' && 'bg-emerald-100 text-emerald-800',
        tono === 'aviso' && 'bg-amber-100 text-amber-800',
        tono === 'error' && 'bg-red-100 text-red-700',
        tono === 'neutro' && 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

/** Cabecera: número grande, nombre de la estación y estado del registro. */
export function EstacionResumen({ autorizadoPor }: { autorizadoPor?: { fullName: string; documentId: string } }) {
  const { hostname, estacion, numeroEstacion, registro, equipo, cargando, errorRegistro } = useDevice();
  const desktop = !!equipo;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-5 p-5">
        <div
          className={cn(
            'flex size-20 shrink-0 flex-col items-center justify-center rounded-2xl border-2 shadow-sm',
            numeroEstacion ? 'border-primary bg-primary text-primary-foreground' : 'border-dashed border-border bg-muted text-muted-foreground',
          )}
        >
          <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">Estación</span>
          <span className="text-4xl font-bold leading-none tabular-nums">{numeroEstacion || '—'}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-2xl font-semibold tracking-tight">{estacion ?? hostname ?? 'Equipo sin nombre'}</h2>
            {cargando ? (
              <Chip tono="neutro"><LoaderCircle className="size-3 animate-spin" /> Consultando…</Chip>
            ) : errorRegistro ? (
              <Chip tono="error"><WifiOff className="size-3" /> Sin servidor</Chip>
            ) : numeroEstacion ? (
              <Chip tono="ok"><CheckCircle2 className="size-3" /> Registrada</Chip>
            ) : (
              <Chip tono="aviso">Sin número de estación</Chip>
            )}
            {!desktop && <Chip tono="neutro">Navegador</Chip>}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
            <Dato label="Equipo (PC)">{hostname ?? '—'}</Dato>
            <Dato label="IP" mono>{equipo?.ip ?? registro?.ip ?? '—'}</Dato>
            <Dato label="MAC" mono>{equipo?.primaryMac ?? registro?.mac ?? '—'}</Dato>
            <Dato label="ID RustDesk" mono>{equipo ? rustdeskIdCorto(equipo.rustdesk) : rustdeskIdCorto(rustdeskDe((registro?.info ?? {}) as InfoReporte))}</Dato>
            <Dato label="Número asignado por">{registro?.asignadoPor ?? (numeroEstacion ? 'Registro inicial' : '—')}</Dato>
          </dl>
        </div>
      </div>
      {autorizadoPor && (
        <div className="flex items-center gap-2 border-t border-border bg-muted/40 px-5 py-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 text-primary" />
          Sesión de configuración autorizada por <span className="font-semibold text-foreground">{autorizadoPor.fullName}</span> · CC {autorizadoPor.documentId}
        </div>
      )}
    </Card>
  );
}

/** Estado de la conexión con el API en vivo: ping cada pocos segundos, latencia actual/promedio/máxima. */
const PING_MS = 3000;
const MUESTRAS = 20;

export function ConexionServidor() {
  const [muestras, setMuestras] = useState<{ ms: number; ok: boolean }[]>([]);
  const [ultimo, setUltimo] = useState<Awaited<ReturnType<typeof probarServidor>> | null>(null);
  const [enVivo, setEnVivo] = useState(true);
  const [probando, setProbando] = useState(false);

  const probar = useCallback(async () => {
    setProbando(true);
    const r = await probarServidor();
    setUltimo(r);
    setMuestras((v) => [...v, { ms: r.ms, ok: r.ok }].slice(-MUESTRAS));
    setProbando(false);
  }, []);

  useEffect(() => {
    void probar();
    if (!enVivo) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void probar();
    }, PING_MS);
    return () => clearInterval(timer);
  }, [probar, enVivo]);

  const buenas = muestras.filter((m) => m.ok);
  const prom = buenas.length ? Math.round(buenas.reduce((a, m) => a + m.ms, 0) / buenas.length) : null;
  const max = buenas.length ? Math.max(...buenas.map((m) => m.ms)) : null;
  const perdidas = muestras.length - buenas.length;
  const escala = Math.max(300, max ?? 0);

  const desfase = ultimo?.ok ? ultimo.desfaseMs : null;
  const desfaseSeg = desfase == null ? null : Math.round(desfase / 1000);
  const relojOk = desfaseSeg == null || Math.abs(desfaseSeg) <= 60;
  const tono = (ms: number) => (ms < 150 ? 'ok' : ms < 500 ? 'aviso' : 'error');
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2">
        <Server className="size-5" />
        <h2 className="text-lg font-semibold">Conexión con el servidor</h2>
        <span className="ml-auto flex items-center gap-2">
          {ultimo?.ok ? (
            <Chip tono={tono(ultimo.ms)}>
              <Wifi className="size-3" /> En línea · {ultimo.ms} ms
            </Chip>
          ) : ultimo ? (
            <Chip tono="error"><WifiOff className="size-3" /> Sin conexión</Chip>
          ) : (
            <Chip tono="neutro"><LoaderCircle className="size-3 animate-spin" /> Probando…</Chip>
          )}
          {enVivo && <span className="relative flex size-2.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" /></span>}
        </span>
      </div>

      {/* Gráfica de latencia */}
      <div className="rounded-lg border border-border bg-muted/30 p-3">
        <div className="flex h-16 items-end gap-1" aria-label="Latencia de las últimas muestras">
          {Array.from({ length: MUESTRAS }).map((_, i) => {
            const m = muestras[muestras.length - MUESTRAS + i];
            if (!m) return <div key={i} className="flex-1 rounded-sm bg-border/40" style={{ height: 2 }} />;
            const h = m.ok ? Math.max(4, Math.round((m.ms / escala) * 60)) : 60;
            const t = m.ok ? tono(m.ms) : 'error';
            return (
              <div
                key={i}
                title={m.ok ? `${m.ms} ms` : 'sin respuesta'}
                className={cn('flex-1 rounded-sm', t === 'ok' && 'bg-emerald-500', t === 'aviso' && 'bg-amber-500', t === 'error' && 'bg-red-500/70')}
                style={{ height: h }}
              />
            );
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span>Actual: <b className="text-foreground">{ultimo?.ok ? `${ultimo.ms} ms` : '—'}</b></span>
          <span>Promedio: <b className="text-foreground">{prom != null ? `${prom} ms` : '—'}</b></span>
          <span>Máxima: <b className="text-foreground">{max != null ? `${max} ms` : '—'}</b></span>
          <span>Perdidas: <b className={cn(perdidas ? 'text-red-600' : 'text-foreground')}>{perdidas}/{muestras.length}</b></span>
          <span className="ml-auto">cada {PING_MS / 1000} s</span>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        <Dato label="Servidor (API)" mono>{API_BASE_URL}</Dato>
        <Dato label="Hora del servidor">{ultimo?.ok ? fmtFecha(ultimo.hora) : '—'}</Dato>
        <Dato label="Reloj del equipo">
          {desfaseSeg == null ? '—' : relojOk ? `Sincronizado (${desfaseSeg >= 0 ? '+' : ''}${desfaseSeg} s)` : `Desfasado ${desfaseSeg >= 0 ? '+' : ''}${desfaseSeg} s`}
        </Dato>
      </dl>
      {ultimo && !ultimo.ok && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
          No responde el servidor en {API_BASE_URL}: {ultimo.error}. Revisa la red del equipo o la VPN.
        </div>
      )}
      {!relojOk && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          El reloj de este equipo difiere del servidor en {Math.abs(desfaseSeg!)} s: las horas de las etiquetas pueden salir corridas. Ajusta la hora de Windows.
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setEnVivo((v) => !v)}>
          <Activity className="size-4" />
          {enVivo ? 'Pausar monitoreo' : 'Reanudar monitoreo'}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void probar()} disabled={probando}>
          <RefreshCw className={cn('size-4', probando && 'animate-spin')} />
          Probar ahora
        </Button>
      </div>
    </Card>
  );
}

/** Ficha técnica del equipo según lo que reporta la app de escritorio. */
export function InfoEquipo() {
  const { equipo } = useDevice();
  if (!equipo) {
    return (
      <Card className="space-y-2 p-5">
        <div className="flex items-center gap-2">
          <MonitorSmartphone className="size-5" />
          <h2 className="text-lg font-semibold">Información del equipo</h2>
        </div>
        <p className="text-sm text-muted-foreground">
          Disponible solo en la app de escritorio instalada en la estación (el navegador no puede leer el hardware).
        </p>
      </Card>
    );
  }
  const antigua = !equipo.so;
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2">
        <MonitorSmartphone className="size-5" />
        <h2 className="text-lg font-semibold">Información del equipo</h2>
        {antigua && <Chip tono="aviso">App de escritorio antigua: actualízala para ver todo</Chip>}
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3 xl:grid-cols-4">
        <Dato label="Sistema operativo">{equipo.so ? `${equipo.so.tipo} ${equipo.so.version}` : equipo.platform}</Dato>
        <Dato label="Arquitectura">{equipo.so?.arquitectura ?? '—'}</Dato>
        <Dato label="Usuario de Windows">{equipo.usuario ?? '—'}</Dato>
        <Dato label="Encendido desde hace">{duracion(equipo.encendidoSeg)}</Dato>
        <Dato label="Procesador">{equipo.cpu ? `${equipo.cpu.modelo ?? 'CPU'} · ${equipo.cpu.nucleos} núcleos` : '—'}</Dato>
        <Dato label="Memoria RAM">{equipo.memoria ? `${mb(equipo.memoria.libreMb)} libres de ${mb(equipo.memoria.totalMb)}` : '—'}</Dato>
        <Dato label="Pantallas">
          {equipo.pantallas?.length
            ? equipo.pantallas.map((p) => `${p.ancho}×${p.alto}${p.escala !== 1 ? ` @${p.escala}x` : ''}${p.tactil ? ' táctil' : ''}`).join(' · ')
            : '—'}
        </Dato>
        <Dato label="Zona horaria">{equipo.zonaHoraria ?? Intl.DateTimeFormat().resolvedOptions().timeZone}</Dato>
        <Dato label="Versión SIGPRO Operativo">{equipo.app?.version ?? '—'}</Dato>
        <Dato label="Motor (Electron / Chrome)">{equipo.app ? `${equipo.app.electron} / ${equipo.app.chrome}` : '—'}</Dato>
        <Dato label="Impresora fija">{getSavedPrinterName() ?? 'Sin fijar'}</Dato>
        <Dato label="Báscula fija">{getSavedScalePort() ? `${getSavedScalePort()}${getSavedScaleBaud() ? ` · ${getSavedScaleBaud()} bd` : ''}` : 'Automática'}</Dato>
        <Dato label="RustDesk (soporte remoto)" mono>{rustdeskTexto(equipo.rustdesk, true)}</Dato>
      </dl>
      {equipo.redes && equipo.redes.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Network className="size-3.5" /> Red
          </h3>
          <div className="scrollbar-app overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Interfaz</th>
                  <th className="px-3 py-2">IP</th>
                  <th className="px-3 py-2">Máscara</th>
                  <th className="px-3 py-2">MAC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {equipo.redes.map((r) => (
                  <tr key={`${r.interfaz}-${r.ip}`} className={cn(r.ip === equipo.ip && 'bg-emerald-50/60')}>
                    <td className="px-3 py-2 font-medium">{r.interfaz}{r.ip === equipo.ip && <span className="ml-2 text-xs text-emerald-700">principal</span>}</td>
                    <td className="px-3 py-2 font-mono">{r.ip}</td>
                    <td className="px-3 py-2 font-mono text-muted-foreground">{r.mascara}</td>
                    <td className="px-3 py-2 font-mono text-muted-foreground">{r.mac ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
        <Dato label="Ejecutable" mono>{equipo.app?.ejecutable ?? '—'}</Dato>
        <Dato label="Datos de la app" mono>{equipo.app?.rutaDatos ?? '—'}</Dato>
      </dl>
    </Card>
  );
}

/** Todas las estaciones registradas: para revisar desde cualquier equipo qué hay en la planta y cuáles están encendidas. */
const REFRESCO_TABLA_MS = 30_000;

export const estaEncendida = (e: EstacionRegistrada) =>
  !!e.ultimoReporte && Date.now() - new Date(e.ultimoReporte).getTime() < ENCENDIDA_HASTA_MS;

/** Selector compacto para alternar entre este equipo y cualquier estación: botón + lista con búsqueda. */
export function SelectorEstacion({
  seleccion,
  onChange,
}: {
  /** 0 = este equipo; otro valor = número de estación registrada. */
  seleccion: number;
  onChange: (numero: number) => void;
}) {
  const { estaciones, hostname, numeroEstacion } = useDevice();
  const [abierto, setAbierto] = useState(false);
  const [filtro, setFiltro] = useState('');
  const cont = useRef<HTMLDivElement>(null);
  const buscador = useRef<HTMLInputElement>(null);

  const otras = estaciones.filter((e) => e.equipo.toUpperCase() !== hostname?.toUpperCase());
  const q = filtro.trim().toLowerCase();
  const coincide = (e: EstacionRegistrada) =>
    !q || String(e.numero) === q || e.equipo.toLowerCase().includes(q) || (e.ip ?? '').includes(q) || (e.asignadoPor ?? '').toLowerCase().includes(q);
  const encendidas = otras.filter((e) => estaEncendida(e) && coincide(e));
  const apagadas = otras.filter((e) => !estaEncendida(e) && coincide(e));
  const actual = seleccion ? estaciones.find((e) => e.numero === seleccion) : null;
  const orden = [0, ...otras.map((e) => e.numero)];
  const idx = orden.indexOf(seleccion);

  useEffect(() => {
    if (!abierto) return;
    setFiltro('');
    setTimeout(() => buscador.current?.focus(), 0);
    const fuera = (ev: MouseEvent) => {
      if (!cont.current?.contains(ev.target as Node)) setAbierto(false);
    };
    const tecla = (ev: KeyboardEvent) => ev.key === 'Escape' && setAbierto(false);
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('mousedown', fuera);
      document.removeEventListener('keydown', tecla);
    };
  }, [abierto]);

  const elegir = (n: number) => {
    onChange(n);
    setAbierto(false);
  };

  const Fila = ({ e }: { e: EstacionRegistrada }) => {
    const on = estaEncendida(e);
    return (
      <button
        type="button"
        role="option"
        aria-selected={seleccion === e.numero}
        onClick={() => elegir(e.numero)}
        className={cn(
          'flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted',
          seleccion === e.numero && 'bg-primary/10',
        )}
      >
        <span className={cn('inline-flex size-8 shrink-0 items-center justify-center rounded-md font-bold tabular-nums', on ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>{e.numero}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={cn('size-2 shrink-0 rounded-full', on ? 'bg-emerald-500' : 'bg-slate-300')} />
            <span className="truncate text-sm font-semibold">{e.equipo}</span>
          </span>
          <span className="block truncate font-mono text-xs text-muted-foreground">{e.ip ?? 'sin IP'} · {on ? `latido ${haceCuanto(e.ultimoReporte)}` : e.ultimoReporte ? `apagada · ${haceCuanto(e.ultimoReporte)}` : 'sin reportes'}</span>
        </span>
      </button>
    );
  };

  return (
    <div ref={cont} className="relative flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Estación:</span>
      <Button variant="outline" size="icon" className="size-10" disabled={idx <= 0} onClick={() => elegir(orden[idx - 1])} title="Anterior" aria-label="Estación anterior">
        <ChevronLeft className="size-4" />
      </Button>
      <button
        type="button"
        onClick={() => setAbierto((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={abierto}
        className="flex h-10 min-w-64 items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm shadow-sm hover:bg-muted"
      >
        {actual ? (
          <>
            <span className={cn('size-2 shrink-0 rounded-full', estaEncendida(actual) ? 'bg-emerald-500' : 'bg-slate-300')} />
            <span className="font-bold tabular-nums">{actual.numero}</span>
            <span className="truncate font-semibold">{actual.equipo}</span>
            <span className="truncate font-mono text-xs text-muted-foreground">{actual.ip ?? ''}</span>
          </>
        ) : (
          <>
            <MonitorSmartphone className="size-4 text-primary" />
            <span className="font-semibold">Este equipo</span>
            <span className="truncate text-muted-foreground">{hostname ?? ''}{numeroEstacion ? ` · estación ${numeroEstacion}` : ''}</span>
          </>
        )}
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
      </button>
      <Button variant="outline" size="icon" className="size-10" disabled={idx < 0 || idx >= orden.length - 1} onClick={() => elegir(orden[idx + 1])} title="Siguiente" aria-label="Estación siguiente">
        <ChevronRight className="size-4" />
      </Button>
      <span className="text-xs text-muted-foreground">
        {otras.filter(estaEncendida).length} encendidas · {otras.length - otras.filter(estaEncendida).length} apagadas
      </span>

      {abierto && (
        <div role="listbox" className="absolute left-0 top-12 z-30 w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card shadow-xl">
          <div className="flex items-center gap-2 border-b border-border p-2">
            <Search className="size-4 text-muted-foreground" />
            <input
              ref={buscador}
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              placeholder="Buscar por número, equipo, IP o quien asignó…"
              className="h-9 flex-1 bg-transparent text-sm outline-none"
            />
          </div>
          <div className="scrollbar-app max-h-80 overflow-y-auto">
            {!q && (
              <button type="button" role="option" aria-selected={seleccion === 0} onClick={() => elegir(0)} className={cn('flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted', seleccion === 0 && 'bg-primary/10')}>
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"><MonitorSmartphone className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">Este equipo</span>
                  <span className="block truncate text-xs text-muted-foreground">{hostname ?? 'sin nombre'}{numeroEstacion ? ` · estación ${numeroEstacion}` : ' · sin número'}</span>
                </span>
              </button>
            )}
            {encendidas.length > 0 && (
              <>
                <div className="sticky top-0 bg-muted/80 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-800 backdrop-blur">Encendidas ({encendidas.length})</div>
                {encendidas.map((e) => <Fila key={e.numero} e={e} />)}
              </>
            )}
            {apagadas.length > 0 && (
              <>
                <div className="sticky top-0 bg-muted/80 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">Apagadas o sin reportes ({apagadas.length})</div>
                {apagadas.map((e) => <Fila key={e.numero} e={e} />)}
              </>
            )}
            {encendidas.length + apagadas.length === 0 && (
              <div className="px-3 py-6 text-center text-sm text-muted-foreground">{otras.length ? 'Ninguna estación coincide con la búsqueda.' : 'No hay otras estaciones registradas.'}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Ficha completa de otra estación, con lo último que reportó (solo lectura). */
export function EstacionRemotaDetalle({ estacion: e }: { estacion: EstacionRegistrada }) {
  const i = (e.info ?? {}) as InfoReporte;
  const on = estaEncendida(e);
  const so = typeof i.so === 'string' ? i.so : i.so ? `${i.so.tipo ?? ''} ${i.so.version ?? ''}`.trim() : null;
  const nombreEst = numeroDeNombre(e.equipo) === e.numero ? e.equipo : `${e.equipo}-${e.numero}`;
  const redes = (i.redes ?? []) as { interfaz: string; ip: string; mascara: string; mac: string | null }[];
  const pantallas = (i.pantallas ?? []) as { ancho: number; alto: number; escala: number; tactil: boolean }[];
  const bascula = i.bascula as { puerto: string | null; baud: number | null } | undefined;
  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-5 p-5">
          <div className={cn('flex size-20 shrink-0 flex-col items-center justify-center rounded-2xl border-2 shadow-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted text-muted-foreground')}>
            <span className="text-[10px] font-semibold uppercase tracking-wide opacity-80">Estación</span>
            <span className="text-4xl font-bold leading-none tabular-nums">{e.numero}</span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-2xl font-semibold tracking-tight">{nombreEst}</h2>
              {on ? (
                <Chip tono="ok"><span className="size-2 rounded-full bg-emerald-500" /> Encendida · latido {haceCuanto(e.ultimoReporte)}</Chip>
              ) : e.ultimoReporte ? (
                <Chip tono="neutro"><span className="size-2 rounded-full bg-slate-400" /> Apagada o sin red · último latido {haceCuanto(e.ultimoReporte)}</Chip>
              ) : (
                <Chip tono="aviso">Nunca ha reportado (app no abierta aún en ese equipo)</Chip>
              )}
              <Chip tono="neutro">Solo lectura</Chip>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
              <Dato label="Equipo (PC)">{e.equipo}</Dato>
              <Dato label="IP" mono>{e.ip ?? '—'}</Dato>
              <Dato label="MAC" mono>{e.mac ?? '—'}</Dato>
              <Dato label="ID RustDesk" mono>{rustdeskIdCorto(rustdeskDe(i))}</Dato>
              <Dato label="Número asignado por">{e.asignadoPor ?? 'Registro inicial'}</Dato>
            </dl>
          </div>
        </div>
        <div className="border-t border-border bg-muted/40 px-5 py-2 text-xs text-muted-foreground">
          Impresora, báscula y pruebas solo se manejan desde la propia estación. Aquí ves lo último que reportó
          {e.ultimoReporte ? ` (${fmtFecha(e.ultimoReporte)})` : ''}.
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><MonitorSmartphone className="size-5" /> Periféricos configurados</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            <Dato label="Impresora de etiquetas">{(i.impresora as string | null) ?? (e.ultimoReporte ? 'Sin fijar (descarga .zpl)' : '—')}</Dato>
            <Dato label="Báscula">{bascula ? (bascula.puerto ? `${bascula.puerto}${bascula.baud ? ` · ${bascula.baud} bd` : ''}` : 'Automática') : '—'}</Dato>
          </dl>
        </Card>
        <Card className="space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Network className="size-5" /> Red</h2>
          {redes.length ? (
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-muted-foreground"><tr><th className="py-1">Interfaz</th><th className="py-1">IP</th><th className="py-1">MAC</th></tr></thead>
              <tbody className="divide-y divide-border">
                {redes.map((r) => (
                  <tr key={`${r.interfaz}-${r.ip}`} className={cn(r.ip === e.ip && 'font-semibold')}><td className="py-1">{r.interfaz}</td><td className="py-1 font-mono">{r.ip}</td><td className="py-1 font-mono text-muted-foreground">{r.mac ?? '—'}</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted-foreground">Sin datos de red reportados.</p>
          )}
        </Card>
      </div>

      <Card className="space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><MonitorSmartphone className="size-5" /> Información del equipo</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3 xl:grid-cols-4">
          <Dato label="Sistema operativo">{so ?? '—'}</Dato>
          <Dato label="Usuario de Windows">{(i.usuario as string | null) ?? '—'}</Dato>
          <Dato label="Encendido desde hace">{duracion((i.encendidoSeg as number | null) ?? undefined)}</Dato>
          <Dato label="Procesador">{i.cpu ? `${i.cpu.modelo ?? 'CPU'} · ${i.cpu.nucleos} núcleos` : '—'}</Dato>
          <Dato label="Memoria RAM">{i.memoriaTotalMb ? `${mb((i.memoriaLibreMb as number | null) ?? undefined)} libres de ${mb(i.memoriaTotalMb as number)}` : '—'}</Dato>
          <Dato label="Pantallas">{pantallas.length ? pantallas.map((p) => `${p.ancho}×${p.alto}${p.escala !== 1 ? ` @${p.escala}x` : ''}${p.tactil ? ' táctil' : ''}`).join(' · ') : '—'}</Dato>
          <Dato label="Zona horaria">{(i.zonaHoraria as string | null) ?? '—'}</Dato>
          <Dato label="Versión SIGPRO Operativo">{(i.appVersion as string | null) ?? '—'}</Dato>
          <Dato label="Motor (Electron / Chrome)">{i.electron ? `${i.electron} / ${i.chrome ?? '—'}` : '—'}</Dato>
          <Dato label="Hora del equipo al reportar">{fmtFecha(i.horaEquipo as string | undefined)}</Dato>
          <Dato label="Registrada desde">{fmtFecha(e.updatedAt)}</Dato>
        </dl>
      </Card>
    </div>
  );
}

export function EstacionesPlanta({ onSeleccionar }: { onSeleccionar?: (numero: number) => void }) {
  const { estaciones, hostname, recargarEstaciones } = useDevice();
  const [recargando, setRecargando] = useState(false);
  const [, setTic] = useState(0);
  const info = (e: EstacionRegistrada) => (e.info ?? {}) as InfoReporte;
  const encendida = estaEncendida;

  // Refresca sola (y vuelve a calcular "hace cuánto") mientras la tabla esté a la vista.
  useEffect(() => {
    const timer = setInterval(() => {
      setTic((t) => t + 1);
      if (document.visibilityState === 'visible') void recargarEstaciones();
    }, REFRESCO_TABLA_MS);
    return () => clearInterval(timer);
  }, [recargarEstaciones]);

  const encendidas = estaciones.filter(encendida).length;
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Globe className="size-5" />
        <h2 className="text-lg font-semibold">Estaciones de la planta</h2>
        <Chip tono={encendidas ? 'ok' : 'neutro'}><Power className="size-3" /> {encendidas} encendida(s) de {estaciones.length}</Chip>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={recargando}
          onClick={async () => {
            setRecargando(true);
            await recargarEstaciones();
            setRecargando(false);
          }}
        >
          <RefreshCw className={cn('size-4', recargando && 'animate-spin')} />
          Actualizar
        </Button>
      </div>
      <div className="scrollbar-app overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Nº</th>
              <th className="px-3 py-2">Estado</th>
              <th className="px-3 py-2">Equipo</th>
              <th className="px-3 py-2">IP</th>
              <th className="px-3 py-2">MAC</th>
              <th className="px-3 py-2">RustDesk</th>
              <th className="px-3 py-2">App</th>
              <th className="px-3 py-2">Usuario / SO</th>
              <th className="px-3 py-2">Asignado por</th>
              <th className="px-3 py-2">Último latido</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {estaciones.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-4 text-center text-muted-foreground">No hay estaciones registradas.</td>
              </tr>
            )}
            {estaciones.map((e) => {
              const i = info(e);
              const so = typeof i.so === 'string' ? i.so : i.so ? `${i.so.tipo ?? ''} ${i.so.version ?? ''}`.trim() : null;
              const mia = e.equipo.toUpperCase() === hostname?.toUpperCase();
              const on = encendida(e);
              return (
                <tr
                  key={e.numero}
                  className={cn(mia && 'bg-emerald-50/60', !on && 'text-muted-foreground', onSeleccionar && !mia && 'cursor-pointer hover:bg-muted/60')}
                  onClick={onSeleccionar && !mia ? () => onSeleccionar(e.numero) : undefined}
                  title={onSeleccionar && !mia ? 'Ver esta estación' : undefined}
                >
                  <td className="px-3 py-2">
                    <span className={cn('inline-flex size-7 items-center justify-center rounded-md font-bold tabular-nums', on ? 'bg-primary/10 text-primary' : 'bg-muted')}>{e.numero}</span>
                  </td>
                  <td className="px-3 py-2">
                    {on ? (
                      <Chip tono="ok"><span className="size-2 rounded-full bg-emerald-500" /> Encendida</Chip>
                    ) : e.ultimoReporte ? (
                      <Chip tono="neutro"><span className="size-2 rounded-full bg-slate-400" /> Apagada / sin red</Chip>
                    ) : (
                      <Chip tono="neutro">Sin reportes</Chip>
                    )}
                  </td>
                  <td className="px-3 py-2 font-medium text-foreground">
                    {e.equipo}
                    {mia && <span className="ml-2 text-xs text-emerald-700">este equipo</span>}
                  </td>
                  <td className="px-3 py-2 font-mono">{e.ip ?? '—'}</td>
                  <td className="px-3 py-2 font-mono text-muted-foreground">{e.mac ?? '—'}</td>
                  <td className={cn('px-3 py-2 font-mono', !rustdeskDe(i)?.id && 'text-muted-foreground')} title={rustdeskTexto(rustdeskDe(i), !!e.ultimoReporte)}>
                    {rustdeskIdCorto(rustdeskDe(i))}
                  </td>
                  <td className="px-3 py-2">{(i.appVersion as string | null) ?? '—'}</td>
                  <td className="px-3 py-2 text-muted-foreground">{[i.usuario as string | null, so].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="px-3 py-2 text-muted-foreground">{e.asignadoPor ?? '—'}</td>
                  <td className="px-3 py-2" title={fmtFecha(e.ultimoReporte)}>{haceCuanto(e.ultimoReporte)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Cada estación con la app abierta manda un latido por minuto; sin latido en {Math.round(ENCENDIDA_HASTA_MS / 60000)} min se
        muestra apagada o sin red. La tabla se actualiza sola cada {REFRESCO_TABLA_MS / 1000} s.
      </p>
    </Card>
  );
}

/** Informe en texto plano para pegar en un chat o correo de soporte. */
export function informeTexto(d: {
  hostname: string | null;
  estacion: string | null;
  numero: number;
  registro: EstacionRegistrada | null;
  equipo: LocalDeviceInfo | null;
}) {
  const e = d.equipo;
  const lineas = [
    `SIGPRO Operativo · Informe de estación · ${new Date().toLocaleString('es-CO')}`,
    `Estación: ${d.estacion ?? '—'} (número ${d.numero || 'sin asignar'})`,
    `Equipo: ${d.hostname ?? '—'}`,
    `IP: ${e?.ip ?? d.registro?.ip ?? '—'} · MAC: ${e?.primaryMac ?? d.registro?.mac ?? '—'}`,
    `RustDesk: ${e ? rustdeskTexto(e.rustdesk, true) : rustdeskTexto(rustdeskDe((d.registro?.info ?? {}) as InfoReporte), !!d.registro?.ultimoReporte)}`,
    `Servidor API: ${API_BASE_URL}`,
    `Número asignado por: ${d.registro?.asignadoPor ?? '—'} · Último reporte: ${fmtFecha(d.registro?.ultimoReporte)}`,
  ];
  if (e) {
    lineas.push(
      `SO: ${e.so ? `${e.so.tipo} ${e.so.version} (${e.so.arquitectura})` : e.platform} · Usuario: ${e.usuario ?? '—'}`,
      `CPU: ${e.cpu?.modelo ?? '—'} (${e.cpu?.nucleos ?? '—'} núcleos) · RAM: ${mb(e.memoria?.libreMb)} libres de ${mb(e.memoria?.totalMb)}`,
      `Encendido: ${duracion(e.encendidoSeg)} · Zona horaria: ${e.zonaHoraria ?? '—'} · Hora equipo: ${fmtFecha(e.horaEquipo)}`,
      `App: v${e.app?.version ?? '—'} · Electron ${e.app?.electron ?? '—'} · Chrome ${e.app?.chrome ?? '—'} · ${e.app?.empaquetada ? 'instalada' : 'desarrollo'}`,
      `Pantallas: ${e.pantallas?.map((p) => `${p.ancho}x${p.alto}@${p.escala}${p.tactil ? ' táctil' : ''}`).join(', ') ?? '—'}`,
      `Redes: ${e.redes?.map((r) => `${r.interfaz}=${r.ip} (${r.mac ?? 'sin MAC'})`).join('; ') ?? '—'}`,
      `Ejecutable: ${e.app?.ejecutable ?? '—'}`,
    );
  }
  lineas.push(
    `Impresora fija: ${getSavedPrinterName() ?? 'sin fijar'} · Báscula: ${getSavedScalePort() ?? 'automática'}${getSavedScaleBaud() ? ` @ ${getSavedScaleBaud()}` : ''}`,
    `Navegador: ${navigator.userAgent}`,
  );
  return lineas.join('\n');
}

export function BotonCopiarInforme() {
  const { hostname, estacion, numeroEstacion, registro, equipo } = useDevice();
  const [estado, setEstado] = useState<'idle' | 'ok' | 'error'>('idle');
  async function copiar() {
    const texto = informeTexto({ hostname, estacion, numero: numeroEstacion, registro, equipo });
    try {
      await navigator.clipboard.writeText(texto);
      setEstado('ok');
    } catch {
      setEstado('error');
    }
    setTimeout(() => setEstado('idle'), 2500);
  }
  return (
    <Button variant="outline" onClick={() => void copiar()}>
      {estado === 'ok' ? <CheckCircle2 className="size-4 text-emerald-600" /> : estado === 'error' ? <XCircle className="size-4 text-red-600" /> : <ClipboardCopy className="size-4" />}
      {estado === 'ok' ? 'Informe copiado' : estado === 'error' ? 'No se pudo copiar' : 'Copiar informe del equipo'}
    </Button>
  );
}

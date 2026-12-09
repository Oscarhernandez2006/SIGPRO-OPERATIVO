import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, LoaderCircle, Lock, LockOpen, Play, Send, Square, TerminalSquare, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  killProcess,
  monitorSerieDisponible,
  onScaleMonitor,
  scaleMonitorStart,
  scaleMonitorStop,
  scaleMonitorWrite,
  unlockScalePort,
  type CodigoErrorPuerto,
  type UnlockResult,
} from '@/lib/device';

const MAX_LINEAS = 400;

type Linea = { id: number; ts: number; texto: string; hex: string };

/** Caracteres de control visibles, como en una terminal serie. */
function visible(texto: string) {
  return texto
    .replace(/\r\n/g, '⏎\n')
    .replace(/\r/g, '␍')
    .replace(/\n/g, '␊\n')
    .replace(/\x02/g, '␂')
    .replace(/\x03/g, '␃')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

const hora = (ts: number) => {
  const d = new Date(ts);
  return `${d.toLocaleTimeString('es-CO', { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
};

export function mensajeErrorPuerto(port: string, codigo: CodigoErrorPuerto | undefined, error?: string) {
  switch (codigo) {
    case 'ocupado':
      return `${port} está bloqueado: lo tiene abierto otro programa (otra instancia de SIGPRO/PLANTA, Tera Term, etc.) o quedó colgado.`;
    case 'no_existe':
      return `${port} no existe en este momento: el cable USB de la báscula está desconectado o Windows le cambió el número de puerto.`;
    case 'permiso':
      return `Windows no deja abrir ${port} (permisos). Ejecuta SIGPRO como administrador.`;
    default:
      return `No se pudo abrir ${port}${error ? `: ${error}` : ''}.`;
  }
}

/**
 * Terminal del puerto en vivo (como Tera Term): muestra cada byte que llega de la báscula con
 * hora, en texto o HEX, y avisa si el puerto está bloqueado con opción de desbloquearlo.
 */
export function TerminalPuerto({ port, baudRate }: { port: string; baudRate: number }) {
  const [abierto, setAbierto] = useState(false);
  const [arrancando, setArrancando] = useState(false);
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [hex, setHex] = useState(false);
  const [autoscroll, setAutoscroll] = useState(true);
  const [bytes, setBytes] = useState(0);
  const [bps, setBps] = useState(0);
  const [error, setError] = useState<{ codigo?: CodigoErrorPuerto; error?: string } | null>(null);
  const [comando, setComando] = useState('');
  const [finLinea, setFinLinea] = useState<'\r\n' | '\n' | ''>('\r\n');
  const [desbloqueando, setDesbloqueando] = useState(false);
  const [desbloqueo, setDesbloqueo] = useState<UnlockResult | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const contador = useRef(0);
  const bytesVentana = useRef(0);
  const disponible = monitorSerieDisponible();

  const detener = useCallback(async () => {
    await scaleMonitorStop();
    setAbierto(false);
  }, []);

  useEffect(() => {
    const off = onScaleMonitor({
      onData: (d) => {
        const n = d.hex.length / 2;
        bytesVentana.current += n;
        setBytes((b) => b + n);
        setLineas((v) => [...v, { id: ++contador.current, ts: d.ts, texto: d.texto, hex: d.hex }].slice(-MAX_LINEAS));
      },
      onError: (e) => {
        setError(e);
        setAbierto(false);
      },
      onClosed: () => setAbierto(false),
    });
    const timer = setInterval(() => {
      setBps(bytesVentana.current);
      bytesVentana.current = 0;
    }, 1000);
    return () => {
      off();
      clearInterval(timer);
      void scaleMonitorStop();
    };
  }, []);

  useEffect(() => {
    if (autoscroll && caja.current) caja.current.scrollTop = caja.current.scrollHeight;
  }, [lineas, autoscroll, hex]);

  // Si cambian puerto o baudios con la terminal abierta, se reinicia con los nuevos.
  useEffect(() => {
    if (abierto) void iniciar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port, baudRate]);

  async function iniciar(limpiarDesbloqueo = true) {
    if (!port) return;
    setArrancando(true);
    setError(null);
    if (limpiarDesbloqueo) setDesbloqueo(null);
    const r = await scaleMonitorStart({ port, baudRate });
    setArrancando(false);
    if (!r.ok) {
      setError({ codigo: r.codigo, error: r.error });
      setAbierto(false);
      return;
    }
    setAbierto(true);
  }

  async function desbloquear() {
    setDesbloqueando(true);
    setDesbloqueo(null);
    const r = await unlockScalePort(port);
    setDesbloqueo(r);
    setDesbloqueando(false);
    if (r.ok) {
      setError(null);
      await iniciar(false);
    }
  }

  async function cerrarProceso(pid: number) {
    await killProcess(pid);
    await new Promise((r) => setTimeout(r, 800));
    await desbloquear();
  }

  async function enviar() {
    if (!comando) return;
    await scaleMonitorWrite(comando + finLinea);
    setLineas((v) => [...v, { id: ++contador.current, ts: Date.now(), texto: `→ ${comando}`, hex: '' }].slice(-MAX_LINEAS));
    setComando('');
  }

  const bloqueado = error?.codigo === 'ocupado';

  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <TerminalSquare className="size-4 text-muted-foreground" />
        <span className="text-sm font-medium">Terminal del puerto</span>
        <span className="font-mono text-xs text-muted-foreground">{port || 'elige un puerto'} @ {baudRate} 8N1</span>
        {abierto ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">
            <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex size-2 rounded-full bg-emerald-500" /></span>
            Conectado · {bps} B/s · {bytes} B
          </span>
        ) : bloqueado ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700"><Lock className="size-3" /> Puerto bloqueado</span>
        ) : (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">Detenida</span>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {abierto ? (
            <Button size="sm" variant="outline" onClick={() => void detener()}>
              <Square className="size-3.5" /> Detener
            </Button>
          ) : (
            <Button size="sm" onClick={() => void iniciar()} disabled={!disponible || !port || arrancando}>
              {arrancando ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Iniciar
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => { setLineas([]); setBytes(0); }}>
            <Eraser className="size-3.5" /> Limpiar
          </Button>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={hex} onChange={(e) => setHex(e.target.checked)} /> HEX</label>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={autoscroll} onChange={(e) => setAutoscroll(e.target.checked)} /> Auto-scroll</label>
        </div>
      </div>

      {!disponible && (
        <p className="text-xs text-amber-800">La terminal en vivo necesita la app de escritorio actualizada en esta estación.</p>
      )}

      <div
        ref={caja}
        className="scrollbar-app h-56 overflow-auto rounded-md bg-slate-950 p-2 font-mono text-xs leading-5 text-emerald-200"
        aria-label="Tramas recibidas"
      >
        {lineas.length === 0 && (
          <div className="text-slate-500">
            {abierto ? 'Esperando datos… (pon peso en la báscula)' : 'Pulsa Iniciar para ver en vivo lo que llega por el puerto.'}
          </div>
        )}
        {lineas.map((l) => (
          <div key={l.id} className="whitespace-pre-wrap break-all">
            <span className="text-slate-500">{hora(l.ts)} </span>
            <span className={cn(l.texto.startsWith('→') && 'text-sky-300')}>{hex && l.hex ? l.hex.replace(/(..)/g, '$1 ').trim() : visible(l.texto)}</span>
          </div>
        ))}
      </div>

      {/* Enviar comando (tara/cero en básculas que lo soporten) */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={comando}
          onChange={(e) => setComando(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void enviar()}
          placeholder="Enviar comando a la báscula (p. ej. T para tara, Z para cero)"
          disabled={!abierto}
          className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-2 font-mono text-sm outline-none focus-visible:border-primary disabled:opacity-50"
        />
        <select value={finLinea} onChange={(e) => setFinLinea(e.target.value as typeof finLinea)} disabled={!abierto} className="h-9 rounded-md border border-input bg-card px-2 text-xs">
          <option value={'\r\n'}>+ CR LF</option>
          <option value={'\n'}>+ LF</option>
          <option value="">sin fin de línea</option>
        </select>
        <Button size="sm" variant="outline" onClick={() => void enviar()} disabled={!abierto || !comando}>
          <Send className="size-3.5" /> Enviar
        </Button>
      </div>

      {error && (
        <div className={cn('space-y-2 rounded-md border px-3 py-2 text-sm', bloqueado ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-800')}>
          <div className="flex items-start gap-2">
            {bloqueado ? <Lock className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}
            <span className="font-medium">{mensajeErrorPuerto(port, error.codigo, error.error)}</span>
          </div>
          {(bloqueado || error.codigo === 'otro') && (
            <Button size="sm" onClick={() => void desbloquear()} disabled={desbloqueando}>
              {desbloqueando ? <LoaderCircle className="size-3.5 animate-spin" /> : <LockOpen className="size-3.5" />}
              {desbloqueando ? 'Desbloqueando… (puede tardar unos segundos)' : `Desbloquear ${port}`}
            </Button>
          )}
        </div>
      )}

      {desbloqueo && (
        <div className={cn('space-y-2 rounded-md border px-3 py-2 text-sm', desbloqueo.ok ? 'border-emerald-200 bg-emerald-50' : 'border-border bg-muted/40')}>
          <div className="font-semibold">{desbloqueo.ok ? `Puerto ${port} liberado.` : `No se pudo liberar ${port} automáticamente.`}</div>
          <ol className="space-y-0.5 text-xs">
            {desbloqueo.pasos.map((p, i) => (
              <li key={i} className={cn('flex items-start gap-1.5', p.ok ? 'text-emerald-800' : 'text-red-700')}>
                <span>{p.ok ? '✓' : '✗'}</span>
                <span>{p.texto}</span>
              </li>
            ))}
          </ol>
          {desbloqueo.procesos.length > 0 && !desbloqueo.ok && (
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Programas que pueden tener el puerto</div>
              {desbloqueo.procesos.map((p) => (
                <div key={p.Id} className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono">{p.ProcessName}</span>
                  <span className="text-muted-foreground">PID {p.Id}{p.MainWindowTitle ? ` · ${p.MainWindowTitle}` : ''}</span>
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => void cerrarProceso(p.Id)}>
                    Cerrar y reintentar
                  </Button>
                </div>
              ))}
            </div>
          )}
          {!desbloqueo.ok && (
            <p className="text-xs text-muted-foreground">
              Si nada funciona: desconecta y vuelve a conectar el cable USB de la báscula (o reinicia el equipo) y pulsa Iniciar.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

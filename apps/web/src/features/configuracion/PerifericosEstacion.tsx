import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Contrast,
  FileText,
  Gauge,
  ListX,
  LoaderCircle,
  Lock,
  MoveHorizontal,
  Power,
  Printer,
  Radar,
  RefreshCw,
  RotateCcw,
  Ruler,
  Save,
  Scale,
  StepForward,
  Timer,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label, Select } from '@/components/ui/input';
import { BAUD_RATES } from '@/components/bascula/Bascula';
import {
  cancelPrinterJobs,
  detectScale,
  esPuertoBloqueado,
  ETIQUETA_AJUSTE_X_MAX_MM,
  getEtiquetaAjusteXmm,
  getEtiquetaPorDriver,
  getPrinterStatus,
  getSavedPrinterName,
  getSavedScaleBaud,
  getSavedScalePort,
  impresionPorDriverDisponible,
  isDesktop,
  listPrinters,
  listScalePorts,
  printRaw,
  readScale,
  setEtiquetaAjusteXmm,
  setEtiquetaPorDriver,
  setSavedPrinterName,
  setSavedScaleBaud,
  setSavedScalePort,
  ZPL_MANTENIMIENTO,
  type PrinterInfo,
  type PrinterStatus,
  type ScaleDetectPort,
  type ScalePortInfo,
} from '@/lib/device';
import { cn } from '@/lib/utils';
import { generarEtiquetaDesposteZpl, type EtiquetaDesposteDatos } from '@/features/rotulado/etiqueta-desposte-zpl';
import { imprimirEtiquetas } from '@/features/rotulado/imprimir-etiquetas';
import { mensajeErrorPuerto, TerminalPuerto } from './TerminalPuerto';

/** Etiqueta de muestra para calibrar la posición: el diseño vigente con texto hasta los bordes. */
const ETIQUETA_MUESTRA: EtiquetaDesposteDatos = {
  tienda: '000',
  tiendaNombre: 'PRUEBA DE POSICION',
  lote: 'OP0',
  productoCodigo: '0',
  productoNombre: 'ETIQUETA DE MUESTRA - BORDES COMPLETOS',
  empaque: '',
  pieza: 1,
  netoKg: 0,
  sacrificio: '2026-01-01',
  produccion: '2026-01-01',
  vencimiento: '2026-01-01',
  conservacion: 'Refrigerado',
  temperatura: '0°C a 4°C',
  ref: 'MUESTRA',
  codigo: 'OP000000',
  taraKg: 0,
};

export type Resultado = { ok: boolean; texto: string } | null;

export function Fijado({ valor, vacio = 'Sin fijar' }: { valor: string; vacio?: string }) {
  return valor ? (
    <span className="ml-auto inline-flex max-w-[60%] items-center gap-1 truncate rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
      <Lock className="size-3 shrink-0" />
      Fija: {valor}
    </span>
  ) : (
    <span className="ml-auto rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">{vacio}</span>
  );
}

export function Estado({ resultado }: { resultado: Resultado }) {
  if (!resultado) return null;
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-sm font-medium',
        resultado.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-700',
      )}
    >
      {resultado.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}
      {resultado.texto}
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

// =====================================================================
// Impresora
// =====================================================================

/** Traduce el estado de Win32_Printer a algo que el operario entienda. */
function describirEstadoImpresora(s: PrinterStatus): { texto: string; tono: 'ok' | 'aviso' | 'error' } {
  if (s.offline || s.estado === 7 || s.errorDetectado === 9) return { texto: 'Sin conexión (apagada o cable suelto)', tono: 'error' };
  switch (s.errorDetectado) {
    case 4:
      return { texto: 'Sin etiquetas', tono: 'error' };
    case 3:
      return { texto: 'Quedan pocas etiquetas', tono: 'aviso' };
    case 7:
      return { texto: 'Tapa abierta', tono: 'error' };
    case 8:
      return { texto: 'Atasco de papel', tono: 'error' };
    case 6:
      return { texto: 'Sin ribbon / cinta', tono: 'error' };
  }
  if (s.estado === 6) return { texto: 'Detenida (error o pausa)', tono: 'error' };
  if (s.estado === 4) return { texto: 'Imprimiendo', tono: 'ok' };
  if (s.estado === 5) return { texto: 'Calentando', tono: 'aviso' };
  if (s.trabajos > 0) return { texto: `Lista · ${s.trabajos} en cola`, tono: 'aviso' };
  return { texto: 'Lista', tono: 'ok' };
}

export function ImpresoraCard({ estacion }: { estacion: string }) {
  const desktop = isDesktop();
  const [impresoras, setImpresoras] = useState<PrinterInfo[]>([]);
  const [impresora, setImpresora] = useState(getSavedPrinterName() ?? '');
  const [buscando, setBuscando] = useState(false);
  const [estado, setEstado] = useState<PrinterStatus | null>(null);
  const [consultando, setConsultando] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [res, setRes] = useState<Resultado>(null);
  const [oscuridad, setOscuridad] = useState(15);
  const [ajusteX, setAjusteX] = useState(getEtiquetaAjusteXmm());
  const [porDriver, setPorDriver] = useState(getEtiquetaPorDriver());
  const [confirmarFabrica, setConfirmarFabrica] = useState(false);

  function moverEtiqueta(mm: number) {
    setEtiquetaAjusteXmm(mm);
    setAjusteX(getEtiquetaAjusteXmm());
  }

  function cambiarPorDriver(activo: boolean) {
    setEtiquetaPorDriver(activo);
    setPorDriver(activo);
    setRes({ ok: true, texto: activo ? 'Las etiquetas de rotulado de esta estación se imprimirán por el driver de Windows, como FrigoAPP.' : 'Las etiquetas de rotulado vuelven a imprimirse en ZPL directo.' });
  }

  async function imprimirMuestra() {
    if (!impresora) return;
    setOcupado('muestra');
    setRes(null);
    const r = await imprimirEtiquetas(impresora, generarEtiquetaDesposteZpl(ETIQUETA_MUESTRA, '')).catch((err: unknown) => ({ ok: false, error: String(err) }));
    setOcupado(null);
    setRes(
      r.ok
        ? { ok: true, texto: porDriver ? 'Etiqueta de muestra enviada por el driver de Windows.' : `Etiqueta de muestra enviada con ajuste de ${ajusteX.toLocaleString('es-CO')} mm.` }
        : { ok: false, texto: r.error === 'actualiza_app_escritorio' ? 'Esta app de escritorio no imprime por el driver: actualízala.' : `No se pudo imprimir: ${r.error ?? 'error desconocido'}` },
    );
  }

  const consultarEstado = useCallback(async (nombre = impresora) => {
    if (!desktop || !nombre) {
      setEstado(null);
      return;
    }
    setConsultando(true);
    setEstado(await getPrinterStatus(nombre));
    setConsultando(false);
  }, [desktop, impresora]);

  async function buscar() {
    setBuscando(true);
    setRes(null);
    const lista = await listPrinters();
    setImpresoras(lista);
    setBuscando(false);
    if (!lista.length && desktop) setRes({ ok: false, texto: 'No se encontraron impresoras instaladas en este equipo.' });
  }

  useEffect(() => {
    if (!desktop) return;
    void buscar();
    void consultarEstado();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function elegir(nombre: string) {
    setImpresora(nombre);
    setSavedPrinterName(nombre || null);
    setRes(
      nombre
        ? { ok: true, texto: `Guardado. «${nombre}» queda fija en este equipo para todos los módulos.` }
        : { ok: true, texto: 'Guardado. Sin impresora: los presintos se descargarán como archivo .zpl.' },
    );
    void consultarEstado(nombre);
  }

  /** Manda un comando ZPL y muestra el resultado con un texto propio. */
  async function comando(clave: string, zpl: string, exito: string) {
    if (!impresora) return;
    setOcupado(clave);
    setRes(null);
    const r = await printRaw(impresora, zpl);
    setOcupado(null);
    setRes(
      r.ok
        ? { ok: true, texto: exito }
        : {
            ok: false,
            texto:
              r.error === 'solo_windows'
                ? 'La impresión directa solo funciona en equipos con Windows.'
                : `No se pudo enviar a la impresora: ${r.error ?? 'error desconocido'}`,
          },
    );
    setTimeout(() => void consultarEstado(), 1500);
  }

  async function vaciarCola() {
    if (!impresora) return;
    setOcupado('cola');
    const r = await cancelPrinterJobs(impresora);
    setOcupado(null);
    setRes(r.ok ? { ok: true, texto: `Cola de Windows vaciada (${r.cancelados ?? 0} trabajos cancelados).` } : { ok: false, texto: 'No se pudo vaciar la cola.' });
    void consultarEstado();
  }

  const desc = estado ? describirEstadoImpresora(estado) : null;
  const sinImpresora = !desktop || !impresora;
  const fantasma = desktop && impresora && impresoras.length > 0 && !impresoras.some((p) => p.name === impresora);

  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2">
        <Printer className="size-5" />
        <h2 className="text-lg font-semibold">Impresora de etiquetas</h2>
        <Fijado valor={impresora} />
      </div>
      <p className="text-sm text-muted-foreground">
        Zebra (u otra ZPL) para presintos y etiquetas. Se imprime directo, sin diálogos. Sin impresora configurada, el
        presinto se descarga como archivo .zpl.
      </p>
      <p className="text-sm text-muted-foreground">
        Windows administra el puerto y la cola. Si otra aplicación usa la impresora directamente, ciérrala antes de imprimir;
        SIGPRO no cancela sus trabajos ni puede quitarle el puerto. Un envío aceptado no garantiza que la etiqueta haya salido bien.
      </p>

      <div className="space-y-1.5">
        <Label htmlFor="impresora">Impresora de Windows</Label>
        <div className="flex gap-2">
          <Select id="impresora" value={impresora} onChange={(e) => elegir(e.target.value)} disabled={!desktop} className="h-10 flex-1">
            <option value="">Sin configurar (descargar .zpl)</option>
            {impresoras.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
                {p.isDefault ? ' (predeterminada)' : ''}
              </option>
            ))}
            {impresora && !impresoras.some((p) => p.name === impresora) && <option value={impresora}>{impresora}</option>}
          </Select>
          <Button variant="outline" className="h-10" onClick={buscar} disabled={!desktop || buscando} title="Buscar impresoras">
            <RefreshCw className={cn('size-4', buscando && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* Estado según Windows */}
      {desktop && impresora && (
        <div className="rounded-lg border border-border bg-muted/30 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Estado</span>
            {consultando && !estado ? (
              <Chip tono="neutro"><LoaderCircle className="size-3 animate-spin" /> Consultando…</Chip>
            ) : desc ? (
              <Chip tono={desc.tono}>{desc.tono === 'ok' ? <CheckCircle2 className="size-3" /> : <AlertTriangle className="size-3" />}{desc.texto}</Chip>
            ) : (
              <Chip tono="neutro">No disponible (actualiza la app de escritorio)</Chip>
            )}
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={() => void consultarEstado()} disabled={consultando}>
              <RefreshCw className={cn('size-3.5', consultando && 'animate-spin')} /> Actualizar
            </Button>
          </div>
          {estado && (
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
              <div><dt className="text-muted-foreground">Puerto</dt><dd className="font-mono font-medium">{estado.puerto ?? '—'}</dd></div>
              <div className="col-span-2"><dt className="text-muted-foreground">Driver</dt><dd className="truncate font-medium" title={estado.driver ?? ''}>{estado.driver ?? '—'}</dd></div>
              <div><dt className="text-muted-foreground">En cola</dt><dd className="font-medium">{estado.trabajos} trabajo(s)</dd></div>
            </dl>
          )}
          {estado && estado.trabajos > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-800">
              <span>
                Hay {estado.trabajos} trabajo(s) esperando{estado.trabajosDetalle[0]?.estado ? ` (${estado.trabajosDetalle[0].estado})` : ''}. Si la impresora no
                imprime, vacía la cola y vuelve a intentar.
              </span>
              <Button variant="outline" size="sm" className="h-7" onClick={() => void vaciarCola()} disabled={ocupado === 'cola'}>
                <ListX className="size-3.5" /> Vaciar cola de Windows
              </Button>
            </div>
          )}
        </div>
      )}
      {fantasma && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          La impresora fijada «{impresora}» no aparece en este momento. Se conserva la configuración; revisa que esté
          encendida y conectada.
        </div>
      )}

      {/* Pruebas */}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Pruebas</h3>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void comando('prueba', ZPL_MANTENIMIENTO.pruebaCalidad(estacion), `Etiqueta de prueba enviada a ${impresora}.`)} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'prueba' ? <LoaderCircle className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Imprimir etiqueta de prueba
          </Button>
          <Button variant="outline" onClick={() => void comando('config', ZPL_MANTENIMIENTO.configuracion, 'La impresora imprimirá su etiqueta de configuración (modelo, firmware, sensor, oscuridad).')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'config' ? <LoaderCircle className="size-4 animate-spin" /> : <FileText className="size-4" />}
            Etiqueta de configuración
          </Button>
          <Button variant="outline" onClick={() => void comando('avanzar', ZPL_MANTENIMIENTO.avanzar, 'Se avanzó una etiqueta.')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'avanzar' ? <LoaderCircle className="size-4 animate-spin" /> : <StepForward className="size-4" />}
            Avanzar etiqueta
          </Button>
        </div>
      </div>

      {/* Mantenimiento */}
      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Mantenimiento</h3>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void comando('calibrar', ZPL_MANTENIMIENTO.calibrar, 'Calibrando: la impresora avanzará varias etiquetas hasta reconocer el tamaño. Úsalo al cambiar el rollo o si las etiquetas salen corridas.')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'calibrar' ? <LoaderCircle className="size-4 animate-spin" /> : <Ruler className="size-4" />}
            Calibrar etiquetas
          </Button>
          <Button variant="outline" onClick={() => void comando('cancelar', ZPL_MANTENIMIENTO.cancelarTodo, 'Se cancelaron los trabajos pendientes dentro de la impresora.')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'cancelar' ? <LoaderCircle className="size-4 animate-spin" /> : <ListX className="size-4" />}
            Cancelar pendientes en la impresora
          </Button>
          <Button variant="outline" onClick={() => void comando('reiniciar', ZPL_MANTENIMIENTO.reiniciar, 'La impresora se está reiniciando; espera unos segundos antes de imprimir.')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'reiniciar' ? <LoaderCircle className="size-4 animate-spin" /> : <Power className="size-4" />}
            Reiniciar impresora
          </Button>
          <Button variant="outline" onClick={() => void comando('guardar', ZPL_MANTENIMIENTO.guardar, 'Configuración guardada en la memoria de la impresora.')} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'guardar' ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
            Guardar configuración
          </Button>
        </div>
      </div>

      {/* Oscuridad */}
      <div className="rounded-lg border border-border p-3">
        <div className="flex flex-wrap items-center gap-3">
          <Contrast className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">Oscuridad de impresión</span>
          <input
            type="range"
            min={0}
            max={30}
            value={oscuridad}
            onChange={(e) => setOscuridad(Number(e.target.value))}
            disabled={sinImpresora}
            className="min-w-40 flex-1 accent-primary"
            aria-label="Oscuridad"
          />
          <span className="w-8 text-center text-lg font-bold tabular-nums">{oscuridad}</span>
          <Button size="sm" variant="outline" onClick={() => void comando('oscuridad', ZPL_MANTENIMIENTO.oscuridad(oscuridad), `Oscuridad fijada en ${oscuridad} y guardada en la impresora. Imprime una etiqueta de prueba para comprobar.`)} disabled={sinImpresora || !!ocupado}>
            Aplicar
          </Button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Barras claras o que no leen → sube la oscuridad (18–25). Etiquetas manchadas o cabezal caliente → bájala. El valor
          actual sale en la etiqueta de configuración.
        </p>
      </div>

      {/* Posición de las etiquetas de rotulado */}
      <div className="space-y-3 rounded-lg border border-border p-3">
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={porDriver}
            onChange={(e) => cambiarPorDriver(e.target.checked)}
            disabled={!impresionPorDriverDisponible()}
            className="mt-0.5 size-5 accent-primary"
          />
          <span>
            <span className="block text-sm font-medium">Imprimir etiquetas de rotulado por el driver de Windows (como FrigoAPP)</span>
            <span className="block text-xs text-muted-foreground">
              {impresionPorDriverDisponible()
                ? 'La velocidad, la oscuridad, el tipo de medio y la posición los pone el driver de la impresora (Preferencias de impresión de Windows), igual que con FrigoAPP. Desactívalo para volver al ZPL directo.'
                : 'Actualiza la app de escritorio para usar esta opción.'}
            </span>
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <MoveHorizontal className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">Posición de las etiquetas de rotulado</span>
          <Button size="sm" variant="outline" onClick={() => moverEtiqueta(ajusteX - 0.5)} disabled={porDriver || ajusteX <= -ETIQUETA_AJUSTE_X_MAX_MM} aria-label="Mover a la izquierda">
            <ChevronLeft className="size-4" /> Izquierda
          </Button>
          <span className="min-w-24 text-center text-lg font-bold tabular-nums">
            {ajusteX === 0 ? '0 mm' : `${Math.abs(ajusteX).toLocaleString('es-CO')} mm ${ajusteX > 0 ? '→' : '←'}`}
          </span>
          <Button size="sm" variant="outline" onClick={() => moverEtiqueta(ajusteX + 0.5)} disabled={porDriver || ajusteX >= ETIQUETA_AJUSTE_X_MAX_MM} aria-label="Mover a la derecha">
            Derecha <ChevronRight className="size-4" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => moverEtiqueta(0)} disabled={porDriver || ajusteX === 0}>
            Centro
          </Button>
          <Button size="sm" onClick={() => void imprimirMuestra()} disabled={sinImpresora || !!ocupado}>
            {ocupado === 'muestra' ? <LoaderCircle className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Imprimir etiqueta de muestra
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {porDriver
            ? 'Por el driver, la posición se ajusta en Windows: Impresoras → la Zebra → Preferencias de impresión (tamaño 60 × 60 mm, posición, velocidad y oscuridad).'
            : 'Mueve el contenido de las etiquetas de Etiquetado Desposte y Acondicionamiento (y sus reimpresiones) en esta estación. Imprime la muestra y ajusta de a 0,5 mm hasta que el borde izquierdo y el derecho salgan completos.'}
        </p>
      </div>

      {/* Fábrica */}
      <div className="flex flex-wrap items-center gap-2">
        {confirmarFabrica ? (
          <>
            <span className="text-sm text-red-700">¿Volver a valores de fábrica? Habrá que calibrar y ajustar oscuridad después.</span>
            <Button size="sm" variant="destructive" onClick={() => { setConfirmarFabrica(false); void comando('fabrica', ZPL_MANTENIMIENTO.fabrica, 'Valores de fábrica restaurados. Calibra las etiquetas y ajusta la oscuridad.'); }}>
              Sí, restaurar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmarFabrica(false)}>Cancelar</Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirmarFabrica(true)} disabled={sinImpresora || !!ocupado}>
            <RotateCcw className="size-4" /> Restaurar valores de fábrica…
          </Button>
        )}
      </div>

      <Estado resultado={res} />
    </Card>
  );
}

// =====================================================================
// Báscula
// =====================================================================

const esWindows = typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent);
const numeroCom = (p: string) => Number(/^COM(\d+)$/i.exec(p)?.[1] ?? 9999);

/** Opciones del selector de puerto: en Windows siempre COM1–COM20 más los del equipo (marcados como conectados). */
function opcionesPuerto(detectados: ScalePortInfo[]) {
  const porRuta = new Map(detectados.map((p) => [p.path.toUpperCase(), p]));
  const rutas = new Set<string>(detectados.map((p) => p.path));
  if (esWindows) for (let i = 1; i <= 20; i++) if (!porRuta.has(`COM${i}`)) rutas.add(`COM${i}`);
  return [...rutas]
    .sort((a, b) => numeroCom(a) - numeroCom(b) || a.localeCompare(b))
    .map((ruta) => {
      const info = porRuta.get(ruta.toUpperCase());
      const nombre = info?.friendlyName ?? info?.manufacturer;
      return { ruta, conectado: !!info, etiqueta: info ? `${ruta}${nombre ? ` — ${nombre}` : ''} (conectado)` : ruta };
    });
}

function estadoPuerto(p: ScaleDetectPort) {
  if (p.valor != null) return { texto: `Báscula detectada (${p.baudRate} baudios)`, tono: 'ok' as const };
  if (p.datos) return { texto: `Envía datos sin peso (${p.baudRate} baudios)`, tono: 'aviso' as const };
  if (p.abre) return { texto: 'Disponible, sin datos', tono: 'neutro' as const };
  return { texto: 'No disponible u ocupado', tono: 'error' as const };
}

type Lectura = { hora: string; valor: number | null; trama: string | null; ms: number };
const LECTURAS_MONITOR = 8;

export function BasculaCard() {
  const desktop = isDesktop();
  const [puertos, setPuertos] = useState<ScalePortInfo[]>([]);
  const [puerto, setPuerto] = useState(getSavedScalePort() ?? '');
  const [baud, setBaud] = useState(getSavedScaleBaud() ? String(getSavedScaleBaud()) : '');
  const [buscando, setBuscando] = useState(false);
  const [ocupado, setOcupado] = useState<null | 'leer' | 'estable' | 'detectar' | 'monitor'>(null);
  const [deteccion, setDeteccion] = useState<ScaleDetectPort[] | null>(null);
  const [res, setRes] = useState<Resultado>(null);
  const [lecturas, setLecturas] = useState<Lectura[]>([]);
  const [ultima, setUltima] = useState<Lectura | null>(null);
  const [bloqueoLectura, setBloqueoLectura] = useState(false);
  const cancelar = useRef(false);
  // Puerto que respondió en la última lectura/detección (para la terminal cuando está en "Automático").
  const detectado = puertos.length === 1 ? puertos[0].path : '';

  async function buscar() {
    setBuscando(true);
    setRes(null);
    const lista = await listScalePorts();
    setPuertos(lista);
    setBuscando(false);
    if (!lista.length && desktop) setRes({ ok: false, texto: 'No se encontraron puertos COM. Conecta la báscula por USB/serial.' });
  }
  useEffect(() => {
    if (desktop) void buscar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function elegirPuerto(valor: string) {
    setPuerto(valor);
    setSavedScalePort(valor || null);
    setRes(valor ? { ok: true, texto: `Guardado. La báscula queda fija en ${valor} en este equipo.` } : { ok: true, texto: 'Guardado. El puerto se buscará automáticamente en cada lectura.' });
  }
  function elegirBaud(valor: string) {
    setBaud(valor);
    setSavedScaleBaud(valor ? Number(valor) : null);
    setRes({ ok: true, texto: `Guardado. Baudios: ${valor || 'automático'}.` });
  }

  const opciones = { port: puerto || undefined, baudRate: baud ? Number(baud) : undefined };

  async function leer(esperarEstable: boolean) {
    setOcupado(esperarEstable ? 'estable' : 'leer');
    setRes(null);
    const inicio = performance.now();
    const r = await readScale({ timeoutMs: esperarEstable ? 15000 : 5000, esperarEstable, ...opciones });
    const ms = Math.round(performance.now() - inicio);
    setOcupado(null);
    setBloqueoLectura(esPuertoBloqueado(r.error));
    setUltima({ hora: new Date().toLocaleTimeString('es-CO'), valor: r.value, trama: r.trama ?? null, ms });
    if (r.ok && r.value !== null) {
      if (r.port && !puerto) elegirPuerto(r.port);
      if (r.baudRate && !baud) elegirBaud(String(r.baudRate));
      setRes({ ok: true, texto: `${esperarEstable ? 'Peso estable' : 'Lectura'}: ${r.value.toFixed(2)} kg en ${ms} ms${r.port ? ` · ${r.port}` : ''}${r.baudRate ? ` a ${r.baudRate} baudios` : ''}.` });
    } else {
      setRes({
        ok: false,
        texto:
          r.error === 'no_stable'
            ? 'La báscula respondió pero el peso no se estabilizó en 15 s (plataforma en movimiento o vibración).'
            : esPuertoBloqueado(r.error)
              ? `El puerto está bloqueado por otro programa: ${r.error}`
              : r.trama
              ? `No se pudo tomar el peso. Última trama recibida: "${r.trama}"`
              : 'No se recibió una trama de la báscula. Revisa el cable, el puerto COM y los baudios.',
      });
    }
  }

  /** Varias lecturas seguidas para ver si el peso es estable y cuánto tarda cada una. */
  async function monitor() {
    setOcupado('monitor');
    setRes(null);
    setLecturas([]);
    cancelar.current = false;
    for (let i = 0; i < LECTURAS_MONITOR && !cancelar.current; i++) {
      const inicio = performance.now();
      const r = await readScale({ timeoutMs: 3000, ...opciones });
      const l: Lectura = { hora: new Date().toLocaleTimeString('es-CO'), valor: r.value, trama: r.trama ?? null, ms: Math.round(performance.now() - inicio) };
      setLecturas((v) => [...v, l]);
      setUltima(l);
    }
    setOcupado(null);
  }

  async function detectar() {
    setOcupado('detectar');
    setRes(null);
    setDeteccion(null);
    const r = await detectScale();
    setOcupado(null);
    if (!r) {
      setRes({ ok: false, texto: 'Esta versión de la app de escritorio no permite detectar la báscula. Actualiza la app de la estación.' });
      return;
    }
    setPuertos(r.puertos);
    setDeteccion(r.puertos);
    if (r.bascula) {
      elegirPuerto(r.bascula.port);
      elegirBaud(String(r.bascula.baudRate));
      setRes({ ok: true, texto: `Báscula detectada en ${r.bascula.port} a ${r.bascula.baudRate} baudios: ${r.bascula.value.toFixed(2)} kg. Quedó seleccionada.` });
    } else {
      setRes({
        ok: false,
        texto: r.puertos.length
          ? 'No se detectó ninguna báscula enviando peso. Revisa que esté encendida y con el cable conectado.'
          : 'El equipo no reporta ningún puerto COM. Conecta el cable de la báscula y vuelve a detectar.',
      });
    }
  }

  const valores = lecturas.map((l) => l.valor).filter((v): v is number => v != null);
  const minV = valores.length ? Math.min(...valores) : null;
  const maxV = valores.length ? Math.max(...valores) : null;
  const variacion = minV != null && maxV != null ? maxV - minV : null;

  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center gap-2">
        <Scale className="size-5" />
        <h2 className="text-lg font-semibold">Báscula</h2>
        <Fijado valor={puerto ? `${puerto}${baud ? ` · ${baud}` : ''}` : ''} vacio="Automático" />
      </div>
      <p className="text-sm text-muted-foreground">
        Puerto COM y velocidad por donde llega la trama de la báscula. Con el cable conectado, usa «Detectar báscula»
        para encontrar el puerto automáticamente.
      </p>

      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <div className="space-y-1.5">
          <Label htmlFor="puerto">Puerto COM</Label>
          <div className="flex gap-2">
            <Select id="puerto" value={puerto} onChange={(e) => elegirPuerto(e.target.value)} disabled={!desktop} className="h-10 flex-1">
              <option value="">Automático</option>
              {opcionesPuerto(puertos).map((o) => (
                <option key={o.ruta} value={o.ruta}>{o.etiqueta}</option>
              ))}
              {puerto && !opcionesPuerto(puertos).some((o) => o.ruta === puerto) && <option value={puerto}>{puerto}</option>}
            </Select>
            <Button variant="outline" className="h-10" onClick={buscar} disabled={!desktop || buscando} title="Buscar puertos">
              <RefreshCw className={cn('size-4', buscando && 'animate-spin')} />
            </Button>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="baudios">Baudios</Label>
          <Select id="baudios" value={baud} onChange={(e) => elegirBaud(e.target.value)} disabled={!desktop} className="h-10">
            <option value="">Automático</option>
            {BAUD_RATES.map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </Select>
        </div>
      </div>

      {/* Última lectura */}
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-muted/30 p-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Última lectura</div>
          <div className="text-3xl font-bold tabular-nums">
            {ultima?.valor != null ? ultima.valor.toFixed(2) : '—'} <span className="text-base font-semibold text-muted-foreground">kg</span>
          </div>
        </div>
        <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
          <div><dt className="text-muted-foreground">Hora</dt><dd className="font-medium">{ultima?.hora ?? '—'}</dd></div>
          <div><dt className="text-muted-foreground">Tiempo de respuesta</dt><dd className="font-medium">{ultima ? `${ultima.ms} ms` : '—'}</dd></div>
          <div className="col-span-2 sm:col-span-1"><dt className="text-muted-foreground">Trama cruda</dt><dd className="truncate font-mono" title={ultima?.trama ?? ''}>{ultima?.trama ?? '—'}</dd></div>
        </dl>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void detectar()} disabled={!desktop || !!ocupado}>
          {ocupado === 'detectar' ? <LoaderCircle className="size-4 animate-spin" /> : <Radar className="size-4" />}
          {ocupado === 'detectar' ? 'Detectando… (hasta 10 s)' : 'Detectar báscula'}
        </Button>
        <Button variant="outline" onClick={() => void leer(false)} disabled={!desktop || !!ocupado}>
          {ocupado === 'leer' ? <LoaderCircle className="size-4 animate-spin" /> : <Gauge className="size-4" />}
          Probar lectura
        </Button>
        <Button variant="outline" onClick={() => void leer(true)} disabled={!desktop || !!ocupado}>
          {ocupado === 'estable' ? <LoaderCircle className="size-4 animate-spin" /> : <Timer className="size-4" />}
          Esperar peso estable
        </Button>
        {ocupado === 'monitor' ? (
          <Button variant="outline" onClick={() => (cancelar.current = true)}>
            <LoaderCircle className="size-4 animate-spin" /> Detener monitor ({lecturas.length}/{LECTURAS_MONITOR})
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void monitor()} disabled={!desktop || !!ocupado}>
            <Gauge className="size-4" /> Monitor ({LECTURAS_MONITOR} lecturas)
          </Button>
        )}
      </div>
      <Estado resultado={res} />
      {bloqueoLectura && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          <Lock className="mt-0.5 size-4 shrink-0" />
          <span>{mensajeErrorPuerto(puerto || 'El puerto', 'ocupado')} Usa «Desbloquear» en la terminal de abajo.</span>
        </div>
      )}

      {/* Terminal en vivo (como Tera Term) */}
      <TerminalPuerto port={puerto || detectado} baudRate={baud ? Number(baud) : 9600} />

      {lecturas.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">Monitor:</span>
            <span>{valores.length}/{lecturas.length} lecturas con peso</span>
            {variacion != null && (
              <Chip tono={variacion <= 0.05 ? 'ok' : variacion <= 0.5 ? 'aviso' : 'error'}>
                {variacion <= 0.05 ? 'Estable' : 'Varía'} · {minV!.toFixed(2)}–{maxV!.toFixed(2)} kg
              </Chip>
            )}
          </div>
          <div className="scrollbar-app max-h-48 overflow-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
                <tr><th className="px-3 py-1.5">Hora</th><th className="px-3 py-1.5">Peso</th><th className="px-3 py-1.5">Respuesta</th><th className="px-3 py-1.5">Trama</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lecturas.map((l, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 tabular-nums">{l.hora}</td>
                    <td className={cn('px-3 py-1.5 font-semibold tabular-nums', l.valor == null && 'text-red-600')}>{l.valor != null ? `${l.valor.toFixed(2)} kg` : 'sin peso'}</td>
                    <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{l.ms} ms</td>
                    <td className="px-3 py-1.5 font-mono text-xs text-muted-foreground">{l.trama ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {deteccion && deteccion.length > 0 && (
        <div className="scrollbar-app overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Puerto</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2">Trama recibida</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {deteccion.map((p) => {
                const e = estadoPuerto(p);
                return (
                  <tr key={p.path} className={cn(p.path === puerto && 'bg-emerald-50/60')}>
                    <td className="px-3 py-2 font-medium">
                      {p.path}
                      {(p.friendlyName ?? p.manufacturer) && <div className="text-xs font-normal text-muted-foreground">{p.friendlyName ?? p.manufacturer}</div>}
                    </td>
                    <td className={cn('px-3 py-2 font-medium', e.tono === 'ok' && 'text-emerald-700', e.tono === 'aviso' && 'text-amber-700', e.tono === 'error' && 'text-muted-foreground')}>{e.texto}</td>
                    <td className="px-3 py-2 font-mono text-xs">{p.trama ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

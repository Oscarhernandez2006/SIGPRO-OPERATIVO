const AGENT_URL =
  (import.meta.env.VITE_AGENT_URL as string | undefined) ??
  'http://127.0.0.1:47615';

export interface LocalDeviceInfo {
  hostname: string;
  platform: string;
  macs: string[];
  primaryMac: string | null;
  /** Campos de diagnóstico (versiones nuevas de la app de escritorio). */
  ip?: string | null;
  redes?: { interfaz: string; ip: string; mascara: string; mac: string | null }[];
  so?: { tipo: string; version: string; release: string; arquitectura: string };
  usuario?: string | null;
  cpu?: { modelo: string | null; nucleos: number };
  memoria?: { totalMb: number; libreMb: number };
  encendidoSeg?: number;
  app?: {
    version: string;
    electron: string;
    chrome: string;
    node: string;
    rutaDatos: string;
    ejecutable: string;
    empaquetada: boolean;
  };
  pantallas?: { ancho: number; alto: number; escala: number; principal: boolean; tactil: boolean }[];
  zonaHoraria?: string;
  horaEquipo?: string;
}

export interface ScaleReadResult {
  ok: boolean;
  value: number | null;
  port: string | null;
  baudRate: number | null;
  error: string | null;
  /** Última trama recibida (diagnóstico cuando no se pudo tomar el peso). */
  trama?: string | null;
}

export interface ScalePortInfo {
  path: string;
  manufacturer: string | null;
  friendlyName: string | null;
  serialNumber: string | null;
}

/** Resultado de detectar la báscula en un puerto. */
export interface ScaleDetectPort extends ScalePortInfo {
  /** El puerto se pudo abrir (existe y no está ocupado). */
  abre: boolean;
  /** Llegaron datos por el puerto (hay un equipo conectado enviando). */
  datos: boolean;
  /** Última línea recibida (trama) o null. */
  trama: string | null;
  /** Peso leído de la trama o null si no se pudo interpretar. */
  valor: number | null;
  baudRate: number | null;
  error: string | null;
}

export interface ScaleDetectResult {
  bascula: { port: string; baudRate: number; value: number; trama: string | null } | null;
  puertos: ScaleDetectPort[];
}

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
}

/** Motivo por el que no abre un puerto COM. */
export type CodigoErrorPuerto = 'ocupado' | 'no_existe' | 'permiso' | 'otro';

export interface MonitorStartResult {
  ok: boolean;
  port?: string;
  baudRate?: number;
  error?: string;
  codigo?: CodigoErrorPuerto;
}

/** Trozo recibido por el puerto en el monitor en vivo. */
export interface MonitorChunk {
  ts: number;
  texto: string;
  hex: string;
}

export interface ProcesoSospechoso {
  Id: number;
  ProcessName: string;
  MainWindowTitle: string | null;
  inicio: string | null;
}

export interface UnlockResult {
  ok: boolean;
  codigo?: CodigoErrorPuerto;
  error?: string;
  pasos: { ok: boolean; texto: string }[];
  procesos: ProcesoSospechoso[];
  pnp?: { encontrado: boolean; reiniciado?: boolean; nombre?: string; error?: string } | null;
}

/** Detecta por el texto del error si el puerto está tomado por otro programa o colgado. */
export function esPuertoBloqueado(error: string | null | undefined) {
  return !!error && /access denied|acceso denegado|EACCES|EBUSY|in use|en uso|being used/i.test(error);
}

export interface PrintRawResult {
  ok: boolean;
  output?: string;
  error?: string;
}

/** Estado de la impresora según Windows (Win32_Printer y cola de impresión). */
export interface PrinterStatus {
  /** Win32_Printer.PrinterStatus: 1 otro, 2 desconocido, 3 inactiva/lista, 4 imprimiendo, 5 calentando, 6 parada, 7 sin conexión. */
  estado: number;
  /** Win32_Printer.DetectedErrorState: 0 desconocido, 1 otro, 2 sin error, 3 poco papel, 4 sin papel, 5 poco tóner, 6 sin tóner, 7 puerta abierta, 8 atasco, 9 sin conexión, 10 servicio, 11 salida llena. */
  errorDetectado: number;
  estadoExtendido: number;
  offline: boolean;
  puerto: string | null;
  driver: string | null;
  compartida: boolean;
  ubicacion: string | null;
  trabajos: number;
  trabajosDetalle: { id: number; nombre: string; estado: string; tamano: number; enviado: string }[];
}

/** Estado del actualizador automático de la app de escritorio. */
export interface UpdateState {
  status: 'idle' | 'checking' | 'up-to-date' | 'downloading' | 'downloaded' | 'error';
  /** Versión nueva disponible/descargada. */
  version: string | null;
  percent: number;
  error: string | null;
  /** Versión instalada (solo en getUpdateState). */
  appVersion?: string;
}

/** Modo de la ventana de escritorio: 'login' (ventana centrada) o 'app' (maximizada). */
export type WindowMode = 'login' | 'app';

/** Puente expuesto por la app de escritorio (Electron) vía preload. */
interface FrigoDesktopBridge {
  getDeviceInfo: () => Promise<LocalDeviceInfo>;
  getStationConfig?: () => Promise<ConfigEstacion>;
  setStationConfig?: (cambios: Partial<Record<keyof ConfigEstacion, string | number | null>>) => Promise<ConfigEstacion>;
  openKeyboard?: () => Promise<{ ok: boolean }>;
  refocusWindow?: () => void;
  setWindowMode?: (modo: WindowMode) => void;
  readScale?: (options?: {
    port?: string;
    timeoutMs?: number;
    baudRate?: number;
  }) => Promise<ScaleReadResult>;
  listScalePorts?: () => Promise<ScalePortInfo[]>;
  detectScale?: (options?: { msPorVelocidad?: number }) => Promise<ScaleDetectResult>;
  scaleMonitorStart?: (options: { port: string; baudRate?: number }) => Promise<MonitorStartResult>;
  scaleMonitorStop?: () => Promise<{ ok: boolean }>;
  scaleMonitorWrite?: (texto: string) => Promise<{ ok: boolean; error?: string }>;
  onScaleMonitor?: (callbacks: {
    onData?: (d: MonitorChunk) => void;
    onError?: (d: { error: string; codigo: CodigoErrorPuerto }) => void;
    onClosed?: (d: { port: string }) => void;
  }) => () => void;
  unlockScalePort?: (port: string) => Promise<UnlockResult>;
  killProcess?: (pid: number) => Promise<{ ok: boolean; error?: string }>;
  listPrinters?: () => Promise<PrinterInfo[]>;
  printRaw?: (printerName: string, content: string) => Promise<PrintRawResult>;
  printImages?: (printerName: string, imagenes: string[], anchoMm: number, altoMm: number) => Promise<PrintRawResult>;
  getPrinterStatus?: (printerName: string) => Promise<PrinterStatus | null>;
  cancelPrinterJobs?: (printerName: string) => Promise<{ ok: boolean; cancelados?: number; error?: string }>;
  getUpdateState?: () => Promise<UpdateState>;
  installUpdate?: () => Promise<{ ok: boolean }>;
  onUpdateStatus?: (callback: (state: UpdateState) => void) => () => void;
}
declare global {
  interface Window {
    frigoDesktop?: FrigoDesktopBridge;
  }
}

/** Indica si corremos dentro de la app de escritorio. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!window.frigoDesktop;
}

/**
 * Ajusta la ventana de escritorio: sin sesión queda en ventana del tamaño del
 * login (foto + teclado sin scroll); con sesión se maximiza. En navegador no hace nada.
 */
export function setWindowMode(modo: WindowMode): void {
  window.frigoDesktop?.setWindowMode?.(modo);
}

/**
 * En Electron, después de un alert/confirm/prompt nativo los campos quedan sin
 * recibir el teclado hasta hacer clic fuera de la ventana. Envuelve esas
 * funciones para devolverle el foco a la ventana al cerrarse el diálogo.
 */
export function instalarArregloFocoDialogos() {
  const refocus = window.frigoDesktop?.refocusWindow;
  if (!refocus) return;
  const confirmNativo = window.confirm.bind(window);
  const alertNativo = window.alert.bind(window);
  const promptNativo = window.prompt.bind(window);
  window.confirm = (message?: string) => {
    try {
      return confirmNativo(message);
    } finally {
      refocus();
    }
  };
  window.alert = (message?: unknown) => {
    try {
      alertNativo(message);
    } finally {
      refocus();
    }
  };
  window.prompt = (message?: string, _default?: string) => {
    try {
      return promptNativo(message, _default);
    } finally {
      refocus();
    }
  };
}

/** Abre el teclado en pantalla de Windows (solo en la app de escritorio). */
export async function openOnScreenKeyboard(): Promise<boolean> {
  if (window.frigoDesktop?.openKeyboard) {
    try {
      const r = await window.frigoDesktop.openKeyboard();
      return !!r?.ok;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Obtiene la info del equipo (MAC incluida).
 * - En la app de escritorio: MAC nativa vía puente, sin agente ni HTTP.
 * - En navegador: consulta el agente local por HTTP (fallback).
 */
export async function getLocalDeviceInfo(
  timeoutMs = 2500,
): Promise<LocalDeviceInfo> {
  if (window.frigoDesktop) {
    return window.frigoDesktop.getDeviceInfo();
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${AGENT_URL}/device-info`, { signal: ctrl.signal });
    if (!res.ok) throw new Error('agent_error');
    return (await res.json()) as LocalDeviceInfo;
  } finally {
    clearTimeout(timer);
  }
}

export async function readScale(options?: {
  port?: string;
  timeoutMs?: number;
  baudRate?: number;
  /** Ignora lecturas inestables (US) y espera hasta que el peso quede quieto; nunca devuelve un peso en movimiento. */
  esperarEstable?: boolean;
}): Promise<ScaleReadResult> {
  if (window.frigoDesktop?.readScale) {
    return window.frigoDesktop.readScale(options);
  }

  return {
    ok: false,
    value: null,
    port: null,
    baudRate: null,
    error: 'not_supported',
  };
}

/** Lista los puertos serie disponibles (solo en la app de escritorio). */
export async function listScalePorts(): Promise<ScalePortInfo[]> {
  if (window.frigoDesktop?.listScalePorts) {
    try {
      return await window.frigoDesktop.listScalePorts();
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Revisa todos los puertos COM a la vez y devuelve en cuál responde la
 * báscula (con su trama). Null si la app de escritorio no lo soporta.
 */
export async function detectScale(): Promise<ScaleDetectResult | null> {
  if (!window.frigoDesktop?.detectScale) return null;
  try {
    return await window.frigoDesktop.detectScale({ msPorVelocidad: 1500 });
  } catch {
    return null;
  }
}

const SCALE_PORT_KEY = 'frigo.scale.port';
const SCALE_BAUD_KEY = 'frigo.scale.baud';
const PRINTER_NAME_KEY = 'frigo.printer.name';
const ETIQUETA_AJUSTE_X_KEY = 'frigo.etiqueta.ajusteXmm';
const ETIQUETA_POR_DRIVER_KEY = 'frigo.etiqueta.porDriver';

/** Parámetros fijos de la estación, guardados en un archivo del equipo por la app de escritorio. */
export interface ConfigEstacion {
  printerName?: string;
  scalePort?: string;
  scaleBaud?: number;
  etiquetaAjusteXmm?: number;
  etiquetaPorDriver?: string;
}

const CLAVES: [keyof ConfigEstacion, string][] = [
  ['printerName', PRINTER_NAME_KEY],
  ['scalePort', SCALE_PORT_KEY],
  ['scaleBaud', SCALE_BAUD_KEY],
  ['etiquetaAjusteXmm', ETIQUETA_AJUSTE_X_KEY],
  ['etiquetaPorDriver', ETIQUETA_POR_DRIVER_KEY],
];

function guardarEnEquipo(cambios: Partial<Record<keyof ConfigEstacion, string | number | null>>) {
  void window.frigoDesktop?.setStationConfig?.(cambios).catch(() => undefined);
}

/**
 * Al arrancar: lo guardado en el equipo manda sobre localStorage (que se pierde si cambia
 * el origen de la página). Si el archivo aún no tiene un valor, se sube el de localStorage.
 */
export async function sincronizarConfigEstacion() {
  const bridge = window.frigoDesktop;
  if (!bridge?.getStationConfig) return;
  try {
    const config = await bridge.getStationConfig();
    const faltan: Partial<Record<keyof ConfigEstacion, string>> = {};
    for (const [campo, clave] of CLAVES) {
      const valor = config[campo];
      if (valor != null && valor !== '') window.localStorage.setItem(clave, String(valor));
      else {
        const local = window.localStorage.getItem(clave);
        if (local) faltan[campo] = local;
      }
    }
    if (Object.keys(faltan).length) {
      if (faltan.scaleBaud) guardarEnEquipo({ ...faltan, scaleBaud: Number(faltan.scaleBaud) });
      else guardarEnEquipo(faltan);
    }
  } catch {
    /* sin acceso al archivo: queda localStorage */
  }
}

/** Puerto de báscula guardado por el usuario (persistente). */
export function getSavedScalePort(): string | null {
  try {
    return window.localStorage.getItem(SCALE_PORT_KEY);
  } catch {
    return null;
  }
}

export function setSavedScalePort(port: string | null): void {
  guardarEnEquipo({ scalePort: port });
  try {
    if (port) window.localStorage.setItem(SCALE_PORT_KEY, port);
    else window.localStorage.removeItem(SCALE_PORT_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

export function getSavedScaleBaud(): number | null {
  try {
    const raw = window.localStorage.getItem(SCALE_BAUD_KEY);
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
}

export function setSavedScaleBaud(baud: number | null): void {
  guardarEnEquipo({ scaleBaud: baud });
  try {
    if (baud) window.localStorage.setItem(SCALE_BAUD_KEY, String(baud));
    else window.localStorage.removeItem(SCALE_BAUD_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

/** Límite del ajuste horizontal de las etiquetas de rotulado, en mm a cada lado. */
export const ETIQUETA_AJUSTE_X_MAX_MM = 10;

/**
 * Ajuste horizontal de las etiquetas de rotulado en esta estación (mm; + a la derecha,
 * − a la izquierda). Se calibra una vez contra el rollo y no depende de lo que otro
 * programa le deje configurado a la impresora.
 */
export function getEtiquetaAjusteXmm(): number {
  try {
    const n = Number(window.localStorage.getItem(ETIQUETA_AJUSTE_X_KEY) ?? 0);
    return Number.isFinite(n) ? Math.max(-ETIQUETA_AJUSTE_X_MAX_MM, Math.min(ETIQUETA_AJUSTE_X_MAX_MM, n)) : 0;
  } catch {
    return 0;
  }
}

export function setEtiquetaAjusteXmm(mm: number): void {
  const valor = Math.round(Math.max(-ETIQUETA_AJUSTE_X_MAX_MM, Math.min(ETIQUETA_AJUSTE_X_MAX_MM, mm)) * 2) / 2;
  guardarEnEquipo({ etiquetaAjusteXmm: valor || null });
  try {
    if (valor) window.localStorage.setItem(ETIQUETA_AJUSTE_X_KEY, String(valor));
    else window.localStorage.removeItem(ETIQUETA_AJUSTE_X_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

/**
 * Etiquetas de rotulado por el driver de Windows (como imagen) en vez de ZPL crudo: el driver
 * aplica su velocidad, oscuridad, tipo de medio y posición, como hace FrigoAPP.
 */
export function getEtiquetaPorDriver(): boolean {
  try {
    return window.localStorage.getItem(ETIQUETA_POR_DRIVER_KEY) === 'si';
  } catch {
    return false;
  }
}

export function setEtiquetaPorDriver(activo: boolean): void {
  guardarEnEquipo({ etiquetaPorDriver: activo ? 'si' : null });
  try {
    if (activo) window.localStorage.setItem(ETIQUETA_POR_DRIVER_KEY, 'si');
    else window.localStorage.removeItem(ETIQUETA_POR_DRIVER_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

/** Lista las impresoras instaladas en Windows (solo en la app de escritorio). */
export async function listPrinters(): Promise<PrinterInfo[]> {
  if (window.frigoDesktop?.listPrinters) {
    try {
      return await window.frigoDesktop.listPrinters();
    } catch {
      return [];
    }
  }
  return [];
}

/** Envía contenido crudo (ej. ZPL) directo a una impresora de Windows, sin pasar por el driver. */
export async function printRaw(
  printerName: string,
  content: string,
): Promise<PrintRawResult> {
  if (window.frigoDesktop?.printRaw) {
    return window.frigoDesktop.printRaw(printerName, content);
  }
  return { ok: false, error: 'not_supported' };
}

/** Imprime imágenes (PNG en data URL, una por etiqueta) a través del driver de Windows. */
export async function printImages(printerName: string, imagenes: string[], anchoMm: number, altoMm: number): Promise<PrintRawResult> {
  if (window.frigoDesktop?.printImages) return window.frigoDesktop.printImages(printerName, imagenes, anchoMm, altoMm);
  return { ok: false, error: 'actualiza_app_escritorio' };
}

/** Si la app de escritorio instalada ya sabe imprimir por el driver. */
export const impresionPorDriverDisponible = () => !!window.frigoDesktop?.printImages;

/** Estado de la impresora en Windows (null en navegador o app de escritorio antigua). */
export async function getPrinterStatus(printerName: string): Promise<PrinterStatus | null> {
  if (window.frigoDesktop?.getPrinterStatus) {
    try {
      return await window.frigoDesktop.getPrinterStatus(printerName);
    } catch {
      return null;
    }
  }
  return null;
}

/** Cancela los trabajos pendientes de la impresora en la cola de Windows. */
export async function cancelPrinterJobs(printerName: string) {
  if (window.frigoDesktop?.cancelPrinterJobs) return window.frigoDesktop.cancelPrinterJobs(printerName);
  return { ok: false, error: 'not_supported' };
}

// ---- Terminal del puerto serie (báscula) ----

export const monitorSerieDisponible = () => !!window.frigoDesktop?.scaleMonitorStart;

export async function scaleMonitorStart(options: { port: string; baudRate?: number }): Promise<MonitorStartResult> {
  if (window.frigoDesktop?.scaleMonitorStart) return window.frigoDesktop.scaleMonitorStart(options);
  return { ok: false, error: 'La app de escritorio instalada no tiene el monitor de puerto; actualízala.', codigo: 'otro' };
}

export async function scaleMonitorStop() {
  return window.frigoDesktop?.scaleMonitorStop?.() ?? { ok: false };
}

export async function scaleMonitorWrite(texto: string) {
  return window.frigoDesktop?.scaleMonitorWrite?.(texto) ?? { ok: false, error: 'not_supported' };
}

export function onScaleMonitor(callbacks: Parameters<NonNullable<FrigoDesktopBridge['onScaleMonitor']>>[0]) {
  return window.frigoDesktop?.onScaleMonitor?.(callbacks) ?? (() => {});
}

export async function unlockScalePort(port: string): Promise<UnlockResult> {
  if (window.frigoDesktop?.unlockScalePort) return window.frigoDesktop.unlockScalePort(port);
  return { ok: false, error: 'La app de escritorio instalada no tiene el desbloqueo de puerto; actualízala.', pasos: [], procesos: [] };
}

export async function killProcess(pid: number) {
  return window.frigoDesktop?.killProcess?.(pid) ?? { ok: false, error: 'not_supported' };
}

/** Comandos ZPL de mantenimiento de la Zebra (se mandan tal cual, en RAW). */
export const ZPL_MANTENIMIENTO = {
  /** Calibra el sensor de etiquetas (gap/marca). Avanza varias etiquetas. */
  calibrar: '~JC',
  /** Imprime la etiqueta de configuración de la impresora. */
  configuracion: '~WC',
  /** Avanza una etiqueta en blanco. */
  avanzar: '~PH',
  /** Cancela todos los formatos pendientes dentro de la impresora. */
  cancelarTodo: '~JA',
  /** Reinicia la impresora (como apagarla y prenderla). */
  reiniciar: '~JR',
  /** Guarda la configuración actual en la memoria de la impresora. */
  guardar: '^XA^JUS^XZ',
  /** Vuelve a los valores de fábrica (requiere calibrar después). */
  fabrica: '^XA^JUF^XZ',
  /** Oscuridad de impresión 0–30 (se guarda en la impresora). */
  oscuridad: (n: number) => `~SD${String(Math.max(0, Math.min(30, Math.round(n)))).padStart(2, '0')}\n^XA^JUS^XZ`,
  /**
   * Etiqueta de prueba de calidad: texto, barras y recuadro para ver oscuridad/alineación.
   * Cabe en 60 mm (480 puntos) y no toca el ancho de impresión (^PW): un ^PW mayor que la
   * etiqueta se queda en la impresora y corre a la izquierda todo lo que se imprima después.
   */
  pruebaCalidad: (estacion: string) =>
    [
      '^XA',
      '^CI28',
      '^FO10,10^GB450,300,3^FS',
      '^FO24,24^A0N,30,30^FDSIGPRO - PRUEBA^FS',
      `^FO24,62^A0N,22,22^FDEstacion: ${estacion}^FS`,
      `^FO24,90^A0N,22,22^FD${new Date().toLocaleString('es-CO')}^FS`,
      '^FO24,125^BY2,3,60^BCN,60,Y,N,N^FD12345678^FS',
      '^FO330,125^GB110,80,40^FS',
      '^FO24,225^A0N,18,18^FDTexto pequeno 0123456789 ABCDEFGHIJ^FS',
      '^FO24,250^A0N,16,16^FDBarras claras: suba oscuridad. Corridas: calibre.^FS',
      '^FO24,272^A0N,16,16^FDEl recuadro debe salir completo en la etiqueta.^FS',
      '^XZ',
    ].join('\n'),
} as const;

/** Impresora de presintos guardada por el usuario (persistente). */
export function getSavedPrinterName(): string | null {
  try {
    return window.localStorage.getItem(PRINTER_NAME_KEY);
  } catch {
    return null;
  }
}

export function setSavedPrinterName(name: string | null): void {
  guardarEnEquipo({ printerName: name });
  try {
    if (name) window.localStorage.setItem(PRINTER_NAME_KEY, name);
    else window.localStorage.removeItem(PRINTER_NAME_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

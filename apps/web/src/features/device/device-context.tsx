import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  getLocalDeviceInfo,
  getSavedPrinterName,
  getSavedScaleBaud,
  getSavedScalePort,
  type LocalDeviceInfo,
} from '@/lib/device';

export const MAX_NUMERO_ESTACION = 9;
/** Cada cuánto manda el equipo su latido al servidor. */
export const LATIDO_MS = 60_000;
/** Sin latido en este tiempo, la estación se considera apagada o sin red. */
export const ENCENDIDA_HASTA_MS = LATIDO_MS * 2.5;

export interface EstacionRegistrada {
  numero: number;
  equipo: string;
  mac: string | null;
  ip: string | null;
  asignadoPor: string | null;
  info: Record<string, unknown> | null;
  ultimoReporte: string | null;
  updatedAt: string;
}

export interface DeviceContextValue {
  /** Nombre del PC (p. ej. BOV-DESPOSTE3). */
  hostname: string | null;
  mac: string | null;
  /** Toda la información que entrega la app de escritorio sobre el equipo. */
  equipo: LocalDeviceInfo | null;
  /**
   * Nombre de estación que se manda al servidor: el del PC si termina en su número registrado
   * (BOV-DESPOSTE3) o, si no, el del PC más el número (PC-OFICINA-3). Ese número final va de
   * primero en los códigos de barras de las etiquetas.
   */
  estacion: string | null;
  /** Número registrado para este equipo (0 = no tiene). Único por planta. */
  numeroEstacion: number;
  /** Registro de este equipo en el servidor, si existe. */
  registro: EstacionRegistrada | null;
  /** El equipo no tiene número registrado: sin él no se puede etiquetar. */
  requiereNumero: boolean;
  /** Todas las estaciones registradas en la planta (para ver qué números están ocupados). */
  estaciones: EstacionRegistrada[];
  /** Hora del servidor en la última consulta y desfase (ms) respecto al reloj del equipo. */
  horaServidor: string | null;
  desfaseMs: number | null;
  /** Todavía no se sabe el nombre del PC o no se ha consultado el registro. */
  cargando: boolean;
  /** Sin conexión con el servidor al consultar el registro. */
  errorRegistro: string | null;
  recargarEstaciones: () => Promise<void>;
  asignarNumeroEstacion: (numero: number, asignadoPor?: string) => Promise<void>;
  quitarNumeroEstacion: () => Promise<void>;
}

export const DeviceContext = createContext<DeviceContextValue>({
  hostname: null,
  mac: null,
  equipo: null,
  estacion: null,
  numeroEstacion: 0,
  registro: null,
  requiereNumero: true,
  estaciones: [],
  horaServidor: null,
  desfaseMs: null,
  cargando: true,
  errorRegistro: null,
  recargarEstaciones: async () => {},
  asignarNumeroEstacion: async () => {},
  quitarNumeroEstacion: async () => {},
});

export function useDevice() {
  return useContext(DeviceContext);
}

/** Dígitos al final del nombre (BOV-DESPOSTE3 → 3); sin número = 0. Igual que en el servidor. */
export function numeroDeNombre(nombre?: string | null): number {
  const m = nombre?.trim().match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

/** Nombre de estación con el número registrado al final (el servidor lo saca de ahí). */
export function nombreEstacion(hostname: string | null, numero: number) {
  if (!numero) return hostname;
  const base = hostname ?? 'ESTACION';
  return numeroDeNombre(base) === numero ? base : `${base}-${numero}`;
}

/** Resumen del equipo que se guarda en el servidor (sin rutas locales largas). */
export function resumenEquipo(info: LocalDeviceInfo | null) {
  if (!info) return undefined;
  return {
    so: info.so ?? info.platform,
    usuario: info.usuario ?? null,
    appVersion: info.app?.version ?? null,
    electron: info.app?.electron ?? null,
    chrome: info.app?.chrome ?? null,
    cpu: info.cpu ?? null,
    memoriaTotalMb: info.memoria?.totalMb ?? null,
    memoriaLibreMb: info.memoria?.libreMb ?? null,
    encendidoSeg: info.encendidoSeg ?? null,
    pantallas: info.pantallas ?? null,
    redes: info.redes ?? null,
    zonaHoraria: info.zonaHoraria ?? null,
    horaEquipo: new Date().toISOString(),
    // Periféricos configurados en este equipo (para verlos desde otra estación).
    impresora: getSavedPrinterName(),
    bascula: { puerto: getSavedScalePort(), baud: getSavedScaleBaud() },
    navegador: typeof navigator !== 'undefined' ? navigator.userAgent : null,
  };
}

/** Lo que una estación reporta de sí misma (contenido de Estacion.info). */
export type InfoReporte = Partial<ReturnType<NonNullable<typeof resumenEquipo>>> & Record<string, unknown>;

type Registro = { mia: EstacionRegistrada | null; estaciones: EstacionRegistrada[]; servidor?: { hora: string } };

/**
 * Lee la información del equipo y su número de estación registrado en el servidor. No bloquea:
 * cualquier equipo con la app puede ingresar; el número solo hace falta para etiquetar.
 */
export function DeviceProvider({ children }: { children: React.ReactNode }) {
  const [equipo, setEquipo] = useState<LocalDeviceInfo | null>(null);
  const [listo, setListo] = useState(false);
  const [registro, setRegistro] = useState<Registro | null>(null);
  const [desfaseMs, setDesfaseMs] = useState<number | null>(null);
  const [errorRegistro, setErrorRegistro] = useState<string | null>(null);
  const reportado = useRef(false);

  useEffect(() => {
    let activo = true;
    getLocalDeviceInfo()
      .then((i) => {
        if (activo) setEquipo(i.hostname ? i : null);
      })
      .catch(() => {
        /* sin agente ni Electron: la estación queda sin nombre */
      })
      .finally(() => {
        if (activo) setListo(true);
      });
    return () => {
      activo = false;
    };
  }, []);

  const hostname = equipo?.hostname ?? null;
  const mac = equipo?.primaryMac ?? null;

  const recargarEstaciones = useCallback(async () => {
    try {
      const inicio = Date.now();
      const { data } = await api.get<Registro>('/estaciones', { params: hostname ? { equipo: hostname } : {} });
      if (data.servidor?.hora) {
        // Desfase aproximado: hora del servidor contra la mitad del viaje de la petición.
        setDesfaseMs(new Date(data.servidor.hora).getTime() - (inicio + (Date.now() - inicio) / 2));
      }
      setRegistro(data);
      setErrorRegistro(null);
    } catch {
      setErrorRegistro('No se pudo consultar el registro de estaciones (sin conexión con el servidor).');
    }
  }, [hostname]);

  useEffect(() => {
    if (listo) void recargarEstaciones();
  }, [listo, recargarEstaciones]);

  // Al arrancar, el equipo registrado reporta su ficha (IP, SO, impresora, báscula…); después
  // manda un latido por minuto con la ficha actualizada, para verlo desde cualquier estación.
  useEffect(() => {
    if (!registro?.mia || !hostname) return;
    const reportar = () =>
      api
        .post('/estaciones/reporte', {
          equipo: hostname,
          mac: mac ?? undefined,
          ip: equipo?.ip ?? undefined,
          info: resumenEquipo(equipo),
        })
        .catch(() => {});
    if (!reportado.current) {
      reportado.current = true;
      void reportar().then(() => recargarEstaciones());
    }
    const timer = setInterval(() => void reportar(), LATIDO_MS);
    return () => clearInterval(timer);
  }, [registro?.mia, hostname, mac, equipo, recargarEstaciones]);

  const asignarNumeroEstacion = useCallback(
    async (numero: number, asignadoPor?: string) => {
      if (!hostname) throw new Error('Este equipo no tiene nombre; el número solo se asigna desde la app de escritorio.');
      await api.put('/estaciones/numero', {
        equipo: hostname,
        numero,
        mac: mac ?? undefined,
        ip: equipo?.ip ?? undefined,
        info: resumenEquipo(equipo),
        asignadoPor,
      });
      await recargarEstaciones();
    },
    [hostname, mac, equipo, recargarEstaciones],
  );
  const quitarNumeroEstacion = useCallback(async () => {
    if (!hostname) return;
    await api.delete('/estaciones/numero', { data: { equipo: hostname } });
    await recargarEstaciones();
  }, [hostname, recargarEstaciones]);

  const value = useMemo<DeviceContextValue>(() => {
    const numero = registro?.mia?.numero ?? 0;
    const cargando = !listo || (registro === null && !errorRegistro);
    return {
      hostname,
      mac,
      equipo,
      estacion: nombreEstacion(hostname, numero),
      numeroEstacion: numero,
      registro: registro?.mia ?? null,
      requiereNumero: !cargando && numero === 0,
      estaciones: registro?.estaciones ?? [],
      horaServidor: registro?.servidor?.hora ?? null,
      desfaseMs,
      cargando,
      errorRegistro,
      recargarEstaciones,
      asignarNumeroEstacion,
      quitarNumeroEstacion,
    };
  }, [hostname, mac, equipo, listo, registro, desfaseMs, errorRegistro, recargarEstaciones, asignarNumeroEstacion, quitarNumeroEstacion]);

  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}
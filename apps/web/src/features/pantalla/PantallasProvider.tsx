import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { conectarPantallas, RTC_CONFIG } from './senalizacion';

/**
 * Lado visor (Parámetros estación): se conecta a la señalización con el token de supervisión,
 * sabe qué estaciones están en línea y abre una conexión WebRTC por cada pantalla que se pide.
 */

export type EstadoPantalla = 'conectando' | 'en-vivo' | 'error';

export interface PantallasApi {
  /** Equipos (MAYÚSCULAS) con la app abierta y listos para transmitir. */
  enLinea: string[];
  conectado: boolean;
  streams: Record<string, MediaStream>;
  estados: Record<string, { estado: EstadoPantalla; error?: string }>;
  ver: (equipo: string) => void;
  dejar: (equipo: string) => void;
}

const Ctx = createContext<PantallasApi | null>(null);
export const usePantallas = () => useContext(Ctx);

const key = (equipo: string) => equipo.trim().toUpperCase();

export function PantallasProvider({ token, children }: { token: string | undefined; children: React.ReactNode }) {
  const [enLinea, setEnLinea] = useState<string[]>([]);
  const [conectado, setConectado] = useState(false);
  const [streams, setStreams] = useState<Record<string, MediaStream>>({});
  const [estados, setEstados] = useState<PantallasApi['estados']>({});
  const socketRef = useRef<Socket | null>(null);
  const pcs = useRef(new Map<string, RTCPeerConnection>());
  const pendientes = useRef(new Map<string, RTCIceCandidateInit[]>());

  const limpiar = useCallback((equipo: string) => {
    const k = key(equipo);
    pcs.current.get(k)?.close();
    pcs.current.delete(k);
    pendientes.current.delete(k);
    setStreams((v) => {
      if (!(k in v)) return v;
      const { [k]: _quitado, ...resto } = v;
      return resto;
    });
    setEstados((v) => {
      if (!(k in v)) return v;
      const { [k]: _quitado, ...resto } = v;
      return resto;
    });
  }, []);

  useEffect(() => {
    if (!token) return;
    const socket = conectarPantallas({ rol: 'visor', token });
    socketRef.current = socket;
    socket.on('connect', () => setConectado(true));
    socket.on('disconnect', () => {
      setConectado(false);
      for (const k of [...pcs.current.keys()]) limpiar(k);
    });
    socket.on('estaciones-en-linea', (lista: string[]) => setEnLinea(lista));
    socket.on('estacion-desconectada', ({ equipo }: { equipo: string }) => limpiar(equipo));
    socket.on('sin-pantalla', ({ equipo, error }: { equipo: string; error: string }) => {
      setEstados((v) => ({ ...v, [key(equipo)]: { estado: 'error', error } }));
    });
    socket.on('oferta', async ({ equipo, sesion, sdp }: { equipo: string; sesion?: string; sdp: RTCSessionDescriptionInit }) => {
      const k = key(equipo);
      pcs.current.get(k)?.close();
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcs.current.set(k, pc);
      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        setStreams((v) => ({ ...v, [k]: stream }));
        setEstados((v) => ({ ...v, [k]: { estado: 'en-vivo' } }));
      };
      pc.onicecandidate = (e) => e.candidate && socket.emit('ice', { destino: k, candidate: e.candidate.toJSON() });
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed') setEstados((v) => ({ ...v, [k]: { estado: 'error', error: 'La conexión de video falló (red).' } }));
        if (pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          setStreams((v) => {
            const { [k]: _q, ...resto } = v;
            return resto;
          });
        }
      };
      try {
        await pc.setRemoteDescription(sdp);
        for (const c of pendientes.current.get(k) ?? []) await pc.addIceCandidate(c).catch(() => {});
        pendientes.current.delete(k);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('respuesta', { equipo: k, sesion, sdp: pc.localDescription });
      } catch (e) {
        setEstados((v) => ({ ...v, [k]: { estado: 'error', error: (e as Error).message } }));
      }
    });
    socket.on('ice', ({ origen, candidate }: { origen: string; candidate: RTCIceCandidateInit }) => {
      const k = key(origen);
      const pc = pcs.current.get(k);
      if (pc?.remoteDescription) void pc.addIceCandidate(candidate).catch(() => {});
      else pendientes.current.set(k, [...(pendientes.current.get(k) ?? []), candidate]);
    });
    socket.on('rechazado', ({ motivo }: { motivo: string }) => console.warn('[pantallas]', motivo));
    return () => {
      for (const k of [...pcs.current.keys()]) limpiar(k);
      socket.disconnect();
      socketRef.current = null;
      setConectado(false);
      setEnLinea([]);
    };
  }, [token, limpiar]);

  const estadosRef = useRef<PantallasApi['estados']>({});
  estadosRef.current = estados;
  const pedidos = useRef(new Set<string>());

  const ver = useCallback((equipo: string) => {
    const k = key(equipo);
    if (!socketRef.current) return;
    // Ya se está pidiendo o ya llega video: no se vuelve a pedir (evita reiniciar la conexión).
    const actual = estadosRef.current[k]?.estado;
    if (pedidos.current.has(k) || actual === 'conectando' || actual === 'en-vivo') return;
    pedidos.current.add(k);
    setTimeout(() => pedidos.current.delete(k), 1500);
    setEstados((v) => ({ ...v, [k]: { estado: 'conectando' } }));
    socketRef.current.emit('ver', { equipo: k }, (r: { ok: boolean; error?: string }) => {
      if (!r?.ok) {
        setEstados((v) => ({
          ...v,
          [k]: { estado: 'error', error: r?.error === 'estacion_fuera_de_linea' ? 'La estación no tiene la app abierta.' : (r?.error ?? 'No se pudo pedir la pantalla.') },
        }));
      }
    });
  }, []);

  const dejar = useCallback(
    (equipo: string) => {
      socketRef.current?.emit('dejar', { equipo: key(equipo) });
      limpiar(equipo);
    },
    [limpiar],
  );

  const value = useMemo<PantallasApi>(() => ({ enLinea, conectado, streams, estados, ver, dejar }), [enLinea, conectado, streams, estados, ver, dejar]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

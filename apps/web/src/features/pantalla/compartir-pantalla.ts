import { useEffect, useSyncExternalStore } from 'react';
import type { Socket } from 'socket.io-client';
import { isDesktop } from '@/lib/device';
import { CAPTURA, conectarPantallas, MAX_BITRATE, RTC_CONFIG } from './senalizacion';

/**
 * Lado estación: la app de escritorio queda conectada a la señalización y, cuando un supervisor
 * autorizado pide verla, captura su pantalla y la transmite por WebRTC. Varios supervisores
 * pueden mirar a la vez (una conexión por cada uno, una sola captura).
 */

type Visor = { pc: RTCPeerConnection; nombre: string; sesion: string };

const estado = {
  socket: null as Socket | null,
  stream: null as MediaStream | null,
  visores: new Map<string, Visor>(),
  /** Visores cuya captura/oferta está en curso (evita duplicados mientras llega getDisplayMedia). */
  enCurso: new Set<string>(),
  oyentes: new Set<() => void>(),
  snapshot: [] as string[],
};

function notificar() {
  estado.snapshot = [...estado.visores.values()].map((v) => v.nombre);
  for (const o of estado.oyentes) o();
}

/** Nombres de los supervisores que están viendo esta pantalla ahora mismo. */
export function useQuienMeVe() {
  return useSyncExternalStore(
    (cb) => {
      estado.oyentes.add(cb);
      return () => estado.oyentes.delete(cb);
    },
    () => estado.snapshot,
  );
}

async function obtenerStream() {
  if (estado.stream && estado.stream.getVideoTracks().some((t) => t.readyState === 'live')) return estado.stream;
  estado.stream = await navigator.mediaDevices.getDisplayMedia(CAPTURA);
  estado.stream.getVideoTracks()[0]?.addEventListener('ended', () => cerrarTodo());
  return estado.stream;
}

function cerrar(visorId: string) {
  const v = estado.visores.get(visorId);
  if (!v) return;
  try {
    v.pc.close();
  } catch {
    /* ya cerrada */
  }
  estado.visores.delete(visorId);
  if (estado.visores.size === 0 && estado.stream) {
    estado.stream.getTracks().forEach((t) => t.stop());
    estado.stream = null;
  }
  notificar();
}

function cerrarTodo() {
  for (const id of [...estado.visores.keys()]) cerrar(id);
}

async function atenderSolicitud(socket: Socket, visorId: string, nombre: string) {
  // Pedido repetido del mismo visor mientras la conexión va bien o se está armando: se ignora.
  const actual = estado.visores.get(visorId);
  if (estado.enCurso.has(visorId) || (actual && ['new', 'connecting', 'connected'].includes(actual.pc.connectionState))) return;
  cerrar(visorId);
  estado.enCurso.add(visorId);
  const sesion = Math.random().toString(36).slice(2);
  try {
    const stream = await obtenerStream();
    const pc = new RTCPeerConnection(RTC_CONFIG);
    for (const track of stream.getTracks()) {
      const sender = pc.addTrack(track, stream);
      const params = sender.getParameters();
      params.encodings = [{ ...(params.encodings?.[0] ?? {}), maxBitrate: MAX_BITRATE, maxFramerate: 20 }];
      void sender.setParameters(params).catch(() => {});
    }
    pc.onicecandidate = (e) => e.candidate && socket.emit('ice', { destino: visorId, candidate: e.candidate.toJSON() });
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) cerrar(visorId);
    };
    estado.visores.set(visorId, { pc, nombre, sesion });
    notificar();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('oferta', { visorId, sesion, sdp: pc.localDescription });
  } catch (e) {
    socket.emit('sin-pantalla', { visorId, error: (e as Error)?.message ?? String(e) });
    cerrar(visorId);
  } finally {
    estado.enCurso.delete(visorId);
  }
}

function iniciar(equipo: string) {
  if (estado.socket) return;
  const socket = conectarPantallas({ rol: 'estacion', equipo });
  estado.socket = socket;
  socket.on('solicitud', ({ visorId, nombre }: { visorId: string; nombre: string }) => void atenderSolicitud(socket, visorId, nombre));
  socket.on('respuesta', ({ visorId, sesion, sdp }: { visorId: string; sesion?: string; sdp: RTCSessionDescriptionInit }) => {
    const v = estado.visores.get(visorId);
    // Respuesta de una oferta vieja (ya reemplazada): se descarta.
    if (!v || (sesion && sesion !== v.sesion)) return;
    void v.pc.setRemoteDescription(sdp).catch(() => cerrar(visorId));
  });
  socket.on('ice', ({ origen, candidate }: { origen: string; candidate: RTCIceCandidateInit }) => {
    void estado.visores.get(origen)?.pc.addIceCandidate(candidate).catch(() => {});
  });
  socket.on('cerrar', ({ visorId }: { visorId: string }) => cerrar(visorId));
  socket.on('disconnect', () => cerrarTodo());
}

function detener() {
  cerrarTodo();
  estado.socket?.disconnect();
  estado.socket = null;
}

/** Monta la estación en la señalización mientras la app de escritorio esté abierta. */
export function useCompartirPantalla(equipo: string | null) {
  useEffect(() => {
    if (!equipo || !isDesktop()) return;
    iniciar(equipo);
    return () => detener();
  }, [equipo]);
}

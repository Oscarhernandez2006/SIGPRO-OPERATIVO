import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '@/lib/api';

/** Origen del servidor de señalización: el mismo del API. En desarrollo va directo al API (sin el proxy de Vite). */
export function origenSocket() {
  if (/^https?:/i.test(API_BASE_URL)) return new URL(API_BASE_URL).origin;
  if (import.meta.env.DEV) return `${window.location.protocol}//${window.location.hostname}:${import.meta.env.VITE_API_PORT ?? 3001}`;
  return window.location.origin;
}

export function conectarPantallas(auth: { rol: 'estacion'; equipo: string } | { rol: 'visor'; token: string }): Socket {
  return io(`${origenSocket()}/pantallas`, {
    auth,
    path: window.location.protocol === 'file:' ? '/operativo/socket.io' : '/socket.io',
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
  });
}

/** Solo red local/VPN: con candidatos "host" basta y conecta al instante. */
export const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

/** Calidad de la transmisión de pantalla. */
export const CAPTURA: MediaStreamConstraints = {
  video: { frameRate: { ideal: 15, max: 20 }, width: { max: 1920 }, height: { max: 1080 } },
  audio: false,
};
export const MAX_BITRATE = 2_500_000;

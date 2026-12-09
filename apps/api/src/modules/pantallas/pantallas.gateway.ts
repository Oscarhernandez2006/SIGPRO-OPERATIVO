import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';

/**
 * Señalización WebRTC para ver en vivo la pantalla de las estaciones.
 *
 * - Cada estación (app de escritorio) se conecta como `estacion` con el nombre de su equipo.
 * - Un supervisor autorizado en Parámetros estación se conecta como `visor` con el token que
 *   entrega /auth/verify-modulo. Pide ver una estación y el servidor solo reenvía oferta,
 *   respuesta y candidatos ICE entre los dos; el video viaja directo entre ellos (LAN/VPN).
 */
@WebSocketGateway({ namespace: '/pantallas', cors: { origin: true, credentials: true } })
export class PantallasGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Server;
  private readonly log = new Logger('Pantallas');
  /** equipo (MAYÚSCULAS) → socket de la estación. */
  private readonly estaciones = new Map<string, Socket>();
  /** socket.id del visor → nombre del supervisor. */
  private readonly visores = new Map<string, string>();

  constructor(private readonly jwt: JwtService) {}

  handleConnection(client: Socket) {
    const auth = (client.handshake.auth ?? {}) as { rol?: string; equipo?: string; token?: string };
    if (auth.rol === 'estacion' && auth.equipo?.trim()) {
      const equipo = auth.equipo.trim().toUpperCase();
      this.estaciones.get(equipo)?.disconnect(true);
      this.estaciones.set(equipo, client);
      client.data = { rol: 'estacion', equipo };
      this.difundirEnLinea();
      return;
    }
    if (auth.rol === 'visor' && auth.token) {
      try {
        const payload = this.jwt.verify<{ tipo?: string; nombre?: string }>(auth.token);
        if (payload.tipo !== 'supervision') throw new Error('token no es de supervisión');
        client.data = { rol: 'visor', nombre: payload.nombre ?? 'Supervisor' };
        this.visores.set(client.id, client.data.nombre);
        client.emit('estaciones-en-linea', this.enLinea());
        return;
      } catch (e) {
        this.log.warn(`Visor rechazado: ${(e as Error).message}`);
      }
    }
    client.emit('rechazado', { motivo: 'No autorizado para ver pantallas.' });
    client.disconnect(true);
  }

  handleDisconnect(client: Socket) {
    if (client.data?.rol === 'estacion') {
      if (this.estaciones.get(client.data.equipo) === client) this.estaciones.delete(client.data.equipo);
      this.server.emit('estacion-desconectada', { equipo: client.data.equipo });
      this.difundirEnLinea();
    } else if (client.data?.rol === 'visor') {
      this.visores.delete(client.id);
      // Las estaciones cierran la transmisión hacia este visor.
      for (const s of this.estaciones.values()) s.emit('cerrar', { visorId: client.id });
    }
  }

  private enLinea() {
    return [...this.estaciones.keys()];
  }

  private difundirEnLinea() {
    for (const id of this.visores.keys()) this.server.to(id).emit('estaciones-en-linea', this.enLinea());
  }

  private estacionDe(equipo?: string) {
    return equipo ? this.estaciones.get(equipo.trim().toUpperCase()) : undefined;
  }

  // ---- visor → estación ----

  @SubscribeMessage('ver')
  ver(@ConnectedSocket() client: Socket, @MessageBody() body: { equipo: string }) {
    if (client.data?.rol !== 'visor') return { ok: false, error: 'no_autorizado' };
    const est = this.estacionDe(body?.equipo);
    if (!est) return { ok: false, error: 'estacion_fuera_de_linea' };
    this.log.log(`${client.data.nombre} pide ver ${body.equipo}`);
    est.emit('solicitud', { visorId: client.id, nombre: client.data.nombre });
    return { ok: true };
  }

  @SubscribeMessage('respuesta')
  respuesta(@ConnectedSocket() client: Socket, @MessageBody() body: { equipo: string; sesion?: string; sdp: unknown }) {
    if (client.data?.rol !== 'visor') return;
    this.estacionDe(body?.equipo)?.emit('respuesta', { visorId: client.id, sesion: body.sesion, sdp: body.sdp });
  }

  @SubscribeMessage('dejar')
  dejar(@ConnectedSocket() client: Socket, @MessageBody() body: { equipo: string }) {
    if (client.data?.rol !== 'visor') return;
    this.estacionDe(body?.equipo)?.emit('cerrar', { visorId: client.id });
  }

  // ---- estación → visor ----

  @SubscribeMessage('oferta')
  oferta(@ConnectedSocket() client: Socket, @MessageBody() body: { visorId: string; sesion?: string; sdp: unknown }) {
    if (client.data?.rol !== 'estacion') return;
    this.server.to(body.visorId).emit('oferta', { equipo: client.data.equipo, sesion: body.sesion, sdp: body.sdp });
  }

  @SubscribeMessage('sin-pantalla')
  sinPantalla(@ConnectedSocket() client: Socket, @MessageBody() body: { visorId: string; error: string }) {
    if (client.data?.rol !== 'estacion') return;
    this.log.warn(`${client.data.equipo} no pudo capturar pantalla: ${body.error}`);
    this.server.to(body.visorId).emit('sin-pantalla', { equipo: client.data.equipo, error: body.error });
  }

  // ---- ambos sentidos ----

  @SubscribeMessage('ice')
  ice(@ConnectedSocket() client: Socket, @MessageBody() body: { destino: string; candidate: unknown }) {
    if (client.data?.rol === 'estacion') {
      this.server.to(body.destino).emit('ice', { origen: client.data.equipo, candidate: body.candidate });
    } else if (client.data?.rol === 'visor') {
      this.estacionDe(body.destino)?.emit('ice', { origen: client.id, candidate: body.candidate });
    }
  }
}

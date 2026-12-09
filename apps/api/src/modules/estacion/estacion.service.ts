import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AsignarNumeroEstacionDto, ReporteEquipoDto } from './estacion.dto';

const select = {
  numero: true,
  equipo: true,
  mac: true,
  ip: true,
  asignadoPor: true,
  info: true,
  ultimoReporte: true,
  updatedAt: true,
} as const;

/**
 * Registro de estaciones de etiquetado. El número (1-9) es único por planta y es lo que va de
 * primero en el código de barras; se asigna desde Parámetros estación (antes del login, por eso
 * no exige sesión: la planta es la única activa y la pantalla pide PIN de un usuario con permiso).
 */
@Injectable()
export class EstacionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Configuración de RustDesk (soporte remoto) que cada estación aplica sola al entrar: servidor
   * propio, su clave pública y la contraseña permanente. Vive en el .env del API para no
   * embeberla en el instalador (público) y poder rotarla sin tocar las estaciones. El hash
   * permite a la app saber si ya la tiene aplicada sin comparar secretos.
   */
  rustdeskConfig() {
    const servidor = this.config.get<string>('RUSTDESK_SERVIDOR')?.trim() ?? '';
    const clave = this.config.get<string>('RUSTDESK_CLAVE')?.trim() ?? '';
    const password = this.config.get<string>('RUSTDESK_PASSWORD')?.trim() ?? '';
    if (!servidor || !clave || !password) return { configurado: false as const };
    const hash = createHash('sha256').update(`${servidor}\n${clave}\n${password}`).digest('hex').slice(0, 16);
    return { configurado: true as const, servidor, clave, password, hash };
  }

  private async plantId() {
    const plant = await this.prisma.plant.findFirst({ where: { active: true }, select: { id: true } });
    if (!plant) throw new NotFoundException('No hay planta activa.');
    return plant.id;
  }

  private async porEquipo(plantId: string, equipo: string) {
    return this.prisma.estacion.findFirst({
      where: { plantId, equipo: { equals: equipo.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
  }

  /** Estación del equipo (si tiene número) y todas las registradas, para ver cuáles están ocupadas. */
  async estado(equipo?: string) {
    const plantId = await this.plantId();
    const todas = await this.prisma.estacion.findMany({ where: { plantId }, select, orderBy: { numero: 'asc' } });
    const nombre = equipo?.trim();
    const mia = nombre ? (todas.find((e) => e.equipo.toUpperCase() === nombre.toUpperCase()) ?? null) : null;
    return { mia, estaciones: todas, servidor: { hora: new Date().toISOString() } };
  }

  async asignar(dto: AsignarNumeroEstacionDto) {
    const plantId = await this.plantId();
    const equipo = dto.equipo.trim();
    const ocupada = await this.prisma.estacion.findUnique({
      where: { plantId_numero: { plantId, numero: dto.numero } },
      select: { equipo: true },
    });
    if (ocupada && ocupada.equipo.toUpperCase() !== equipo.toUpperCase()) {
      throw new ConflictException(
        `El número ${dto.numero} ya es de la estación ${ocupada.equipo}. Cada estación debe tener un número distinto.`,
      );
    }
    const datos = {
      numero: dto.numero,
      mac: dto.mac ?? null,
      ip: dto.ip ?? null,
      asignadoPor: dto.asignadoPor ?? null,
      info: (dto.info ?? undefined) as Prisma.InputJsonValue | undefined,
      ultimoReporte: dto.info ? new Date() : undefined,
    };
    try {
      const existente = await this.porEquipo(plantId, equipo);
      return existente
        ? await this.prisma.estacion.update({ where: { id: existente.id }, data: datos, select })
        : await this.prisma.estacion.create({ data: { plantId, equipo, ...datos }, select });
    } catch (err) {
      // Dos equipos pidiendo el mismo número a la vez: gana el primero.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`El número ${dto.numero} acaba de ser tomado por otra estación.`);
      }
      throw err;
    }
  }

  /** El equipo actualiza su IP/MAC/info al arrancar; solo si ya está registrado. */
  async reportar(dto: ReporteEquipoDto) {
    const plantId = await this.plantId();
    const existente = await this.porEquipo(plantId, dto.equipo);
    if (!existente) return { registrada: false };
    await this.prisma.estacion.update({
      where: { id: existente.id },
      data: {
        mac: dto.mac ?? undefined,
        ip: dto.ip ?? undefined,
        info: (dto.info ?? undefined) as Prisma.InputJsonValue | undefined,
        ultimoReporte: new Date(),
      },
    });
    return { registrada: true };
  }

  async quitar(equipo: string) {
    const plantId = await this.plantId();
    await this.prisma.estacion.deleteMany({ where: { plantId, equipo: { equals: equipo.trim(), mode: 'insensitive' } } });
    return { ok: true };
  }
}

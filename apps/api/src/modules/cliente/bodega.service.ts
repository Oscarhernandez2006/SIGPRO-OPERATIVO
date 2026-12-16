import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { datosRetoma } from '../../common/bodega-retoma';
import { CreateBodegaDto, UpdateBodegaDto } from './dto/bodega.dto';

const bodegaSelect = {
  id: true,
  code: true,
  nombre: true,
  active: true,
  // La que sale escogida en Canal caliente y en el etiquetado (se marca en el administrativo).
  predeterminada: true,
} as const;

function duplicado(err: unknown, nombre?: string, code?: number) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    const campos = String((err.meta as { target?: unknown } | undefined)?.target ?? '');
    if (campos.includes('code')) {
      return new ConflictException(
        code != null
          ? `El código ${code} ya lo tiene otra bodega; usa otro.`
          : 'Otro usuario registró una bodega al mismo tiempo; intenta de nuevo.',
      );
    }
    return new ConflictException(`Ya existe la bodega ${nombre} para este cliente.`);
  }
  return null;
}

@Injectable()
export class BodegaService {
  constructor(private readonly prisma: PrismaService) {}

  async list(clienteId: string) {
    const cliente = await this.prisma.cliente.findUnique({
      where: { id: clienteId },
      select: { id: true },
    });
    if (!cliente) throw new NotFoundException('Cliente no encontrado.');
    return this.prisma.bodega.findMany({
      where: { clienteId },
      orderBy: { code: 'asc' },
      select: bodegaSelect,
    });
  }

  async nextCode() {
    const agg = await this.prisma.bodega.aggregate({ _max: { code: true } });
    return { next: (agg._max.code ?? 0) + 1 };
  }

  /** Bodega a la que va todo con el interruptor RETOMA del etiquetado (17 de Agropecuaria). */
  async retoma() {
    const d = await datosRetoma(this.prisma);
    return { id: d.bodega.id, code: d.bodega.code, nombre: d.bodega.nombre, cliente: d.cliente, clienteId: d.clienteId, tienda: d.tienda };
  }

  async create(clienteId: string, dto: CreateBodegaDto) {
    await this.list(clienteId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serializa los consecutivos para que dos usuarios no tomen el mismo.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bodega:code'))`;
        // Con códigos manuales la secuencia de la BD ya no sirve: se usa max + 1.
        const code =
          dto.code ?? ((await tx.bodega.aggregate({ _max: { code: true } }))._max.code ?? 0) + 1;
        return tx.bodega.create({
          data: { clienteId, nombre: dto.nombre, code },
          select: bodegaSelect,
        });
      });
    } catch (err) {
      throw duplicado(err, dto.nombre, dto.code) ?? err;
    }
  }

  async update(id: string, dto: UpdateBodegaDto) {
    const bodega = await this.prisma.bodega.findUnique({ where: { id }, select: { id: true } });
    if (!bodega) throw new NotFoundException('Bodega no encontrada.');
    try {
      return await this.prisma.bodega.update({
        where: { id },
        data: {
          ...(dto.nombre !== undefined ? { nombre: dto.nombre } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
          // Una bodega inactiva deja de ser la predeterminada.
          ...(dto.active === false ? { predeterminada: false } : {}),
        },
        select: bodegaSelect,
      });
    } catch (err) {
      throw duplicado(err, dto.nombre) ?? err;
    }
  }
}

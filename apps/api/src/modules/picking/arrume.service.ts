import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DispatchOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../common/auth/auth-context';
import { asegurarAccion } from '../../common/auth/acciones';
import { DespachoPostaService } from '../canal-dispatch-order/despacho-posta.service';
import { TransferOrderService } from '../transfer-order/transfer-order.service';
import {
  DIFERENCIA_ARRUME,
  TOLERANCIA_ARRUME_KG,
  arrumeAbierto,
  arrumeSelect,
  bloquearOrdenPosta,
  calcularArrume,
  exigirOperarioArrume,
  excedeTolerancia,
  mensajeDiferencia,
  bloquearOrdenTraslado,
  type ArrumeRow,
  type OrdenArrume,
} from './arrume';
import type { AgregarArrumeDto, PesoArrumeDto } from './picking.dto';
import { TIPOS_PICKING, type TipoPicking } from './picking.service';
import { repartirArrume } from './repartir-arrume';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Despacho por arrume (posta y traslado): se sube el arrume completo a la báscula, se captura
 * el peso y se pistolean sus canastillas (cada una se registra en la orden con el neto de su
 * etiqueta). Traslado: al terminarlo, si la diferencia con el neto pesado es de máximo 1 kg, el
 * neto y la tara se reparten entre sus etiquetas; si no, no se termina y la orden no se puede
 * cerrar. Posta: las etiquetas conservan su neto y la diferencia queda como merma del arrume.
 */
@Injectable()
export class ArrumeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly posta: DespachoPostaService,
    private readonly traslado: TransferOrderService,
  ) {}

  private tipo(tipo: string): TipoPicking {
    if (!(TIPOS_PICKING as readonly string[]).includes(tipo)) throw new BadRequestException('Tipo de orden no válido.');
    return tipo as TipoPicking;
  }

  /** Peso bruto cero identifica el arrume sin báscula; un peso negativo nunca es válido. */
  private exigirPeso(dto: PesoArrumeDto) {
    if (dto.pesoBrutoKg < 0) {
      throw new BadRequestException('El peso bruto del arrume no puede ser negativo.');
    }
  }

  private ref(tipo: TipoPicking, ordenId: string): OrdenArrume {
    return tipo === 'posta' ? { canalDispatchOrderId: ordenId } : { transferOrderId: ordenId };
  }

  private async estadoOrden(ctx: AuthContext, tipo: TipoPicking, id: string) {
    const o =
      tipo === 'posta'
        ? await this.prisma.canalDispatchOrder.findFirst({
            where: { id, plantId: ctx.plantId, deletedAt: null, tipo: 'posta' },
            select: { status: true },
          })
        : await this.prisma.transferOrder.findFirst({
            where: { id, plantId: ctx.plantId, deletedAt: null },
            select: { status: true },
          });
    if (!o) throw new NotFoundException('Orden no encontrada.');
    return o.status;
  }

  private async ordenActiva(ctx: AuthContext, tipo: TipoPicking, id: string) {
    if ((await this.estadoOrden(ctx, tipo, id)) !== DispatchOrderStatus.activo) {
      throw new BadRequestException('La orden no está activa.');
    }
  }

  private async dto(a: ArrumeRow) {
    const r = calcularArrume(a);
    const numero = a.numero ?? await this.prisma.arrume.count({
      where: {
        canalDispatchOrderId: a.canalDispatchOrderId,
        transferOrderId: a.transferOrderId,
        OR: [{ createdAt: { lt: a.createdAt } }, { createdAt: a.createdAt, id: { lte: a.id } }],
      },
    });
    return {
      id: a.id,
      numero,
      pesoBrutoKg: Number(a.pesoBrutoKg),
      taraCanastillaKg: Number(a.taraCanastillaKg),
      taraEstibaKg: Number(a.taraEstibaKg),
      canastillas: r.canastillas,
      taraEtiquetasKg: r.taraEtiquetasKg,
      taraTotalKg: r.taraTotalKg,
      netoKg: r.netoKg,
      netoEtiquetasKg: r.netoEtiquetasKg,
      diferenciaKg: r.diferenciaKg,
      toleranciaKg: TOLERANCIA_ARRUME_KG,
      items: r.items.map((i) => ({
        id: i.id,
        codigo: i.codigo,
        productoCodigo: i.product.codigo,
        productoNombre: i.product.nombre,
        unds: i.unds,
        netoEtiquetaKg: Number(i.netoEtiquetaKg),
      })),
    };
  }

  /** Arrume abierto (de la planta) por id, con su orden activa. */
  private async abiertoPorId(ctx: AuthContext, id: string) {
    const a = await this.prisma.arrume.findFirst({ where: { id, plantId: ctx.plantId }, select: arrumeSelect });
    if (!a) throw new NotFoundException('Arrume no encontrado.');
    exigirOperarioArrume(a, ctx);
    if (a.terminadoAt) throw new BadRequestException('El arrume ya está terminado.');
    const tipo: TipoPicking = a.canalDispatchOrderId ? 'posta' : 'traslado';
    const ordenId = (a.canalDispatchOrderId ?? a.transferOrderId)!;
    await this.ordenActiva(ctx, tipo, ordenId);
    return { a, tipo, ordenId };
  }

  private async recargar(id: string) {
    return this.dto(await this.prisma.arrume.findUniqueOrThrow({ where: { id }, select: arrumeSelect }));
  }

  async abierto(ctx: AuthContext, tipoParam: string, ordenId: string) {
    const tipo = this.tipo(tipoParam);
    await this.estadoOrden(ctx, tipo, ordenId);
    const [a, terminados] = await Promise.all([
      arrumeAbierto(this.prisma, this.ref(tipo, ordenId), ctx.userId),
      this.prisma.arrume.findMany({
        where: { ...this.ref(tipo, ordenId), terminadoAt: { not: null } },
        select: arrumeSelect,
      }),
    ]);
    // Merma de la orden: diferencia (neto báscula - neto etiquetas) de los arrumes terminados.
    const calculados = terminados.map((t) => ({ t, r: calcularArrume(t) }));
    const mermaKg = r2(calculados.reduce((s, { r }) => s + r.diferenciaKg, 0));
    // Suma de los arrumes confirmados con el peso con que quedaron (Reporte en Despacho Posta).
    const confirmados = {
      arrumes: calculados.length,
      canastillas: calculados.reduce((s, { r }) => s + r.canastillas, 0),
      unds: calculados.reduce((s, { r }) => s + r.items.reduce((u, i) => u + i.unds, 0), 0),
      pesoBrutoKg: r2(calculados.reduce((s, { t }) => s + Number(t.pesoBrutoKg), 0)),
      taraTotalKg: r2(calculados.reduce((s, { r }) => s + r.taraTotalKg, 0)),
      netoKg: r2(calculados.reduce((s, { r }) => s + r.netoKg, 0)),
      netoEtiquetasKg: r2(calculados.reduce((s, { r }) => s + r.netoEtiquetasKg, 0)),
      diferenciaKg: mermaKg,
    };
    return { arrume: a ? await this.dto(a) : null, mermaKg, confirmados };
  }

  /** Paso 1: el arrume está en la báscula y se captura su peso bruto. */
  async iniciar(ctx: AuthContext, tipoParam: string, ordenId: string, dto: PesoArrumeDto) {
    const tipo = this.tipo(tipoParam);
    this.exigirPeso(dto);
    await this.ordenActiva(ctx, tipo, ordenId);
    const ocupado = 'Ya tienes un arrume abierto en esta orden: termínalo antes de pesar otro.';
    try {
      const a = await this.prisma.$transaction(async (tx) => {
        if (tipo === 'posta') await bloquearOrdenPosta(tx, ctx, ordenId);
        else await bloquearOrdenTraslado(tx, ctx, ordenId);
        if (await arrumeAbierto(tx, this.ref(tipo, ordenId), ctx.userId)) throw new BadRequestException(ocupado);
        const numero = ((await tx.arrume.aggregate({ where: this.ref(tipo, ordenId), _max: { numero: true } }))._max.numero ?? 0) + 1;
        return tx.arrume.create({
          data: {
            plantId: ctx.plantId,
            ...this.ref(tipo, ordenId),
            numero,
            pesoBrutoKg: dto.pesoBrutoKg,
            taraCanastillaKg: dto.taraCanastillaKg,
            taraEstibaKg: dto.taraEstibaKg ?? 0,
            createdById: ctx.userId,
          },
          select: arrumeSelect,
        });
      });
      return this.dto(a);
    } catch (err) {
      // Índice único parcial: un arrume abierto por operario y orden.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new BadRequestException(ocupado);
      throw err;
    }
  }

  /** Vuelve a pesar el arrume (p. ej. se bajó o subió una canastilla) o cambia sus taras. */
  async repesar(ctx: AuthContext, id: string, dto: PesoArrumeDto) {
    const { tipo, ordenId } = await this.abiertoPorId(ctx, id);
    this.exigirPeso(dto);
    await this.prisma.$transaction(async (tx) => {
      if (tipo === 'posta') await bloquearOrdenPosta(tx, ctx, ordenId);
      else await bloquearOrdenTraslado(tx, ctx, ordenId);
      const { count } = await tx.arrume.updateMany({
        where: { id, terminadoAt: null, createdById: ctx.userId },
        data: { pesoBrutoKg: dto.pesoBrutoKg, taraCanastillaKg: dto.taraCanastillaKg, taraEstibaKg: dto.taraEstibaKg ?? 0 },
      });
      if (!count) throw new BadRequestException('El arrume ya no está abierto.');
    });
    return this.recargar(id);
  }

  /** Paso 2: se pistolea una canastilla del arrume; en Traslado debe estar en el picking (o PIN del supervisor). */
  async agregar(ctx: AuthContext, id: string, dto: AgregarArrumeDto) {
    const { a, tipo, ordenId } = await this.abiertoPorId(ctx, id);
    const codigo = dto.codigo.trim().toUpperCase();
    const info =
      tipo === 'posta'
        ? await this.posta.buscar(ctx, ordenId, codigo)
        : await this.traslado.buscarEtiqueta(ctx, ordenId, codigo);
    // Posta: se descuenta la tara propia de la etiqueta, salvo con el cero activo (0→).
    const taraKg =
      'taraEtiquetaKg' in info ? (dto.cero ? 0 : r2(Number(info.taraEtiquetaKg) || 0)) : Number(a.taraCanastillaKg);
    // Hasta terminar el arrume cada etiqueta queda con su propio neto.
    const linea = {
      codigo: info.codigo,
      pesoKg: r2(info.netoEtiquetaKg + taraKg),
      taraKg,
      pin: dto.pin,
      pickingId: dto.pickingId,
      loteEsperado: dto.loteEsperado,
    };
    // Posta registra cualquier etiqueta aunque no esté en el picking (sin clave del supervisor).
    const opciones = { validarPicking: tipo !== 'posta', arrumeId: a.id };
    const [item] =
      tipo === 'posta'
        ? await this.posta.registrarVarios(ctx, ordenId, [linea], opciones)
        : await this.traslado.registrarVarios(ctx, ordenId, [linea], opciones);
    return { item, advertenciaInventario: info.advertenciaInventario, arrume: await this.recargar(id) };
  }

  /**
   * Paso 3. Traslado: cuadra el arrume (máx. 1 kg de diferencia) y reparte el neto pesado entre
   * sus etiquetas. Posta: se confirma sin límite; cada etiqueta queda con su neto y la
   * diferencia es la merma del arrume.
   */
  async terminar(ctx: AuthContext, id: string) {
    const { a, tipo, ordenId } = await this.abiertoPorId(ctx, id);
    if (tipo === 'posta') {
      await this.prisma.$transaction(async (tx) => {
        await bloquearOrdenPosta(tx, ctx, ordenId);
        const vigente = await tx.arrume.findFirst({ where: { id, plantId: ctx.plantId, createdById: ctx.userId, terminadoAt: null }, select: arrumeSelect });
        if (!vigente) throw new BadRequestException('El arrume ya no está abierto.');
        if (!calcularArrume(vigente).canastillas) throw new BadRequestException('Pistolea las canastillas del arrume antes de terminarlo.');
        await tx.arrume.update({ where: { id }, data: { terminadoAt: new Date() } });
      });
      return this.recargar(id);
    }
    await this.prisma.$transaction(async (tx) => {
      await bloquearOrdenTraslado(tx, ctx, ordenId);
      const vigente = await tx.arrume.findFirst({
        where: { id, plantId: ctx.plantId, createdById: ctx.userId, terminadoAt: null },
        select: arrumeSelect,
      });
      if (!vigente) throw new BadRequestException('El arrume ya no está abierto.');
      const actual = calcularArrume(vigente);
      if (!actual.canastillas) throw new BadRequestException('Pistolea las canastillas del arrume antes de terminarlo.');
      if (excedeTolerancia(actual.diferenciaKg)) {
        throw new BadRequestException({ statusCode: 400, error: DIFERENCIA_ARRUME, message: mensajeDiferencia(actual.diferenciaKg) });
      }
      let lineas;
      try {
        lineas = repartirArrume(
          actual.items.map((i) => Number(i.netoEtiquetaKg)),
          actual.netoKg,
          actual.taraTotalKg,
        );
      } catch (err) {
        throw new BadRequestException((err as Error).message);
      }
      const { count } = await tx.arrume.updateMany({
        where: { id, createdById: ctx.userId, terminadoAt: null },
        data: { terminadoAt: new Date() },
      });
      if (!count) throw new BadRequestException('El arrume ya está terminado.');
      for (const [k, i] of actual.items.entries()) {
        const data = { pesoKg: lineas[k].pesoKg, taraKg: lineas[k].taraKg, netoKg: lineas[k].netoKg };
        await tx.transferOrderItem.update({ where: { id: i.id }, data });
      }
    });
    return this.recargar(id);
  }

  /** Cancela el arrume abierto: sus etiquetas salen de la orden. */
  async cancelar(ctx: AuthContext, id: string) {
    const { tipo, ordenId } = await this.abiertoPorId(ctx, id);
    await this.prisma.$transaction(async (tx) => {
      if (tipo === 'posta') {
        await bloquearOrdenPosta(tx, ctx, ordenId);
      } else await bloquearOrdenTraslado(tx, ctx, ordenId);
      const vigente = await tx.arrume.findFirst({ where: { id, createdById: ctx.userId, terminadoAt: null }, select: { id: true } });
      if (!vigente) throw new BadRequestException('El arrume ya no está abierto.');
      if (tipo === 'posta') await tx.dispatchProductItem.deleteMany({ where: { arrumeId: id } });
      else await tx.transferOrderItem.deleteMany({ where: { arrumeId: id } });
      await tx.arrume.delete({ where: { id } });
    });
    return { ok: true };
  }

  /** Todos los arrumes de la orden (abierto y confirmados), del más antiguo al más reciente. */
  async listar(ctx: AuthContext, tipoParam: string, ordenId: string) {
    const tipo = this.tipo(tipoParam);
    await this.estadoOrden(ctx, tipo, ordenId);
    const rows = await this.prisma.arrume.findMany({
      where: this.ref(tipo, ordenId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: arrumeSelect,
    });
    const usuarios = await this.prisma.appUser.findMany({ where: { plantId: ctx.plantId, id: { in: [...new Set(rows.map((a) => a.createdById))] } }, select: { id: true, fullName: true } });
    const nombres = new Map(usuarios.map((u) => [u.id, u.fullName]));
    return rows.map((a, k) => {
      const r = calcularArrume(a);
      return {
        id: a.id,
        numero: a.numero ?? k + 1,
        mio: a.createdById === ctx.userId,
        operario: nombres.get(a.createdById) ?? 'Operario desconocido',
        pesoBrutoKg: Number(a.pesoBrutoKg),
        taraCanastillaKg: Number(a.taraCanastillaKg),
        taraEstibaKg: Number(a.taraEstibaKg),
        canastillas: r.canastillas,
        taraEtiquetasKg: r.taraEtiquetasKg,
        taraTotalKg: r.taraTotalKg,
        netoKg: r.netoKg,
        netoEtiquetasKg: r.netoEtiquetasKg,
        diferenciaKg: r.diferenciaKg,
        toleranciaKg: TOLERANCIA_ARRUME_KG,
        terminadoAt: a.terminadoAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
        items: r.items.map((i) => ({
          id: i.id,
          codigo: i.codigo,
          productoCodigo: i.product.codigo,
          productoNombre: i.product.nombre,
          unds: i.unds,
          netoEtiquetaKg: Number(i.netoEtiquetaKg),
        })),
      };
    });
  }

  /** Arrume de la planta (abierto o confirmado) con su orden activa. */
  private async porId(ctx: AuthContext, id: string) {
    const a = await this.prisma.arrume.findFirst({ where: { id, plantId: ctx.plantId }, select: arrumeSelect });
    if (!a) throw new NotFoundException('Arrume no encontrado.');
    exigirOperarioArrume(a, ctx);
    const tipo: TipoPicking = a.canalDispatchOrderId ? 'posta' : 'traslado';
    const ordenId = (a.canalDispatchOrderId ?? a.transferOrderId)!;
    await this.ordenActiva(ctx, tipo, ordenId);
    return { a, tipo, ordenId };
  }

  /**
   * Vuelve a abrir un arrume ya confirmado (p. ej. se olvidó una canastilla): queda en la
   * báscula con el peso bruto que se le registró y se le pueden pistolear más canastillas.
   * Si había otro arrume abierto sin canastillas se descarta; con canastillas hay que
   * confirmarlo o cancelarlo primero.
   */
  async reabrir(ctx: AuthContext, id: string) {
    const { a, tipo, ordenId } = await this.porId(ctx, id);
    if (!a.terminadoAt) return this.recargar(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (tipo === 'posta') await bloquearOrdenPosta(tx, ctx, ordenId);
        else await bloquearOrdenTraslado(tx, ctx, ordenId);
        const abierto = await arrumeAbierto(tx, this.ref(tipo, ordenId), ctx.userId);
        if (abierto) {
          const r = calcularArrume(abierto);
          if (r.canastillas) {
            const numero = abierto.numero ?? await tx.arrume.count({ where: { ...this.ref(tipo, ordenId), createdAt: { lte: abierto.createdAt } } });
            throw new BadRequestException(
              `Confirma o cancela el arrume N.º ${numero} que está en la báscula (${r.canastillas} canastilla(s)) antes de volver a otro.`,
            );
          }
          await tx.arrume.delete({ where: { id: abierto.id } });
        }
        const { count } = await tx.arrume.updateMany({ where: { id, createdById: ctx.userId, terminadoAt: { not: null } }, data: { terminadoAt: null } });
        if (!count) throw new BadRequestException('El arrume ya está abierto.');
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new BadRequestException('Ya tienes un arrume abierto en esta orden.');
      throw err;
    }
    return this.recargar(id);
  }

  /** Elimina un arrume completo, abierto o confirmado: sus canastillas salen de la orden y vuelven al inventario. */
  async eliminar(ctx: AuthContext, id: string) {
    const { a, tipo, ordenId } = await this.porId(ctx, id);
    await asegurarAccion(this.prisma, ctx, tipo === 'posta' ? '/despacho-posta' : '/traslado', 'eliminar');
    const canastillas = await this.prisma.$transaction(async (tx) => {
      let actual = a;
      if (tipo === 'posta') await bloquearOrdenPosta(tx, ctx, ordenId);
      else await bloquearOrdenTraslado(tx, ctx, ordenId);
      const vigente = await tx.arrume.findFirst({ where: { id, createdById: ctx.userId }, select: arrumeSelect });
      if (!vigente) throw new NotFoundException('Arrume no encontrado.');
      actual = vigente;
      if (tipo === 'posta') await tx.dispatchProductItem.deleteMany({ where: { arrumeId: id } });
      else await tx.transferOrderItem.deleteMany({ where: { arrumeId: id } });
      await tx.arrume.delete({ where: { id } });
      return calcularArrume(actual).canastillas;
    });
    return { ok: true, canastillas };
  }
}

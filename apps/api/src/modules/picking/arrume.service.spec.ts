import { Test } from '@nestjs/testing';
import { DispatchOrderStatus, UserRole } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth-context';
import { PrismaService } from '../../prisma/prisma.service';
import { DespachoPostaService } from '../canal-dispatch-order/despacho-posta.service';
import { CanalDispatchOrderService } from '../canal-dispatch-order/canal-dispatch-order.service';
import { TransferOrderService } from '../transfer-order/transfer-order.service';
import { ArrumeService } from './arrume.service';
import { exigirSinArrumeAbierto, reabrirArrumeAlQuitar } from './arrume';

const ctx: AuthContext = { plantId: 'planta', userId: 'usuario', role: UserRole.admin };
const item = (id: string, kg: number) => ({
  id, codigo: id, unds: 1, netoEtiquetaKg: kg, taraKg: 0, createdAt: new Date(), product: { codigo: 'P', nombre: 'P' },
});
const arrume = (id: string, extra: Record<string, unknown> = {}) => ({
  id, canalDispatchOrderId: 'dc', transferOrderId: null, pesoBrutoKg: 400, taraCanastillaKg: 0, taraEstibaKg: 2,
  numero: null, createdById: ctx.userId,
  terminadoAt: new Date('2026-12-07T06:26:00Z'), createdAt: new Date('2026-12-07T06:24:00Z'),
  despachoItems: [item('a', 10), item('b', 12)], trasladoItems: [], ...extra,
});

async function servicio() {
  const db = {
    canalDispatchOrder: { findFirst: jest.fn().mockResolvedValue({ status: DispatchOrderStatus.activo }), updateMany: jest.fn() },
    canalDispatchOrderItem: { count: jest.fn().mockResolvedValue(0) },
    canalReceiptItem: { count: jest.fn().mockResolvedValue(0) },
    picking: { findMany: jest.fn() },
    transferOrder: { findFirst: jest.fn().mockResolvedValue({ status: DispatchOrderStatus.activo }) },
    arrume: {
      findFirst: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), count: jest.fn().mockResolvedValue(1),
      aggregate: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), delete: jest.fn(),
    },
    dispatchProductItem: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }), count: jest.fn().mockResolvedValue(1), create: jest.fn(), findMany: jest.fn() },
    transferOrderItem: { deleteMany: jest.fn() },
    appUser: { findUnique: jest.fn().mockResolvedValue({ active: true, accesoTotal: true, modulos: [] }), findMany: jest.fn().mockResolvedValue([{ id: ctx.userId, fullName: 'Operario 1' }]) },
    $queryRaw: jest.fn().mockResolvedValue([{ status: 'activo' }]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (fn) => fn(db));
  const module = await Test.createTestingModule({
    providers: [ArrumeService, { provide: PrismaService, useValue: db }, { provide: DespachoPostaService, useValue: {} }, { provide: TransferOrderService, useValue: {} }],
  }).compile();
  return { db, service: module.get(ArrumeService), prisma: module.get(PrismaService) };
}

describe('Pestaña Arrumes: volver a un arrume y eliminarlo completo', () => {
  it('Traslado Porcionado exige pesar el arrume y rechaza pesos negativos', async () => {
    const { db, service } = await servicio();
    db.transferOrder.findFirst.mockResolvedValue({ status: DispatchOrderStatus.activo, proceso: 'porcionado' });
    await expect(service.iniciar(ctx, 'traslado', 'ot', { pesoBrutoKg: 0, taraCanastillaKg: 0 })).rejects.toThrow('mayor que cero');
    await expect(service.iniciar(ctx, 'traslado', 'ot', { pesoBrutoKg: -1, taraCanastillaKg: 0 })).rejects.toThrow('no puede ser negativo');
    expect(db.arrume.create).not.toHaveBeenCalled();
  });

  it('lista todos los arrumes numerados con su estado y canastillas', async () => {
    const { db, service } = await servicio();
    db.arrume.findMany.mockResolvedValue([arrume('x'), arrume('y', { terminadoAt: null, despachoItems: [] })]);
    const lista = await service.listar(ctx, 'posta', 'dc');
    expect(lista.map((a) => [a.numero, a.terminadoAt !== null, a.canastillas, a.netoEtiquetasKg])).toEqual([[1, true, 2, 22], [2, false, 0, 0]]);
    expect(lista[0].items.map((i) => i.codigo)).toEqual(['a', 'b']);
  });

  it('reabre un arrume confirmado conservando su peso; descarta el abierto vacío', async () => {
    const { db, service } = await servicio();
    const reabierto = arrume('x', { terminadoAt: null });
    db.arrume.findFirst.mockResolvedValueOnce(arrume('x')).mockResolvedValueOnce(arrume('vacio', { terminadoAt: null, despachoItems: [], pesoBrutoKg: 572 }));
    db.arrume.findUniqueOrThrow.mockResolvedValue(reabierto);
    const r = await service.reabrir(ctx, 'x');
    expect(db.arrume.delete).toHaveBeenCalledWith({ where: { id: 'vacio' } });
    expect(db.arrume.updateMany).toHaveBeenCalledWith({ where: { id: 'x', terminadoAt: { not: null }, createdById: ctx.userId }, data: { terminadoAt: null } });
    expect(r).toMatchObject({ pesoBrutoKg: 400, taraEstibaKg: 2, canastillas: 2 });
  });

  describe('Arrumes simultáneos por operario', () => {
    const otro = { ...ctx, userId: 'usuario-2' };

    it('devuelve a cada operario su arrume, con peso y número propios', async () => {
      const { db, service } = await servicio();
      const a = arrume('a', { numero: 1, terminadoAt: null, pesoBrutoKg: 100, despachoItems: [item('a1', 10)] });
      const b = arrume('b', { numero: 2, createdById: otro.userId, terminadoAt: null, pesoBrutoKg: 200, despachoItems: [item('b1', 20)] });
      db.arrume.findFirst.mockImplementation(async ({ where }) => where.createdById === ctx.userId ? a : b);
      db.arrume.findMany.mockResolvedValue([]);
      expect((await service.abierto(ctx, 'posta', 'dc')).arrume).toMatchObject({ id: 'a', numero: 1, pesoBrutoKg: 100, items: [{ id: 'a1' }] });
      expect((await service.abierto(otro, 'posta', 'dc')).arrume).toMatchObject({ id: 'b', numero: 2, pesoBrutoKg: 200, items: [{ id: 'b1' }] });
    });

    it('crea para usuarios distintos con números separados y comprueba duplicados por usuario', async () => {
      const { db, service } = await servicio();
      db.arrume.findFirst.mockResolvedValue(null);
      db.arrume.aggregate.mockResolvedValueOnce({ _max: { numero: null } }).mockResolvedValueOnce({ _max: { numero: 1 } });
      db.arrume.create.mockImplementation(async ({ data }) => arrume(`a${data.numero}`, { ...data, terminadoAt: null, despachoItems: [] }));
      const peso = { pesoBrutoKg: 100, taraCanastillaKg: 0, taraEstibaKg: 0 };
      expect(await service.iniciar(ctx, 'posta', 'dc', peso)).toMatchObject({ numero: 1 });
      expect(await service.iniciar(otro, 'posta', 'dc', peso)).toMatchObject({ numero: 2 });
      expect(db.arrume.findFirst.mock.calls.map(([q]) => q.where.createdById)).toEqual([ctx.userId, otro.userId]);
      expect(db.$queryRaw).toHaveBeenCalledTimes(2);
      db.arrume.findFirst.mockResolvedValue(arrume('abierto', { terminadoAt: null }));
      await expect(service.iniciar(ctx, 'posta', 'dc', peso)).rejects.toThrow('Ya tienes un arrume abierto');
      expect(db.arrume.create).toHaveBeenCalledTimes(2);
    });

    it('no abre un arrume si la orden se cerró antes de adquirir el bloqueo', async () => {
      const { db, service } = await servicio();
      db.$queryRaw.mockResolvedValue([{ status: 'facturado' }]);
      await expect(service.iniciar(ctx, 'posta', 'dc', { pesoBrutoKg: 100, taraCanastillaKg: 0 }))
        .rejects.toThrow('La orden de despacho no está activa');
      expect(db.arrume.create).not.toHaveBeenCalled();
    });

    it('identifica dueño y conserva números aunque se eliminen arrumes anteriores', async () => {
      const { db, service } = await servicio();
      db.arrume.findMany.mockResolvedValue([arrume('a', { numero: 2 }), arrume('b', { numero: 4, createdById: otro.userId })]);
      db.appUser.findMany.mockResolvedValue([{ id: ctx.userId, fullName: 'Ana' }, { id: otro.userId, fullName: 'Luis' }]);
      expect((await service.listar(ctx, 'posta', 'dc')).map(({ numero, mio, operario }) => ({ numero, mio, operario })))
        .toEqual([{ numero: 2, mio: true, operario: 'Ana' }, { numero: 4, mio: false, operario: 'Luis' }]);
    });

    it('impide modificar o reabrir el arrume de otro operario', async () => {
      const { db, service } = await servicio();
      db.arrume.findFirst.mockResolvedValue(arrume('ajeno', { createdById: otro.userId, terminadoAt: null }));
      await expect(service.repesar(ctx, 'ajeno', { pesoBrutoKg: 20, taraCanastillaKg: 0 })).rejects.toThrow('otro operario');
      await expect(service.terminar(ctx, 'ajeno')).rejects.toThrow('otro operario');
      await expect(service.cancelar(ctx, 'ajeno')).rejects.toThrow('otro operario');
      await expect(service.reabrir(ctx, 'ajeno')).rejects.toThrow('otro operario');
      await expect(service.eliminar(ctx, 'ajeno')).rejects.toThrow('otro operario');
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('al reabrir no descarta el arrume abierto de otro operario', async () => {
      const { db, service } = await servicio();
      db.arrume.findFirst.mockResolvedValueOnce(arrume('propio', { numero: 1 })).mockResolvedValueOnce(null);
      db.arrume.findUniqueOrThrow.mockResolvedValue(arrume('propio', { numero: 1, terminadoAt: null }));
      await service.reabrir(ctx, 'propio');
      expect(db.arrume.findFirst.mock.calls[1][0].where).toMatchObject({ createdById: ctx.userId, terminadoAt: null });
      expect(db.arrume.delete).not.toHaveBeenCalled();
    });

    it('no cierra si el arrume abierto es de otra persona', async () => {
      const { db, prisma } = await servicio();
      db.arrume.findFirst.mockResolvedValue(arrume('ajeno', { createdById: otro.userId, terminadoAt: null }));
      await expect(exigirSinArrumeAbierto(prisma, { canalDispatchOrderId: 'dc' })).rejects.toThrow('hay un arrume sin terminar');
      expect(db.arrume.findFirst.mock.calls[0][0].where).not.toHaveProperty('createdById');
    });

    it('al quitar etiquetas, protege al dueño y solo busca su propio arrume abierto', async () => {
      const { db, prisma } = await servicio();
      db.arrume.findUnique.mockResolvedValue({ terminadoAt: new Date(), createdById: otro.userId, canalDispatchOrderId: 'dc' });
      await expect(reabrirArrumeAlQuitar(prisma, 'ajeno', { canalDispatchOrderId: 'dc' }, ctx)).rejects.toThrow('otro operario');
      db.arrume.findFirst.mockResolvedValue(null);
      await reabrirArrumeAlQuitar(prisma, 'ajeno', { canalDispatchOrderId: 'dc' }, otro);
      expect(db.arrume.findFirst.mock.calls[0][0].where).toMatchObject({ canalDispatchOrderId: 'dc', createdById: otro.userId });
      expect(db.arrume.update).toHaveBeenCalledWith({ where: { id: 'ajeno' }, data: { terminadoAt: null } });
    });

    it('mantiene un arrume abierto por operario en una orden de traslado', async () => {
      const { db, service } = await servicio();
      db.arrume.findFirst.mockResolvedValue(null);
      db.arrume.findMany.mockResolvedValue([]);
      await service.abierto(ctx, 'traslado', 'ot');
      expect(db.arrume.findFirst.mock.calls[0][0].where).toEqual({
        transferOrderId: 'ot',
        terminadoAt: null,
        createdById: ctx.userId,
      });
    });

    it('crea arrumes independientes por operario con numeración compartida y secuencial', async () => {
      const { db, service } = await servicio();
      db.transferOrder.findFirst.mockResolvedValue({ status: DispatchOrderStatus.activo, proceso: 'porcionado' });
      db.arrume.findFirst.mockResolvedValue(null);
      db.arrume.aggregate.mockResolvedValueOnce({ _max: { numero: null } }).mockResolvedValueOnce({ _max: { numero: 1 } });
      db.arrume.create.mockImplementation(async ({ data }) =>
        arrume(`a${data.numero}`, {
          ...data,
          canalDispatchOrderId: null,
          transferOrderId: 'ot',
          terminadoAt: null,
          despachoItems: [],
          trasladoItems: [],
        }),
      );
      const peso = { pesoBrutoKg: 100, taraCanastillaKg: 0, taraEstibaKg: 0 };
      expect(await service.iniciar(ctx, 'traslado', 'ot', peso)).toMatchObject({ numero: 1 });
      expect(await service.iniciar({ ...ctx, userId: 'usuario-2' }, 'traslado', 'ot', peso)).toMatchObject({ numero: 2 });
      expect(db.arrume.findFirst.mock.calls.map(([q]) => q.where.createdById)).toEqual([ctx.userId, 'usuario-2']);
      expect(db.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('no permite modificar el arrume de traslado de otro operario', async () => {
      const { db, service } = await servicio();
      db.arrume.findFirst.mockResolvedValue(
        arrume('ajeno', {
          canalDispatchOrderId: null,
          transferOrderId: 'ot',
          createdById: 'usuario-2',
          terminadoAt: null,
          despachoItems: [],
          trasladoItems: [],
        }),
      );
      await expect(service.repesar(ctx, 'ajeno', { pesoBrutoKg: 20, taraCanastillaKg: 0 })).rejects.toThrow(
        'otro operario',
      );
      expect(db.$transaction).not.toHaveBeenCalled();
    });

    it('Traslado Porcionado confirma el arrume como Posta: la diferencia queda como merma, sin repartir pesos', async () => {
      const { db, service } = await servicio();
      db.transferOrder.findFirst.mockResolvedValue({ status: DispatchOrderStatus.activo, proceso: 'porcionado' });
      const trasladoItem = (id: string, kg: number, tara: number) => ({ ...item(id, kg), taraKg: tara });
      const ot = arrume('t', {
        canalDispatchOrderId: null, transferOrderId: 'ot', terminadoAt: null, pesoBrutoKg: 30, taraEstibaKg: 2,
        despachoItems: [], trasladoItems: [trasladoItem('a', 10, 1), trasladoItem('b', 12, 1.5)],
      });
      db.arrume.findFirst.mockResolvedValue(ot);
      db.arrume.findUniqueOrThrow.mockResolvedValue({ ...ot, terminadoAt: new Date() });
      const r = await service.terminar(ctx, 't');
      // Bruto 30 - tara (1 + 1.5 + 2) = 25.5 neto; etiquetas 22 → merma 3.5 (más de 1 kg y se confirma igual).
      expect(r).toMatchObject({ taraTotalKg: 4.5, netoKg: 25.5, netoEtiquetasKg: 22, diferenciaKg: 3.5 });
      expect(db.arrume.update).toHaveBeenCalledWith({ where: { id: 't' }, data: { terminadoAt: expect.any(Date) } });
      expect(db.arrume.findFirst.mock.calls.at(-1)[0].where).toMatchObject({ createdById: ctx.userId });
      expect(db.$queryRaw).toHaveBeenCalled();
    });

    it('Traslado Inyectado no abre, confirma ni reabre arrumes', async () => {
      const { db, service } = await servicio();
      db.transferOrder.findFirst.mockResolvedValue({ status: DispatchOrderStatus.activo, proceso: 'inyectado' });
      const ot = arrume('t', { canalDispatchOrderId: null, transferOrderId: 'ot', despachoItems: [], trasladoItems: [item('a', 10)] });
      await expect(service.iniciar(ctx, 'traslado', 'ot', { pesoBrutoKg: 30, taraCanastillaKg: 0 })).rejects.toThrow('Traslado Inyectado');
      db.arrume.findFirst.mockResolvedValue({ ...ot, terminadoAt: null });
      await expect(service.terminar(ctx, 't')).rejects.toThrow('Traslado Inyectado');
      db.arrume.findFirst.mockResolvedValue(ot);
      await expect(service.reabrir(ctx, 't')).rejects.toThrow('Traslado Inyectado');
      expect(db.arrume.create).not.toHaveBeenCalled();
      expect(db.arrume.updateMany).not.toHaveBeenCalled();
    });

    it('vuelve a comprobar arrumes después de bloquear la orden al cerrar', async () => {
      const { db, prisma } = await servicio();
      db.canalDispatchOrder.findFirst.mockResolvedValue({ id: 'dc', tipo: 'posta', status: DispatchOrderStatus.activo, tiendaId: 'tienda', clienteId: 'cliente' });
      db.arrume.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(arrume('ajeno', { createdById: otro.userId, terminadoAt: null }));
      await expect(new CanalDispatchOrderService(prisma).cerrar(ctx, 'dc', {})).rejects.toThrow('hay un arrume sin terminar');
      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      expect(db.canalDispatchOrder.updateMany).not.toHaveBeenCalled();
    });

    it('no cierra con remisiones calculadas antes de que cambiaran los productos', async () => {
      const { db, prisma } = await servicio();
      db.canalDispatchOrder.findFirst.mockResolvedValue({ id: 'dc', tipo: 'posta', status: DispatchOrderStatus.activo, tiendaId: null, clienteId: 'cliente' });
      const preorden = { id: 'p', ocNumero: null, tiendaCodigo: null, tiendaNombre: null, despachoItems: [{ netoKg: 10 }] };
      db.picking.findMany.mockResolvedValueOnce([preorden]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...preorden, despachoItems: [{ netoKg: 10 }, { netoKg: 5 }] }]);
      db.arrume.findFirst.mockResolvedValue(null);
      await expect(new CanalDispatchOrderService(prisma).cerrar(ctx, 'dc', {})).rejects.toThrow('Los productos de la orden cambiaron');
      expect(db.canalDispatchOrder.updateMany).not.toHaveBeenCalled();
    });

    it('no registra etiquetas cuando el arrume ya se terminó o pertenece a otro', async () => {
      const { db, prisma } = await servicio();
      db.canalDispatchOrder.findFirst.mockResolvedValue({ id: 'dc', tipo: 'posta', status: DispatchOrderStatus.activo, tiendaId: 'tienda', clienteId: 'cliente' });
      db.arrume.findFirst.mockResolvedValue(null);
      await expect(new DespachoPostaService(prisma).registrarVarios(ctx, 'dc', [{ codigo: 'X', pesoKg: 20, taraKg: 0 }], { arrumeId: 'ajeno' }))
        .rejects.toThrow('ya no está abierto o pertenece a otro operario');
      expect(db.arrume.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'ajeno', createdById: ctx.userId, terminadoAt: null });
      expect(db.dispatchProductItem.create).not.toHaveBeenCalled();
    });

    it('marca como pendientes los productos de cualquier arrume abierto para no mostrarlos como confirmados', async () => {
      const { db, prisma } = await servicio();
      db.canalDispatchOrder.findFirst.mockResolvedValue({ id: 'dc', tipo: 'posta', status: DispatchOrderStatus.activo });
      const linea = { ...item('p', 10), etiquetaId: null, canastillaId: null, acondCanastillaId: null, pesoKg: 10, taraKg: 0, netoKg: 10, lote: null, loteEsperado: null };
      db.dispatchProductItem.findMany.mockResolvedValue([
        { ...linea, id: 'abierto', arrume: { terminadoAt: null } },
        { ...linea, id: 'confirmado', arrume: { terminadoAt: new Date() } },
        { ...linea, id: 'historico', arrume: null },
      ]);
      expect((await new DespachoPostaService(prisma).items(ctx, 'dc')).map(({ id, pendienteArrume }) => [id, pendienteArrume]))
        .toEqual([['abierto', true], ['confirmado', false], ['historico', false]]);
    });
  });

  it('no reabre si el arrume en báscula tiene canastillas', async () => {
    const { db, service } = await servicio();
    db.arrume.findFirst.mockResolvedValueOnce(arrume('x')).mockResolvedValueOnce(arrume('otro', { terminadoAt: null }));
    db.arrume.count.mockResolvedValue(3);
    await expect(service.reabrir(ctx, 'x')).rejects.toThrow('Confirma o cancela el arrume N.º 3');
    expect(db.arrume.updateMany).not.toHaveBeenCalled();
    expect(db.arrume.delete).not.toHaveBeenCalled();
  });

  it('elimina un arrume confirmado con sus canastillas', async () => {
    const { db, service } = await servicio();
    db.arrume.findFirst.mockResolvedValue(arrume('x'));
    await expect(service.eliminar(ctx, 'x')).resolves.toEqual({ ok: true, canastillas: 2 });
    expect(db.dispatchProductItem.deleteMany).toHaveBeenCalledWith({ where: { arrumeId: 'x' } });
    expect(db.arrume.delete).toHaveBeenCalledWith({ where: { id: 'x' } });
    expect(db.transferOrderItem.deleteMany).not.toHaveBeenCalled();
  });

  it('no permite tocar arrumes de una orden cerrada', async () => {
    const { db, service } = await servicio();
    db.arrume.findFirst.mockResolvedValue(arrume('x'));
    db.canalDispatchOrder.findFirst.mockResolvedValue({ status: DispatchOrderStatus.facturado });
    await expect(service.reabrir(ctx, 'x')).rejects.toThrow('La orden no está activa.');
    await expect(service.eliminar(ctx, 'x')).rejects.toThrow('La orden no está activa.');
  });
});

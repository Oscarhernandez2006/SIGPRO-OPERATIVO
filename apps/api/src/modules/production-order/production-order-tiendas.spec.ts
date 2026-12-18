import { Test } from '@nestjs/testing';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ProductionOrderService } from './production-order.service';

describe('Rotulado de desposte por tienda', () => {
  const ctx = { userId: 'usuario', plantId: 'planta', role: UserRole.admin };
  const db = {
    productionOrder: { findFirst: jest.fn().mockResolvedValue({ clienteId: 'cliente', status: 'activo' }) },
    clienteProducto: { findFirst: jest.fn().mockResolvedValue({ piezasPorCanal: 1, undsPorCaja: 10 }) },
    productionOrderTienda: { findMany: jest.fn().mockResolvedValue([
      { cantidad: 2, tienda: { id: 'primera', codigo: '01', nombre: 'Primera' } },
      { cantidad: 1, tienda: { id: 'otra', codigo: '02', nombre: 'Otra' } },
    ]) },
    clienteTienda: { findMany: jest.fn().mockResolvedValue([
      { id: 'primera', codigo: '01', nombre: 'Primera' },
      { id: 'otra', codigo: '02', nombre: 'Otra' },
      { id: 'sin-preparar', codigo: '03', nombre: 'Sin preparar' },
    ]) },
    rotuladoEtiqueta: { groupBy: jest.fn().mockResolvedValue([
      { tiendaId: 'primera', sobrante: false, _count: { _all: 1 } },
      { tiendaId: 'otra', sobrante: false, _count: { _all: 4 } },
    ]) },
    rotuladoCanastilla: { findFirst: jest.fn().mockResolvedValue(null) },
  };

  it('permite tiendas del cliente sin exigir preparación ni cantidades por tienda', async () => {
    const module = await Test.createTestingModule({
      providers: [ProductionOrderService, { provide: PrismaService, useValue: db }],
    }).compile();
    const service = module.get(ProductionOrderService);
    const estado = await service.estadoProducto(module.get(PrismaService), ctx, 'orden', 'producto');

    expect(estado.siguienteTiendaId).toBe('primera');
    expect(estado.capacidadCanastilla).toBe(10);
    expect(() => service['validarDestino'](estado, 'otra', 0.2)).not.toThrow();
    expect(() => service['validarDestino'](estado, 'sin-preparar', 0.2)).not.toThrow();
    expect(() => service['validarDestino'](estado, 'otro-cliente', 0.2)).toThrow('no pertenece al cliente');
    expect(() => service['validarDestino']({ ...estado, activa: false }, 'otra', 0.2)).toThrow('no está activa');
    db.productionOrderTienda.findMany.mockResolvedValueOnce([]);
    const sinPreparacion = await service.estadoProducto(module.get(PrismaService), ctx, 'orden', 'producto');
    expect(() => service['validarDestino'](sinPreparacion, 'primera', 0.2)).not.toThrow();
  });

  it('mantiene el destino, la capacidad y la tara de una caja abierta', async () => {
    const module = await Test.createTestingModule({
      providers: [ProductionOrderService, { provide: PrismaService, useValue: db }],
    }).compile();
    const service = module.get(ProductionOrderService);
    const estado = await service.estadoProducto(module.get(PrismaService), ctx, 'orden', 'producto');
    const canastilla = {
      id: 'caja', numero: 1, codigo: 'codigo', tiendaId: 'otra', tiendaCodigo: '02',
      tiendaNombre: 'Otra', unds: 2, sobrantes: 0, netoKg: 4, taraPiezas: 0.2,
      taraKg: null, brutoKg: null, cerrada: false, cerradaAt: null, diseno: 2,
      estacion: '1', retoma: false, datos: null,
    };
    const abierta = { ...estado, canastilla };
    expect(() => service['validarDestino'](abierta, 'otra', 0.2)).not.toThrow();
    expect(() => service['validarDestino'](abierta, 'primera', 0.2)).toThrow('Ciérrala antes de seguir');
    expect(() => service['validarDestino'](abierta, 'otra', 0.3)).toThrow('misma tara');
    expect(() => service['validarDestino']({ ...abierta, canastilla: { ...canastilla, unds: 10 } }, 'otra', 0.2)).toThrow('está llena');
  });
});

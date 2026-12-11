import { ConditioningProceso, DispatchOrderStatus, UserRole } from '@prisma/client';
import type { AuthContext } from '../../common/auth/auth-context';
import type { PrismaService } from '../../prisma/prisma.service';
import { TransferOrderService } from './transfer-order.service';

const ctx: AuthContext = { plantId: 'planta', userId: 'usuario', role: UserRole.admin };
const etiqueta = {
  id: 'e', pieza: 1, netoKg: 12.5, taraKg: 0.3, productId: 'p', traslado: null, despacho: null, canastilla: null,
  product: { codigo: '12005', nombre: 'TETAFULA' },
};

function servicio(proceso: ConditioningProceso) {
  const db = {
    transferOrder: { findFirst: jest.fn().mockResolvedValue({ id: 'ot', otNumber: 9, clienteId: 'c', status: DispatchOrderStatus.activo, proceso }) },
    rotuladoEtiqueta: { findFirst: jest.fn().mockResolvedValue(etiqueta) },
    rotuladoCanastilla: { findFirst: jest.fn().mockResolvedValue(null) },
    acondicionamientoEtiqueta: { findFirst: jest.fn().mockResolvedValue(null) },
    acondicionamientoCanastilla: { findFirst: jest.fn().mockResolvedValue(null) },
    arrume: { findFirst: jest.fn().mockResolvedValue({ id: 'a' }) },
    transferOrderItem: {
      create: jest.fn().mockImplementation(async ({ data }) => ({
        ...data, id: 'i', acondEtiquetaId: null, acondCanastillaId: null, createdAt: new Date(), product: etiqueta.product, arrume: null,
      })),
    },
    $executeRaw: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn().mockResolvedValue([{ status: 'activo' }]),
    $transaction: jest.fn(),
  };
  db.$transaction.mockImplementation(async (fn) => fn(db));
  return { db, service: new TransferOrderService(db as unknown as PrismaService) };
}

describe('Traslado Inyectado / Traslado Porcionado', () => {
  it('Inyectado registra con el neto de la etiqueta aunque llegue un peso', async () => {
    const { db, service } = servicio(ConditioningProceso.inyectado);
    const item = await service.registrar(ctx, 'ot', { codigo: 'OP410001', pesoKg: 20, taraKg: 1 });
    expect(db.transferOrderItem.create.mock.calls[0][0].data).toMatchObject({ pesoKg: 12.5, taraKg: 0, netoKg: 12.5, netoEtiquetaKg: 12.5 });
    expect(item).toMatchObject({ netoKg: 12.5, pendienteArrume: false });
  });

  it('Porcionado no registra sin arrume ni Inyectado con arrume', async () => {
    await expect(servicio(ConditioningProceso.porcionado).service.registrar(ctx, 'ot', { codigo: 'OP410001' }))
      .rejects.toThrow('es de Traslado Porcionado');
    await expect(servicio(ConditioningProceso.inyectado).service.registrarVarios(ctx, 'ot', [{ codigo: 'OP410001' }], { arrumeId: 'a' }))
      .rejects.toThrow('es de Traslado Inyectado');
  });

  it('Porcionado registra en el arrume abierto del operario con el neto de la etiqueta y su tara', async () => {
    const { db, service } = servicio(ConditioningProceso.porcionado);
    await service.registrarVarios(ctx, 'ot', [{ codigo: 'OP410001', pesoKg: 12.8, taraKg: 0.3 }], { arrumeId: 'a' });
    expect(db.$queryRaw).toHaveBeenCalled();
    expect(db.arrume.findFirst.mock.calls[0][0].where).toEqual({
      id: 'a', transferOrderId: 'ot', createdById: ctx.userId, terminadoAt: null, transferOrder: { proceso: ConditioningProceso.porcionado },
    });
    expect(db.transferOrderItem.create.mock.calls[0][0].data).toMatchObject({ pesoKg: 12.8, taraKg: 0.3, netoKg: 12.5, arrumeId: 'a' });
    db.arrume.findFirst.mockResolvedValue(null);
    await expect(service.registrarVarios(ctx, 'ot', [{ codigo: 'OP410001', pesoKg: 12.8, taraKg: 0.3 }], { arrumeId: 'a' }))
      .rejects.toThrow('El arrume ya no está abierto');
  });
});

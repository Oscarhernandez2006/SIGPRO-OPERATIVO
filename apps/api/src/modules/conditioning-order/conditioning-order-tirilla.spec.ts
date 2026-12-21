import { UserRole } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { siguienteCodigoOrden } from '../../common/codigo-barras';
import { ConditioningOrderService } from './conditioning-order.service';

describe('Código de canastilla para tirilla', () => {
  const ctx = { userId: 'usuario', plantId: 'planta', role: UserRole.admin };
  let ultimo: number;
  const tx = {
    estacion: { findUnique: jest.fn().mockResolvedValue({ equipo: 'ACOND3' }) },
    codigoBarrasSecuenciaOrden: {
      upsert: jest.fn().mockImplementation(async () => ({ ultimo: ++ultimo })),
    },
  };
  const db = {
    conditioningOrder: { findFirst: jest.fn() },
    $transaction: jest.fn().mockImplementation((fn) => fn(tx)),
  };
  const service = new ConditioningOrderService(db as unknown as PrismaService);

  beforeEach(() => {
    ultimo = 0;
    jest.clearAllMocks();
    db.conditioningOrder.findFirst.mockResolvedValue({ id: 'orden', ocNumber: 27, status: 'activo' });
  });

  it('comparte el consecutivo de las canastillas normales de la orden y estación', async () => {
    expect(await service.codigoCanastillaTirilla(ctx, 'orden', 'ACOND3')).toEqual({ codigo: 'OC2735001' });
    expect(await siguienteCodigoOrden(tx as unknown as PrismaService, 'planta', 'OC', 'orden', 27, 'ACOND3', 'C'))
      .toBe('OC2735002');
    expect(db.conditioningOrder.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'orden', plantId: 'planta', deletedAt: null },
    }));
  });

  it('rechaza órdenes cerradas o inexistentes y estaciones no registradas', async () => {
    db.conditioningOrder.findFirst.mockResolvedValueOnce({ id: 'orden', ocNumber: 27, status: 'facturado' });
    await expect(service.codigoCanastillaTirilla(ctx, 'orden', 'ACOND3')).rejects.toThrow('no está activa');
    db.conditioningOrder.findFirst.mockResolvedValueOnce(null);
    await expect(service.codigoCanastillaTirilla(ctx, 'orden', 'ACOND3')).rejects.toThrow('no encontrada');
    tx.estacion.findUnique.mockResolvedValueOnce(null);
    await expect(service.codigoCanastillaTirilla(ctx, 'orden', 'ACOND3')).rejects.toThrow('no está registrada');
    expect(tx.codigoBarrasSecuenciaOrden.upsert).not.toHaveBeenCalled();
  });
});

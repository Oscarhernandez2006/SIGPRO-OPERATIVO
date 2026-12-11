import type { PrismaService } from '../prisma/prisma.service';
import { partesCodigoOrden, siguienteCodigoOrden } from './codigo-barras';

function db() {
  const contadores = new Map<string, number>();
  return {
    estacion: { findUnique: jest.fn().mockResolvedValue({ equipo: 'BOV-DESPOSTE5' }) },
    codigoBarrasSecuenciaOrden: {
      upsert: jest.fn().mockImplementation(async ({ where }) => {
        const k = JSON.stringify(where.ordenId_estacion_clase);
        const ultimo = (contadores.get(k) ?? 0) + 1;
        contadores.set(k, ultimo);
        return { ultimo };
      }),
    },
  } as unknown as PrismaService;
}

describe('Códigos por orden: piezas y canastillas sin intercalar', () => {
  it('piezas desde 0001 y canastillas desde 5001, cada una con su contador por orden y estación', async () => {
    const d = db();
    const sig = (clase: 'P' | 'C', ordenId = 'op10') => siguienteCodigoOrden(d, 'planta', 'OP', ordenId, 10, 'BOV-DESPOSTE5', clase);
    expect([await sig('P'), await sig('P'), await sig('C'), await sig('P'), await sig('C')]).toEqual([
      'OP1050001', 'OP1050002', 'OP1055001', 'OP1050003', 'OP1055002',
    ]);
    expect(await sig('P', 'op11')).toBe('OP1050001');
  });

  it('distingue la canastilla por el rango (sin letra) y sigue leyendo los códigos con C', () => {
    expect(partesCodigoOrden('OP1055001')).toMatchObject({ orden: 10, estacion: 5, clase: 'C', consecutivo: 5001 });
    expect(partesCodigoOrden('OP1050003')).toMatchObject({ clase: 'P', consecutivo: 3 });
    expect(partesCodigoOrden('OP41C0003')).toMatchObject({ orden: 4, estacion: 1, clase: 'C', consecutivo: 3 });
  });
});

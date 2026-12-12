import { turnoDiario } from './turno-semanal';

describe('turnoDiario', () => {
  it('es la base del día más el No. del animal en la orden', () => {
    expect(turnoDiario({ sequence: 1 }, 0)).toBe(1);
    expect(turnoDiario({ sequence: 3 }, 20)).toBe(23);
    expect(turnoDiario({ sequence: 4 }, undefined)).toBe(4);
  });

  it('no depende del orden en que se tocaron las tarjetas en el Box', () => {
    // OB27: el No. 1 quedó con turnoDia 9 por el orden de toque; su turno es el 1.
    expect(turnoDiario({ sequence: 1, turnoDia: 9 }, 0)).toBe(1);
    expect(turnoDiario({ sequence: 2, turnoDia: 14 }, 0)).toBe(2);
  });
});

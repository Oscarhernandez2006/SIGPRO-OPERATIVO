import { turnoDiario } from './turno-semanal';

describe('turnoDiario', () => {
  it('es el turno que asignó el Box al tumbar (orden real de sacrificio), no el No. de la báscula en pie', () => {
    // El No. 1 de la báscula entró de 9º al box: su turno es 9.
    expect(turnoDiario({ sequence: 1, turnoDia: 9 }, 0)).toBe(9);
    expect(turnoDiario({ sequence: 2, turnoDia: 14 }, 0)).toBe(14);
  });

  it('sin turno del Box (eventos anteriores) usa base del día + No.', () => {
    expect(turnoDiario({ sequence: 3, turnoDia: null }, 20)).toBe(23);
    expect(turnoDiario({ sequence: 4 }, undefined)).toBe(4);
  });
});

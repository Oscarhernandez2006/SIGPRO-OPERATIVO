import { fechasEmpaque } from './fecha-empaque';

describe('fechasEmpaque', () => {
  const registro = new Date('2026-12-18T00:00:00.000Z');

  it('usa la fecha de registro de la orden aunque la estación mande la del día', () => {
    const r = fechasEmpaque(registro, { fechaEmpaque: '2026-12-21', fechaVencimiento: '2027-01-04' });
    expect(r.fechaEmpaque.toISOString().slice(0, 10)).toBe('2026-12-18');
    // 14 días de vida útil contados desde el registro.
    expect(r.fechaVencimiento?.toISOString().slice(0, 10)).toBe('2027-01-01');
  });

  it('sin vencimiento deja el vencimiento vacío', () => {
    expect(fechasEmpaque(registro, { fechaEmpaque: '2026-12-18' }).fechaVencimiento).toBeNull();
  });
});

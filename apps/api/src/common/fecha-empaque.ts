const DIA_MS = 86_400_000;

/**
 * Fecha de empaque de las etiquetas de Desposte y Acondicionamiento: siempre la fecha de registro
 * de la orden, no la del día en que se etiqueta. El vencimiento conserva los días de vida útil que
 * mandó la estación (vencimiento - empaque) contados desde esa fecha.
 */
export function fechasEmpaque(registro: Date, dto: { fechaEmpaque: string; fechaVencimiento?: string | null }) {
  const empaque = new Date(Date.UTC(registro.getUTCFullYear(), registro.getUTCMonth(), registro.getUTCDate()));
  let vencimiento: Date | null = null;
  if (dto.fechaVencimiento) {
    const dias = Math.round((new Date(dto.fechaVencimiento).getTime() - new Date(dto.fechaEmpaque).getTime()) / DIA_MS);
    vencimiento = new Date(empaque.getTime() + Math.max(0, dias) * DIA_MS);
  }
  return { fechaEmpaque: empaque, fechaVencimiento: vencimiento };
}

import { CanalPiezaTipo } from '@prisma/client';

export function barcodeCanal(p: {
  pieza: string;
  turno: number | null;
  evento: { sequence: number; canalTipo: string | null; ordenBeneficio: { reference: number | string } };
}) {
  const digito = p.evento.canalTipo === 'canal_completa' ? 1 : p.pieza === 'cizq' ? 2 : 3;
  const lado = p.pieza === 'cizq' ? 'I' : p.pieza === 'cder' ? 'D' : '';
  return `${p.evento.ordenBeneficio.reference}-${p.turno ?? p.evento.sequence}${digito}${lado}`;
}

/**
 * Interpreta el código de barras del presinto de Canal Caliente:
 * `{lote}-{turno}{dígito}{I|D}` (dígito 1 = canal completa, 2 = izquierda, 3 = derecha).
 */
export function parseCanalBarcode(barcode: string) {
  const m = barcode.trim().toUpperCase().match(/^(\d+)-(\d+)([123])([ID]?)$/);
  if (!m) return null;
  const [, lote, turno, digito, lado] = m;
  const pieza =
    digito === '1'
      ? CanalPiezaTipo.canal
      : lado === 'D' || (!lado && digito === '3')
        ? CanalPiezaTipo.cder
        : CanalPiezaTipo.cizq;
  return { lote: Number(lote), turno: Number(turno), pieza };
}

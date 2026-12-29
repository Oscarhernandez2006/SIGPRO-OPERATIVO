import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { impresionPorDriverDisponible, printImages, printRaw } from '@/lib/device';
import {
  elementosEtiquetaDesposte,
  etiquetasEnZpl,
  TAMANO_ETIQUETA,
  type ElementoEtiqueta,
  type EtiquetaDesposteDatos,
} from './etiqueta-desposte-zpl';

/** Lado de la etiqueta en mm (60 × 60). */
const LADO_MM = 60;
// Mismos ajustes de la vista previa: ancho de la fuente 0 de Zebra frente a Arial y desfase del QR.
const AJUSTE_ANCHO = 0.75;
const DESFASE_QR_POR_AUMENTO = 5;

const escapar = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function svgElemento(e: ElementoEtiqueta): string {
  switch (e.t) {
    case 'logo':
      // El logo viene preimpreso en el rollo.
      return '';
    case 'texto': {
      const x = e.centradoEn ? e.x + e.centradoEn / 2 : e.x;
      return `<text transform="translate(${x},${e.y + e.alto * 0.8}) scale(${(e.ancho / e.alto) * AJUSTE_ANCHO},1)" text-anchor="${e.centradoEn ? 'middle' : 'start'}" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${e.alto}" xml:space="preserve">${escapar(e.valor)}</text>`;
    }
    case 'caja':
      if (e.ancho <= e.grosor || e.alto <= e.grosor) return `<rect x="${e.x}" y="${e.y}" width="${e.ancho}" height="${e.alto}" fill="#000"/>`;
      return `<rect x="${e.x + e.grosor / 2}" y="${e.y + e.grosor / 2}" width="${e.ancho - e.grosor}" height="${e.alto - e.grosor}" rx="${((e.redondeo ?? 0) / 8) * (Math.min(e.ancho, e.alto) / 2)}" fill="none" stroke="#000" stroke-width="${e.grosor}"/>`;
    case 'qr': {
      if (!e.valor) return '';
      const m = QRCode.create(e.valor, { errorCorrectionLevel: 'L' }).modules;
      const y0 = e.vistaY ?? e.y + DESFASE_QR_POR_AUMENTO * e.aumento;
      let celdas = '';
      for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.get(r, c)) celdas += `<rect x="${e.x + c * e.aumento}" y="${y0 + r * e.aumento}" width="${e.aumento}" height="${e.aumento}"/>`;
      return `<g fill="#000">${celdas}</g>`;
    }
    case 'barras': {
      if (!e.valor) return '';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      try {
        JsBarcode(svg, e.valor, { format: e.subconjuntoC ? 'CODE128C' : 'CODE128B', width: e.modulo, height: e.alto, displayValue: false, margin: 0, background: 'transparent' });
      } catch {
        return '';
      }
      return `<g transform="translate(${e.x},${e.y})">${new XMLSerializer().serializeToString(svg)}</g>`;
    }
  }
}

/**
 * La etiqueta como PNG en blanco y negro puro, un pixel por punto de la Zebra (203 dpi): así el
 * driver no la difumina con tramas de gris.
 */
export async function etiquetaDesposteImagen(datos: EtiquetaDesposteDatos): Promise<string> {
  const lado = TAMANO_ETIQUETA;
  const cuerpo = elementosEtiquetaDesposte(datos).map(svgElemento).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${lado}" height="${lado}" viewBox="0 0 ${lado} ${lado}"><rect width="${lado}" height="${lado}" fill="#fff"/>${cuerpo}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = lado;
  canvas.height = lado;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo dibujar la etiqueta.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, lado, lado);
  ctx.drawImage(img, 0, 0, lado, lado);
  const px = ctx.getImageData(0, 0, lado, lado);
  for (let i = 0; i < px.data.length; i += 4) {
    const v = px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114 < 150 ? 0 : 255;
    px.data[i] = px.data[i + 1] = px.data[i + 2] = v;
    px.data[i + 3] = 255;
  }
  ctx.putImageData(px, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Imprime etiquetas de rotulado por el driver de Windows: dibuja cada etiqueta del ZPL como imagen
 * y el driver le aplica a la impresora su velocidad, oscuridad, tipo de medio y posición (como
 * FrigoAPP). Solo una app de escritorio anterior, sin impresión por driver, recibe el ZPL directo.
 */
export async function imprimirEtiquetas(impresora: string, zpl: string) {
  if (!impresionPorDriverDisponible()) return printRaw(impresora, zpl);
  const etiquetas = etiquetasEnZpl(zpl);
  if (!etiquetas.length) return printRaw(impresora, zpl);
  const imagenes: string[] = [];
  for (const { datos, copias } of etiquetas) {
    const png = await etiquetaDesposteImagen(datos);
    for (let i = 0; i < copias; i++) imagenes.push(png);
  }
  return printImages(impresora, imagenes, LADO_MM, LADO_MM);
}

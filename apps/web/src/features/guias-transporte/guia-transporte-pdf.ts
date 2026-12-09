import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import logoUrl from '@/assets/logo-santacruz.png';
import { type DocumentoDespacho, type Remision, type VistaRemision } from './api';

const INK: [number, number, number] = [31, 41, 55];
const GRAY: [number, number, number] = [243, 244, 246];
const TEXT: [number, number, number] = [17, 17, 17];
const MARGIN = 10;

const TIPO: Record<Remision['tipo'], string> = {
  caliente: 'DESPACHO CALIENTE',
  frio: 'DESPACHO FRÍO',
  posta: 'DESPACHO POSTA',
};

const kg = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const v = (s: string | null | undefined) => (s && s.trim()) || 'N/A';

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function finalY(doc: jsPDF): number {
  return (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

/** dd/mm/aaaa en hora de Colombia. */
const fechaCO = (iso: string) =>
  new Date(iso).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric' });
const horaCO = (iso: string, segundos = false) =>
  new Date(iso).toLocaleTimeString('en-GB', {
    timeZone: 'America/Bogota',
    hour: '2-digit',
    minute: '2-digit',
    ...(segundos ? { second: '2-digit' as const } : {}),
  });
/** 'aaaa-mm-dd' → 'dd/mm/aaaa'. */
const fechaDia = (f: string) => f.split('-').reverse().join('/');

const estilosBase = {
  margin: { left: MARGIN, right: MARGIN },
  theme: 'grid' as const,
  styles: {
    lineColor: INK,
    lineWidth: 0.25,
    textColor: TEXT,
    fontSize: 9,
    cellPadding: 1.4,
    halign: 'center' as const,
    valign: 'middle' as const,
  },
};
const lbl = { fontStyle: 'bold' as const, fillColor: GRAY };

function nuevoDoc() {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  return { doc, pageW, pageH: doc.internal.pageSize.getHeight(), contentW: pageW - MARGIN * 2 };
}

/** Recuadro con el logo a la izquierda y las líneas de texto centradas a la derecha. */
async function encabezado(doc: jsPDF, lineas: { t: string; size: number }[], alto: number) {
  const pageW = doc.internal.pageSize.getWidth();
  const contentW = pageW - MARGIN * 2;
  const logoW = 42;
  doc.setDrawColor(...INK);
  doc.setLineWidth(0.3);
  doc.rect(MARGIN, MARGIN, contentW, alto);
  doc.line(MARGIN + logoW, MARGIN, MARGIN + logoW, MARGIN + alto);
  const img = await loadImage(logoUrl);
  if (img) doc.addImage(img, 'PNG', MARGIN + 5, MARGIN + (alto - 18) / 2, 32, 18, undefined, 'FAST');
  doc.setTextColor(...TEXT);
  doc.setFont('helvetica', 'bold');
  const cx = MARGIN + logoW + (contentW - logoW) / 2;
  let y = MARGIN + 6;
  for (const l of lineas) {
    if (!l.t) {
      y += 2;
      continue;
    }
    doc.setFontSize(l.size);
    doc.text(l.t, cx, y, { align: 'center', maxWidth: contentW - logoW - 6 });
    y += l.size * 0.45;
  }
  return MARGIN + alto;
}

function piePagina(doc: jsPDF, operario: string) {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Elaboró: © Grupo Santacruz, 2026', MARGIN, pageH - 8);
    doc.text(
      `Operario: ${operario.toUpperCase()} | ${new Date().toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' })}`,
      pageW - MARGIN,
      pageH - 8,
      { align: 'right' },
    );
    if (total > 1) doc.text(`Página ${p} de ${total}`, pageW / 2, pageH - 8, { align: 'center' });
  }
}

/**
 * Remisión de despacho (documento comercial de la orden o de una tienda).
 * Archivo: remision-DC{n}-GM{n}.pdf
 */
async function generarRemisionPdf(r: Remision, operario: string, vista: VistaRemision = 'cliente') {
  const interna = vista === 'interna';
  const { doc, pageW, contentW } = nuevoDoc();
  const d = r.destino;
  const base = estilosBase;
  const seccion = (t: string) => [
    { content: t, colSpan: 4, styles: { ...lbl, fontSize: 10, halign: 'left' as const } },
  ];
  const col4 = contentW / 4;
  const cols4 = { 0: { cellWidth: col4 }, 1: { cellWidth: col4 }, 2: { cellWidth: col4 }, 3: { cellWidth: col4 } };

  const finEncabezado = await encabezado(
    doc,
    [
      { t: 'AGROPECUARIA SANTA CRUZ LTDA', size: 11 },
      { t: 'NIT. 830.505.537-2', size: 9 },
      { t: 'KM 3 VÍA ORIENTAL TEL. 3766701', size: 9 },
      { t: 'MALAMBO - ATLÁNTICO', size: 9 },
    ],
    24,
  );
  doc.setFontSize(r.codigo.length > 10 ? 10 : 12);
  doc.text(r.codigo, pageW - MARGIN - 3, MARGIN + 6, { align: 'right' });
  if (interna) {
    doc.setFontSize(7.5);
    doc.text('VISTA INTERNA', pageW - MARGIN - 3, MARGIN + 11, { align: 'right' });
  }

  autoTable(doc, {
    ...base,
    startY: finEncabezado,
    styles: { ...base.styles, fontSize: 12, fontStyle: 'bold' },
    body: [['REMISIÓN DE DESPACHO']],
  });

  autoTable(doc, {
    ...base,
    startY: finalY(doc),
    columnStyles: cols4,
    body: [
      [
        { content: 'TIPO DE DESPACHO', styles: lbl },
        { content: 'FECHA', styles: lbl },
        { content: 'HORA', styles: lbl },
        { content: 'REMISIÓN No.', styles: lbl },
      ],
      [
        TIPO[r.tipo],
        fechaCO(r.cerradaAt),
        horaCO(r.cerradaAt),
        { content: r.codigo, styles: { fontStyle: 'bold', fontSize: 11 } },
      ],
    ],
  });

  // 1. Destino.
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    columnStyles: cols4,
    body: [
      seccion('1. DESTINO'),
      [
        { content: 'RAZÓN SOCIAL', styles: lbl },
        { content: d.razonSocial, colSpan: 2, styles: { fontStyle: 'bold' } },
        { content: `NIT ${v(d.nit)}` },
      ],
      ...(d.tienda
        ? [
            [
              { content: 'TIENDA', styles: lbl },
              {
                content: [d.tienda.codigo, d.tienda.nombre].filter(Boolean).join(' - ') || 'N/A',
                colSpan: 2,
                styles: { fontStyle: 'bold' as const },
              },
              d.tienda.ocNumero ? `OC ${d.tienda.ocNumero}` : 'N/A',
            ],
          ]
        : []),
      [
        { content: 'DIRECCIÓN', styles: lbl },
        { content: v(d.direccion), colSpan: 3 },
      ],
      [
        { content: 'MUNICIPIO / DEPTO.', styles: lbl },
        [d.municipio, d.departamento].filter(Boolean).join(' - ') || 'N/A',
        { content: 'TELÉFONO', styles: lbl },
        v(d.telefono),
      ],
      [
        { content: 'PROCESADO PARA', styles: lbl },
        {
          content: r.cliente.nit ? `${r.cliente.nit} - ${r.cliente.razonSocial}` : r.cliente.razonSocial,
          colSpan: 3,
        },
      ],
      [
        { content: 'FECHA SACRIFICIO', styles: lbl },
        { content: r.fechasSacrificio.map(fechaDia).join(', ') || 'N/A', colSpan: 3 },
      ],
    ],
  });

  // 2. Productos (cliente: por producto y lote; interna: por código de barras).
  const totUnds = r.items.reduce((s, i) => s + i.unds, 0);
  const totKg = r.items.reduce((s, i) => s + i.kg, 0);
  const headStyles = { fillColor: GRAY, textColor: TEXT, fontStyle: 'bold' as const, lineColor: INK, lineWidth: 0.25 };
  if (interna) {
    const detalle = r.detalle ?? [];
    autoTable(doc, {
      ...base,
      startY: finalY(doc) + 4,
      styles: { ...base.styles, fontSize: 8.5 },
      headStyles,
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 30 },
        2: { cellWidth: 22 },
        3: { halign: 'left' },
        4: { cellWidth: 24 },
        5: { cellWidth: 14 },
        6: { cellWidth: 22 },
      },
      head: [
        [
          {
            content: `2. PRODUCTOS · DETALLE POR CÓDIGO DE BARRAS (${detalle.length} registro${detalle.length === 1 ? '' : 's'})`,
            colSpan: 7,
            styles: { halign: 'left', fontSize: 10 },
          },
        ],
        ['ITEM', 'CÓDIGO DE BARRAS', 'TIPO', 'PRODUCTO', 'LOTE', 'UND', 'KG'],
      ],
      body: [
        ...detalle.map((i, n) => [String(n + 1), i.codigo, i.tipoCodigo, i.producto, i.lote, String(i.unds), kg(i.kg)]),
        [
          { content: 'TOTAL', colSpan: 5, styles: { ...lbl, halign: 'right' as const } },
          { content: String(totUnds), styles: lbl },
          { content: kg(totKg), styles: lbl },
        ],
      ],
    });
  } else {
    autoTable(doc, {
      ...base,
      startY: finalY(doc) + 4,
      headStyles,
      columnStyles: {
        0: { cellWidth: 12 },
        1: { halign: 'left' },
        2: { cellWidth: 32 },
        3: { cellWidth: 24 },
        4: { cellWidth: 30 },
      },
      head: [
        [{ content: '2. PRODUCTOS', colSpan: 5, styles: { halign: 'left', fontSize: 10 } }],
        ['ITEM', 'PRODUCTO', 'LOTE', 'CANT. (und)', 'CANT. (kg)'],
      ],
      body: [
        ...r.items.map((i, n) => [String(n + 1), i.producto, i.lote, String(i.unds), kg(i.kg)]),
        [
          { content: 'TOTAL', colSpan: 3, styles: { ...lbl, halign: 'right' as const } },
          { content: String(totUnds), styles: lbl },
          { content: kg(totKg), styles: lbl },
        ],
      ],
    });
  }

  // 3. Firmas.
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    columnStyles: { 0: { cellWidth: contentW / 2 }, 1: { cellWidth: contentW / 2 } },
    body: [
      [
        { content: '3. ENTREGA Y RECIBO', colSpan: 2, styles: { ...lbl, fontSize: 10, halign: 'left' as const } },
      ],
      [
        { content: '', styles: { minCellHeight: 20 } },
        { content: '', styles: { minCellHeight: 20 } },
      ],
      [
        { content: `DESPACHA: ${r.despachador.toUpperCase()}`, styles: lbl },
        { content: 'RECIBE (NOMBRE, FIRMA Y CÉDULA)', styles: lbl },
      ],
    ],
  });

  piePagina(doc, operario);
  return { doc, archivo: `remision-${r.codigo}${interna ? '-interna' : ''}.pdf` };
}

/**
 * Guía de movilización: guía de transporte nacional de carne (documento sanitario, lleva el INVIMA).
 * Archivo: guiamovilizacion-DC{n}-GM{n}.pdf
 */
async function generarGuiaMovilizacionPdf(r: Remision, operario: string) {
  const { doc, contentW } = nuevoDoc();
  const d = r.destino;
  const base = estilosBase;
  const izq = { halign: 'left' as const };
  const titulo = (t: string, colSpan: number) => [
    { content: t, colSpan, styles: { ...lbl, fontSize: 10 } },
  ];

  const finEncabezado = await encabezado(
    doc,
    [
      { t: 'FRIGORÍFICO AGROPECUARIA SANTACRUZ LTDA', size: 10.5 },
      { t: '', size: 0 },
      { t: 'Planta de Sacrificio Desposte de Ganado Bovino y Porcino', size: 9.5 },
      { t: 'Km 3 Vía Oriental, Malambo - Atlántico', size: 9.5 },
      { t: 'Tel. 3766701 / administracion@frigorificosantacruz.com', size: 9.5 },
      { t: '', size: 0 },
      { t: 'GUÍA DE TRANSPORTE NACIONAL DE CARNE EN CANAL BOVINO,', size: 9.5 },
      { t: 'DESHUESADA Y SUBPRODUCTOS COMESTIBLES', size: 9.5 },
    ],
    42,
  );

  // Autorización sanitaria / consumo / expedición / número.
  autoTable(doc, {
    ...base,
    startY: finEncabezado,
    columnStyles: {
      0: { cellWidth: contentW * 0.3 },
      1: { cellWidth: contentW * 0.22 },
      2: { cellWidth: contentW * 0.2 },
      3: { cellWidth: contentW * 0.1 },
      4: { cellWidth: contentW * 0.18 },
    },
    body: [
      [
        { content: 'AUTORIZACIÓN SANITARIA', styles: lbl },
        { content: 'ÚNICAMENTE PARA CONSUMO NACIONAL', rowSpan: 2, styles: { fontStyle: 'bold' } },
        { content: 'FECHA DE EXPEDICIÓN', styles: lbl },
        { content: 'HORA', styles: lbl },
        { content: 'NÚMERO', styles: lbl },
      ],
      [
        v(r.planta.invima),
        fechaCO(r.cerradaAt),
        horaCO(r.cerradaAt, true),
        { content: r.codigo, styles: { fontStyle: 'bold' } },
      ],
    ],
  });

  // 1. Establecimiento de destino.
  const destino = d.tienda
    ? `${d.razonSocial} (${[d.tienda.codigo, d.tienda.nombre].filter(Boolean).join(' - ')})`
    : d.razonSocial;
  const tercio = contentW / 3;
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    styles: { ...base.styles, halign: 'left' as const, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: tercio }, 1: { cellWidth: tercio * 0.8 }, 2: { cellWidth: tercio * 1.2 } },
    body: [
      titulo('1. ESTABLECIMIENTO DE DESTINO', 3).map((c) => ({ ...c, styles: { ...c.styles, halign: 'center' as const } })),
      [
        { content: `Razón Social:\n${destino}`, colSpan: 2 },
        `Teléfono:\n${v(d.telefono)}`,
      ],
      [
        { content: `Dirección:\n${v(d.direccion)}`, colSpan: 2 },
        `Municipio y Departamento:\n${[d.municipio, d.departamento].filter(Boolean).join(' - ') || 'N/A'}`,
      ],
      [
        `Fecha de Sacrificio: ${r.fechasSacrificio.map(fechaDia).join(', ') || 'N/A'}`,
        `Fecha de Despacho: ${fechaCO(r.cerradaAt)}`,
        `Hora de Despacho: ${horaCO(r.cerradaAt, true)}`,
      ],
    ],
  });

  // 2. Condiciones de producto (consolidado por producto y lote).
  const totUnds = r.items.reduce((s, i) => s + i.unds, 0);
  const totKg = r.items.reduce((s, i) => s + i.kg, 0);
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    headStyles: { fillColor: GRAY, textColor: TEXT, fontStyle: 'bold', lineColor: INK, lineWidth: 0.25 },
    columnStyles: {
      0: { cellWidth: 16 },
      2: { cellWidth: 26 },
      3: { cellWidth: 20 },
      4: { cellWidth: 22 },
      5: { cellWidth: 28, fontStyle: 'bold' },
    },
    head: [
      [{ content: '2. CONDICIONES DE PRODUCTO', colSpan: 6, styles: { fontSize: 10 } }],
      ['ITEM', 'PRODUCTO', 'LOTE', 'Tª. °C', 'CANT.\n(und)', 'CANT.\n(kg)'],
    ],
    body: [
      ...r.items.map((i, n) => [String(n + 1), i.producto, i.lote, '', String(i.unds), kg(i.kg)]),
      [
        { content: 'TOTAL', colSpan: 4, styles: { fontStyle: 'bold' as const, halign: 'right' as const, fontSize: 13 } },
        { content: String(totUnds), styles: { fontStyle: 'bold' as const, fontSize: 13 } },
        { content: kg(totKg), styles: { fontStyle: 'bold' as const, fontSize: 13 } },
      ],
      [
        {
          content: 'Dictamen de los Productos:   APROBADOS',
          colSpan: 6,
          styles: { fontStyle: 'bold' as const, ...izq, fontSize: 10, minCellHeight: 12 },
        },
      ],
    ],
  });

  // 3. Vehículo transportador.
  const g = r.guia;
  const mitad = contentW / 2;
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    styles: { ...base.styles, ...izq, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: mitad }, 1: { cellWidth: mitad } },
    body: [
      titulo('3. INFORMACIÓN GENERAL DEL VEHÍCULO TRANSPORTADOR', 2).map((c) => ({
        ...c,
        styles: { ...c.styles, halign: 'center' as const },
      })),
      [`Tipo de Vehículo: ${v(g?.tipoVehiculo)}`, `Placa: ${v(g?.placa)}`],
      [
        `Conductor: ${v(g?.conductor)}${g?.cedula ? `\nC.C. ${g.cedula}` : ''}`,
        'Sistema de Conservación:\nTemp:_______   Refrigeración:______   Isotermo:______',
      ],
      [{ content: `Observaciones: ${g?.observacion?.trim() ?? ''}`, colSpan: 2, styles: { minCellHeight: 14, valign: 'top' } }],
    ],
  });

  // 4. Responsables.
  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 4,
    styles: { ...base.styles, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: mitad }, 1: { cellWidth: mitad } },
    body: [
      titulo('4. RESPONSABLE DE LA PLANTA DE BENEFICIO BOVINO', 2),
      [
        { content: `DESPACHADOR:\n${r.despachador.toUpperCase()}`, styles: { valign: 'top', minCellHeight: 26 } },
        { content: 'QUIÉN RECIBE:', styles: { valign: 'top', minCellHeight: 26 } },
      ],
    ],
  });

  autoTable(doc, {
    ...base,
    startY: finalY(doc) + 1,
    theme: 'plain',
    styles: { ...base.styles, fontSize: 8, fontStyle: 'bold' },
    body: [
      [
        'Esta guía se expide bajo la responsabilidad de la planta y su alteración, modificación o sustitución, ' +
          'será objeto de acciones penales correspondientes conforme a la ley 906 de 2004.',
      ],
    ],
  });

  piePagina(doc, operario);
  return { doc, archivo: `guiamovilizacion-${r.codigo}.pdf` };
}

async function generar(r: Remision, operario: string, documento: DocumentoDespacho, vista: VistaRemision) {
  return documento === 'guia' ? generarGuiaMovilizacionPdf(r, operario) : generarRemisionPdf(r, operario, vista);
}

/** Descarga la remisión de despacho y, si la orden ya tiene guía, la guía de movilización aparte. */
export async function descargarDocumentosPdf(r: Remision, operario: string, vista: VistaRemision = 'cliente') {
  const remision = await generarRemisionPdf(r, operario, vista);
  remision.doc.save(remision.archivo);
  if (!r.guia) return;
  const guia = await generarGuiaMovilizacionPdf(r, operario);
  // Pausa corta para que el navegador no descarte la segunda descarga.
  await new Promise((res) => setTimeout(res, 400));
  guia.doc.save(guia.archivo);
}

/** URL (blob) del PDF pedido para mostrarlo en un visor; liberar con `URL.revokeObjectURL`. */
export async function urlDocumentoPdf(
  r: Remision,
  operario: string,
  documento: DocumentoDespacho = 'remision',
  vista: VistaRemision = 'cliente',
) {
  const { doc } = await generar(r, operario, documento, vista);
  return URL.createObjectURL(doc.output('blob'));
}

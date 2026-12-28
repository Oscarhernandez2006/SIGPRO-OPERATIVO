import logoUrl from '@/assets/logo-santacruz.png';
import { getEtiquetaAjusteXmm } from '@/lib/device';

export interface EtiquetaDesposteDatos {
  tienda: string;
  /** Nombre de la tienda destino (va junto al código). */
  tiendaNombre?: string;
  lote: string;
  productoCodigo: string;
  productoNombre: string;
  empaque: string;
  pieza: number;
  netoKg: number;
  sacrificio: string;
  produccion: string;
  vencimiento: string;
  conservacion: string;
  temperatura: string;
  ref: string;
  /** Código de barras guardado; si falta se arma igual: lote + producto + pieza. */
  codigo?: string;
  /** Solo en la etiqueta de canastilla: `pieza` son las unidades que lleva. */
  canastilla?: { numero?: number; taraKg: number; brutoKg: number };
  /** Pieza al vacío: el neto es el bruto completo y la tara del empaque se imprime aparte. */
  taraKg?: number;
  /** Diseño con que se imprimió (1 = anterior). Sin valor = el vigente. */
  diseno?: number;
  /** Tirilla genérica: todas las copias llevan la misma referencia y cantidad de piezas. */
  tirilla?: { piezas: number };
}

const dots = (mm: number) => Math.round((mm * 203) / 25.4);

/**
 * La pieza se guarda como estación × 10000 + consecutivo de la estación: 30007 se muestra
 * "3-7" (estación 3, pieza 7). Sin estación (0) se muestra solo el consecutivo.
 */
export function formatPieza(pieza: number) {
  const estacion = Math.floor(pieza / 10000);
  const n = pieza % 10000;
  return estacion ? `${estacion}-${n}` : String(n);
}

const limpiar = (value: string) => value.replace(/[\^~\r\n]/g, ' ').trim();

const MARCA_DATOS = 'SIGPRO-ETIQUETA:';

function aBase64(texto: string) {
  let binario = '';
  for (const b of new TextEncoder().encode(texto)) binario += String.fromCharCode(b);
  return btoa(binario);
}

/** Etiquetas (datos y copias) que van en un ZPL generado aquí, en orden; vacío si no trae datos. */
export function etiquetasEnZpl(zpl: string): { datos: EtiquetaDesposteDatos; copias: number }[] {
  const res: { datos: EtiquetaDesposteDatos; copias: number }[] = [];
  for (const m of zpl.matchAll(new RegExp(`\\^FX${MARCA_DATOS}([A-Za-z0-9+/=]+)`, 'g'))) {
    try {
      const json = new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
      const { d, c } = JSON.parse(json) as { d: EtiquetaDesposteDatos; c: number };
      res.push({ datos: d, copias: Math.max(1, Number(c) || 1) });
    } catch {
      return [];
    }
  }
  return res;
}

let logoZpl: Promise<string> | null = null;

/** Tamaño del logo impreso en puntos (el ancho debe ser múltiplo de 8). */
export const LOGO_ANCHO = 88;
export const LOGO_ALTO = 60;

export function obtenerLogoEtiquetaZpl(): Promise<string> {
  logoZpl ??= (async () => {
    const image = new Image();
    image.src = logoUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = LOGO_ANCHO;
    canvas.height = LOGO_ALTO;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No se pudo preparar el logo de la etiqueta.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const escala = Math.min(canvas.width / image.width, canvas.height / image.height);
    const ancho = image.width * escala;
    const alto = image.height * escala;
    context.drawImage(image, (canvas.width - ancho) / 2, (canvas.height - alto) / 2, ancho, alto);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const bytesPerRow = canvas.width / 8;
    let hex = '';
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x += 8) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const pixel = (y * canvas.width + x + bit) * 4;
          const luminancia = 0.299 * pixels[pixel] + 0.587 * pixels[pixel + 1] + 0.114 * pixels[pixel + 2];
          if (pixels[pixel + 3] > 127 && luminancia < 190) byte |= 128 >> bit;
        }
        hex += byte.toString(16).padStart(2, '0');
      }
    }
    const total = bytesPerRow * canvas.height;
    return `^GFA,${total},${total},${bytesPerRow},${hex.toUpperCase()}`;
  })().catch((error: unknown) => {
    logoZpl = null;
    throw error;
  });
  return logoZpl;
}

function fecha(value: string) {
  return value ? value.slice(0, 10).split('-').reverse().join('-') : '---';
}

/** Piezas de la etiqueta en puntos de impresora (203 dpi); de aquí salen el ZPL y la vista en pantalla. */
export type ElementoEtiqueta =
  | { t: 'logo'; x: number; y: number }
  | { t: 'texto'; x: number; y: number; alto: number; ancho: number; valor: string; centradoEn?: number }
  /** Redondeo 0-8 de las esquinas, como en ^GB. */
  | { t: 'caja'; x: number; y: number; ancho: number; alto: number; grosor: number; redondeo?: number }
  /** vistaY: dónde se ve el QR en pantalla cuando se ajustó a mano contra la impresión real. */
  | { t: 'qr'; x: number; y: number; aumento: number; valor: string; vistaY?: number }
  /** subconjuntoC: Code 128 C (solo dígitos, en pares), la mitad de ancho que el B. */
  | { t: 'barras'; x: number; y: number; alto: number; modulo: number; valor: string; subconjuntoC?: boolean; automatico?: boolean };

export const TAMANO_ETIQUETA = dots(60);

export function elementosEtiquetaDesposte(datos: EtiquetaDesposteDatos): ElementoEtiqueta[] {
  if (datos.diseno === 1) return elementosDisenoAnterior(datos);
  // El código siempre lo entrega la API (OP{orden}{estación}{pesada}; los anteriores son 8 dígitos); va en el QR y en las barras.
  const canastilla = datos.canastilla;
  const codigo = datos.codigo ?? '';
  // El nombre sale tal cual (PLU/nombre del cliente), sin agregarle el empaque.
  const nombre = datos.productoNombre.trim().toUpperCase();
  const texto = (
    x: number,
    y: number,
    alto: number,
    ancho: number,
    valor: string,
    centradoEn?: number,
  ): ElementoEtiqueta => ({ t: 'texto', x, y, alto, ancho, valor: limpiar(valor), centradoEn });
  const caja = (x: number, y: number, ancho: number, alto: number, grosor: number, redondeo = 0): ElementoEtiqueta => ({
    t: 'caja',
    x,
    y,
    ancho,
    alto,
    grosor,
    redondeo,
  });
  /** Texto centrado en [x, x + espacio] que se angosta si no cabe en ese ancho. */
  const ajustado = (x: number, y: number, alto: number, espacio: number, valor: string, factor?: number) =>
    texto(x, y, alto, anchoQueCabe(valor, alto, espacio, factor), valor, espacio);
  /** Una línea grande si cabe; si no, dos líneas centradas en el mismo bloque. */
  const bloque = (
    x: number,
    espacio: number,
    valor: string,
    una: { y: number; alto: number },
    dos: { y: number[]; alto: number },
    minimo = 0.8,
  ) => {
    const lineas =
      anchoQueCabe(valor, una.alto, espacio, FACTOR_NOMBRE) >= una.alto * minimo ? [valor] : partirEnDos(valor);
    return lineas.length === 1
      ? [ajustado(x, una.y, una.alto, espacio, valor, FACTOR_NOMBRE)]
      : lineas.map((l, i) => ajustado(x, dos.y[i], dos.alto, espacio, l, FACTOR_NOMBRE));
  };

  const tiendaNombre = (datos.tiendaNombre ?? '').trim().toUpperCase();
  const numeroPieza = datos.tirilla
    ? `GENERICA | PIEZAS ${datos.tirilla.piezas}`
    : canastilla ? `CANAST. ${canastilla.numero ?? 'GENERICA'} | UND ${datos.pieza}` : `PIEZA ${formatPieza(datos.pieza)}`;
  const pesos = canastilla
    ? ` | TARA ${kg(canastilla.taraKg, 2)} kg | BRUTO ${kg(canastilla.brutoKg, 2)} kg`
    : datos.taraKg !== undefined
      ? ` | TARA ${kg(datos.taraKg, 2)} kg | BRUTO ${kg(datos.netoKg + datos.taraKg, 2)} kg`
      : '';
  const codigoNumerico = /^\d+$/.test(codigo) && codigo.length % 2 === 0;
  const barrasAncho = datos.tirilla
    ? 11 * (Math.floor(codigo.length / 2) + (codigo.length % 2 ? 4 : 2)) + 13
    : codigoNumerico ? (11 * (codigo.length / 2 + 2) + 13) * 2 : (11 * (codigo.length + 2) + 13);

  return [
    // Departamento / tienda
    caja(19, 17, 141, 86, 3),
    caja(157, 17, 307, 86, 3),
    ajustado(19, 25, 19, 141, 'DEP. / TIENDA'),
    ajustado(19, 46, 58, 141, datos.tienda),
    // Nombre de tienda: si no cabe a tamaño completo va en dos líneas; angostado en una sola,
    // la Zebra lo desborda y monta el final encima (p. ej. "EXITO" sobre "ALMACENES").
    ...bloque(160, 301, tiendaNombre, { y: 38, alto: 50 }, { y: [26, 62], alto: 38 }, 1),
    // Producto
    ...bloque(19, 445, nombre, { y: 118, alto: 44 }, { y: [106, 138], alto: 34 }),
    caja(19, 170, 445, 3, 3),
    // Lote y peso neto
    ajustado(19, 180, 21, 148, 'LOTE'),
    ajustado(19, 206, 38, 148, datos.lote),
    caja(167, 173, 3, 81, 3),
    ajustado(170, 176, 24, 294, 'PESO NETO'),
    ajustado(170, 197, 56, 294, `${kg(datos.netoKg, 2)} kg`),
    caja(19, 254, 445, 3, 3),
    ajustado(19, 261, 16, 445, `REF. ${datos.ref || '---'} | ${numeroPieza}${pesos}`),
    caja(19, 282, 445, 3, 3),
    // Fechas
    ajustado(19, 289, 18, 147, 'F. SACRIFICIO'),
    ajustado(166, 289, 18, 150, 'F. EMPAQUE'),
    ajustado(316, 289, 18, 148, 'F. VENCIMIENTO'),
    ajustado(19, 309, 21, 147, fecha(datos.sacrificio)),
    ajustado(166, 309, 21, 150, fecha(datos.produccion)),
    ajustado(316, 309, 21, 148, fecha(datos.vencimiento)),
    caja(165, 290, 2, 34, 2),
    caja(315, 290, 2, 34, 2),
    caja(19, 327, 445, 3, 3),
    // Conservación
    ajustado(19, 333, 26, 445, `${datos.conservacion.toUpperCase()} · ${datos.temperatura.toUpperCase()}`),
    ajustado(19, 353, 15, 445, 'Cocinar completamente antes de consumir.'),
    caja(19, 368, 445, 3, 3),
    // Empresa
    ajustado(19, 373, 16, 445, 'Procesado y empacado por Agropecuaria Santacruz Ltda. · Planta 466BD'),
    ajustado(19, 392, 13, 445, 'Km3 vía Oriental · Malambo, Atlántico · Tel.6053766701'),
    caja(19, 405, 445, 3, 3),
    // QR, código de barras y origen
    { t: 'qr', x: 41, y: 416, aumento: 2, valor: codigo, vistaY: 416 },
    caja(127, 412, 3, 58, 3),
    {
      t: 'barras',
      x: 130 + Math.max(0, Math.round((212 - barrasAncho) / 2)),
      y: 416,
      alto: 32,
      modulo: datos.tirilla ? 1 : codigoNumerico ? 2 : 1,
      valor: codigo,
      subconjuntoC: !datos.tirilla && codigoNumerico,
      automatico: !!datos.tirilla,
    },
    ajustado(130, 452, 18, 212, codigo),
    caja(342, 412, 3, 58, 3),
    ajustado(345, 418, 20, 119, 'ORIGEN'),
    ajustado(345, 440, 26, 119, 'BOVINO'),
  ];
}

/** Ancho aproximado de la fuente 0 de Zebra: cada carácter ocupa ~0.45 × su ancho nominal. */
function anchoQueCabe(valor: string, alto: number, espacio: number, factor = 0.45) {
  if (!valor) return alto;
  return Math.max(8, Math.min(alto, Math.floor((espacio - 8) / (valor.length * factor))));
}

/**
 * Ancho real por letra de los nombres largos en mayúsculas con la fuente 0 de la Zebra. Con 0,45 la
 * Zebra desborda el ^FB de una línea y monta el final encima (p. ej. "VACIO" sobre "HUESO BLANCO AL").
 */
const FACTOR_NOMBRE = 0.6;

/** Parte un texto en dos líneas por la palabra más cercana a la mitad. */
function partirEnDos(valor: string): string[] {
  const palabras = valor.split(/\s+/);
  if (palabras.length < 2) return [valor];
  let mejor = 1;
  for (let i = 1; i < palabras.length; i++) {
    const a = palabras.slice(0, i).join(' ').length;
    const b = palabras.slice(i).join(' ').length;
    const m = palabras.slice(0, mejor).join(' ').length;
    const n = palabras.slice(mejor).join(' ').length;
    if (Math.max(a, b) < Math.max(m, n)) mejor = i;
  }
  return [palabras.slice(0, mejor).join(' '), palabras.slice(mejor).join(' ')];
}

const kg = (n: number, decimales: number) => n.toFixed(decimales);

/** Diseño anterior (1): se conserva para ver y reimprimir las etiquetas que salieron con él. */
function elementosDisenoAnterior(datos: EtiquetaDesposteDatos): ElementoEtiqueta[] {
  // El código de barras (8 dígitos únicos por planta) siempre lo entrega la API.
  const canastilla = datos.canastilla;
  const piezaTexto = canastilla ? String(datos.pieza).padStart(2, '0') : formatPieza(datos.pieza);
  const codigo = datos.codigo ?? '';
  // Desglose legible junto al QR: OP, código de producto y pieza o canastilla.
  const loteTexto = datos.lote.trim().toUpperCase();
  const productoCodigo = datos.productoCodigo.replace(/\D/g, '');
  const piezaCodigo = canastilla ? `C${canastilla.numero ?? 'GENERICA'}` : formatPieza(datos.pieza);
  const nombreProducto = datos.productoNombre.trim().toUpperCase();
  const nombre = nombreProducto.endsWith(datos.empaque.toUpperCase())
    ? nombreProducto
    : `${nombreProducto} ${datos.empaque.toUpperCase()}`;
  const texto = (
    x: number,
    y: number,
    alto: number,
    ancho: number,
    valor: string,
    centradoEn?: number,
  ): ElementoEtiqueta => ({
    t: 'texto',
    x,
    y,
    alto,
    ancho,
    valor: limpiar(valor),
    centradoEn,
  });
  const caja = (x: number, y: number, ancho: number, alto: number, grosor: number): ElementoEtiqueta => ({
    t: 'caja',
    x,
    y,
    ancho,
    alto,
    grosor,
  });

  return [
    // El logo ya viene preimpreso en la etiqueta física: no se imprime desde el software.
    texto(95, 19, 25, 25, 'AGROPECUARIA SANTACRUZ'),
    texto(100, 44, 30, 20, nombre),
    caja(15, 78, 76, 50, 3),
    texto(22, 84, 17, 10, 'No. DE TIENDA'),
    texto(47, 100, 30, 17, datos.tienda),
    texto(14, 133, 20, 18, 'LOTE'),
    texto(140, 133, 20, 18, 'REF.'),
    texto(220, 133, 20, 18, 'ORIGEN'),
    texto(310, 133, 20, 18, 'PIEZA'),
    texto(14, 151, 23, 18, datos.lote),
    texto(130, 148, 18, 18, datos.ref || '---'),
    texto(220, 151, 20, 18, 'BOVINO'),
    texto(piezaTexto.length > 3 ? 310 : 328, 151, 23, 18, piezaTexto),
    caja(360, 124, 2, 116, 2),
    caja(12, 172, 350, 2, 2),
    texto(14, 180, 19, 22, `FECHA DE SACRIFICIO:    ${fechaConBarras(datos.sacrificio)}`),
    texto(14, 200, 19, 22, `FECHA DE PRODUCCION:  ${fechaConBarras(datos.produccion)}`),
    texto(14, 220, 19, 22, `FECHA DE VENCIMIENTO: ${fechaConBarras(datos.vencimiento)}`),
    texto(388, 130, 20, 14, 'NETO (kg)'),
    ...(canastilla
      ? [
          texto(366, 148, 70, 36, datos.netoKg.toFixed(2)),
          texto(366, 200, 13, 9, 'TARA(kg)'),
          texto(418, 200, 13, 9, 'BRUTO(kg)'),
          texto(370, 215, 20, 14, canastilla.taraKg.toFixed(1)),
          texto(422, 215, 20, 14, canastilla.brutoKg.toFixed(1)),
        ]
      : datos.taraKg !== undefined
        ? [
            texto(366, 148, 70, 36, datos.netoKg.toFixed(2)),
            texto(392, 200, 13, 9, 'TARA(kg)'),
            texto(396, 215, 20, 14, datos.taraKg.toFixed(2)),
          ]
        : [texto(364, 152, 110, 55, datos.netoKg.toFixed(2))]),
    caja(12, 238, 455, 2, 2),
    texto(14, 243, 20, 20, `CONSERVACION: ${datos.conservacion.toUpperCase()} ${datos.temperatura}`),
    texto(14, 261, 20, 17, 'Instruciones de uso: Cocinar completamente antes de consumir.'),
    caja(12, 282, 455, 2, 2),
    texto(14, 287, 20, 17, 'Procesado y empacado por AGROPECUARIA SANTACRUZ LTDA.'),
    caja(15, 309, 88, 50, 3),
    caja(100, 309, 88, 50, 3),
    texto(20, 314, 14, 17, 'PLANTA DE'),
    texto(20, 329, 14, 17, 'BENEFICIO'),
    texto(20, 344, 14, 17, 'DESPOSTE'),
    texto(105, 318, 44, 30, '466BD'),
    texto(196, 318, 18, 16, 'Km 3 via Oriental, Malambo / Atlantico'),
    texto(196, 338, 18, 16, 'Tel. 3766701 - frigorificosantacruz.com'),
    caja(15, 364, 84, 84, 3),
    texto(22, 367, 24, 17, 'BARCODE'),
    texto(36, 387, 24, 17, loteTexto),
    texto(36, 407, 24, 17, productoCodigo),
    texto(piezaCodigo.length > 4 ? 36 : 42, 427, 24, 17, piezaCodigo),
    { t: 'qr', x: 104, y: 346, aumento: 4, valor: codigo },
    texto(196, 372, 14, 18, 'Para: AGROPECUARIA SANTACRUZ'),
    texto(196, 390, 14, 18, 'KM 3 VIA ORIENTAL - MALAMBO'),
    texto(196, 408, 14, 18, 'Tel. 6053766701'),
    { t: 'barras', x: 220, y: 426, alto: 22, modulo: 1, valor: codigo },
    texto(220, 451, 13, 8, codigo, anchoCode128B(codigo)),
  ];
}

/** Ancho en puntos (módulo 1) del Code 128 subconjunto B que imprime la Zebra con ^BCN. */
function anchoCode128B(valor: string) {
  return 11 * valor.length + 35;
}

function fechaConBarras(value: string) {
  return value ? value.slice(0, 10).split('-').reverse().join('/') : '---';
}

export function generarEtiquetaDesposteZpl(datos: EtiquetaDesposteDatos, logo: string, copias = 1) {
  const zpl = elementosEtiquetaDesposte(datos).map((e) => {
    switch (e.t) {
      case 'logo':
        return logo ? `^FO${e.x},${e.y}${logo}^FS` : '';
      case 'texto':
        return `^FO${e.x},${e.y}^A0N,${e.alto},${e.ancho}${e.centradoEn ? `^FB${e.centradoEn},1,0,C` : ''}^FD${e.valor}^FS`;
      case 'caja':
        return `^FO${e.x},${e.y}^GB${e.ancho},${e.alto},${e.grosor},B,${e.redondeo ?? 0}^FS`;
      case 'qr':
        return `^FO${e.x},${e.y}^BQN,4,${e.aumento}^FDLA,${e.valor}^FS`;
      case 'barras':
        return `^FO${e.x},${e.y}^BY${e.modulo},2,${e.alto}^BCN,${e.alto},N,N,N${e.automatico ? ',A' : ''}^FD${e.subconjuntoC ? '>;' : ''}${e.valor}^FS`;
    }
  });
  // Otro programa que imprime en la misma Zebra puede dejarle origen (^LH), corrimiento
  // izquierdo (^LS), ancho/largo, orientación, espejo o una oscuridad relativa (^MD) que
  // persisten entre formatos. Se fijan en cada etiqueta; la posición horizontal la da el
  // ajuste calibrado en la estación (Configuración → Impresora). La oscuridad base (~SD),
  // el tope (^LT) y el sensor siguen siendo los calibrados en la impresora.
  const ajuste = dots(getEtiquetaAjusteXmm());
  return [
    '^XA',
    // Datos de la etiqueta (comentario que la impresora ignora) para imprimirla como imagen por el driver.
    `^FX${MARCA_DATOS}${aBase64(JSON.stringify({ d: datos, c: copias }))}`,
    '^CI28',
    `^LH${Math.max(0, ajuste)},0`,
    `^LS${Math.max(0, -ajuste)}`,
    '^PON',
    '^PMN',
    '^LRN',
    '^FWN',
    '^MD0',
    `^PW${TAMANO_ETIQUETA + Math.max(0, ajuste)}`,
    `^LL${TAMANO_ETIQUETA}`,
    ...zpl,
    // ^PQ: la impresora repite la misma etiqueta (p. ej. canastilla: una para la bolsa y otra para la canastilla).
    ...(copias > 1 ? [`^PQ${copias},0,1,Y`] : []),
    '^XZ',
  ].join('\n');
}

export function generarTirillaConCanastillaZpl(
  datos: EtiquetaDesposteDatos,
  codigoCanastilla: string,
  cantidad: number,
  logo: string,
) {
  const netoPorPieza = Number(datos.netoKg.toFixed(2));
  const netoTotal = Number((netoPorPieza * cantidad).toFixed(2));
  const tara = datos.taraKg ?? 0;
  return [
    generarEtiquetaDesposteZpl({ ...datos, netoKg: netoPorPieza, tirilla: { piezas: cantidad } }, logo, cantidad),
    generarEtiquetaDesposteZpl({
      ...datos,
      codigo: codigoCanastilla,
      netoKg: netoTotal,
      tirilla: undefined,
      canastilla: { taraKg: tara, brutoKg: Number((netoTotal + tara).toFixed(2)) },
    }, logo),
  ].join('\n');
}
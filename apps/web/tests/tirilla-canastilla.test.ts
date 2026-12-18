import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { generarTirillaConCanastillaZpl, type EtiquetaDesposteDatos } from '../src/features/rotulado/etiqueta-desposte-zpl';

const datos: EtiquetaDesposteDatos = {
  tienda: '01', tiendaNombre: 'Tienda', lote: 'OC27', productoCodigo: '10', productoNombre: 'Producto',
  empaque: 'AL VACIO', pieza: 3, netoKg: 1.25, taraKg: 0.2, sacrificio: '2026-12-01',
  produccion: '2026-12-18', vencimiento: '2026-12-20', conservacion: 'refrigerado',
  temperatura: '0-4 C', ref: '12345', codigo: '12345',
};

test('imprime las piezas y después una sola etiqueta con el total y el código de canastilla', () => {
  const etiquetas = generarTirillaConCanastillaZpl(datos, 'OC2735001', 3, '').split('^XZ');
  assert.equal(etiquetas.length, 3);
  assert.match(etiquetas[0], /\^PQ3,0,1,Y/);
  assert.match(etiquetas[0], /GENERICA \| PIEZAS 3/);
  assert.match(etiquetas[0], /1\.25 kg/);
  assert.match(etiquetas[1], /CANAST\. GENERICA \| UND 3/);
  assert.match(etiquetas[1], /3\.75 kg/);
  assert.match(etiquetas[1], /TARA 0\.20 kg \| BRUTO 3\.95 kg/);
  assert.match(etiquetas[1], /\^BQN,4,3\^FDLA,OC2735001\^FS/);
  assert.match(etiquetas[1], /\^BCN,32,N,N,N\^FDOC2735001\^FS/);
  assert.doesNotMatch(etiquetas[1], /\^PQ/);
});

test('con una pieza usa el peso impreso por pieza para calcular el total', () => {
  const etiquetas = generarTirillaConCanastillaZpl({ ...datos, netoKg: 0.126, taraKg: 0 }, 'OC2735002', 1, '').split('^XZ');
  assert.doesNotMatch(etiquetas[0], /\^PQ/);
  assert.match(etiquetas[0], /0\.13 kg/);
  assert.match(etiquetas[1], /0\.13 kg/);
  assert.match(etiquetas[1], /OC2735002/);
});

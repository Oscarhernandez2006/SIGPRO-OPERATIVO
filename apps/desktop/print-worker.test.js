'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const { createPrintWorker } = require('./print-worker');

function fakeWorker() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.lines = [];
  child.stdin = new Writable({
    write(chunk, _encoding, callback) {
      child.lines.push(chunk.toString().trim());
      callback();
    },
  });
  child.killed = false;
  child.kill = () => { child.killed = true; };
  child.reply = (index, response) => {
    const id = child.lines[index].split('\t')[0];
    child.stdout.write(`${id}\t${response}\n`);
  };
  return child;
}

test('serializa trabajos completos antes de iniciar el tiempo del siguiente', async () => {
  const child = fakeWorker();
  const worker = createPrintWorker({ spawnWorker: () => child, jobTimeoutMs: 200 });
  const a = worker.imprimir('Impresora', '^XA^XZ');
  const b = worker.imprimir('Impresora', '^XA segundo ^XZ');
  child.stdout.write('READY\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(child.lines.length, 1);
  assert.equal(Buffer.from(child.lines[0].split('\t')[2], 'base64').toString('utf8'), '^XA^XZ');
  child.reply(0, 'OK\t6');
  assert.equal((await a).ok, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(child.lines.length, 2);
  child.reply(1, 'ERR\tEnvio incompleto');
  assert.deepEqual(await b, { ok: false, error: 'Envio incompleto' });
  worker.cerrar();
});

test('no reenvía un trabajo si el proceso se cierra después de recibirlo', async () => {
  const child = fakeWorker();
  let reenvios = 0;
  const worker = createPrintWorker({
    spawnWorker: () => child,
    fallback: async () => { reenvios++; return { ok: true }; },
  });
  const resultado = worker.imprimir('Impresora', '^XA^XZ');
  child.stdout.write('READY\n');
  await new Promise((resolve) => setImmediate(resolve));
  child.emit('exit', 1);
  assert.match((await resultado).error, /Revisa la impresora antes de reintentar/);
  assert.equal(reenvios, 0);
});

test('usa respaldo solo si el proceso no arrancó, y espera a que termine antes del siguiente trabajo', async () => {
  const child = fakeWorker();
  let spawned = 0;
  let liberar;
  const worker = createPrintWorker({
    spawnWorker: () => { if (!spawned++) throw new Error('No disponible'); return child; },
    fallback: () => new Promise((resolve) => { liberar = resolve; }),
  });
  const a = worker.imprimir('Impresora', 'primero');
  const b = worker.imprimir('Impresora', 'segundo');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(spawned, 1);
  liberar({ ok: true });
  assert.equal((await a).ok, true);
  await new Promise((resolve) => setImmediate(resolve));
  child.stdout.write('READY\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(child.lines.length, 1);
  child.reply(0, 'OK\t7');
  assert.equal((await b).ok, true);
  worker.cerrar();
});

test('un trabajo sin respuesta se informa como incierto sin reenviarlo', async () => {
  const child = fakeWorker();
  let reenvios = 0;
  const worker = createPrintWorker({
    spawnWorker: () => child,
    fallback: async () => { reenvios++; return { ok: true }; },
    jobTimeoutMs: 20,
  });
  const resultado = worker.imprimir('Impresora', '^XA^XZ');
  child.stdout.write('READY\n');
  assert.match((await resultado).error, /Revisa la impresora antes de reintentar/);
  assert.equal(child.killed, true);
  assert.equal(reenvios, 0);
});

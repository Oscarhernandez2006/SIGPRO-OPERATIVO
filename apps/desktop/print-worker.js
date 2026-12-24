'use strict';

const ERROR_INCIERTO = 'No se pudo confirmar la impresión. Revisa la impresora antes de reintentar para evitar duplicados.';

function createPrintWorker({ spawnWorker, fallback, startupTimeoutMs = 30000, jobTimeoutMs = 15000 }) {
  let actual = null;
  let secuencia = Promise.resolve();
  let siguienteId = 1;

  function cerrar(worker, motivo) {
    if (!worker || worker.cerrado) return;
    worker.cerrado = true;
    clearTimeout(worker.timerInicio);
    if (actual === worker) actual = null;
    worker.resolverInicio(false);
    if (worker.pendiente) {
      clearTimeout(worker.pendiente.timer);
      worker.pendiente.resolve({ ok: false, error: motivo || ERROR_INCIERTO });
      worker.pendiente = null;
    }
    if (!worker.hijo.killed) worker.hijo.kill();
  }

  function iniciar() {
    if (actual) return actual.listo;
    let hijo;
    try {
      hijo = spawnWorker();
    } catch (error) {
      return Promise.resolve(false);
    }
    let resolverInicio;
    const listo = new Promise((resolve) => { resolverInicio = resolve; });
    const worker = { hijo, listo, resolverInicio, cerrado: false, preparado: false, pendiente: null, buffer: '', timerInicio: null };
    actual = worker;
    worker.timerInicio = setTimeout(() => cerrar(worker, ERROR_INCIERTO), startupTimeoutMs);
    hijo.stdout.on('data', (data) => {
      if (worker.cerrado) return;
      worker.buffer += data.toString();
      const lineas = worker.buffer.split(/\r?\n/);
      worker.buffer = lineas.pop() ?? '';
      for (const linea of lineas) {
        if (!worker.preparado && linea.trim() === 'READY') {
          worker.preparado = true;
          clearTimeout(worker.timerInicio);
          worker.resolverInicio(true);
          continue;
        }
        const [id, estado, ...resto] = linea.split('\t');
        const trabajo = worker.pendiente;
        if (!trabajo || trabajo.id !== id) continue;
        worker.pendiente = null;
        clearTimeout(trabajo.timer);
        trabajo.resolve(estado === 'OK'
          ? { ok: true, output: `OK: ${resto.join(' ')} bytes enviados a la cola de Windows.` }
          : { ok: false, error: resto.join(' ') || 'No se pudo enviar la etiqueta a la cola de Windows.' });
      }
    });
    hijo.stderr.on('data', (data) => console.error('Impresión RAW:', data.toString().trim()));
    hijo.stdin.on('error', () => cerrar(worker, ERROR_INCIERTO));
    hijo.on('exit', () => cerrar(worker, ERROR_INCIERTO));
    hijo.on('error', () => cerrar(worker, ERROR_INCIERTO));
    return listo;
  }

  async function enviar(printerName, content) {
    if (!(await iniciar()) || !actual || actual.cerrado) {
      return { ok: false, error: 'worker_no_disponible', reintentar: true };
    }
    const worker = actual;
    const id = String(siguienteId++);
    const linea = [id, Buffer.from(printerName, 'utf8').toString('base64'), Buffer.from(content, 'utf8').toString('base64')].join('\t');
    return new Promise((resolve) => {
      const timer = setTimeout(() => cerrar(worker, ERROR_INCIERTO), jobTimeoutMs);
      worker.pendiente = { id, resolve, timer };
      try {
        worker.hijo.stdin.write(`${linea}\n`);
      } catch {
        cerrar(worker, ERROR_INCIERTO);
      }
    });
  }

  function imprimir(printerName, content) {
    const resultado = secuencia.then(async () => {
      const resultadoWorker = await enviar(printerName, content);
      return resultadoWorker.reintentar && fallback ? fallback(printerName, content) : resultadoWorker;
    });
    secuencia = resultado.then(() => undefined, () => undefined);
    return resultado;
  }

  return { iniciar, imprimir, cerrar: () => cerrar(actual, ERROR_INCIERTO) };
}

module.exports = { createPrintWorker, ERROR_INCIERTO };

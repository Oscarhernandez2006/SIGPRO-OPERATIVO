// ============================================================================
// Proceso principal de Electron.
// Envuelve el frontend (mismo React/Vite) y expone la MAC nativa del equipo
// por IPC, reemplazando al agente local. No requiere servicio aparte.
// ============================================================================

const { app, BrowserWindow, desktopCapturer, ipcMain, screen, session } = require('electron');
const { autoUpdater } = require('electron-updater');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { SerialPort } = require('serialport');

function extractWeightValue(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/kg|KG|kG|g|G|lb|LB|lbs|LBS/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const match = cleaned.match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return null;

  const value = Number(match[0].replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

// Trama de la báscula: "ST,GS,+   1.90kg" (ST = estable) o "US,..." (inestable).
// Otras básculas (p. ej. camionera) envían solo el peso, sin ST/US: `marcada` = false.
function parseScaleLine(line) {
  if (!line || typeof line !== 'string') return null;
  const s = line.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
  if (!s) return null;

  const stable = /^ST\b/i.test(s);
  const unstable = /^US\b/i.test(s);
  const value = extractWeightValue(s);
  if (value === null) return null;

  return { stable: stable && !unstable, value, marcada: stable || unstable };
}

// Separa tramas por fin de línea o por STX/ETX (básculas que no envían salto de línea).
const SEPARADOR_TRAMA = /[\r\n\x02\x03]+/;
// Tramas sin ST/US: se toma el peso cuando llega igual estas veces seguidas.
const REPETICIONES_ESTABLE = 3;
// Con `esperarEstable`: una vez la báscula responde, cuánto se espera a que el
// peso se estabilice (ST, o repetido) antes de rendirse con `no_stable`.
const ESPERA_ESTABLE_MS = 15000;

async function listSerialPorts() {
  try {
    const ports = await SerialPort.list();
    return ports.map((port) => port.path);
  } catch {
    return [];
  }
}

async function listSerialPortsDetailed() {
  try {
    const ports = await SerialPort.list();
    return ports.map((port) => ({
      path: port.path,
      manufacturer: port.manufacturer ?? null,
      friendlyName: port.friendlyName ?? null,
      serialNumber: port.serialNumber ?? null,
    }));
  } catch {
    return [];
  }
}

/**
 * Lee un peso de la báscula por puerto serie.
 * - Sin `esperarEstable` (comportamiento histórico): espera `timeoutMs` un peso
 *   estable; en básculas sin ST/US, al vencer toma la última lectura recibida.
 * - Con `esperarEstable` (embalaje desposte/acondicionamiento): mientras la
 *   báscula marque US (inestable) se ignora la lectura y se sigue esperando
 *   hasta ESPERA_ESTABLE_MS desde la primera trama; nunca se devuelve un peso
 *   inestable, si no se estabiliza responde `no_stable`.
 */
async function readScaleSerial({ port, timeoutMs = 4000, baudRate, esperarEstable = false } = {}) {
  const candidatePorts = port ? [port] : await listSerialPorts();
  const baudRates = baudRate
    ? [baudRate]
    : [9600, 19200, 2400, 38400, 57600, 115200];
  let ultimaTramaRecibida = null;

  for (const candidate of candidatePorts) {
    for (const baudRate of baudRates) {
      try {
        const serial = new SerialPort({
          path: candidate,
          baudRate,
          autoOpen: false,
          dataBits: 8,
          parity: 'none',
          stopBits: 1,
        });

        const result = await new Promise((resolve) => {
          let terminado = false;
          let ultimoSinMarca = null;
          let repeticiones = 0;
          let ultimaTrama = null;
          let esperandoEstable = false;

          const terminar = (r) => {
            if (terminado) return;
            terminado = true;
            clearTimeout(timeout);
            serial.removeAllListeners('data');
            serial.close(() => resolve(r));
          };
          const tomar = (v) =>
            terminar({ ok: true, value: Number(v.toFixed(2)), port: candidate, baudRate, trama: ultimaTrama });

          // Al vencer el tiempo: si la báscula envía solo el peso (sin ST/US), usa el último leído,
          // salvo que se exija peso estable: ahí una lectura que sigue cambiando no sirve.
          const alVencer = () => {
            if (ultimoSinMarca !== null && !esperarEstable) tomar(ultimoSinMarca);
            // `respondio`: la báscula sí habló en este puerto/velocidad; no tiene sentido probar otros.
            else terminar({ ok: false, value: null, error: 'no_stable', trama: ultimaTrama, respondio: ultimaTrama !== null });
          };
          let timeout = setTimeout(alVencer, timeoutMs);

          // Ya sabemos que este puerto/velocidad es la báscula: se le da más
          // tiempo para que el peso quede quieto (el timeout corto es solo para detectar).
          const extenderEsperaEstable = () => {
            if (!esperarEstable || esperandoEstable) return;
            esperandoEstable = true;
            clearTimeout(timeout);
            timeout = setTimeout(alVencer, ESPERA_ESTABLE_MS);
          };

          serial.on('error', (error) => terminar({ ok: false, value: null, error: String(error) }));

          serial.on('open', () => {
            let buffer = '';
            serial.on('data', (chunk) => {
              buffer += chunk.toString('latin1');
              const tramas = buffer.split(SEPARADOR_TRAMA);
              // Conserva la última trama si aún está incompleta.
              buffer = tramas.pop() ?? '';
              if (buffer.length > 200) buffer = buffer.slice(-200);

              for (const trama of tramas) {
                const parsed = parseScaleLine(trama);
                if (!parsed) continue;
                ultimaTrama = trama.replace(/[\x00-\x1F\x7F]/g, ' ').trim().slice(0, 80);
                extenderEsperaEstable();

                if (parsed.marcada) {
                  // Primer peso estable (ST): se toma y se cierra.
                  if (parsed.stable) return tomar(parsed.value);
                  continue;
                }

                repeticiones = parsed.value === ultimoSinMarca ? repeticiones + 1 : 1;
                ultimoSinMarca = parsed.value;
                if (repeticiones >= REPETICIONES_ESTABLE) return tomar(parsed.value);
              }
            });
          });

          serial.open((err) => {
            if (err && !terminado) {
              terminado = true;
              clearTimeout(timeout);
              resolve({ ok: false, value: null, error: String(err) });
            }
          });
        });

        if (result && result.ok) {
          return result;
        }
        // La báscula respondió pero el peso no se estabilizó: se informa tal cual,
        // sin seguir probando puertos/velocidades (eso tardaría y ocultaría la causa).
        if (result?.error === 'no_stable' && result.respondio) {
          return { ok: false, value: null, port: candidate, baudRate, error: 'no_stable', trama: result.trama };
        }
        if (result?.trama) ultimaTramaRecibida = result.trama;
      } catch {
        // Intenta con el siguiente puerto / baudrate.
      }
    }
  }

  return { ok: false, value: null, error: 'scale_not_found', trama: ultimaTramaRecibida };
}

/**
 * Prueba un puerto en una velocidad durante `ms`: devuelve si abrió, si
 * llegaron datos y la primera línea con peso (trama) que se recibió.
 */
function sondearPuerto(path, baudRate, ms) {
  return new Promise((resolve) => {
    let serial;
    try {
      serial = new SerialPort({ path, baudRate, autoOpen: false, dataBits: 8, parity: 'none', stopBits: 1 });
    } catch (e) {
      resolve({ abre: false, error: String(e) });
      return;
    }
    let buffer = '';
    let datos = false;
    let ultimaTrama = null;
    let terminado = false;
    const fin = (r) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(timer);
      serial.removeAllListeners('data');
      serial.close(() => resolve(r));
    };
    const timer = setTimeout(() => fin({ abre: true, datos, trama: ultimaTrama, valor: null }), ms);
    serial.on('error', (e) => fin({ abre: false, error: String(e) }));
    serial.on('data', (chunk) => {
      datos = true;
      buffer += chunk.toString('latin1');
      const lineas = buffer.split(SEPARADOR_TRAMA);
      buffer = lineas.pop() ?? '';
      if (buffer.length > 200) buffer = buffer.slice(-200);
      for (const linea of lineas) {
        const limpia = linea.replace(/[\x00-\x1F\x7F]/g, ' ').trim();
        if (!limpia) continue;
        ultimaTrama = limpia.slice(0, 80);
        const parsed = parseScaleLine(limpia);
        if (parsed) {
          fin({ abre: true, datos: true, trama: ultimaTrama, valor: parsed.value, estable: parsed.stable });
          return;
        }
      }
    });
    serial.open((err) => {
      if (err) {
        terminado = true;
        clearTimeout(timer);
        resolve({ abre: false, error: String(err) });
      }
    });
  });
}

/**
 * Detecta en qué puerto COM está la báscula: revisa todos los puertos a la
 * vez (cada uno prueba las velocidades una tras otra) y devuelve, por puerto,
 * si abrió, si recibió datos, la trama y el peso leído.
 */
async function detectScale({ msPorVelocidad = 1500 } = {}) {
  const puertos = await listSerialPortsDetailed();
  const velocidades = [9600, 19200, 2400, 38400, 57600, 115200];
  const resultados = await Promise.all(
    puertos.map(async (p) => {
      let mejor = { abre: false, datos: false, trama: null, valor: null, baudRate: null, error: null };
      for (const baudRate of velocidades) {
        const r = await sondearPuerto(p.path, baudRate, msPorVelocidad);
        if (!r.abre) {
          // No se puede abrir (ocupado o sin dispositivo): no tiene caso probar otras velocidades.
          mejor = { ...mejor, error: r.error ?? 'no_abre' };
          break;
        }
        mejor = { ...mejor, abre: true, error: null };
        if (r.datos && !mejor.datos) mejor = { ...mejor, datos: true, trama: r.trama, baudRate };
        if (r.valor != null) {
          mejor = { ...mejor, datos: true, trama: r.trama, valor: r.valor, estable: !!r.estable, baudRate };
          break;
        }
      }
      return { ...p, ...mejor };
    }),
  );
  const bascula = resultados.find((r) => r.valor != null) ?? null;
  return {
    bascula: bascula ? { port: bascula.path, baudRate: bascula.baudRate, value: bascula.valor, trama: bascula.trama } : null,
    puertos: resultados,
  };
}

// En dev carga el servidor de Vite; en producción, los archivos empaquetados.
const DEV_URL = process.env.FRIGO_DEV_URL || 'http://localhost:5174';

// Pantallas en vivo (WebRTC) entre estaciones de la planta: Chromium normalmente oculta las IP
// locales con nombres mDNS (.local), que no siempre resuelven entre segmentos de red o por VPN.
// Con la IP real los candidatos ICE conectan directo, sin STUN ni internet.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// El servidor de la planta se resuelve por la red local sin consultar el DNS de internet, para que
// las estaciones sigan trabajando aunque se caiga el internet (equivale a la línea del archivo hosts,
// sin necesitar permisos de administrador).
const SERVIDOR_LOCAL = { 'operativo.grupo-santacruz.com': '192.168.1.249' };
app.commandLine.appendSwitch('host-resolver-rules', Object.entries(SERVIDOR_LOCAL).map(([host, ip]) => `MAP ${host} ${ip}`).join(', '));

// Carpeta propia (distinta a la de PLANTA) para que ambas apps convivan en una misma estación.
const userDataPath = path.join(app.getPath('appData'), 'SIGPRO Operativo QA');
const cachePath = path.join(userDataPath, 'Cache');

try {
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.mkdirSync(cachePath, { recursive: true });
  app.setPath('userData', userDataPath);
  app.setPath('cache', cachePath);
} catch (error) {
  console.warn('No se pudo preparar la ruta de datos/caché de Electron:', error);
}

try {
  fs.rmSync(path.join(userDataPath, 'acceso-qa.enc'), { force: true });
} catch (error) {
  console.warn('No se pudo retirar la antigua clave de acceso QA:', error);
}

/** MAC físicas (no internas, no nulas), sin duplicados. */
function collectMacs() {
  const ifaces = os.networkInterfaces();
  const macs = new Set();
  for (const name of Object.keys(ifaces).sort()) {
    for (const info of ifaces[name] ?? []) {
      if (info.internal) continue;
      if (!info.mac || info.mac === '00:00:00:00:00:00') continue;
      macs.add(info.mac.toUpperCase());
    }
  }
  return [...macs];
}

/** Interfaces de red con IPv4 (no internas): nombre, IP, máscara y MAC. */
function collectRedes() {
  const ifaces = os.networkInterfaces();
  const redes = [];
  for (const name of Object.keys(ifaces).sort()) {
    for (const info of ifaces[name] ?? []) {
      if (info.internal || info.family !== 'IPv4') continue;
      redes.push({
        interfaz: name,
        ip: info.address,
        mascara: info.netmask,
        mac: info.mac && info.mac !== '00:00:00:00:00:00' ? info.mac.toUpperCase() : null,
      });
    }
  }
  return redes;
}

function usuarioSO() {
  try {
    return os.userInfo().username;
  } catch {
    return null;
  }
}

function pantallas() {
  try {
    return screen.getAllDisplays().map((d) => ({
      ancho: d.size.width,
      alto: d.size.height,
      escala: d.scaleFactor,
      principal: d.id === screen.getPrimaryDisplay().id,
      tactil: d.touchSupport === 'available',
    }));
  } catch {
    return [];
  }
}

/** Todo lo que la pantalla Parámetros estación muestra para diagnosticar el equipo. */
function deviceInfo() {
  const macs = collectMacs();
  const redes = collectRedes();
  // IP principal: la primera que no sea de enlace local (169.254) ni de VPN/virtual si hay otra.
  const ipPrincipal =
    redes.find((r) => !r.ip.startsWith('169.254.') && !/vpn|virtual|vmware|vbox|hyper-v|tap|tun/i.test(r.interfaz))?.ip ??
    redes.find((r) => !r.ip.startsWith('169.254.'))?.ip ??
    redes[0]?.ip ??
    null;
  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    macs,
    primaryMac: macs[0] ?? null,
    ip: ipPrincipal,
    redes,
    so: { tipo: os.type(), version: os.version?.() ?? os.release(), release: os.release(), arquitectura: os.arch() },
    usuario: usuarioSO(),
    cpu: { modelo: os.cpus()[0]?.model?.trim() ?? null, nucleos: os.cpus().length },
    memoria: { totalMb: Math.round(os.totalmem() / 1048576), libreMb: Math.round(os.freemem() / 1048576) },
    encendidoSeg: Math.round(os.uptime()),
    app: {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      rutaDatos: app.getPath('userData'),
      ejecutable: app.getPath('exe'),
      empaquetada: app.isPackaged,
    },
    pantallas: pantallas(),
    zonaHoraria: Intl.DateTimeFormat().resolvedOptions().timeZone,
    horaEquipo: new Date().toISOString(),
  };
}

ipcMain.handle('device:get-info', () => deviceInfo());

// Parámetros de la estación (impresora, báscula): archivo en userData, sobrevive a
// actualizaciones y no depende del origen de la página como localStorage.
const configEstacionPath = () => path.join(app.getPath('userData'), 'estacion.json');
function leerConfigEstacion() {
  try {
    return JSON.parse(fs.readFileSync(configEstacionPath(), 'utf8')) || {};
  } catch {
    return {};
  }
}
ipcMain.handle('config:get', () => leerConfigEstacion());
ipcMain.handle('config:set', (_, cambios = {}) => {
  const config = { ...leerConfigEstacion(), ...cambios };
  for (const k of Object.keys(config)) if (config[k] == null || config[k] === '') delete config[k];
  fs.mkdirSync(path.dirname(configEstacionPath()), { recursive: true });
  fs.writeFileSync(configEstacionPath(), JSON.stringify(config, null, 2));
  return config;
});

// Bug conocido de Electron (electron#31917): tras un alert()/confirm() nativo
// los campos dejan de recibir el teclado hasta que la ventana pierde y
// recupera el foco. El frontend pide esto después de cada diálogo.
ipcMain.on('window:refocus', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  win.blur();
  win.focus();
  event.sender.focus();
});

// Scripts .ps1 que ejecuta PowerShell: en la app instalada van en
// app.asar.unpacked (asarUnpack), porque PowerShell no puede leer dentro de app.asar.
function rutaScript(nombre) {
  return path
    .join(__dirname, nombre)
    .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

// Abre el TECLADO TÁCTIL de Windows (TabTip) vía script PowerShell (COM Toggle).
ipcMain.handle('keyboard:open', () => {
  if (process.platform !== 'win32') return { ok: false, reason: 'not_windows' };
  return new Promise((resolve) => {
    try {
      const script = rutaScript('open-touch-keyboard.ps1');
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-File',
          script,
        ],
        { detached: true, stdio: 'ignore', windowsHide: true },
      );
      child.on('error', (err) => resolve({ ok: false, error: String(err) }));
      child.unref();
      resolve({ ok: true });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
});

ipcMain.handle('scale:read-stable', async (_, options = {}) => {
  const result = await readScaleSerial(options);
  return {
    ok: !!result.ok,
    value: result.value ?? null,
    port: result.port ?? null,
    baudRate: result.baudRate ?? null,
    error: result.error ?? null,
    trama: result.trama ?? null,
  };
});

ipcMain.handle('scale:list-ports', () => listSerialPortsDetailed());

ipcMain.handle('scale:detect', (_, options = {}) => detectScale(options));

/** Lista las impresoras instaladas en Windows (nombre exacto para imprimir RAW). */
ipcMain.handle('printer:list', async () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (!win) return [];
  try {
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({ name: p.name, isDefault: !!p.isDefault }));
  } catch {
    return [];
  }
});

/** Ejecuta un comando PowerShell y devuelve su salida JSON (null si falla). */
function powershellJson(comando, timeoutMs = 15000) {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    let salida = '';
    let child;
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', comando],
        { windowsHide: true },
      );
    } catch {
      return resolve(null);
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, timeoutMs);
    child.stdout.on('data', (d) => (salida += d.toString()));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(salida.trim() || 'null'));
      } catch {
        resolve(null);
      }
    });
  });
}

const escapePs = (s) => String(s).replace(/'/g, "''");

/**
 * Estado de la impresora según Windows (Win32_Printer + cola): si está en línea, con error,
 * sin papel, pausada, cuántos trabajos esperan, puerto y driver. Sirve para diagnosticar la
 * estación sin ir al panel de control.
 */
ipcMain.handle('printer:status', async (_, { printerName } = {}) => {
  if (!printerName) return null;
  const nombre = escapePs(printerName);
  const r = await powershellJson(
    `$p = Get-CimInstance Win32_Printer -Filter "Name='${nombre.replace(/\\/g, '\\\\')}'" | Select-Object -First 1;` +
      `if (-not $p) { 'null'; exit };` +
      `$jobs = @(Get-PrintJob -PrinterName '${nombre}' -ErrorAction SilentlyContinue);` +
      `[pscustomobject]@{ estado = [int]$p.PrinterStatus; errorDetectado = [int]$p.DetectedErrorState; estadoExtendido = [int64]$p.ExtendedPrinterStatus;` +
      ` offline = [bool]$p.WorkOffline; puerto = $p.PortName; driver = $p.DriverName; compartida = [bool]$p.Shared; ubicacion = $p.Location;` +
      ` trabajos = $jobs.Count; trabajosDetalle = @($jobs | Select-Object -First 5 | ForEach-Object { [pscustomobject]@{ id = $_.Id; nombre = $_.DocumentName; estado = [string]$_.JobStatus; tamano = $_.Size; enviado = $_.SubmittedTime.ToString('o') } }) } | ConvertTo-Json -Compress -Depth 4`,
  );
  return r;
});

/** Cancela todos los trabajos pendientes de la impresora en la cola de Windows. */
ipcMain.handle('printer:cancel-jobs', async (_, { printerName } = {}) => {
  if (!printerName) return { ok: false, error: 'faltan_datos' };
  const r = await powershellJson(
    `$n = @(Get-PrintJob -PrinterName '${escapePs(printerName)}' -ErrorAction SilentlyContinue); $n | Remove-PrintJob -ErrorAction SilentlyContinue; [pscustomobject]@{ ok = $true; cancelados = $n.Count } | ConvertTo-Json -Compress`,
  );
  return r ?? { ok: false, error: 'powershell' };
});

// =====================================================================
// Terminal del puerto serie (báscula): tramas en vivo, detección de puerto
// bloqueado y desbloqueo.
// =====================================================================

/** Clasifica el error al abrir un puerto COM para dar un mensaje útil. */
function clasificarErrorPuerto(err) {
  const msg = String(err?.message ?? err ?? '');
  if (/access denied|acceso denegado|EACCES|EBUSY|in use|en uso|being used/i.test(msg)) return 'ocupado';
  if (/file not found|ENOENT|no such file|cannot find|no se encuentra|does not exist|Unknown error code 2\b/i.test(msg)) return 'no_existe';
  if (/EPERM|permission/i.test(msg)) return 'permiso';
  return 'otro';
}

const monitorSerie = { serial: null, path: null };

function detenerMonitorSerie() {
  const s = monitorSerie.serial;
  monitorSerie.serial = null;
  monitorSerie.path = null;
  if (!s) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      s.removeAllListeners('data');
      if (s.isOpen) s.close(() => resolve());
      else resolve();
    } catch {
      resolve();
    }
  });
}

/** Abre el puerto y manda cada trozo recibido al frontend (texto latin1 + hex). */
ipcMain.handle('scale:monitor-start', async (event, { port, baudRate = 9600 } = {}) => {
  await detenerMonitorSerie();
  if (!port) return { ok: false, error: 'falta_puerto', codigo: 'otro' };
  const sender = event.sender;
  const enviar = (canal, datos) => {
    if (!sender.isDestroyed()) sender.send(canal, datos);
  };
  return new Promise((resolve) => {
    const serial = new SerialPort({ path: port, baudRate: Number(baudRate) || 9600, autoOpen: false, dataBits: 8, parity: 'none', stopBits: 1 });
    serial.on('data', (chunk) => enviar('scale:monitor-data', { ts: Date.now(), texto: chunk.toString('latin1'), hex: chunk.toString('hex') }));
    serial.on('error', (e) => enviar('scale:monitor-error', { error: String(e?.message ?? e), codigo: clasificarErrorPuerto(e) }));
    serial.on('close', () => {
      if (monitorSerie.serial === serial) {
        monitorSerie.serial = null;
        monitorSerie.path = null;
      }
      enviar('scale:monitor-closed', { port });
    });
    serial.open((err) => {
      if (err) return resolve({ ok: false, error: String(err?.message ?? err), codigo: clasificarErrorPuerto(err) });
      monitorSerie.serial = serial;
      monitorSerie.path = port;
      resolve({ ok: true, port, baudRate: Number(baudRate) || 9600 });
    });
  });
});

ipcMain.handle('scale:monitor-stop', async () => {
  await detenerMonitorSerie();
  return { ok: true };
});

/** Escribe texto crudo al puerto del monitor (comandos de tara/cero de algunas básculas). */
ipcMain.handle('scale:monitor-write', async (_, { texto } = {}) => {
  const s = monitorSerie.serial;
  if (!s || !s.isOpen) return { ok: false, error: 'monitor_cerrado' };
  return new Promise((resolve) => s.write(String(texto ?? ''), 'latin1', (err) => resolve(err ? { ok: false, error: String(err) } : { ok: true })));
});

/** Intenta abrir y cerrar el puerto para saber si está libre. */
function probarPuerto(port) {
  return new Promise((resolve) => {
    const s = new SerialPort({ path: port, baudRate: 9600, autoOpen: false });
    s.open((err) => {
      if (err) return resolve({ ok: false, error: String(err?.message ?? err), codigo: clasificarErrorPuerto(err) });
      s.close(() => resolve({ ok: true }));
    });
  });
}

const PROCESOS_SERIE = 'electron|SIGPRO|PLANTA|Frigo|putty|teraterm|ttermpro|hterm|realterm|coolterm|serial|arduino|hyperterm|bascula';

/**
 * Desbloqueo del puerto: 1) cierra lo que esta app tenga abierto; 2) si sigue ocupado, lista
 * otros programas que suelen tomar el puerto; 3) reinicia el dispositivo COM (deshabilitar y
 * habilitar en PnP, requiere permisos de administrador); 4) vuelve a probar.
 */
ipcMain.handle('scale:unlock', async (_, { port } = {}) => {
  if (!port) return { ok: false, error: 'falta_puerto', pasos: [] };
  const pasos = [];
  await detenerMonitorSerie();
  pasos.push({ ok: true, texto: 'Se cerraron las conexiones de esta app al puerto.' });
  let r = await probarPuerto(port);
  if (r.ok) return { ok: true, pasos: [...pasos, { ok: true, texto: `${port} abre correctamente: quedó libre.` }], procesos: [] };
  if (r.codigo === 'no_existe') {
    return { ok: false, codigo: r.codigo, error: r.error, pasos: [...pasos, { ok: false, texto: `${port} no existe en este momento: revisa el cable USB de la báscula.` }], procesos: [] };
  }
  pasos.push({ ok: false, texto: `${port} sigue ocupado: ${r.error}` });

  const procesos =
    (await powershellJson(
      `@(Get-Process | Where-Object { $_.Id -ne ${process.pid} -and $_.ProcessName -match '${PROCESOS_SERIE}' } | Select-Object Id, ProcessName, MainWindowTitle, @{n='inicio';e={ try { $_.StartTime.ToString('o') } catch { $null } }}) | ConvertTo-Json -Compress`,
    )) ?? [];
  const lista = Array.isArray(procesos) ? procesos : procesos ? [procesos] : [];
  pasos.push({
    ok: lista.length === 0,
    texto: lista.length ? `Hay ${lista.length} programa(s) que podrían tener el puerto abierto.` : 'No se ven otros programas de báscula/terminal abiertos.',
  });

  const pnp = await powershellJson(
    `$d = Get-PnpDevice -Class Ports -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match '\\(${port}\\)' } | Select-Object -First 1;` +
      `if (-not $d) { [pscustomobject]@{ encontrado = $false } | ConvertTo-Json -Compress; exit };` +
      `try { $d | Disable-PnpDevice -Confirm:$false -ErrorAction Stop; Start-Sleep -Seconds 2; $d | Enable-PnpDevice -Confirm:$false -ErrorAction Stop;` +
      ` [pscustomobject]@{ encontrado = $true; reiniciado = $true; nombre = $d.FriendlyName } | ConvertTo-Json -Compress }` +
      ` catch { [pscustomobject]@{ encontrado = $true; reiniciado = $false; nombre = $d.FriendlyName; error = $_.Exception.Message } | ConvertTo-Json -Compress }`,
    40000,
  );
  if (!pnp || !pnp.encontrado) pasos.push({ ok: false, texto: `No se encontró el dispositivo de ${port} en Windows para reiniciarlo.` });
  else if (pnp.reiniciado) pasos.push({ ok: true, texto: `Dispositivo «${pnp.nombre}» reiniciado (deshabilitado y habilitado).` });
  else
    pasos.push({
      ok: false,
      texto: /denied|denegado|privilegio|elevat|administra/i.test(pnp.error ?? '')
        ? `No se pudo reiniciar «${pnp.nombre}»: hace falta ejecutar SIGPRO como administrador (o desconectar y conectar el cable USB).`
        : `No se pudo reiniciar «${pnp.nombre}»: ${pnp.error}`,
    });

  await new Promise((r2) => setTimeout(r2, 1500));
  r = await probarPuerto(port);
  pasos.push(r.ok ? { ok: true, texto: `${port} abre correctamente: quedó libre.` } : { ok: false, texto: `${port} sigue bloqueado: ${r.error}` });
  return { ok: r.ok, codigo: r.ok ? undefined : r.codigo, error: r.ok ? undefined : r.error, pasos, procesos: lista, pnp };
});

/** Cierra un programa que tiene tomado el puerto (solo los de la lista de sospechosos). */
ipcMain.handle('scale:kill-process', async (_, { pid } = {}) => {
  const id = Number(pid);
  if (!id || id === process.pid) return { ok: false, error: 'pid_invalido' };
  const info = await powershellJson(`Get-Process -Id ${id} -ErrorAction SilentlyContinue | Select-Object Id, ProcessName | ConvertTo-Json -Compress`);
  if (!info || !new RegExp(PROCESOS_SERIE, 'i').test(info.ProcessName ?? '')) return { ok: false, error: 'no_permitido' };
  try {
    process.kill(id);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

app.on('before-quit', () => void detenerMonitorSerie());

/**
 * Envía ZPL (u otro texto crudo) directo al spooler de Windows en modo RAW,
 * sin pasar por el driver (necesario para que la Zebra lo interprete como
 * ZPL y no como texto/gráfico). Escribe el contenido a un archivo temporal
 * y lo manda vía `print-raw.ps1` (WinSpool RAW), evitando compartir la
 * impresora o depender del puerto exacto (USB001, etc.).
 */
/**
 * Impresión RAW en Windows con un PowerShell que queda abierto (print-raw-worker.ps1): compila
 * la ayuda de WinSpool una sola vez, así cada etiqueta sale casi al instante. Si el proceso no
 * arranca o falla, se usa el método de siempre (un PowerShell por impresión).
 */
const impresionRaw = {
  hijo: null,
  listo: null,
  pendientes: new Map(),
  siguienteId: 1,
};

function cerrarWorkerImpresion(motivo) {
  const { hijo, pendientes } = impresionRaw;
  impresionRaw.hijo = null;
  impresionRaw.listo = null;
  for (const { resolve, timer } of pendientes.values()) {
    clearTimeout(timer);
    resolve({ ok: false, error: motivo, reintentar: true });
  }
  pendientes.clear();
  if (hijo && !hijo.killed) hijo.kill();
}

function iniciarWorkerImpresion() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (impresionRaw.listo) return impresionRaw.listo;

  impresionRaw.listo = new Promise((resolveListo) => {
    let hijo;
    try {
      hijo = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', rutaScript('print-raw-worker.ps1')],
        { windowsHide: true },
      );
    } catch {
      impresionRaw.listo = null;
      resolveListo(false);
      return;
    }
    impresionRaw.hijo = hijo;
    let buffer = '';
    let listo = false;
    const arranque = setTimeout(() => {
      if (!listo) {
        cerrarWorkerImpresion('worker_sin_respuesta');
        resolveListo(false);
      }
    }, 30000);

    hijo.stdout.on('data', (d) => {
      buffer += d.toString();
      const lineas = buffer.split(/\r?\n/);
      buffer = lineas.pop() ?? '';
      for (const linea of lineas) {
        if (!listo && linea.trim() === 'READY') {
          listo = true;
          clearTimeout(arranque);
          resolveListo(true);
          continue;
        }
        const [id, estado, ...resto] = linea.split('\t');
        const trabajo = impresionRaw.pendientes.get(id);
        if (!trabajo) continue;
        impresionRaw.pendientes.delete(id);
        clearTimeout(trabajo.timer);
        trabajo.resolve(
          estado === 'OK'
            ? { ok: true, output: `OK: ${resto.join(' ')} bytes enviados.` }
            : { ok: false, error: resto.join(' ') || 'error_impresion' },
        );
      }
    });
    hijo.stderr.on('data', () => {});
    const terminar = () => {
      clearTimeout(arranque);
      if (impresionRaw.hijo === hijo) cerrarWorkerImpresion('worker_cerrado');
      if (!listo) resolveListo(false);
    };
    hijo.on('exit', terminar);
    hijo.on('error', terminar);
  });
  return impresionRaw.listo;
}

async function imprimirConWorker(printerName, content) {
  if (!(await iniciarWorkerImpresion()) || !impresionRaw.hijo) {
    return { ok: false, error: 'worker_no_disponible', reintentar: true };
  }
  const id = String(impresionRaw.siguienteId++);
  const linea = [
    id,
    Buffer.from(printerName, 'utf8').toString('base64'),
    Buffer.from(content, 'utf8').toString('base64'),
  ].join('\t');
  return new Promise((resolve) => {
    // Si el spooler no responde, se descarta el proceso y se reintenta con el método de siempre.
    const timer = setTimeout(() => {
      impresionRaw.pendientes.delete(id);
      cerrarWorkerImpresion('worker_sin_respuesta');
      resolve({ ok: false, error: 'worker_sin_respuesta', reintentar: true });
    }, 15000);
    impresionRaw.pendientes.set(id, { resolve, timer });
    impresionRaw.hijo.stdin.write(`${linea}\n`);
  });
}

ipcMain.handle('printer:print-raw', async (_, { printerName, content } = {}) => {
  if (!printerName || !content) {
    return { ok: false, error: 'faltan_datos' };
  }
  if (process.platform === 'win32') {
    const rapido = await imprimirConWorker(printerName, content);
    // Un error de la impresora (nombre, spooler) se informa; solo se reintenta si falló el proceso.
    if (rapido.ok || !rapido.reintentar) return rapido;
  }
  return imprimirUnaVez(printerName, content);
});

app.on('before-quit', () => cerrarWorkerImpresion('app_cerrada'));

/*
 * Impresión por el driver de Windows (ZDesigner): cada imagen es una etiqueta. A diferencia de RAW,
 * el driver le manda a la impresora su propia configuración en cada trabajo (velocidad, oscuridad,
 * tipo de medio, posición), igual que los programas que imprimen por Windows (p. ej. FrigoAPP).
 * Los trabajos van en fila para que dos etiquetas no se mezclen.
 */
let colaImpresionDriver = Promise.resolve();

ipcMain.handle('printer:print-images', (_, { printerName, imagenes, anchoMm = 60, altoMm = 60 } = {}) => {
  if (!printerName || !Array.isArray(imagenes) || !imagenes.length) {
    return { ok: false, error: 'faltan_datos' };
  }
  const tarea = colaImpresionDriver.then(() => imprimirImagenesDriver(printerName, imagenes, Number(anchoMm), Number(altoMm)));
  colaImpresionDriver = tarea.catch(() => undefined);
  return tarea;
});

async function imprimirImagenesDriver(printerName, imagenes, anchoMm, altoMm) {
  const ventana = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  try {
    const paginas = imagenes
      .filter((src) => typeof src === 'string' && src.startsWith('data:image/png;base64,'))
      .map((src) => `<div class="p"><img src="${src}"></div>`)
      .join('');
    if (!paginas) return { ok: false, error: 'faltan_datos' };
    const html =
      `<!doctype html><html><head><meta charset="utf-8"><style>` +
      `@page{size:${anchoMm}mm ${altoMm}mm;margin:0}html,body{margin:0;padding:0}` +
      `.p{width:${anchoMm}mm;height:${altoMm}mm;overflow:hidden;break-after:page}.p:last-child{break-after:auto}` +
      `img{display:block;width:${anchoMm}mm;height:${altoMm}mm;image-rendering:pixelated}` +
      `</style></head><body>${paginas}</body></html>`;
    await ventana.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return await new Promise((resolve) => {
      ventana.webContents.print(
        {
          silent: true,
          deviceName: printerName,
          printBackground: true,
          margins: { marginType: 'none' },
          pageSize: { width: Math.round(anchoMm * 1000), height: Math.round(altoMm * 1000) },
        },
        (ok, motivo) => resolve(ok ? { ok: true } : { ok: false, error: motivo || 'fallo_impresion' }),
      );
    });
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err) };
  } finally {
    if (!ventana.isDestroyed()) ventana.destroy();
  }
}

/** Método de siempre: un proceso por impresión (Windows: print-raw.ps1; Linux/macOS: CUPS). */
function imprimirUnaVez(printerName, content) {
  const tempFile = path.join(
    os.tmpdir(),
    `presinto-${Date.now()}-${Math.random().toString(36).slice(2)}.zpl`,
  );
  try {
    fs.writeFileSync(tempFile, content, 'utf8');
  } catch (e) {
    return { ok: false, error: `no_se_pudo_escribir_temp: ${String(e)}` };
  }

  return new Promise((resolve) => {
    // Windows: WinSpool RAW vía print-raw.ps1. Linux/macOS: CUPS con `lp -o raw`
    // (el ZPL llega tal cual a la Zebra, sin pasar por el filtro del driver).
    const child =
      process.platform === 'win32'
        ? spawn(
            'powershell.exe',
            [
              '-NoProfile',
              '-ExecutionPolicy',
              'Bypass',
              '-File',
              rutaScript('print-raw.ps1'),
              '-PrinterName',
              printerName,
              '-FilePath',
              tempFile,
            ],
            { windowsHide: true },
          )
        : spawn('lp', ['-d', printerName, '-o', 'raw', tempFile]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => {
      fs.unlink(tempFile, () => {});
      if (code === 0) {
        resolve({ ok: true, output: stdout.trim() });
      } else {
        resolve({ ok: false, error: stderr.trim() || `codigo_salida_${code}` });
      }
    });
    child.on('error', (err) => {
      fs.unlink(tempFile, () => {});
      resolve({ ok: false, error: String(err) });
    });
  });
}

let mainWindow = null;

// Área de contenido de la ventana fija (login e inicio). El login completo (foto,
// teclado numérico y botón) mide 767 px de alto; la foto se muestra desde 1024 px
// de ancho (breakpoint lg), así que no conviene bajar de LOGIN_CONTENT_MIN.
const LOGIN_CONTENT_SIZE = { width: 1100, height: 780 };
const LOGIN_CONTENT_MIN = { width: 1024, height: 767 };

/**
 * 'login': ventana normal centrada del tamaño del login; si la pantalla es más
 * chica se achica hasta el mínimo sin scroll y, si ni así cabe, se maximiza.
 * 'app': maximizada para trabajar. El frontend pide 'login' sin sesión y en el
 * inicio (tarjetas de módulos), y 'app' al entrar a un módulo.
 */
function aplicarModoVentana(win, modo) {
  if (!win || win.isDestroyed()) return;
  if (win.isFullScreen()) win.setFullScreen(false);
  if (modo === 'app') {
    win.setResizable(true);
    win.setMaximizable(true);
    win.setFullScreenable(true);
    if (!win.isMaximized()) win.maximize();
    return;
  }
  if (win.isMaximized()) win.unmaximize();
  // Antes de medir/ajustar debe poder cambiar de tamaño.
  win.setResizable(true);
  // Marco real de la ventana (barra de título + bordes) según el DPI del equipo.
  const [outerW, outerH] = win.getSize();
  const [contentW, contentH] = win.getContentSize();
  const marco = { width: outerW - contentW, height: outerH - contentH };
  const area = screen.getDisplayMatching(win.getBounds()).workAreaSize;
  const width = Math.min(LOGIN_CONTENT_SIZE.width, area.width - marco.width);
  const height = Math.min(LOGIN_CONTENT_SIZE.height, area.height - marco.height);
  if (width < LOGIN_CONTENT_MIN.width || height < LOGIN_CONTENT_MIN.height) {
    win.maximize();
    return;
  }
  win.setContentSize(width, height);
  win.center();
  // Ventana fija en el login: sin maximizar (botón, doble clic, Win+↑), sin redimensionar ni pantalla completa.
  win.setMaximizable(false);
  win.setFullScreenable(false);
  win.setResizable(false);
}

ipcMain.on('window:set-mode', (event, modo) => {
  aplicarModoVentana(BrowserWindow.fromWebContents(event.sender), modo === 'app' ? 'app' : 'login');
});

/**
 * Ctrl+P: captura lo que se ve en la ventana, lo arma en un PDF tamaño carta
 * (horizontal o vertical según la forma de la pantalla) y lo abre en el visor
 * de PDF, desde donde se puede guardar o imprimir como en el navegador.
 */
let capturando = false;
async function capturarPantallaEnPdf(win) {
  if (capturando || win.isDestroyed()) return;
  capturando = true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigpro-captura-'));
  let generador = null;
  try {
    const imagen = await win.webContents.capturePage();
    const { width, height } = imagen.getSize();
    const horizontal = width >= height;
    // Carta (8.5x11 in) con márgenes de 0.3 in: la imagen se escala para caber en una sola hoja.
    const anchoUtil = (horizontal ? 11 : 8.5) - 0.6;
    const altoUtil = (horizontal ? 8.5 : 11) - 0.6;
    const escala = Math.min(anchoUtil / width, altoUtil / height);
    fs.writeFileSync(path.join(dir, 'captura.png'), imagen.toPNG());
    const htmlPath = path.join(dir, 'captura.html');
    fs.writeFileSync(
      htmlPath,
      `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}img{display:block;margin:0 auto;width:${(width * escala).toFixed(3)}in;height:${(height * escala).toFixed(3)}in}</style></head><body><img src="captura.png"></body></html>`,
    );
    generador = new BrowserWindow({ show: false });
    await generador.loadFile(htmlPath);
    const pdf = await generador.webContents.printToPDF({
      landscape: horizontal,
      pageSize: 'Letter',
      printBackground: true,
      margins: { top: 0.3, bottom: 0.3, left: 0.3, right: 0.3 },
    });
    const ahora = new Date();
    const dosDigitos = (n) => String(n).padStart(2, '0');
    const nombre = `SIGPRO ${ahora.getFullYear()}-${dosDigitos(ahora.getMonth() + 1)}-${dosDigitos(ahora.getDate())} ${dosDigitos(ahora.getHours())}${dosDigitos(ahora.getMinutes())}${dosDigitos(ahora.getSeconds())}.pdf`;
    const pdfPath = path.join(dir, nombre);
    fs.writeFileSync(pdfPath, pdf);

    const visor = new BrowserWindow({
      width: 1100,
      height: 800,
      parent: win.isDestroyed() ? undefined : win,
      title: 'Captura de pantalla - SIGPRO Operativo',
      icon: path.join(__dirname, 'build', 'icon.png'),
      autoHideMenuBar: true,
      webPreferences: { plugins: true, contextIsolation: true, nodeIntegration: false },
    });
    visor.on('closed', () => fs.rm(dir, { recursive: true, force: true }, () => {}));
    await visor.loadFile(pdfPath);
  } catch (err) {
    console.error('No se pudo generar la captura en PDF:', err);
    fs.rm(dir, { recursive: true, force: true }, () => {});
  } finally {
    if (generador && !generador.isDestroyed()) generador.destroy();
    capturando = false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    useContentSize: true,
    width: LOGIN_CONTENT_SIZE.width,
    height: LOGIN_CONTENT_SIZE.height,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'SIGPRO Operativo QA',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#0b0f14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on('page-title-updated', (event) => event.preventDefault());

  // Arranca en modo login (centrada o maximizada si la pantalla es chica) y recién
  // entonces se muestra, para que no se vea el salto de tamaño.
  win.once('ready-to-show', () => {
    aplicarModoVentana(win, 'login');
    win.show();
  });

  if (app.isPackaged) {
    void win.loadFile(path.join(__dirname, 'web', 'index.html'));
  } else {
    void win.loadURL(DEV_URL);
    // DevTools no se abren solas; usar F12 / Ctrl+Shift+I si hacen falta.
  }
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && !input.alt && !input.shift && input.key.toLowerCase() === 'p') {
      event.preventDefault();
      void capturarPantallaEnPdf(win);
    }
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  return win;
}

// ============================================================================
// Actualizaciones automáticas (GitHub Releases, ver "publish" en package.json).
// Al abrir: busca versión nueva; si la hay la descarga e instala antes de
// mostrar la app. Con la app abierta: revisa cada hora, descarga en segundo
// plano y avisa a la interfaz; se instala al pulsar "Reiniciar" o al cerrar.
// ============================================================================

const BUSQUEDA_INICIAL_MS = 15_000; // sin respuesta en este tiempo, se abre la app igual
const DESCARGA_INICIAL_MAX_MS = 5 * 60_000; // descarga más lenta: sigue en segundo plano
const REVISION_PERIODICA_MS = 60 * 60_000;

let updateState = { status: 'idle', version: null, percent: 0, error: null };

function logUpdater(...partes) {
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'updater.log'),
      `[${new Date().toISOString()}] ${partes.join(' ')}\n`,
    );
  } catch {
    /* sin log no pasa nada */
  }
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send('update:status', updateState);
  }
}

ipcMain.handle('update:get-state', () => ({ ...updateState, appVersion: app.getVersion() }));
ipcMain.handle('update:install', () => {
  if (updateState.status !== 'downloaded') return { ok: false };
  setImmediate(() => void instalarActualizacion());
  return { ok: true };
});

// ---- Instalación sin UAC -----------------------------------------------------------------------
// El instalador es por máquina (Archivos de programa), así que electron-updater pediría la
// contraseña de administrador al instalar. En su lugar: se copia el instalador descargado a la
// carpeta compartida de ProgramData, se dispara la tarea programada "SIGPRO Operativo - Actualizar"
// (SYSTEM; la registra el instalador y verifica el SHA-512 contra GitHub antes de instalar), la app
// se cierra y un PowerShell del usuario vuelve a abrirla cuando la tarea termina. Si la tarea no
// existe (instalación anterior a esta versión) se usa el camino normal con UAC.
const TAREA_ACTUALIZAR = 'SIGPRO Operativo - Actualizar';
const dirActualizacion = () => path.join(process.env.ProgramData || 'C:\\ProgramData', 'SIGPRO Operativo', 'actualizacion');
let archivoDescargado = null;

function tareaActualizarExiste() {
  return new Promise((resolve) => {
    const p = spawn('schtasks.exe', ['/Query', '/TN', TAREA_ACTUALIZAR], { windowsHide: true });
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
}

let instalando = false;

// Último intento de instalar al abrir (versión y hora), para no entrar en ciclo si la instalación falla.
const INTENTO_VIGENTE_MS = 30 * 60_000;
const archivoIntento = () => path.join(app.getPath('userData'), 'actualizacion-intento.json');

function intentoReciente(version) {
  try {
    const i = JSON.parse(fs.readFileSync(archivoIntento(), 'utf8'));
    return i.version === version && Date.now() - Number(i.at) < INTENTO_VIGENTE_MS;
  } catch {
    return false;
  }
}

function registrarIntento(version) {
  try {
    fs.writeFileSync(archivoIntento(), JSON.stringify({ version, at: Date.now() }));
  } catch {
    // Sin registro solo se pierde la protección contra el ciclo.
  }
}

/** Instala la actualización descargada; con `relanzar` la app se vuelve a abrir al terminar. */
async function instalarActualizacion(relanzar = true) {
  if (instalando) return;
  instalando = true;
  if (process.platform !== 'win32' || !archivoDescargado || !fs.existsSync(archivoDescargado) || !(await tareaActualizarExiste())) {
    logUpdater('INFO', 'Instalación con electron-updater (UAC).');
    autoUpdater.quitAndInstall(true, relanzar);
    return;
  }
  try {
    const pendiente = path.join(dirActualizacion(), 'pendiente');
    fs.mkdirSync(pendiente, { recursive: true });
    for (const viejo of fs.readdirSync(pendiente)) fs.rmSync(path.join(pendiente, viejo), { force: true });
    const destino = path.join(pendiente, path.basename(archivoDescargado));
    fs.copyFileSync(archivoDescargado, destino);
    fs.rmSync(path.join(dirActualizacion(), 'resultado.json'), { force: true });
    logUpdater('INFO', `Instalador copiado a ${destino}; disparando la tarea ${TAREA_ACTUALIZAR}${relanzar ? ' y relanzando al terminar' : ''}.`);
    const ayudanteLog = path.join(dirActualizacion(), 'ayudante.log');
    let listo = null;
    let comando = null;
    if (relanzar) {
      try {
        ({ comando, listo } = prepararAyudanteConVentana(ayudanteLog));
      } catch (err) {
        logUpdater('WARN', `Ayudante con ventana no disponible (${String(err?.message ?? err)}); se usa el ayudante sin ventana.`);
      }
    }
    comando ??= comandoAyudanteSimple(relanzar, ayudanteLog);
    // PowerShell lanzado directamente como proceso "detached" (sin consola) muere al arrancar, y uno
    // normal muere con la app (Node lo ata a ella). `cmd /c start` le da su propia consola (oculta) y
    // sobrevive al cierre.
    const hijo = spawn('cmd.exe', [`/d /c start "" /min ${comando}`], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
    hijo.unref();
    autoUpdater.autoInstallOnAppQuit = false;
    // Se cierra cuando la ventana "Actualizando SIGPRO…" ya está a la vista (máximo 10 s), para que
    // nunca quede la pantalla vacía entre el cierre y la reapertura.
    if (listo) {
      const hasta = Date.now() + 10_000;
      while (Date.now() < hasta && !fs.existsSync(listo)) await new Promise((r) => setTimeout(r, 150));
      if (!fs.existsSync(listo)) logUpdater('WARN', 'El ayudante no avisó a tiempo; la app se cierra igual.');
    }
    app.quit();
  } catch (err) {
    logUpdater('ERROR', `No se pudo instalar sin UAC: ${String(err?.message ?? err)}; se usa electron-updater.`);
    autoUpdater.quitAndInstall(true, relanzar);
  }
}

/**
 * Copia actualizar/ayudante.ps1 a %TEMP% con su configuración: muestra "Actualizando SIGPRO…"
 * mientras la tarea instala y hasta que la versión nueva abre. Devuelve el comando y el archivo
 * con el que avisa que su ventana ya está visible.
 */
function prepararAyudanteConVentana(ayudanteLog) {
  const origen = path.join(process.resourcesPath, 'actualizar', 'ayudante.ps1');
  const dir = path.join(app.getPath('temp'), 'sigpro-actualizacion');
  fs.mkdirSync(dir, { recursive: true });
  const listo = path.join(dir, 'ayudante-listo');
  fs.rmSync(listo, { force: true });
  // Con BOM: Windows PowerShell 5.1 lee como ANSI los .ps1 UTF-8 sin BOM (se dañan las tildes).
  fs.writeFileSync(path.join(dir, 'ayudante.ps1'), '\ufeff' + fs.readFileSync(origen, 'utf8').replace(/^\ufeff/, ''), 'utf8');
  try {
    fs.copyFileSync(path.join(path.dirname(origen), 'logo.png'), path.join(dir, 'logo.png'));
  } catch {
    // Sin logo la ventana igual se muestra.
  }
  fs.writeFileSync(
    path.join(dir, 'ayudante.json'),
    JSON.stringify({
      exe: process.execPath,
      version: updateState.version ?? '',
      tarea: TAREA_ACTUALIZAR,
      resultado: path.join(dirActualizacion(), 'resultado.json'),
      listo,
      log: ayudanteLog,
    }),
    'utf8',
  );
  return {
    comando: `powershell.exe -NoProfile -NonInteractive -Sta -ExecutionPolicy Bypass -WindowStyle Hidden -File "${path.join(dir, 'ayudante.ps1')}"`,
    listo,
  };
}

/** Ayudante sin ventana (al cerrar la app, o si no se pudo preparar el de la ventana). */
function comandoAyudanteSimple(relanzar, ayudanteLog) {
  const script = [
    `$t = '${TAREA_ACTUALIZAR}'`,
    `$exe = '${process.execPath.replace(/'/g, "''")}'`,
    `$res = '${path.join(dirActualizacion(), 'resultado.json').replace(/'/g, "''")}'`,
    `$log = '${ayudanteLog.replace(/'/g, "''")}'`,
    'function Log($m) { "$(Get-Date -Format \'yyyy-MM-dd HH:mm:ss\') $m" | Out-File -FilePath $log -Append -Encoding utf8 }',
    'Start-Sleep -Seconds 2',
    'schtasks.exe /Run /TN $t | Out-Null',
    'Log "Tarea disparada (schtasks $LASTEXITCODE)."',
    ...(relanzar
      ? [
          '$fin = (Get-Date).AddMinutes(10)',
          '$gracia = (Get-Date).AddSeconds(30)',
          // Espera a que la tarea escriba resultado.json; si en 30 s no arrancó (o ya no está corriendo) sigue adelante.
          'do { Start-Sleep -Seconds 2; $estado = [string](Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue).State } while (-not (Test-Path $res) -and ($estado -eq "Running" -or (Get-Date) -lt $gracia) -and (Get-Date) -lt $fin)',
          'Start-Sleep -Seconds 1',
          'Log "Reabriendo la app."',
          'Start-Process -FilePath $exe',
        ]
      : []),
  ].join('; ');
  // Codificado para que cmd no interprete | " ni paréntesis.
  const codificado = Buffer.from(script, 'utf16le').toString('base64');
  return `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${codificado}`;
}

/** Ventana pequeña que muestra el progreso de la actualización al abrir. */
function crearSplash() {
  const splash = new BrowserWindow({
    width: 440,
    height: 230,
    frame: false,
    resizable: false,
    movable: true,
    center: true,
    show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#0b0f14',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
      font-family:Segoe UI,Arial,sans-serif;background:#0b0f14;color:#e5e7eb;user-select:none}
    h1{font-size:18px;margin:0 0 6px;font-weight:600}
    #txt{font-size:13px;color:#9ca3af;margin-bottom:16px;text-align:center;padding:0 20px}
    .bar{width:320px;height:8px;border-radius:4px;background:#1f2937;overflow:hidden}
    #fill{height:100%;width:0;background:#10b981;transition:width .3s}
    #ver{position:fixed;bottom:10px;font-size:11px;color:#6b7280}
  </style></head><body>
    <h1>SIGPRO</h1><div id="txt">Buscando actualizaciones…</div>
    <div class="bar"><div id="fill"></div></div><div id="ver">Versión ${app.getVersion()}</div>
  </body></html>`;
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  splash.once('ready-to-show', () => splash.show());
  return splash;
}

function actualizarSplash(splash, texto, percent) {
  if (!splash || splash.isDestroyed()) return;
  const js = `document.getElementById('txt').textContent=${JSON.stringify(texto)};` +
    (percent != null ? `document.getElementById('fill').style.width='${Math.round(percent)}%';` : '');
  splash.webContents.executeJavaScript(js).catch(() => {});
}

function configurarUpdater() {
  autoUpdater.autoDownload = true;
  // Al cerrar la app con una actualización descargada, electron-updater lanzaría el instalador
  // (con UAC). Se desactiva: la instala la tarea SYSTEM (ver instalarActualizacion) sin relanzar.
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = { info: (m) => logUpdater('INFO', m), warn: (m) => logUpdater('WARN', m), error: (m) => logUpdater('ERROR', m), debug: () => {} };
  app.on('before-quit', (e) => {
    if (instalando || updateState.status !== 'downloaded') return;
    e.preventDefault();
    void instalarActualizacion(false);
  });

  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', error: null }));
  autoUpdater.on('update-not-available', () => setUpdateState({ status: 'up-to-date' }));
  autoUpdater.on('update-available', (info) =>
    setUpdateState({ status: 'downloading', version: info.version, percent: 0 }),
  );
  autoUpdater.on('download-progress', (p) => setUpdateState({ status: 'downloading', percent: p.percent }));
  autoUpdater.on('update-downloaded', (info) => {
    archivoDescargado = info.downloadedFile ?? null;
    setUpdateState({ status: 'downloaded', version: info.version, percent: 100 });
  });
  autoUpdater.on('error', (err) => {
    logUpdater('ERROR', String(err?.stack ?? err));
    setUpdateState({ status: 'error', error: String(err?.message ?? err) });
  });
}

/**
 * Búsqueda al abrir: si hay versión nueva la descarga mostrando el progreso
 * y la instala (la app se reinicia sola). Devuelve true si se está
 * instalando; false para seguir abriendo la app normalmente.
 */
function actualizarAlAbrir(splash) {
  return new Promise((resolve) => {
    let terminado = false;
    const fin = (instalando) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(tBusqueda);
      clearTimeout(tDescarga);
      autoUpdater.off('update-available', alDisponible);
      autoUpdater.off('update-not-available', alNoDisponible);
      autoUpdater.off('download-progress', alProgreso);
      autoUpdater.off('update-downloaded', alDescargada);
      autoUpdater.off('error', alError);
      resolve(instalando);
    };
    let tDescarga = null;
    const tBusqueda = setTimeout(() => fin(false), BUSQUEDA_INICIAL_MS);
    const alDisponible = (info) => {
      clearTimeout(tBusqueda);
      actualizarSplash(splash, `Descargando la versión ${info.version}…`, 0);
      tDescarga = setTimeout(() => fin(false), DESCARGA_INICIAL_MAX_MS);
    };
    const alNoDisponible = () => fin(false);
    const alProgreso = (p) =>
      actualizarSplash(splash, `Descargando actualización… ${Math.round(p.percent)}%`, p.percent);
    const alDescargada = (info) => {
      // Anti-ciclo: si ya se intentó instalar esta versión hace poco y la app sigue en la anterior,
      // la instalación falló; se abre la versión actual en vez de cerrarse otra vez.
      if (intentoReciente(info.version)) {
        logUpdater('WARN', `La versión ${info.version} ya se intentó instalar hace poco y la app sigue en ${app.getVersion()}: se abre sin reinstalar.`);
        fin(false);
        return;
      }
      registrarIntento(info.version);
      actualizarSplash(splash, `Instalando la versión ${info.version}…`, 100);
      // El listener global ya guardó `archivoDescargado`; aquí solo se arranca la instalación.
      setTimeout(() => void instalarActualizacion(), 800);
      fin(true);
    };
    const alError = () => fin(false);
    autoUpdater.on('update-available', alDisponible);
    autoUpdater.on('update-not-available', alNoDisponible);
    autoUpdater.on('download-progress', alProgreso);
    autoUpdater.on('update-downloaded', alDescargada);
    autoUpdater.on('error', alError);
    autoUpdater.checkForUpdates().catch(() => fin(false));
  });
}

/**
 * Deja en la caché de electron-updater (%LOCALAPPDATA%\<updaterCacheDirName>) el instalador de la
 * versión que está corriendo, para que la próxima actualización baje solo los bloques que cambian
 * (descarga diferencial, ~2 MB) en vez del instalador completo (~135 MB).
 * Normalmente lo copia el propio instalador NSIS, pero como lo corre la tarea SYSTEM lo deja en el
 * perfil de SYSTEM: la caché del usuario se quedaba con un installer.exe viejo, el diferencial
 * fallaba por suma SHA-512 y se bajaba todo cada vez. Se toma de pending\ (lo que se descargó e
 * instaló) junto con su blockmap.
 */
async function sincronizarCacheInstalador() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return;
  try {
    let nombreCache = '@sigpro-operativodesktop-updater';
    try {
      const yml = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8');
      nombreCache = yml.match(/^updaterCacheDirName:\s*['"]?([^'"\r\n]+)/m)?.[1]?.trim() || nombreCache;
    } catch {
      // Sin app-update.yml se usa el nombre conocido.
    }
    const dir = path.join(process.env.LOCALAPPDATA, nombreCache);
    const version = app.getVersion();
    const marca = path.join(dir, 'installer-version.txt');
    if (fs.existsSync(marca) && fs.readFileSync(marca, 'utf8').trim() === version) return;
    const instalado = path.join(dir, 'pending', `SIGPRO-Operativo-Setup-${version}.exe`);
    if (!fs.existsSync(instalado)) return;
    await fs.promises.copyFile(instalado, path.join(dir, 'installer.exe'));
    const blockmap = path.join(dir, 'pending', 'current.blockmap');
    if (fs.existsSync(blockmap)) await fs.promises.copyFile(blockmap, path.join(dir, 'current.blockmap'));
    fs.writeFileSync(marca, version);
    logUpdater('INFO', `Caché del actualizador al día con la versión ${version} (descarga diferencial).`);
  } catch (err) {
    logUpdater('WARN', `No se pudo actualizar la caché del instalador: ${String(err?.message ?? err)}`);
  }
}

async function arrancar() {
  createWindow();
}

// Una sola instancia: si se abre otra vez, se enfoca la ventana existente.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // Pantalla en vivo para supervisión: cuando el frontend pide getDisplayMedia se entrega la
    // pantalla principal directamente, sin diálogo de selección (la estación no tiene quién lo atienda).
    session.defaultSession.setDisplayMediaRequestHandler(
      (_request, callback) => {
        desktopCapturer
          .getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
          .then((sources) => {
            const principal = sources.find((s) => s.display_id === String(screen.getPrimaryDisplay().id)) ?? sources[0];
            if (principal) callback({ video: principal, audio: false });
            else callback({});
          })
          .catch(() => callback({}));
      },
      { useSystemPicker: false },
    );
    void arrancar();
    // Deja listo el proceso de impresión para que la primera etiqueta no espere a PowerShell.
    setTimeout(() => void iniciarWorkerImpresion(), 3000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

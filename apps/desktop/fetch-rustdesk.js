// Descarga el instalador de RustDesk (x64) que viaja dentro del paquete de escritorio, para que
// el instalador de SIGPRO lo instale en cada estación sin depender de que la estación llegue a
// GitHub. Se guarda en apps/desktop/rustdesk/rustdesk-setup.exe (ignorado por git) junto con
// version.txt; si ya está la última versión no descarga nada. Con SIGPRO_SIN_RUSTDESK=1 se omite.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, 'rustdesk');
const exe = path.join(dir, 'rustdesk-setup.exe');
const versionFile = path.join(dir, 'version.txt');

async function main() {
  if (process.env.SIGPRO_SIN_RUSTDESK === '1') {
    console.log('RustDesk omitido (SIGPRO_SIN_RUSTDESK=1).');
    return;
  }
  const actual = fs.existsSync(exe) && fs.existsSync(versionFile) ? fs.readFileSync(versionFile, 'utf8').trim() : null;
  let release;
  try {
    const res = await fetch('https://api.github.com/repos/rustdesk/rustdesk/releases/latest', {
      headers: { 'User-Agent': 'sigpro-operativo', Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
    release = await res.json();
  } catch (err) {
    if (actual) {
      console.warn(`No se pudo consultar GitHub (${err.message}); se usa RustDesk ${actual} ya descargado.`);
      return;
    }
    throw new Error(`No se pudo descargar RustDesk y no hay copia previa: ${err.message}`);
  }
  const version = String(release.tag_name ?? '').replace(/^v/, '');
  const asset = (release.assets ?? []).find((a) => /^rustdesk-[\d.]+-x86_64\.exe$/.test(a.name));
  if (!asset) throw new Error('No se encontró rustdesk-<version>-x86_64.exe en la última versión.');
  if (actual === version) {
    console.log(`RustDesk ${version} ya está descargado.`);
    return;
  }
  console.log(`Descargando RustDesk ${version} (${Math.round(asset.size / 1048576)} MB)...`);
  const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'sigpro-operativo' } });
  if (!res.ok) throw new Error(`Descarga falló: ${res.status}`);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${exe}.part`;
  fs.writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  fs.renameSync(tmp, exe);
  fs.writeFileSync(versionFile, `${version}\n`);
  console.log(`RustDesk ${version} guardado en ${exe}`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

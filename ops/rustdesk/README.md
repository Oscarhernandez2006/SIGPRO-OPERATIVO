# Soporte remoto a las estaciones con RustDesk

RustDesk (código abierto) permite controlar las estaciones de la planta desde cualquier sitio:
pantalla en vivo, mouse y teclado, transferencia de archivos, portapapeles compartido, chat y
acceso **desatendido** (entras con una contraseña fija sin que el operario tenga que aceptar).

Todo el tráfico pasa por **nuestro propio servidor** en la VM de la nube
(`ServidorSoftwarePlanta`, `20.121.178.90`), no por los servidores públicos de RustDesk, y las
conexiones van cifradas con la clave de ese servidor: un cliente que no tenga la clave es rechazado.

```
Tu PC (RustDesk) ──┐                         ┌── Estación 1 (servicio RustDesk)
                   ├─ 20.121.178.90 (hbbs/hbbr) ┤── Estación 2
Celular (RustDesk) ┘   ID server + relay       └── Estación N
```

Si tu PC y la estación están en la misma red, RustDesk conecta directo (el servidor solo presenta);
si no, pasa por el relay del servidor.

## 1. Servidor (una sola vez, en la VM de la nube)

### Abrir puertos

En el **NSG de Azure** de la VM (reglas de entrada) y en el firewall del SO si está activo (`ufw`):

| Puerto | Protocolo | Servicio | Para qué |
| --- | --- | --- | --- |
| 21115 | TCP | hbbs | prueba de tipo de NAT |
| 21116 | **TCP y UDP** | hbbs | registro de IDs, latidos y conexión |
| 21117 | TCP | hbbr | relay (cuando no hay conexión directa) |

No abrir 21118/21119 (cliente web; no se usa).

```bash
# Solo si ufw está activo
sudo ufw allow 21115/tcp && sudo ufw allow 21116/tcp && sudo ufw allow 21116/udp && sudo ufw allow 21117/tcp
```

### Levantar hbbs + hbbr

```bash
ssh adminsvr@20.121.178.90
mkdir -p ~/rustdesk && cd ~/rustdesk
# copiar aquí ops/rustdesk/docker-compose.yml (scp o pegar con cat > docker-compose.yml)
docker compose up -d
docker compose logs -f --tail 50      # hbbs debe decir "Key: ..." y escuchar en 21116; Ctrl+C para salir
```

### Obtener la clave pública

La genera `hbbs` la primera vez que arranca. **Esa clave es la que va en todos los clientes**:

```bash
cat ~/rustdesk/data/id_ed25519.pub
```

Guarda `~/rustdesk/data/` (las dos llaves `id_ed25519*`): si se pierden, hay que reconfigurar
todas las estaciones con la clave nueva. Un respaldo:
`tar czf ~/rustdesk-keys-$(date +%F).tgz -C ~/rustdesk data`.

### Mantenimiento

```bash
cd ~/rustdesk
docker compose ps                     # estado
docker compose pull && docker compose up -d   # actualizar
docker compose logs --tail 100 hbbs   # ver quién se registra / errores
```

## 2. Estaciones (Windows): automático con el instalador de SIGPRO

No hay que hacer nada estación por estación. El instalador de SIGPRO Operativo (y cada
actualización automática) corre elevado y, mediante `apps/desktop/build/installer.nsh`, lanza en
segundo plano `apps/desktop/rustdesk/instalar.ps1` (la app abre sin esperar a que termine):

1. Instala RustDesk en silencio **solo si no está instalado** (el `.exe` viaja dentro del paquete;
   `fetch-rustdesk.js` lo descarga al compilar) y deja el servicio `RustDesk` arrancando con
   Windows. Si la estación ya tiene RustDesk (cualquier versión) no se toca.
2. Registra la tarea programada **"SIGPRO Operativo - RustDesk"** (corre como SYSTEM, cualquier
   usuario puede dispararla) que ejecuta `rustdesk/aplicar.ps1`; si ya existe, la deja.

Luego, cada vez que alguien entra a SIGPRO en la estación, la app pide al API
`GET /estaciones/rustdesk` (con sesión), y si la estación no tiene aplicada esa configuración
deja `%ProgramData%\SIGPRO Operativo\rustdesk\pendiente.json` y dispara la tarea, que aplica
servidor, clave y contraseña con `rustdesk --option` / `--password` y borra el archivo. Vuelve a
revisarlo cada 30 min.

**Lo único que hay que configurar** está en el `.env` del API (ver `.env.example`):

```
RUSTDESK_SERVIDOR=20.121.178.90
RUSTDESK_CLAVE=<contenido de id_ed25519.pub>
RUSTDESK_PASSWORD=<contraseña de soporte, 4-64 caracteres, sin espacios ni comillas>
```

Reiniciar el API y listo. **Rotar la contraseña** = cambiar `RUSTDESK_PASSWORD` y reiniciar el API:
todas las estaciones la actualizan al siguiente ingreso o media hora.

Para saber si una estación quedó bien, mira en ella `%ProgramData%\SIGPRO Operativo\rustdesk\`:
`instalacion.log` (instalador), `aplicar.log` y `aplicado.json` (`"ok":true` y el hash de la
configuración vigente). El ID aparece arriba a la derecha en la app, en *Parámetros estación* y en
*Estaciones de la planta*.

Nota de seguridad: la tarea solo acepta servidor/clave/contraseña con formato válido y ejecuta un
script que vive en *Archivos de programa* (solo administradores lo cambian). Un usuario local
podría, con conocimiento, usar la tarea para poner otra contraseña RustDesk en *su* estación; es el
mismo modelo de los agentes RMM y se consideró aceptable para las estaciones de planta.

### Respaldo manual: `instalar-estacion.ps1`

Si una estación no tiene SIGPRO instalado o algo falla, el script de esta carpeta hace lo mismo
a mano. Correr como administrador (se auto-eleva):

```powershell
Set-ExecutionPolicy -Scope Process Bypass -Force
.\instalar-estacion.ps1 -Clave "<contenido de id_ed25519.pub>" -Password "<contraseña de soporte>"
```

- `-Servidor` por defecto es `20.121.178.90`; cámbialo si el servidor se mueve o se le pone dominio.
- Si la estación no llega a GitHub, descarga `rustdesk-x.y.z-x86_64.exe` de
  <https://github.com/rustdesk/rustdesk/releases/latest> en otro PC y pásalo con `-Instalador`.
- Volver a correr el script es seguro: actualiza RustDesk si hay versión nueva y reaplica la
  configuración y la contraseña.

## 3. Conectarse desde tu PC o celular

1. Instala RustDesk (Windows/macOS/Linux/Android/iOS: <https://rustdesk.com/download>).
2. Menú `⋮` junto a tu ID → **Red** → desbloquear → **Servidor ID**: `20.121.178.90`, **Clave**: la
   de `id_ed25519.pub`. Relay y API en blanco. Aplicar.
3. Escribe el ID de la estación → Conectar → contraseña permanente. Ya tienes mouse, teclado,
   portapapeles; en la barra superior está **Transferir archivos** y el **Chat**.

Consejos:

- Agrega las estaciones a la libreta de direcciones del cliente (por ejemplo con el nombre del PC
  `BOV-DESPOSTE3`) para no buscar el ID cada vez.
- Las estaciones táctiles sin teclado funcionan igual; el teclado en pantalla de SIGPRO no
  interfiere.
- Si una estación aparece "Sin conexión" en tu cliente pero la app SIGPRO muestra latidos, revisa en
  la estación que el servicio `RustDesk` esté iniciado (`services.msc`) y que el icono de la bandeja
  diga **Listo** con el servidor correcto.

## 4. Seguridad

- La contraseña permanente da control total del equipo: trátala como la de administrador y cámbiala
  si alguien que la conocía deja de dar soporte (`RUSTDESK_PASSWORD` en el `.env` del API y
  reiniciar; las estaciones la actualizan solas).
- `hbbs -k _` hace que el servidor rechace a cualquier cliente sin la clave; no compartas
  `id_ed25519.pub` fuera del equipo de soporte.
- El cliente guarda en la estación un registro de cada sesión entrante (icono de bandeja →
  *Configuración → Seguridad*), útil si hay que revisar quién entró.

# Actualizaciones sin contraseña de Windows

SIGPRO Operativo se instala por máquina (*Archivos de programa*), así que al instalar una versión
nueva Windows pide la contraseña de administrador (UAC). Para que las estaciones se actualicen
solas sin ese aviso, el instalador deja una tarea programada que corre como SYSTEM y es la que
instala las versiones siguientes.

## Cómo funciona

1. **Instalación (elevada).** `build/installer.nsh` lanza `instalar-tarea.ps1`, que registra la tarea
   **"SIGPRO Operativo - Actualizar"** (SYSTEM, bajo demanda; los *Usuarios* pueden dispararla) y crea
   `%ProgramData%\SIGPRO Operativo\actualizacion\pendiente\` con permiso de escritura para Usuarios.
2. **La app descarga la versión nueva** (electron-updater, GitHub Releases) como siempre.
3. **Al instalar** (`instalarActualizacion` en `main.js`: botón *Instalar*, al abrir la app con una
   versión nueva, o al cerrar la app con una descargada) la app copia el `.exe` a `pendiente\`,
   lanza un PowerShell del usuario (con `cmd /c start`: lanzado como proceso *detached*
   PowerShell muere al arrancar) que dispara la tarea, y se cierra.
   - Cuando la app se vuelve a abrir sola (botón *Instalar* o al abrir), el ayudante es
     `ayudante.ps1` (copiado a `%TEMP%\sigpro-actualizacion` con su `ayudante.json`): muestra la
     ventana **"Actualizando SIGPRO…"** y la app solo se cierra cuando esa ventana ya está a la vista.
     La ventana sigue ahí mientras se instala y se cierra cuando la versión nueva abre la suya, así
     el operario nunca queda con la pantalla vacía sin saber si está cargando.
   - Al cerrar la app con una versión descargada se instala sin ventana y sin reabrir.
4. **La tarea** (`actualizar.ps1`) comprueba que el SHA-512 del instalador sea exactamente el que
   publica GitHub en `latest.yml` (si no, lo borra y no instala), lo ejecuta con `/S` y escribe
   `resultado.json`.
5. El ayudante ve `resultado.json` (o que la tarea terminó) y vuelve a abrir la app.

Si la tarea no existe (estación con una versión anterior a esta) o algo falla, se usa el camino
normal de electron-updater, que pide la contraseña una vez; a partir de esa versión ya no la pide.

**Respaldos para que una estación no quede sin abrir:**

- La tarea también corre **al encender el equipo y al iniciar sesión**: si quedó un instalador en
  `pendiente\` lo instala; si no hay nada, no hace nada.
- **Anti-ciclo:** si al abrir la app ya intentó instalar esa misma versión hace menos de 30 minutos
  y sigue en la anterior, abre la versión actual en vez de volver a cerrarse
  (`%APPDATA%\SIGPRO Operativo\actualizacion-intento.json`).
- Estaciones con la 1.1.25 o anterior (ayudante sin el arreglo): basta disparar la tarea una vez a
  mano, sin contraseña, con `schtasks /Run /TN "SIGPRO Operativo - Actualizar"` después de que la
  app haya descargado la versión nueva.

## Revisar una estación

`%ProgramData%\SIGPRO Operativo\actualizacion\`:

- `actualizar.log`: registro de la tarea y de su registro.
- `resultado.json`: `{"ok":true,"version":"x.y.z",...}` de la última instalación.
- `pendiente\`: debe quedar vacía; si hay un `.exe` ahí, la tarea no corrió.

**Descarga diferencial.** electron-updater baja solo los bloques que cambian (~2 MB) usando como
base `%LOCALAPPDATA%\@sigpro-operativodesktop-updater\installer.exe` (el instalador de la versión
actual) y su `current.blockmap`. El instalador NSIS deja esa copia en el perfil de quien lo corre,
y aquí lo corre SYSTEM, así que la app la repone al abrir (`sincronizarCacheInstalador` en
`main.js`, marca `installer-version.txt`). Si en `updater.log` aparece *"Cannot download
differentially, fallback to full download"*, esa copia no corresponde a la versión instalada.

Registro de la app: `%APPDATA%\SIGPRO Operativo\updater.log`.

```powershell
Get-ScheduledTask -TaskName 'SIGPRO Operativo - Actualizar' | Select-Object State, LastRunTime
```

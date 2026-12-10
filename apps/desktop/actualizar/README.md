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
   dispara la tarea, deja un PowerShell oculto del usuario esperando y se cierra.
4. **La tarea** (`actualizar.ps1`) comprueba que el SHA-512 del instalador sea exactamente el que
   publica GitHub en `latest.yml` (si no, lo borra y no instala), lo ejecuta con `/S` y escribe
   `resultado.json`.
5. El PowerShell del usuario ve `resultado.json` (o que la tarea terminó) y vuelve a abrir la app.

Si la tarea no existe (estación con una versión anterior a esta) o algo falla, se usa el camino
normal de electron-updater, que pide la contraseña una vez; a partir de esa versión ya no la pide.

## Revisar una estación

`%ProgramData%\SIGPRO Operativo\actualizacion\`:

- `actualizar.log`: registro de la tarea y de su registro.
- `resultado.json`: `{"ok":true,"version":"x.y.z",...}` de la última instalación.
- `pendiente\`: debe quedar vacía; si hay un `.exe` ahí, la tarea no corrió.

Registro de la app: `%APPDATA%\SIGPRO Operativo\updater.log`.

```powershell
Get-ScheduledTask -TaskName 'SIGPRO Operativo - Actualizar' | Select-Object State, LastRunTime
```

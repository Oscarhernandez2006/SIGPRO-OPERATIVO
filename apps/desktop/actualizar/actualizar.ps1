<#
  Instala una actualización de SIGPRO Operativo sin pedir la contraseña de Windows.

  La corre la tarea programada "SIGPRO Operativo - Actualizar" como SYSTEM (la registra el
  instalador, ver instalar-tarea.ps1). La app, al terminar de descargar una versión nueva, copia el
  instalador a %ProgramData%\SIGPRO Operativo\actualizacion\pendiente\ y dispara la tarea; luego se
  cierra y un ayudante del lado del usuario vuelve a abrir la app cuando esto termina.

  Seguridad: como cualquier usuario puede dejar un .exe en esa carpeta y disparar la tarea, antes
  de ejecutarlo se comprueba que su SHA-512 sea exactamente el que publica GitHub en latest.yml de
  las releases de SIGPRO (la misma fuente de la que la app descarga). Si no coincide, no se instala.

  Registro: %ProgramData%\SIGPRO Operativo\actualizacion\actualizar.log
  Resultado: %ProgramData%\SIGPRO Operativo\actualizacion\resultado.json
#>
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:ProgramData 'SIGPRO Operativo\actualizacion'
$pendiente = Join-Path $base 'pendiente'
$log = Join-Path $base 'actualizar.log'
$resultado = Join-Path $base 'resultado.json'
$latestUrl = 'https://github.com/Oscarhernandez2006/PLANTA/releases/latest/download/latest.yml'

New-Item -ItemType Directory -Force -Path $pendiente | Out-Null
function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Out-File -FilePath $log -Append -Encoding utf8 }
function Terminar([bool]$ok, [string]$mensaje, [string]$version = '') {
  Log "$(if ($ok) { 'OK' } else { 'ERROR' }): $mensaje"
  @{ ok = $ok; mensaje = $mensaje; version = $version; at = (Get-Date).ToString('o') } | ConvertTo-Json -Compress | Out-File -FilePath $resultado -Encoding utf8
  exit $(if ($ok) { 0 } else { 1 })
}

Remove-Item $resultado -Force -ErrorAction SilentlyContinue
$exe = Get-ChildItem $pendiente -Filter 'SIGPRO-Operativo-Setup-*.exe' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
# Disparo de respaldo (al encender / al iniciar sesión) sin nada que instalar: no hace nada.
if (-not $exe) { exit 0 }
Log '== actualizar.ps1 =='

# --- Verificación contra GitHub -------------------------------------------------------------------
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try {
  $yml = (Invoke-WebRequest -Uri $latestUrl -UseBasicParsing -TimeoutSec 60).Content
  # Con content-type binario Windows PowerShell devuelve bytes, no texto.
  if ($yml -is [byte[]]) { $yml = [Text.Encoding]::UTF8.GetString($yml) }
} catch {
  Terminar $false "No se pudo leer latest.yml de GitHub: $($_.Exception.Message)"
}
# latest.yml: "version: 1.1.20" y, por archivo, "  - url: SIGPRO-Operativo-Setup-1.1.20.exe" / "    sha512: <base64>".
$version = ([regex]::Match($yml, '(?m)^version:\s*(\S+)')).Groups[1].Value
$shaEsperado = $null
$bloque = [regex]::Match($yml, "(?s)url:\s*$([regex]::Escape($exe.Name))\s*\r?\n\s*sha512:\s*(\S+)")
if ($bloque.Success) { $shaEsperado = $bloque.Groups[1].Value }
if (-not $shaEsperado) {
  Remove-Item $exe.FullName -Force -ErrorAction SilentlyContinue
  Terminar $false "El instalador $($exe.Name) no es la última versión publicada ($version); se descartó."
}
$hash = [Security.Cryptography.SHA512]::Create()
$stream = [IO.File]::OpenRead($exe.FullName)
try { $shaReal = [Convert]::ToBase64String($hash.ComputeHash($stream)) } finally { $stream.Dispose() }
if ($shaReal -ne $shaEsperado) {
  Remove-Item $exe.FullName -Force -ErrorAction SilentlyContinue
  Terminar $false "El instalador $($exe.Name) no coincide con el publicado (SHA-512 distinto); se descartó."
}
Log "Instalador verificado: $($exe.Name) ($version)"

# --- Instalación silenciosa (NSIS). Sin --force-run: la app la reabre el usuario, no SYSTEM. ----
Get-Process -Name 'SIGPRO Operativo' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
# Sin -Wait: en Windows PowerShell -Wait también espera a los procesos que deja el instalador
# (registro de la tarea en segundo plano) y la app tardaba ~8 s más en volver a abrir.
$p = Start-Process -FilePath $exe.FullName -ArgumentList '/S' -PassThru
# Tomar el handle de una vez: sin eso Windows PowerShell puede dejar ExitCode vacío.
$null = $p.Handle
$p.WaitForExit()
if ($p.ExitCode -ne 0) { Terminar $false "El instalador terminó con código $($p.ExitCode)." $version }
Remove-Item $exe.FullName -Force -ErrorAction SilentlyContinue
Terminar $true "Versión $version instalada." $version

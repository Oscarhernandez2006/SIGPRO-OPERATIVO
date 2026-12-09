<#
.SYNOPSIS
  Instala y configura RustDesk en una estación de SIGPRO Operativo para soporte remoto.

.DESCRIPTION
  Ejecutar como administrador en cada estación (se auto-eleva si hace falta). Hace todo en un paso:
    1. Descarga el último RustDesk x64 de GitHub (o usa -Instalador si ya lo tienes descargado).
    2. Lo instala en silencio y deja el servicio "RustDesk" arrancando con Windows.
    3. Lo apunta al servidor propio (ID server + relay) con la clave pública del servidor.
    4. Fija la contraseña permanente (acceso desatendido: no hace falta que nadie acepte en la estación).
    5. Muestra el ID de RustDesk de la estación (también aparece en SIGPRO → Parámetros estación).

.PARAMETER Servidor
  IP o dominio del servidor RustDesk propio (hbbs/hbbr). Por defecto la VM de la nube.
.PARAMETER Clave
  Clave pública del servidor: contenido de ops/rustdesk/data/id_ed25519.pub (termina en "=").
.PARAMETER Password
  Contraseña permanente para entrar a la estación. Usa la misma en todas y guárdala bien.
.PARAMETER Instalador
  Ruta a un rustdesk-x.y.z-x86_64.exe ya descargado (útil si la estación no llega a GitHub).

.EXAMPLE
  .\instalar-estacion.ps1 -Clave "AbC...xyz=" -Password "ClaveSoporte2026"
.EXAMPLE
  .\instalar-estacion.ps1 -Servidor 20.121.178.90 -Clave "AbC...xyz=" -Password "ClaveSoporte2026" -Instalador D:\rustdesk-1.4.1-x86_64.exe
#>
[CmdletBinding()]
param(
  [string]$Servidor = '20.121.178.90',
  [Parameter(Mandatory = $true)][string]$Clave,
  [Parameter(Mandatory = $true)][string]$Password,
  [string]$Instalador = ''
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# --- Elevación -------------------------------------------------------------------------------
$esAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $esAdmin) {
  Write-Host 'Se necesita administrador: pidiendo elevación...' -ForegroundColor Yellow
  $argumentos = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"",
    '-Servidor', "`"$Servidor`"", '-Clave', "`"$Clave`"", '-Password', "`"$Password`"")
  if ($Instalador) { $argumentos += @('-Instalador', "`"$Instalador`"") }
  Start-Process PowerShell -Verb RunAs -ArgumentList ($argumentos -join ' ')
  exit
}

$Servidor = $Servidor.Trim()
$Clave = $Clave.Trim()
$dirRustDesk = Join-Path $env:ProgramFiles 'RustDesk'
$exe = Join-Path $dirRustDesk 'rustdesk.exe'
$servicio = 'RustDesk'

function Paso($texto) { Write-Host "`n==> $texto" -ForegroundColor Cyan }

function VersionInstalada {
  $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\RustDesk' -ErrorAction SilentlyContinue
  if ($reg -and $reg.Version) { return [string]$reg.Version }
  if (Test-Path $exe) { return (Get-Item $exe).VersionInfo.ProductVersion }
  return $null
}

function UltimaVersionGitHub {
  $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/rustdesk/rustdesk/releases/latest' -Headers @{ 'User-Agent' = 'sigpro-operativo' } -UseBasicParsing
  $asset = $rel.assets | Where-Object { $_.name -match '^rustdesk-[\d.]+-x86_64\.exe$' } | Select-Object -First 1
  if (-not $asset) { throw 'No se encontró el instalador x86_64.exe en la última versión de GitHub.' }
  return [pscustomobject]@{ Version = $rel.tag_name.TrimStart('v'); Url = $asset.browser_download_url; Nombre = $asset.name }
}

function EsperarServicio([int]$segundos = 60) {
  $fin = (Get-Date).AddSeconds($segundos)
  do {
    $svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
    if ($svc) { return $svc }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $fin)
  return $null
}

# --- 1. Instalador ---------------------------------------------------------------------------
Paso 'Revisando versión instalada'
$actual = VersionInstalada
if ($actual) { Write-Host "RustDesk instalado: $actual" } else { Write-Host 'RustDesk no está instalado.' }

$instalar = $true
if ($Instalador) {
  if (-not (Test-Path $Instalador)) { throw "No existe el instalador: $Instalador" }
  $rutaInstalador = (Resolve-Path $Instalador).Path
  Write-Host "Usando instalador local: $rutaInstalador"
} else {
  Paso 'Consultando última versión en GitHub'
  try {
    $ultima = UltimaVersionGitHub
    Write-Host "Última versión: $($ultima.Version)"
    if ($actual -and $actual -eq $ultima.Version) {
      Write-Host 'Ya está la última versión: solo se aplicará la configuración.' -ForegroundColor Green
      $instalar = $false
    } else {
      $tmp = Join-Path $env:TEMP 'sigpro-rustdesk'
      New-Item -ItemType Directory -Force -Path $tmp | Out-Null
      $rutaInstalador = Join-Path $tmp $ultima.Nombre
      Paso "Descargando $($ultima.Nombre)"
      Invoke-WebRequest -Uri $ultima.Url -OutFile $rutaInstalador -UseBasicParsing
    }
  } catch {
    if (-not $actual) { throw "No se pudo descargar RustDesk ($($_.Exception.Message)). Descárgalo en otro PC y pásalo con -Instalador." }
    Write-Host "No se pudo consultar GitHub ($($_.Exception.Message)); se deja la versión $actual." -ForegroundColor Yellow
    $instalar = $false
  }
}

if ($instalar) {
  Paso 'Instalando en silencio (puede tardar un minuto)'
  Get-Process -Name 'rustdesk' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  # Sin -Wait: el setup con --silent-install no termina (queda como la app de bandeja).
  $procSetup = Start-Process -FilePath $rutaInstalador -ArgumentList '--silent-install' -PassThru
  $fin = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $fin -and -not ((Test-Path $exe) -and (Get-Service -Name $servicio -ErrorAction SilentlyContinue))) { Start-Sleep -Seconds 2 }
  Start-Sleep -Seconds 3
  if ($procSetup -and -not $procSetup.HasExited) { Stop-Process -Id $procSetup.Id -Force -ErrorAction SilentlyContinue }
  if (-not (Test-Path $exe)) { throw "La instalación no dejó $exe. Revisa el antivirus o instala a mano el .exe." }
  Write-Host "Instalado: $(VersionInstalada)" -ForegroundColor Green
}

# --- 2. Servicio -----------------------------------------------------------------------------
Paso 'Asegurando el servicio RustDesk'
$svc = EsperarServicio 30
if (-not $svc) {
  Start-Process -FilePath $exe -ArgumentList '--install-service' -Wait
  $svc = EsperarServicio 60
  if (-not $svc) { throw 'No se pudo crear el servicio RustDesk.' }
}
Set-Service -Name $servicio -StartupType Automatic

# --- 3. Configuración del servidor -----------------------------------------------------------
Paso "Apuntando al servidor $Servidor"
$toml = @"
rendezvous_server = '$($Servidor):21116'
nat_type = 1
serial = 0

[options]
custom-rendezvous-server = '$Servidor'
relay-server = '$Servidor'
api-server = ''
key = '$Clave'
verification-method = 'use-permanent-password'
approve-mode = 'password'
"@

# El servicio corre como LocalService y guarda su configuración en su propio perfil; la interfaz
# del usuario tiene otra copia. Se escriben las dos (y la de cada usuario del equipo) con el
# servicio detenido para que arranque ya apuntando a nuestro servidor.
Stop-Service -Name $servicio -Force -ErrorAction SilentlyContinue
Get-Process -Name 'rustdesk' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

$destinos = @("$env:SystemRoot\ServiceProfiles\LocalService\AppData\Roaming\RustDesk\config")
$destinos += Get-ChildItem "$env:SystemDrive\Users" -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -notin @('Public', 'Default', 'Default User', 'All Users') -and (Test-Path (Join-Path $_.FullName 'AppData\Roaming')) } |
  ForEach-Object { Join-Path $_.FullName 'AppData\Roaming\RustDesk\config' }
foreach ($dir in ($destinos | Select-Object -Unique)) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  # Sin BOM: RustDesk no lo acepta.
  [IO.File]::WriteAllText((Join-Path $dir 'RustDesk2.toml'), $toml, (New-Object Text.UTF8Encoding $false))
  Write-Host "  config -> $dir"
}

Start-Service -Name $servicio
$fin = (Get-Date).AddSeconds(30)
while ((Get-Service -Name $servicio).Status -ne 'Running' -and (Get-Date) -lt $fin) { Start-Sleep -Seconds 2 }
Start-Sleep -Seconds 5

# Lo mismo por la vía oficial (`rustdesk --option clave valor`, requiere servicio instalado y
# administrador): el servicio lo aplica en caliente y lo deja persistido.
$opciones = @(
  @('custom-rendezvous-server', $Servidor), @('relay-server', $Servidor), @('key', $Clave),
  @('verification-method', 'use-permanent-password'), @('approve-mode', 'password')
)
foreach ($op in $opciones) {
  $r = (& $exe --option $op[0] $op[1] 2>$null | Out-String).Trim()
  if ($r) { Write-Host "  --option $($op[0]): $r" -ForegroundColor Yellow }
}

# --- 4. Contraseña permanente ----------------------------------------------------------------
Paso 'Fijando contraseña permanente'
$r = (& $exe --password $Password 2>$null | Out-String).Trim()
if ($r -and $r -ne 'Done!') { Write-Host "  $r" -ForegroundColor Yellow }
Start-Sleep -Seconds 2

# --- 5. ID -----------------------------------------------------------------------------------
Paso 'Leyendo el ID de la estación'
$id = ''
for ($i = 0; $i -lt 5 -and -not $id; $i++) {
  $id = ((& $exe --get-id 2>$null | Out-String) -replace '\s', '')
  if (-not $id) { Start-Sleep -Seconds 3 }
}
if (-not $id) {
  $cfg = "$env:SystemRoot\ServiceProfiles\LocalService\AppData\Roaming\RustDesk\config\RustDesk.toml"
  if (Test-Path $cfg) { $m = [regex]::Match((Get-Content $cfg -Raw), "(?m)^id\s*=\s*'([^']+)'"); if ($m.Success) { $id = $m.Groups[1].Value } }
}

Write-Host ''
Write-Host '===============================================================' -ForegroundColor Green
Write-Host " Equipo:      $env:COMPUTERNAME"
Write-Host " Servidor:    $Servidor"
Write-Host " RustDesk ID: $(if ($id) { $id } else { '(abre RustDesk para verlo; el servicio acaba de arrancar)' })"
Write-Host " Contraseña:  la que pasaste en -Password"
Write-Host '===============================================================' -ForegroundColor Green
Write-Host 'Para conectarte: en tu RustDesk (con el mismo servidor y clave) escribe el ID y la contraseña permanente.'
Write-Host 'Si el ID aparece vacío o el estado no es "Listo", espera 30 s y abre RustDesk en la estación.'

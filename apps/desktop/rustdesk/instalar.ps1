<#
  Lo lanza el instalador de SIGPRO Operativo (NSIS, ya elevado) en segundo plano en cada instalación y
  actualización, desde $INSTDIR\resources\rustdesk. No maneja secretos:
    1. Instala RustDesk (rustdesk-setup.exe incluido en el paquete) solo si no está instalado, y deja el
       servicio "RustDesk" arrancando con Windows. Si ya existe (cualquier versión) no lo toca.
    2. Crea la carpeta compartida %ProgramData%\SIGPRO Operativo\rustdesk (los usuarios pueden
       escribir: ahí la app deja la configuración pendiente).
    3. Registra la tarea programada "SIGPRO Operativo - RustDesk" (SYSTEM, bajo demanda, ejecutable
       por cualquier usuario) que corre aplicar.ps1: así la app aplica servidor/clave/contraseña sin
       pedir UAC. El script vive en Archivos de programa, que solo administradores pueden cambiar.
  Registro: %ProgramData%\SIGPRO Operativo\rustdesk\instalacion.log
#>
param([string]$Recursos = $PSScriptRoot)

$ErrorActionPreference = 'Continue'
$base = Join-Path $env:ProgramData 'SIGPRO Operativo\rustdesk'
$log = Join-Path $base 'instalacion.log'
$tarea = 'SIGPRO Operativo - RustDesk'
$exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
$servicio = 'RustDesk'

New-Item -ItemType Directory -Force -Path $base | Out-Null
function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Out-File -FilePath $log -Append -Encoding utf8 }
Log "== instalar.ps1 (recursos: $Recursos) =="

# --- Carpeta compartida: los usuarios normales escriben pendiente.json ahí ------------------------
& icacls.exe $base /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q 2>&1 | Out-Null   # S-1-5-32-545 = Usuarios

# --- 1. RustDesk ------------------------------------------------------------------------------------
# Instalado = registro (64/32 bits), servicio o ejecutable. Si ya está, NO se reinstala ni se
# actualiza (eso lo hace RustDesk solo o el técnico): reinstalar en cada actualización de SIGPRO
# tumbaba la sesión remota y demoraba minutos.
function VersionInstalada {
  foreach ($k in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\RustDesk',
                 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\RustDesk',
                 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\RustDesk') {
    $reg = Get-ItemProperty $k -ErrorAction SilentlyContinue
    if ($reg -and ($reg.DisplayVersion -or $reg.Version)) { return [string]($reg.DisplayVersion, $reg.Version | Where-Object { $_ } | Select-Object -First 1) }
  }
  if (Test-Path $exe) { return [string](Get-Item $exe).VersionInfo.ProductVersion }
  $svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
  if ($svc) {
    $ruta = (Get-CimInstance Win32_Service -Filter "Name='$servicio'" -ErrorAction SilentlyContinue).PathName
    if ($ruta) { $script:exe = ($ruta -replace '^"([^"]+)".*$', '$1') }
    return 'servicio'
  }
  return $null
}

$setup = Join-Path $Recursos 'rustdesk-setup.exe'
$versionPaquete = $null
$versionTxt = Join-Path $Recursos 'version.txt'
if (Test-Path $versionTxt) { $versionPaquete = (Get-Content $versionTxt -Raw).Trim() }
$instalada = VersionInstalada

if ($instalada) {
  Log "RustDesk ya está instalado ($instalada); no se toca (paquete: $versionPaquete)."
} elseif (-not (Test-Path $setup)) {
  Log 'Sin rustdesk-setup.exe en el paquete y RustDesk no está instalado.'
} else {
  Log "Instalando RustDesk $versionPaquete..."
  # Sin -Wait: el setup con --silent-install no termina (queda como la app de bandeja); se espera
  # a que aparezca el ejecutable instalado y el servicio.
  $procSetup = $null
  try { $procSetup = Start-Process -FilePath $setup -ArgumentList '--silent-install' -PassThru } catch { Log "Error lanzando el instalador: $($_.Exception.Message)" }
  $fin = (Get-Date).AddSeconds(120)
  while ((Get-Date) -lt $fin -and -not ((Test-Path $exe) -and (Get-Service -Name $servicio -ErrorAction SilentlyContinue))) { Start-Sleep -Seconds 2 }
  Start-Sleep -Seconds 3
  if ($procSetup -and -not $procSetup.HasExited) { Stop-Process -Id $procSetup.Id -Force -ErrorAction SilentlyContinue }
  Log "RustDesk instalado: $(VersionInstalada)"
}

if (Test-Path $exe) {
  $svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
  if (-not $svc) {
    Log 'Instalando el servicio RustDesk...'
    Start-Process -FilePath $exe -ArgumentList '--install-service' -Wait -ErrorAction SilentlyContinue
    $fin = (Get-Date).AddSeconds(60)
    while (-not (Get-Service -Name $servicio -ErrorAction SilentlyContinue) -and (Get-Date) -lt $fin) { Start-Sleep -Seconds 2 }
    $svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
  }
  if ($svc) {
    Set-Service -Name $servicio -StartupType Automatic -ErrorAction SilentlyContinue
    if ($svc.Status -ne 'Running') { Start-Service -Name $servicio -ErrorAction SilentlyContinue }
    Log "Servicio RustDesk: $((Get-Service -Name $servicio).Status)"
  } else {
    Log 'No se pudo crear el servicio RustDesk.'
  }
}

# --- 2. Tarea programada que aplica la configuración como SYSTEM ---------------------------------
# Solo se (re)registra si no existe o apunta a otra ruta; en las actualizaciones normales ya está.
$aplicar = Join-Path $Recursos 'aplicar.ps1'
$existente = Get-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
if ($existente -and (($existente.Actions | ForEach-Object { $_.Arguments }) -join ' ') -like "*$aplicar*") {
  Log "Tarea '$tarea' ya registrada."
} else {
try {
  $accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$aplicar`""
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew -StartWhenAvailable
  Register-ScheduledTask -TaskName $tarea -Action $accion -Principal $principal -Settings $ajustes `
    -Description 'Aplica la configuración de soporte remoto (RustDesk) que deja SIGPRO Operativo en ProgramData.' -Force | Out-Null

  # Permitir que los usuarios normales (la app) la disparen: lectura + ejecución para Usuarios.
  $sched = New-Object -ComObject 'Schedule.Service'
  $sched.Connect()
  $t = $sched.GetFolder('\').GetTask($tarea)
  $t.SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;BU)', 0)
  Log "Tarea '$tarea' registrada."
} catch {
  Log "Error registrando la tarea: $($_.Exception.Message)"
}
}

# Si la app ya había dejado una configuración pendiente (actualización), aplicarla de una vez.
if (Test-Path (Join-Path $base 'pendiente.json')) {
  Start-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
  Log 'Había configuración pendiente: tarea lanzada.'
}
Log '== fin instalar.ps1 =='

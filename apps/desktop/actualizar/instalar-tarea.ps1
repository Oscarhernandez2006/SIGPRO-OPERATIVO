<#
  Lo lanza el instalador de SIGPRO Operativo (NSIS, elevado) en cada instalación: registra la tarea
  programada "SIGPRO Operativo - Actualizar" (SYSTEM, bajo demanda, ejecutable por cualquier
  usuario) que corre actualizar.ps1, y crea la carpeta compartida donde la app deja el instalador
  descargado. Así las actualizaciones automáticas se instalan sin pedir la contraseña de Windows.
  Si la tarea ya apunta a este script no hace nada.
  Registro: %ProgramData%\SIGPRO Operativo\actualizacion\actualizar.log
#>
param([string]$Recursos = $PSScriptRoot)

$ErrorActionPreference = 'Continue'
$base = Join-Path $env:ProgramData 'SIGPRO Operativo\actualizacion'
$log = Join-Path $base 'actualizar.log'
$tarea = 'SIGPRO Operativo - Actualizar'
$script = Join-Path $Recursos 'actualizar.ps1'

New-Item -ItemType Directory -Force -Path (Join-Path $base 'pendiente') | Out-Null
function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Out-File -FilePath $log -Append -Encoding utf8 }
Log "== instalar-tarea.ps1 (recursos: $Recursos) =="

# Los usuarios normales (la app) escriben el instalador en pendiente\ (S-1-5-32-545 = Usuarios).
& icacls.exe $base /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q 2>&1 | Out-Null

$existente = Get-ScheduledTask -TaskName $tarea -ErrorAction SilentlyContinue
# Ya registrada con este script y con los disparadores de respaldo (al encender y al iniciar sesión).
if ($existente -and (($existente.Actions | ForEach-Object { $_.Arguments }) -join ' ') -like "*$script*" -and @($existente.Triggers).Count -ge 2) {
  Log "Tarea '$tarea' ya registrada."
  exit 0
}
try {
  $accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -MultipleInstances IgnoreNew -StartWhenAvailable
  # Respaldo: si la app dejó un instalador en pendiente\ y no logró dispararla, se instala al
  # encender el equipo o al iniciar sesión (sin instalador pendiente la tarea no hace nada).
  $disparadores = @((New-ScheduledTaskTrigger -AtStartup), (New-ScheduledTaskTrigger -AtLogOn))
  Register-ScheduledTask -TaskName $tarea -Action $accion -Principal $principal -Settings $ajustes -Trigger $disparadores `
    -Description 'Instala la actualización de SIGPRO Operativo que la app deja en ProgramData, sin pedir contraseña.' -Force | Out-Null
  # Lectura + ejecución para Usuarios: la app la dispara sin UAC.
  $sched = New-Object -ComObject 'Schedule.Service'
  $sched.Connect()
  $t = $sched.GetFolder('\').GetTask($tarea)
  $t.SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;BU)', 0)
  Log "Tarea '$tarea' registrada."
} catch {
  Log "Error registrando la tarea: $($_.Exception.Message)"
}

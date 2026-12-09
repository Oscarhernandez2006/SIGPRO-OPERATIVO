<#
  Corre como SYSTEM desde la tarea programada "SIGPRO Operativo - RustDesk" (la dispara la app, sin
  UAC). Toma %ProgramData%\SIGPRO Operativo\rustdesk\pendiente.json, escrito por SIGPRO con lo que
  entrega el API ({ servidor, clave, password, hash }), lo borra de inmediato y lo aplica al
  servicio RustDesk con `rustdesk --option` / `--password` (vía oficial; requiere administrador,
  por eso la tarea). Deja aplicado.json con el hash (sin secretos) para que la app sepa que ya está.
  Registro: %ProgramData%\SIGPRO Operativo\rustdesk\aplicar.log
#>
$ErrorActionPreference = 'Continue'
$base = Join-Path $env:ProgramData 'SIGPRO Operativo\rustdesk'
$pendiente = Join-Path $base 'pendiente.json'
$aplicado = Join-Path $base 'aplicado.json'
$log = Join-Path $base 'aplicar.log'
$exe = Join-Path $env:ProgramFiles 'RustDesk\rustdesk.exe'
$servicio = 'RustDesk'

function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Out-File -FilePath $log -Append -Encoding utf8 }
function Resultado($ok, $detalle, $cfg) {
  @{ ok = $ok; detalle = $detalle; hash = $(if ($cfg) { $cfg.hash } else { $null }); servidor = $(if ($cfg) { $cfg.servidor } else { $null });
     fecha = (Get-Date).ToString('o') } | ConvertTo-Json -Compress | Set-Content -Path $aplicado -Encoding utf8
  Log "$(if ($ok) { 'OK' } else { 'ERROR' }): $detalle"
}

if (-not (Test-Path $pendiente)) { Log 'Nada pendiente.'; exit 0 }
try {
  $cfg = Get-Content $pendiente -Raw -Encoding utf8 | ConvertFrom-Json
} catch {
  Remove-Item $pendiente -Force -ErrorAction SilentlyContinue
  Resultado $false "pendiente.json ilegible: $($_.Exception.Message)" $null
  exit 1
}
# Se borra ya: la contraseña no debe quedar en disco más de lo necesario.
Remove-Item $pendiente -Force -ErrorAction SilentlyContinue

# Validación estricta: estos valores se pasan como argumentos a rustdesk.exe.
$servidor = [string]$cfg.servidor; $clave = [string]$cfg.clave; $password = [string]$cfg.password
if ($servidor -notmatch '^[A-Za-z0-9.\-]+(:\d{1,5})?$') { Resultado $false "Servidor inválido: '$servidor'" $cfg; exit 1 }
if ($clave -notmatch '^[A-Za-z0-9+/=_\-]{20,128}$') { Resultado $false 'Clave inválida.' $cfg; exit 1 }
if (-not $password -or $password.Length -lt 4 -or $password.Length -gt 64 -or $password -match '[\s"]') { Resultado $false 'Contraseña inválida (4-64 caracteres, sin espacios ni comillas).' $cfg; exit 1 }

if (-not (Test-Path $exe)) { Resultado $false 'RustDesk no está instalado (reinstala SIGPRO Operativo).' $cfg; exit 1 }

$svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
if (-not $svc) {
  Start-Process -FilePath $exe -ArgumentList '--install-service' -Wait -ErrorAction SilentlyContinue
  $fin = (Get-Date).AddSeconds(60)
  while (-not (Get-Service -Name $servicio -ErrorAction SilentlyContinue) -and (Get-Date) -lt $fin) { Start-Sleep -Seconds 2 }
  $svc = Get-Service -Name $servicio -ErrorAction SilentlyContinue
  if (-not $svc) { Resultado $false 'No existe el servicio RustDesk.' $cfg; exit 1 }
}
Set-Service -Name $servicio -StartupType Automatic -ErrorAction SilentlyContinue
if ((Get-Service -Name $servicio).Status -ne 'Running') {
  Start-Service -Name $servicio -ErrorAction SilentlyContinue
  $fin = (Get-Date).AddSeconds(30)
  while ((Get-Service -Name $servicio).Status -ne 'Running' -and (Get-Date) -lt $fin) { Start-Sleep -Seconds 2 }
  Start-Sleep -Seconds 3
}

$errores = @()
$opciones = @(
  @('custom-rendezvous-server', $servidor), @('relay-server', $servidor), @('key', $clave),
  @('verification-method', 'use-permanent-password'), @('approve-mode', 'password')
)
foreach ($op in $opciones) {
  $r = (& $exe --option $op[0] $op[1] 2>&1 | Out-String).Trim()
  if ($r) { $errores += "--option $($op[0]): $r" }
}
$r = (& $exe --password $password 2>&1 | Out-String).Trim()
if ($r -and $r -ne 'Done!') { $errores += "--password: $r" }

if ($errores.Count) { Resultado $false ($errores -join ' | ') $cfg; exit 1 }
Resultado $true "Configuración aplicada (servidor $servidor)." $cfg
exit 0

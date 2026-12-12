<#
  Ayudante del lado del usuario al actualizar SIGPRO Operativo con la app abierta.

  La app lo copia a %TEMP% junto con ayudante.json ({ exe, version, tarea, resultado, listo, log })
  y lo lanza antes de cerrarse. Muestra una ventana "Actualizando SIGPRO…" desde que la app se
  cierra hasta que la versión nueva vuelve a abrir su ventana, para que el operario no quede sin
  saber si está cargando:
    1. Muestra la ventana y crea el archivo `listo` (la app espera ese aviso para cerrarse).
    2. Espera a que la app vieja termine de cerrar y dispara la tarea SYSTEM que instala.
    3. Espera resultado.json (o a que la tarea termine) y vuelve a abrir la app.
    4. Cierra la ventana cuando la app nueva ya muestra la suya.
#>
$ErrorActionPreference = 'Continue'
$cfg = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'ayudante.json') | ConvertFrom-Json
$proceso = [IO.Path]::GetFileNameWithoutExtension($cfg.exe)

function Log($m) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" | Out-File -FilePath $cfg.log -Append -Encoding utf8 }

# --- Ventana ---------------------------------------------------------------------------------------
$form = $null
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  # Consciente del DPI: con la escala de Windows al 125 %/150 % queda nítida y bien centrada.
  try { Add-Type -Namespace Sigpro -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void][Sigpro.Dpi]::SetProcessDPIAware() } catch {}
  [Windows.Forms.Application]::EnableVisualStyles()
  $form = New-Object Windows.Forms.Form
  $form.SuspendLayout()
  $form.AutoScaleDimensions = New-Object Drawing.SizeF(96, 96)
  $form.AutoScaleMode = 'Dpi'
  $form.Text = 'SIGPRO - Actualizando'
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'CenterScreen'
  $form.ClientSize = New-Object Drawing.Size(440, 230)
  $form.BackColor = [Drawing.Color]::FromArgb(11, 15, 20)
  $form.TopMost = $true
  try { $form.Icon = [Drawing.Icon]::ExtractAssociatedIcon($cfg.exe) } catch {}
  $script:permitirCierre = $false
  $form.add_FormClosing({ param($s, $e) if (-not $script:permitirCierre) { $e.Cancel = $true } })

  function Etiqueta($texto, $y, $alto, $tamano, $estilo, $color) {
    $l = New-Object Windows.Forms.Label
    $l.Text = $texto
    $l.AutoSize = $false
    $l.TextAlign = 'MiddleCenter'
    $l.SetBounds(10, $y, 420, $alto)
    $l.Font = New-Object Drawing.Font('Segoe UI', $tamano, [Drawing.FontStyle]::$estilo)
    $l.ForeColor = $color
    $form.Controls.Add($l)
    $l
  }
  [void](Etiqueta 'SIGPRO' 45 34 15 'Bold' ([Drawing.Color]::FromArgb(229, 231, 235)))
  $txt = Etiqueta "Cerrando para instalar la versión $($cfg.version)…" 82 40 10 'Regular' ([Drawing.Color]::FromArgb(156, 163, 175))
  $barra = New-Object Windows.Forms.ProgressBar
  $barra.Style = 'Marquee'
  $barra.MarqueeAnimationSpeed = 30
  $barra.SetBounds(60, 135, 320, 10)
  $form.Controls.Add($barra)
  [void](Etiqueta 'No cierres ni apagues el equipo: SIGPRO se abrirá solo.' 165 22 8.5 'Regular' ([Drawing.Color]::FromArgb(107, 114, 128)))
  [void](Etiqueta "Versión $($cfg.version)" 200 20 8 'Regular' ([Drawing.Color]::FromArgb(75, 85, 99)))
  $form.ResumeLayout($false)
  $form.Show()
  $form.Activate()
  [Windows.Forms.Application]::DoEvents()
} catch {
  Log "No se pudo mostrar la ventana de progreso: $($_.Exception.Message)"
  $form = $null
}

function Texto($t) { if ($form) { $txt.Text = $t; [Windows.Forms.Application]::DoEvents() } }
# Espera hasta que $condicion se cumpla o pasen $segundos, sin congelar la ventana.
function Esperar([double]$segundos, [scriptblock]$condicion, [int]$cadaMs = 1000) {
  $fin = (Get-Date).AddSeconds($segundos)
  $proxima = Get-Date
  while ((Get-Date) -lt $fin) {
    if ((Get-Date) -ge $proxima) {
      if (& $condicion) { return $true }
      $proxima = (Get-Date).AddMilliseconds($cadaMs)
    }
    if ($form) { [Windows.Forms.Application]::DoEvents() }
    Start-Sleep -Milliseconds 50
  }
  return $false
}

try {
  # La app espera este aviso para cerrarse: así la ventana ya está a la vista cuando desaparece.
  New-Item -ItemType File -Force -Path $cfg.listo | Out-Null

  # --- Instalación ---------------------------------------------------------------------------------
  if (-not (Esperar 20 { -not (Get-Process -Name $proceso -ErrorAction SilentlyContinue) } 500)) {
    Log 'La app no terminó de cerrar en 20 s; la tarea la cierra al instalar.'
  }
  Texto "Instalando la versión $($cfg.version)…"
  schtasks.exe /Run /TN $cfg.tarea | Out-Null
  Log "Tarea disparada (schtasks $LASTEXITCODE)."

  # Termina con resultado.json; si en 30 s la tarea no arrancó (o ya no corre) se sigue adelante.
  $gracia = (Get-Date).AddSeconds(30)
  [void](Esperar 600 {
      if (Test-Path $cfg.resultado) { return $true }
      if ((Get-Date) -lt $gracia) { return $false }
      [string](Get-ScheduledTask -TaskName $cfg.tarea -ErrorAction SilentlyContinue).State -ne 'Running'
    } 2000)

  $res = $null
  try { $res = Get-Content -Raw $cfg.resultado -ErrorAction Stop | ConvertFrom-Json } catch {}
  if ($res -and $res.ok) { Texto 'Actualización instalada. Abriendo SIGPRO…' }
  else { Texto 'No se pudo instalar la actualización. Abriendo SIGPRO…'; Log "Instalación sin éxito: $($res.mensaje)" }

  # --- Reapertura ----------------------------------------------------------------------------------
  Log 'Reabriendo la app.'
  Start-Process -FilePath $cfg.exe
  # Se cierra cuando la app nueva ya muestra su ventana (el splash de inicio).
  if (-not (Esperar 90 { @(Get-Process -Name $proceso -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count -gt 0 } 500)) {
    Log 'La app no mostró su ventana en 90 s.'
  }
} catch {
  Log "Error en el ayudante: $($_.Exception.Message)"
  if (-not (Get-Process -Name $proceso -ErrorAction SilentlyContinue)) { Start-Process -FilePath $cfg.exe }
} finally {
  if ($form) {
    $script:permitirCierre = $true
    $form.Close()
    $form.Dispose()
  }
}

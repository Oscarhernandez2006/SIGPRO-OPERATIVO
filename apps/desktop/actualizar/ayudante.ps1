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

# --- Ventana (colores de la marca: verde azulado de SIGPRO y verde del logo Santa Cruz) -----------
$form = $null
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  # Consciente del DPI: con la escala de Windows al 125 %/150 % queda nítida y bien centrada.
  try { Add-Type -Namespace Sigpro -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void][Sigpro.Dpi]::SetProcessDPIAware() } catch {}
  [Windows.Forms.Application]::EnableVisualStyles()

  $c = @{
    fondoA  = [Drawing.Color]::FromArgb(9, 43, 38)     # #092b26
    fondoB  = [Drawing.Color]::FromArgb(0, 92, 78)     # #005c4e
    borde   = [Drawing.Color]::FromArgb(47, 85, 79)    # #2f554f
    pista   = [Drawing.Color]::FromArgb(28, 72, 66)    # #1c4842
    verde   = [Drawing.Color]::FromArgb(87, 173, 49)   # #57ad31 (logo)
    blanco  = [Drawing.Color]::FromArgb(241, 246, 245)
    suave   = [Drawing.Color]::FromArgb(167, 189, 184) # #a7bdb8
    tenue   = [Drawing.Color]::FromArgb(104, 140, 133)
    aviso   = [Drawing.Color]::FromArgb(245, 182, 66)
  }
  $ancho = 520; $alto = 340

  $form = New-Object Windows.Forms.Form
  $form.SuspendLayout()
  $form.AutoScaleDimensions = New-Object Drawing.SizeF(96, 96)
  $form.AutoScaleMode = 'Dpi'
  $form.Text = 'SIGPRO - Actualizando'
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'CenterScreen'
  $form.ClientSize = New-Object Drawing.Size($ancho, $alto)
  $form.BackColor = $c.fondoA
  $form.TopMost = $true
  # Sin parpadeo al repintar el degradado mientras se anima la barra.
  $form.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'NonPublic,Instance').SetValue($form, $true, $null)
  try { $form.Icon = [Drawing.Icon]::ExtractAssociatedIcon($cfg.exe) } catch {}
  $script:permitirCierre = $false
  $form.add_FormClosing({ param($s, $e) if (-not $script:permitirCierre) { $e.Cancel = $true } })
  # Fondo: degradado verde azulado, franja verde arriba y borde fino.
  $form.add_Paint({
      param($s, $e)
      $r = $s.ClientRectangle
      $g = $e.Graphics
      $pincel = New-Object Drawing.Drawing2D.LinearGradientBrush($r, $c.fondoA, $c.fondoB, [single]65)
      $g.FillRectangle($pincel, $r); $pincel.Dispose()
      $franja = New-Object Drawing.SolidBrush($c.verde)
      $g.FillRectangle($franja, 0, 0, $r.Width, [int](4 * $g.DpiY / 96)); $franja.Dispose()
      $lapiz = New-Object Drawing.Pen($c.borde)
      $g.DrawRectangle($lapiz, 0, 0, $r.Width - 1, $r.Height - 1); $lapiz.Dispose()
    })

  function Etiqueta($texto, $x, $y, $w, $h, $tamano, $familia, $color, $alineacion = 'MiddleCenter') {
    $l = New-Object Windows.Forms.Label
    $l.Text = $texto
    $l.AutoSize = $false
    $l.TextAlign = $alineacion
    $l.BackColor = [Drawing.Color]::Transparent
    $l.SetBounds($x, $y, $w, $h)
    $l.Font = New-Object Drawing.Font($familia, $tamano, [Drawing.FontStyle]::Regular)
    $l.ForeColor = $color
    $form.Controls.Add($l)
    $l
  }

  $logo = Join-Path $PSScriptRoot 'logo.png'
  if (Test-Path $logo) {
    $pb = New-Object Windows.Forms.PictureBox
    $pb.Image = [Drawing.Image]::FromFile($logo)
    $pb.SizeMode = 'Zoom'
    $pb.BackColor = [Drawing.Color]::Transparent
    $pb.SetBounds([int](($ancho - 150) / 2), 26, 150, 106)
    $form.Controls.Add($pb)
  }
  [void](Etiqueta 'SIGPRO' 0 136 $ancho 40 24 'Segoe UI Black' $c.blanco)
  [void](Etiqueta 'SISTEMA DE GESTIÓN DE PRODUCCIÓN' 0 174 $ancho 18 7.5 'Segoe UI Semibold' $c.suave)
  $txt = Etiqueta "Preparando la actualización a la versión $($cfg.version)" 20 206 ($ancho - 40) 26 11.5 'Segoe UI Semibold' $c.blanco

  # Barra de progreso propia (indeterminada): un tramo verde que recorre la pista.
  $pista = New-Object Windows.Forms.Panel
  $pista.SetBounds(80, 242, $ancho - 160, 6)
  $pista.BackColor = $c.pista
  $relleno = New-Object Windows.Forms.Panel
  $relleno.BackColor = $c.verde
  $relleno.SetBounds(-120, 0, 120, 6)
  $pista.Controls.Add($relleno)
  $form.Controls.Add($pista)

  # Pasos: Cerrar › Instalar › Abrir (el actual en verde, los hechos en blanco).
  $pasos = @()
  $nombres = 'Cerrar', 'Instalar', 'Abrir'
  $anchoPaso = [int](($ancho - 160) / 3)
  for ($i = 0; $i -lt 3; $i++) {
    $pasos += Etiqueta "$($i + 1)  $($nombres[$i])" (80 + $i * $anchoPaso) 256 $anchoPaso 22 9 'Segoe UI Semibold' $c.tenue
  }
  [void](Etiqueta 'No cierres ni apagues el equipo: SIGPRO se abrirá solo.' 0 292 $ancho 18 8.5 'Segoe UI' $c.suave)
  [void](Etiqueta "Agropecuaria Santa Cruz  ·  Versión $($cfg.version)" 0 314 $ancho 16 7.5 'Segoe UI' $c.tenue)

  $form.ResumeLayout($false)

  $animacion = New-Object Windows.Forms.Timer
  $animacion.Interval = 16
  $animacion.add_Tick({
      $paso = [Math]::Max(2, [int]($pista.Width / 90))
      $nx = $relleno.Left + $paso
      if ($nx -gt $pista.Width) { $nx = -$relleno.Width }
      $relleno.Left = $nx
    })
  $form.add_Shown({
      $relleno.Width = [int]($pista.Width / 3)
      $animacion.Start()
      # Esquinas redondeadas de Windows 11 (en Windows 10 se ignora).
      try {
        Add-Type -Namespace Sigpro -Name Dwm -MemberDefinition '[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(System.IntPtr h, int a, ref int v, int s);'
        $v = 2; [void][Sigpro.Dwm]::DwmSetWindowAttribute($form.Handle, 33, [ref]$v, 4)
      } catch {}
    })
  $form.Show()
  $form.Activate()
  [Windows.Forms.Application]::DoEvents()
} catch {
  Log "No se pudo mostrar la ventana de progreso: $($_.Exception.Message)"
  $form = $null
}

function Texto($t, $color = $null) {
  if (-not $form) { return }
  $txt.Text = $t
  if ($color) { $txt.ForeColor = $color }
  [Windows.Forms.Application]::DoEvents()
}
function Paso([int]$n) {
  if (-not $form) { return }
  for ($i = 0; $i -lt $pasos.Count; $i++) {
    $pasos[$i].ForeColor = if ($i + 1 -lt $n) { $c.blanco } elseif ($i + 1 -eq $n) { $c.verde } else { $c.tenue }
    $pasos[$i].Text = if ($i + 1 -lt $n) { "✓  $($nombres[$i])" } else { "$($i + 1)  $($nombres[$i])" }
  }
  [Windows.Forms.Application]::DoEvents()
}
Paso 1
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
  Paso 2
  Texto "Instalando la versión $($cfg.version)…"
  schtasks.exe /Run /TN $cfg.tarea | Out-Null
  Log "Tarea disparada (schtasks $LASTEXITCODE)."

  # Termina con resultado.json; si en 30 s la tarea no arrancó (o ya no corre) se sigue adelante.
  $gracia = (Get-Date).AddSeconds(30)
  [void](Esperar 600 {
      if (Test-Path $cfg.resultado) { return $true }
      if ((Get-Date) -lt $gracia) { return $false }
      [string](Get-ScheduledTask -TaskName $cfg.tarea -ErrorAction SilentlyContinue).State -ne 'Running'
    } 1000)

  $res = $null
  try { $res = Get-Content -Raw $cfg.resultado -ErrorAction Stop | ConvertFrom-Json } catch {}
  Paso 3
  if ($res -and $res.ok) { Texto 'Actualización instalada. Abriendo SIGPRO…' }
  else { Texto 'No se pudo instalar la actualización. Abriendo SIGPRO…' $c.aviso; Log "Instalación sin éxito: $($res.mensaje)" }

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

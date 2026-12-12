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

# --- Ventana (blanca y corporativa; acentos verde azulado de SIGPRO y verde del logo) -------------
$form = $null
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  # Consciente del DPI: con la escala de Windows al 125 %/150 % queda nítida y bien centrada.
  try { Add-Type -Namespace Sigpro -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void][Sigpro.Dpi]::SetProcessDPIAware() } catch {}
  [Windows.Forms.Application]::EnableVisualStyles()

  $c = @{
    blanco    = [Drawing.Color]::White
    pie       = [Drawing.Color]::FromArgb(248, 250, 251)
    linea     = [Drawing.Color]::FromArgb(229, 231, 235)
    borde     = [Drawing.Color]::FromArgb(209, 213, 219)
    titulo    = [Drawing.Color]::FromArgb(17, 24, 39)
    marca     = [Drawing.Color]::FromArgb(31, 41, 55)   # #1F2937, como "SIGPRO" en el ingreso
    texto     = [Drawing.Color]::FromArgb(75, 85, 99)
    gris      = [Drawing.Color]::FromArgb(156, 163, 175)
    primario  = [Drawing.Color]::FromArgb(0, 107, 91)   # #006b5b (primary de SIGPRO)
    primSuave = [Drawing.Color]::FromArgb(230, 242, 239)
    verde     = [Drawing.Color]::FromArgb(87, 173, 49)  # #57ad31 (logo)
    aviso     = [Drawing.Color]::FromArgb(180, 83, 9)
  }
  $ancho = 600; $alto = 372; $margen = 36; $altoPie = 56

  # Ventana sin marco con sombra del sistema (si no se puede compilar, sin sombra).
  try {
    Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
public class SigproVentana : System.Windows.Forms.Form {
  protected override System.Windows.Forms.CreateParams CreateParams {
    get { var cp = base.CreateParams; cp.ClassStyle |= 0x20000; return cp; }
  }
}
"@
    $form = New-Object SigproVentana
  } catch {
    $form = New-Object Windows.Forms.Form
  }
  $form.SuspendLayout()
  $form.AutoScaleDimensions = New-Object Drawing.SizeF(96, 96)
  $form.AutoScaleMode = 'Dpi'
  $form.Text = 'SIGPRO - Actualizando'
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'CenterScreen'
  $form.ClientSize = New-Object Drawing.Size($ancho, $alto)
  $form.BackColor = $c.blanco
  $form.TopMost = $true
  $form.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'NonPublic,Instance').SetValue($form, $true, $null)
  try { $form.Icon = [Drawing.Icon]::ExtractAssociatedIcon($cfg.exe) } catch {}
  $script:permitirCierre = $false
  $script:pasoActual = 1
  $script:fallo = $false
  $form.add_FormClosing({ param($s, $e) if (-not $script:permitirCierre) { $e.Cancel = $true } })

  $nombresPasos = 'Cerrar SIGPRO', 'Instalar versión', 'Abrir SIGPRO'
  # Lo dibujado a mano (franja, divisor, etiqueta de versión, pasos, pie y borde).
  $form.add_Paint({
      param($s, $e)
      $g = $e.Graphics
      $g.SmoothingMode = 'AntiAlias'
      $g.TextRenderingHint = 'ClearTypeGridFit'
      $k = $g.DpiX / 96
      $W = $s.ClientSize.Width; $H = $s.ClientSize.Height
      $px = { param($v) [single]($v * $k) }

      # Franja superior: degradado verde azulado → verde.
      $rf = New-Object Drawing.RectangleF(0, 0, $W, (& $px 4))
      $b = New-Object Drawing.Drawing2D.LinearGradientBrush($rf, $c.primario, $c.verde, [single]0)
      $g.FillRectangle($b, $rf); $b.Dispose()

      # Etiqueta de versión (píldora) a la derecha del encabezado.
      $fv = New-Object Drawing.Font('Segoe UI Semibold', 8.5)
      $tv = "Versión $($cfg.version)"
      $sz = $g.MeasureString($tv, $fv)
      $pw = $sz.Width + (& $px 20); $ph = & $px 24
      $pxx = $W - (& $px $margen) - $pw; $pyy = & $px 44
      $ruta = New-Object Drawing.Drawing2D.GraphicsPath
      $d = $ph
      $ruta.AddArc($pxx, $pyy, $d, $d, 90, 180); $ruta.AddArc($pxx + $pw - $d, $pyy, $d, $d, 270, 180); $ruta.CloseFigure()
      $b = New-Object Drawing.SolidBrush($c.primSuave); $g.FillPath($b, $ruta); $b.Dispose(); $ruta.Dispose()
      $b = New-Object Drawing.SolidBrush($c.primario)
      $g.DrawString($tv, $fv, $b, $pxx + ($pw - $sz.Width) / 2, $pyy + ($ph - $sz.Height) / 2); $b.Dispose(); $fv.Dispose()

      # Divisor bajo el encabezado.
      $l = New-Object Drawing.Pen($c.linea, [single][Math]::Max(1, $k))
      $g.DrawLine($l, (& $px $margen), (& $px 118), $W - (& $px $margen), (& $px 118))

      # Pasos: círculo numerado + nombre, unidos por una línea.
      $fn = New-Object Drawing.Font('Segoe UI Semibold', 8.5)
      $fp = New-Object Drawing.Font('Segoe UI Semibold', 9)
      $yC = & $px 262; $r = & $px 11
      $anchoUtil = $W - 2 * (& $px $margen)
      $tramo = $anchoUtil / 3
      for ($i = 0; $i -lt 3; $i++) {
        $n = $i + 1
        $hecho = $n -lt $script:pasoActual -or ($n -eq 3 -and $script:pasoActual -gt 3)
        $actual = $n -eq $script:pasoActual
        # Si la instalación falló, el paso "Instalar" queda marcado en naranja con "!".
        $fallido = $script:fallo -and $n -eq 2
        if ($fallido) { $hecho = $false; $actual = $false }
        $colorPaso = if ($fallido) { $c.aviso } elseif ($hecho) { $c.verde } elseif ($actual) { $c.primario } else { $c.gris }
        $cx = (& $px $margen) + $i * $tramo + $r
        $rect = New-Object Drawing.RectangleF(($cx - $r), ($yC - $r), (2 * $r), (2 * $r))
        if ($hecho -or $actual -or $fallido) {
          $b = New-Object Drawing.SolidBrush($colorPaso); $g.FillEllipse($b, $rect); $b.Dispose()
        } else {
          $p = New-Object Drawing.Pen($c.borde, [single](1.5 * $k)); $g.DrawEllipse($p, $rect); $p.Dispose()
        }
        $sf = New-Object Drawing.StringFormat; $sf.Alignment = 'Center'; $sf.LineAlignment = 'Center'
        $b = New-Object Drawing.SolidBrush($(if ($hecho -or $actual -or $fallido) { $c.blanco } else { $c.gris }))
        $g.DrawString($(if ($fallido) { '!' } elseif ($hecho) { '✓' } else { "$n" }), $fn, $b, $rect, $sf); $b.Dispose()
        $b = New-Object Drawing.SolidBrush($(if ($fallido) { $c.aviso } elseif ($actual) { $c.titulo } elseif ($hecho) { $c.texto } else { $c.gris }))
        $tx = $cx + $r + (& $px 8)
        $tsz = $g.MeasureString($nombresPasos[$i], $fp)
        $g.DrawString($nombresPasos[$i], $fp, $b, $tx, $yC - $tsz.Height / 2); $b.Dispose()
        if ($i -lt 2) {
          $x1 = $tx + $tsz.Width + (& $px 8); $x2 = (& $px $margen) + ($i + 1) * $tramo - (& $px 8)
          if ($x2 -gt $x1) {
            $p = New-Object Drawing.Pen($(if ($hecho) { $c.verde } else { $c.linea }), [single](1.5 * $k))
            $g.DrawLine($p, $x1, $yC, $x2, $yC); $p.Dispose()
          }
        }
      }
      $fn.Dispose(); $fp.Dispose()

      # Pie gris claro con línea superior.
      $yp = $H - (& $px $altoPie)
      $b = New-Object Drawing.SolidBrush($c.pie); $g.FillRectangle($b, 0, $yp, $W, $H - $yp); $b.Dispose()
      $g.DrawLine($l, 0, $yp, $W, $yp)
      $l.Dispose()

      # Borde exterior.
      $p = New-Object Drawing.Pen($c.borde); $g.DrawRectangle($p, 0, 0, $W - 1, $H - 1); $p.Dispose()
    })

  function Etiqueta($texto, $x, $y, $w, $h, $tamano, $familia, $color, $fondo, $alineacion = 'MiddleLeft') {
    $l = New-Object Windows.Forms.Label
    $l.Text = $texto
    $l.AutoSize = $false
    $l.TextAlign = $alineacion
    $l.UseMnemonic = $false
    $l.BackColor = $fondo
    $l.SetBounds($x, $y, $w, $h)
    $l.Font = New-Object Drawing.Font($familia, $tamano, [Drawing.FontStyle]::Regular)
    $l.ForeColor = $color
    $form.Controls.Add($l)
    $l
  }

  # Encabezado: logo + SIGPRO, como en la pantalla de ingreso.
  $logo = Join-Path $PSScriptRoot 'logo.png'
  $xMarca = $margen
  if (Test-Path $logo) {
    $pb = New-Object Windows.Forms.PictureBox
    $pb.Image = [Drawing.Image]::FromFile($logo)
    $pb.SizeMode = 'Zoom'
    $pb.BackColor = $c.blanco
    $pb.SetBounds($margen, 26, 104, 74)
    $form.Controls.Add($pb)
    $xMarca = $margen + 118
  }
  [void](Etiqueta 'SIGPRO' $xMarca 32 220 40 24 'Segoe UI Black' $c.marca $c.blanco)
  [void](Etiqueta 'SISTEMA DE GESTIÓN DE PRODUCCIÓN' ($xMarca + 2) 72 300 18 7.5 'Segoe UI Semibold' $c.texto $c.blanco)

  # Cuerpo: estado actual.
  $titulo = Etiqueta 'Preparando la actualización' $margen 138 ($ancho - 2 * $margen) 30 14 'Segoe UI Semibold' $c.titulo $c.blanco
  $detalle = Etiqueta "Cerrando SIGPRO para instalar la versión $($cfg.version)." $margen 168 ($ancho - 2 * $margen) 22 9.5 'Segoe UI' $c.texto $c.blanco

  # Barra de progreso fina (indeterminada).
  $pista = New-Object Windows.Forms.Panel
  $pista.SetBounds($margen, 206, $ancho - 2 * $margen, 4)
  $pista.BackColor = $c.linea
  $relleno = New-Object Windows.Forms.Panel
  $relleno.BackColor = $c.primario
  $relleno.SetBounds(-160, 0, 160, 4)
  $pista.Controls.Add($relleno)
  $form.Controls.Add($pista)

  # Pie.
  [void](Etiqueta 'No cierres ni apagues el equipo: SIGPRO se abrirá solo.' $margen ($alto - $altoPie + 1) ($ancho - 2 * $margen - 180) ($altoPie - 2) 8.5 'Segoe UI' $c.texto $c.pie)
  [void](Etiqueta 'Agropecuaria Santa Cruz' ($ancho - $margen - 180) ($alto - $altoPie + 1) 180 ($altoPie - 2) 8 'Segoe UI Semibold' $c.gris $c.pie 'MiddleRight')

  $form.ResumeLayout($false)

  $animacion = New-Object Windows.Forms.Timer
  $animacion.Interval = 15
  $animacion.add_Tick({
      $nx = $relleno.Left + [Math]::Max(3, [int]($pista.Width / 110))
      if ($nx -gt $pista.Width) { $nx = -$relleno.Width }
      $relleno.Left = $nx
    })
  $form.add_Shown({
      $relleno.Width = [int]($pista.Width / 4)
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

function Estado([int]$paso, [string]$tituloTxt, [string]$detalleTxt, [bool]$fallo = $false) {
  if (-not $form) { return }
  $script:pasoActual = $paso
  $script:fallo = $fallo
  $titulo.Text = $tituloTxt
  $titulo.ForeColor = if ($fallo) { $c.aviso } else { $c.titulo }
  $detalle.Text = $detalleTxt
  $form.Invalidate()
  [Windows.Forms.Application]::DoEvents()
}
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
  Estado 2 'Instalando la actualización' "Instalando la versión $($cfg.version) de SIGPRO Operativo. Puede tardar hasta un minuto."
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
  if ($res -and $res.ok) { Estado 3 'Actualización completada' 'Abriendo SIGPRO…' }
  else { Estado 3 'No se pudo instalar la actualización' 'Se abrirá la versión actual de SIGPRO.' $true; Log "Instalación sin éxito: $($res.mensaje)" }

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

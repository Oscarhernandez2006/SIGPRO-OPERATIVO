$ErrorActionPreference = 'Stop'
$archivos = @('print-raw-worker.ps1', 'print-raw.ps1')
foreach ($archivo in $archivos) {
  $tokens = $null
  $errores = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $archivo), [ref]$tokens, [ref]$errores)
  if ($errores.Count) { throw "Error de sintaxis en ${archivo}: $($errores[0])" }
  if ($archivo -eq 'print-raw-worker.ps1') { $workerAst = $ast }
  if ($archivo -eq 'print-raw.ps1') { $fallbackAst = $ast }
}

Add-Type -TypeDefinition @'
using System;
namespace RawPrinterHelper {
  public class PrinterHelper {
    public class DOCINFOA {
      public string pDocName;
      public string pOutputFile;
      public string pDataType;
    }
    public static int Written = -1;
    public static bool EndDocOk = true;
    public static bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults) { printer = new IntPtr(1); return true; }
    public static bool ClosePrinter(IntPtr printer) { return true; }
    public static bool StartDocPrinter(IntPtr printer, int level, DOCINFOA info) { return true; }
    public static bool EndDocPrinter(IntPtr printer) { return EndDocOk; }
    public static bool StartPagePrinter(IntPtr printer) { return true; }
    public static bool EndPagePrinter(IntPtr printer) { return true; }
    public static bool WritePrinter(IntPtr printer, IntPtr bytes, int count, out int written) {
      written = Written < 0 ? count : Written;
      return true;
    }
  }
}
'@

$funcion = $workerAst.Find({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Enviar'
}, $true)
if (-not $funcion) { throw 'No se encontro la funcion de envio RAW.' }
Invoke-Expression $funcion.Extent.Text
$datos = [System.Text.Encoding]::UTF8.GetBytes('^XA^XZ')
if ((Enviar 'Prueba' $datos) -ne $datos.Length) { throw 'El envio completo no se confirmo correctamente.' }
[RawPrinterHelper.PrinterHelper]::Written = 2
try {
  Enviar 'Prueba' $datos
  throw 'Una escritura parcial fue aceptada como exitosa.'
} catch {
  if ($_.Exception.Message -notmatch 'Envio incompleto') { throw }
}
[RawPrinterHelper.PrinterHelper]::Written = -1
[RawPrinterHelper.PrinterHelper]::EndDocOk = $false
try {
  Enviar 'Prueba' $datos
  throw 'Un cierre de documento fallido fue aceptado como exitoso.'
} catch {
  if ($_.Exception.Message -notmatch 'No se pudo confirmar el trabajo') { throw }
}
[RawPrinterHelper.PrinterHelper]::EndDocOk = $true
$PrinterName = 'Prueba'
$FilePath = [System.IO.Path]::GetTempFileName()
try {
  [System.IO.File]::WriteAllBytes($FilePath, $datos)
  $contenido = $fallbackAst.Extent.Text
  $inicio = $contenido.IndexOf('$bytes = [System.IO.File]::ReadAllBytes')
  if ($inicio -lt 0) { throw 'No se encontro el codigo de envio alternativo.' }
  $alternativo = $contenido.Substring($inicio)
  [RawPrinterHelper.PrinterHelper]::Written = -1
  $resultado = Invoke-Expression $alternativo
  if ($resultado -notmatch 'OK: 6 bytes') { throw 'El envio alternativo completo no se confirmo.' }
  [RawPrinterHelper.PrinterHelper]::Written = 2
  try {
    Invoke-Expression $alternativo
    throw 'El envio alternativo acepto una escritura parcial.'
  } catch {
    if ($_.Exception.Message -notmatch 'Envio incompleto') { throw }
  }
} finally {
  Remove-Item -LiteralPath $FilePath
}
Write-Output 'Pruebas RAW de WinSpool simuladas: OK.'

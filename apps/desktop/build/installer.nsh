; Ganchos del instalador NSIS de SIGPRO Operativo (electron-builder → nsis.include).
; El instalador es perMachine, así que corre elevado: aprovecha para instalar RustDesk y registrar
; la tarea que aplica su configuración (ver rustdesk/instalar.ps1). No bloquea la instalación si falla.

!macro customInstall
  DetailPrint "Configurando soporte remoto (RustDesk)..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\rustdesk\instalar.ps1" -Recursos "$INSTDIR\resources\rustdesk"'
  Pop $0
  DetailPrint "RustDesk: código $0"
!macroend

!macro customUnInstall
  ; RustDesk se deja instalado (sigue sirviendo para soporte); solo se quita la tarea de SIGPRO.
  nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - RustDesk" /F'
  Pop $0
!macroend

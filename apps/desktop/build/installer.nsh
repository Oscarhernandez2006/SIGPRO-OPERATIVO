; Ganchos del instalador NSIS de SIGPRO Operativo (electron-builder → nsis.include).
; El instalador es perMachine, así que corre elevado: aprovecha para dejar RustDesk (soporte remoto) y
; registrar la tarea que aplica su configuración (ver rustdesk/instalar.ps1). El script se lanza en
; segundo plano (Exec, sin esperar) para que la instalación termine y la app abra de inmediato; si
; falla, no afecta la instalación.

!macro customInstall
  DetailPrint "Soporte remoto (RustDesk): configurando en segundo plano..."
  Exec 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\rustdesk\instalar.ps1" -Recursos "$INSTDIR\resources\rustdesk"'
!macroend

!macro customUnInstall
  ; RustDesk se deja instalado (sigue sirviendo para soporte); solo se quita la tarea de SIGPRO.
  nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - RustDesk" /F'
  Pop $0
!macroend

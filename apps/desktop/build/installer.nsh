; Ganchos del instalador NSIS de SIGPRO Operativo (electron-builder → nsis.include).
; El instalador es perMachine, así que corre elevado: aprovecha para dejar RustDesk (soporte remoto) y
; registrar la tarea que aplica su configuración (ver rustdesk/instalar.ps1). El script se lanza en
; segundo plano (Exec, sin esperar) para que la instalación termine y la app abra de inmediato; si
; falla, no afecta la instalación.

!macro customInstall
  DetailPrint "Soporte remoto (RustDesk): configurando en segundo plano..."
  Exec 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\rustdesk\instalar.ps1" -Recursos "$INSTDIR\resources\rustdesk"'
  ; Tarea SYSTEM que instala las próximas actualizaciones sin pedir la contraseña de Windows.
  DetailPrint "Actualizaciones sin contraseña: registrando tarea..."
  Exec 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\actualizar\instalar-tarea.ps1" -Recursos "$INSTDIR\resources\actualizar"'
!macroend

!macro customUnInstall
  ; RustDesk se deja instalado (sigue sirviendo para soporte); solo se quitan las tareas de SIGPRO.
  ; En una actualización (el instalador nuevo desinstala el anterior) no se tocan: la tarea
  ; "Actualizar" es justamente la que está instalando y el instalador nuevo las vuelve a registrar.
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - RustDesk" /F'
    Pop $0
    nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - Actualizar" /F'
    Pop $0
  ${endIf}
!macroend

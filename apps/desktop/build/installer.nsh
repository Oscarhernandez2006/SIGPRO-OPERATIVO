; Ganchos del instalador NSIS de SIGPRO Operativo (electron-builder → nsis.include).
; El instalador es perMachine, así que corre elevado: registra la tarea de actualizaciones en segundo
; plano (Exec, sin esperar) para que la instalación termine y la app abra de inmediato.

!macro customInstall
  ; Versiones anteriores registraban una tarea de RustDesk; ya no se usa (RustDesk, si quedó
  ; instalado en el equipo, no se toca).
  nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - RustDesk" /F'
  Pop $0
  ; Tarea SYSTEM que instala las próximas actualizaciones sin pedir la contraseña de Windows.
  DetailPrint "Actualizaciones sin contraseña: registrando tarea..."
  Exec 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\actualizar\instalar-tarea.ps1" -Recursos "$INSTDIR\resources\actualizar"'
!macroend

!macro customUnInstall
  ; En una actualización (el instalador nuevo desinstala el anterior) no se toca: la tarea
  ; "Actualizar" es justamente la que está instalando y el instalador nuevo la vuelve a registrar.
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog 'schtasks.exe /Delete /TN "SIGPRO Operativo - Actualizar" /F'
    Pop $0
  ${endIf}
!macroend

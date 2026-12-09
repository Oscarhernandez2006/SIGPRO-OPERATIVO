// Puente seguro entre el proceso nativo y el frontend (contextIsolation).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('frigoDesktop', {
  getDeviceInfo: () => ipcRenderer.invoke('device:get-info'),
  // Soporte remoto (RustDesk): ID actual y aplicación de la configuración que entrega el API.
  getRustdeskInfo: () => ipcRenderer.invoke('rustdesk:info'),
  aplicarRustdesk: (config) => ipcRenderer.invoke('rustdesk:aplicar-config', config),
  getStationConfig: () => ipcRenderer.invoke('config:get'),
  setStationConfig: (cambios) => ipcRenderer.invoke('config:set', cambios),
  openKeyboard: () => ipcRenderer.invoke('keyboard:open'),
  refocusWindow: () => ipcRenderer.send('window:refocus'),
  // 'login': ventana centrada del tamaño del login; 'app': maximizada.
  setWindowMode: (modo) => ipcRenderer.send('window:set-mode', modo),
  readScale: (options) => ipcRenderer.invoke('scale:read-stable', options),
  listScalePorts: () => ipcRenderer.invoke('scale:list-ports'),
  detectScale: (options) => ipcRenderer.invoke('scale:detect', options),
  // Terminal del puerto serie en vivo y desbloqueo del puerto.
  scaleMonitorStart: (options) => ipcRenderer.invoke('scale:monitor-start', options),
  scaleMonitorStop: () => ipcRenderer.invoke('scale:monitor-stop'),
  scaleMonitorWrite: (texto) => ipcRenderer.invoke('scale:monitor-write', { texto }),
  onScaleMonitor: (callbacks) => {
    const onData = (_e, d) => callbacks.onData?.(d);
    const onError = (_e, d) => callbacks.onError?.(d);
    const onClosed = (_e, d) => callbacks.onClosed?.(d);
    ipcRenderer.on('scale:monitor-data', onData);
    ipcRenderer.on('scale:monitor-error', onError);
    ipcRenderer.on('scale:monitor-closed', onClosed);
    return () => {
      ipcRenderer.removeListener('scale:monitor-data', onData);
      ipcRenderer.removeListener('scale:monitor-error', onError);
      ipcRenderer.removeListener('scale:monitor-closed', onClosed);
    };
  },
  unlockScalePort: (port) => ipcRenderer.invoke('scale:unlock', { port }),
  killProcess: (pid) => ipcRenderer.invoke('scale:kill-process', { pid }),
  listPrinters: () => ipcRenderer.invoke('printer:list'),
  printRaw: (printerName, content) =>
    ipcRenderer.invoke('printer:print-raw', { printerName, content }),
  // Diagnóstico de la impresora: estado de Windows, cola, y cancelar trabajos pendientes.
  getPrinterStatus: (printerName) => ipcRenderer.invoke('printer:status', { printerName }),
  cancelPrinterJobs: (printerName) => ipcRenderer.invoke('printer:cancel-jobs', { printerName }),
  // Actualizaciones automáticas.
  getUpdateState: () => ipcRenderer.invoke('update:get-state'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateStatus: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  },
});

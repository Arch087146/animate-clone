const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  close: () => ipcRenderer.send('win:close'),
  exportVideo: (payload) => ipcRenderer.invoke('export:video', payload),
  onExportProgress: (callback) => {
    const listener = (_event, fraction) => callback(fraction)
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  },
  mcpInfo: () => ipcRenderer.invoke('mcp:info'),
  mcpSetEnabled: (enabled) => ipcRenderer.invoke('mcp:set-enabled', Boolean(enabled)),
  mcpFsRead: (payload) => ipcRenderer.invoke('mcp:fs-read', payload),
  mcpFsWrite: (payload) => ipcRenderer.invoke('mcp:fs-write', payload),
  onMcpRequest: (handler) => {
    const listener = async (_event, payload) => {
      let response
      try {
        response = await handler(payload)
      } catch (err) {
        response = { ok: false, error: err && err.message ? err.message : String(err) }
      }
      ipcRenderer.send('mcp:response', { id: payload && payload.id, response })
    }
    ipcRenderer.on('mcp:request', listener)
    return () => ipcRenderer.removeListener('mcp:request', listener)
  },
})

contextBridge.exposeInMainWorld('drawingPad', {
  info: () => ipcRenderer.invoke('pad:info'),
  start: () => ipcRenderer.invoke('pad:start'),
  stop: () => ipcRenderer.invoke('pad:stop'),
  setMeta: (meta) => ipcRenderer.send('pad:meta', meta),
  setBrushes: (brushes) => ipcRenderer.send('pad:brushes', brushes),
  onInput: (callback) => {
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on('pad:input', listener)
    return () => ipcRenderer.removeListener('pad:input', listener)
  },
  onStatus: (callback) => {
    const listener = (_event, status) => callback(status)
    ipcRenderer.on('pad:status', listener)
    return () => ipcRenderer.removeListener('pad:status', listener)
  },
})

interface ExportVideoPayload {
  name: string
  format: string
  fps: number
  width: number
  height: number
  quality: number
  scale: number
  loop: number
  frames: ArrayBuffer[]
  frameFormat?: 'png' | 'jpeg'
  outputPath?: string
  audioSrc?: string
  audioVolume?: number
  audioDelaySeconds?: number
}

interface ExportVideoResult {
  cancelled: boolean
  path?: string
  message?: string
  audioIncluded?: boolean
}

interface McpConfigInfo {
  enabled: boolean
  running: boolean
  host: string
  port: number
  url: string
  token: string
  pid: number
  version: string
  startedAt: number
  lastRequestAt: number
  requestCount: number
  error: string
  discoveryFile: string
  config: { mcpServers: { animate: { command: string; args: string[] } } }
  configJson: string
}

interface McpFsReadResult {
  path: string
  size: number
  mime: string
  data: string
}

interface McpFsWriteResult {
  path: string
  bytes: number
}

interface ElectronAPI {
  isElectron: boolean
  minimize: () => void
  maximize: () => void
  close: () => void
  exportVideo: (payload: ExportVideoPayload) => Promise<ExportVideoResult>
  onExportProgress: (callback: (fraction: number) => void) => () => void
  mcpInfo: () => Promise<McpConfigInfo>
  mcpSetEnabled: (enabled: boolean) => Promise<McpConfigInfo>
  mcpFsRead: (payload: { path: string; encoding?: 'utf8' | 'base64' | 'dataUrl' }) => Promise<McpFsReadResult>
  mcpFsWrite: (payload: { path: string; data: string; encoding?: 'utf8' | 'base64' }) => Promise<McpFsWriteResult>
  onMcpRequest: (handler: (payload: { id: string; name: string; args: Record<string, unknown> }) => Promise<unknown>) => () => void
}

declare global {
  interface PadStrokePoint {
    x: number
    y: number
    p?: number
  }

  interface PadStrokeStyle {
    color: string
    size: number
    opacity: number
    brush: string
  }

  type PadInput =
    | { type: 'stroke'; phase: 'start' | 'move' | 'end' | 'cancel'; id: string; points: PadStrokePoint[]; style: PadStrokeStyle }
    | { type: 'action'; action: 'undo' | 'redo' }

  interface PadStatus {
    running: boolean
    port: number
    host: string
    addresses: Array<{ address: string; name: string }>
    url: string
    clients: number
    connected: boolean
    lastClientAt: number
  }

  interface PadBrush {
    id: string
    name: string
    family: string
    category: string
    preview: string
  }

  interface DrawingPadAPI {
    info: () => Promise<PadStatus>
    start: () => Promise<PadStatus>
    stop: () => Promise<PadStatus>
    setMeta: (meta: { width: number; height: number; name: string; frame: number; totalFrames: number; background?: string }) => void
    setBrushes: (brushes: PadBrush[]) => void
    onInput: (callback: (input: PadInput) => void) => () => void
    onStatus: (callback: (status: PadStatus) => void) => () => void
  }

  interface Window {
    electronAPI?: ElectronAPI
    drawingPad?: DrawingPadAPI
  }
}

export {}

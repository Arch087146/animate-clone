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
}

interface ExportVideoResult {
  cancelled: boolean
  path?: string
  message?: string
}

interface ElectronAPI {
  isElectron: boolean
  minimize: () => void
  maximize: () => void
  close: () => void
  exportVideo: (payload: ExportVideoPayload) => Promise<ExportVideoResult>
  onExportProgress: (callback: (fraction: number) => void) => () => void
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

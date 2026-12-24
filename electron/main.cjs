// The same executable doubles as the stdio MCP server when launched with
// `--mcp`. This must run before any Electron app/window setup so stdout stays
// clean for JSON-RPC and no GUI window appears.
if (process.argv.includes('--mcp') || process.env.ANIMATE_MCP_STDIO === '1') {
  require('./mcp-server.cjs').run()
  return
}

const { app, BrowserWindow, ipcMain, Menu, shell, protocol, dialog } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const fsp = fs.promises
const os = require('node:os')
const { spawn } = require('node:child_process')
const { createDrawingPad } = require('./drawing-pad.cjs')
const { createMcpBridge } = require('./mcp-bridge.cjs')

const dist = path.join(__dirname, '..', 'dist')

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, bypassCSP: true } },
])

let mainWindow = null
let mcpBridge = null
const pendingMcp = new Map()
let mcpRequestSeq = 0

function invokeRenderer(name, args) {
  return new Promise((resolve, reject) => {
    const win = mainWindow
    if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
      reject(new Error('The Animate editor window is not open'))
      return
    }
    const id = `mcp_${Date.now()}_${++mcpRequestSeq}`
    const timer = setTimeout(() => {
      pendingMcp.delete(id)
      reject(new Error(`MCP tool ${name} timed out`))
    }, 30 * 60 * 1000)
    pendingMcp.set(id, { resolve, reject, timer })
    try {
      win.webContents.send('mcp:request', { id, name, args })
    } catch (err) {
      clearTimeout(timer)
      pendingMcp.delete(id)
      reject(err)
    }
  })
}

ipcMain.on('mcp:response', (event, payload) => {
  const pending = pendingMcp.get(payload?.id)
  if (!pending) return
  if (mainWindow && event.sender !== mainWindow.webContents) return
  clearTimeout(pending.timer)
  pendingMcp.delete(payload.id)
  pending.resolve(payload.response)
})

function ensureMcpBridge() {
  if (mcpBridge) return mcpBridge
  mcpBridge = createMcpBridge({
    invokeRenderer,
    getVersion: () => app.getVersion(),
    getConfig: () => {
      if (app.isPackaged) {
        const command = process.platform === 'linux' && process.env.APPIMAGE
          ? process.env.APPIMAGE
          : process.execPath
        return { command, args: ['--mcp'] }
      }
      return { command: process.execPath, args: [app.getAppPath(), '--mcp'] }
    },
    settingsPath: path.join(app.getPath('userData'), 'mcp-settings.json'),
    log: console,
  })
  return mcpBridge
}

ipcMain.handle('mcp:info', () => ensureMcpBridge().info())
ipcMain.handle('mcp:set-enabled', (_event, enabled) => ensureMcpBridge().setEnabled(Boolean(enabled)))

const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.json': 'application/json', '.html': 'text/html', '.txt': 'text/plain', '.md': 'text/markdown',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
}

function resolveBridgePath(input) {
  const raw = String(input ?? '').trim()
  if (!raw) throw new Error('A file path is required')
  if (raw.includes('\0')) throw new Error('Invalid file path')
  if (path.isAbsolute(raw)) return path.normalize(raw)
  return path.join(app.getPath('documents'), raw)
}

ipcMain.handle('mcp:fs-read', async (_event, payload) => {
  const file = resolveBridgePath(payload?.path)
  const buffer = await fsp.readFile(file)
  const ext = path.extname(file).toLowerCase()
  const mime = MIME_BY_EXT[ext] || 'application/octet-stream'
  const encoding = payload?.encoding === 'dataUrl' || payload?.encoding === 'base64' ? payload.encoding : 'utf8'
  let data
  if (encoding === 'dataUrl') data = `data:${mime};base64,${buffer.toString('base64')}`
  else if (encoding === 'base64') data = buffer.toString('base64')
  else data = buffer.toString('utf8')
  return { path: file, size: buffer.length, mime, data }
})

ipcMain.handle('mcp:fs-write', async (_event, payload) => {
  const file = resolveBridgePath(payload?.path)
  const raw = payload?.data
  if (raw == null) throw new Error('No file data provided')
  let buffer
  if (typeof raw === 'string') buffer = Buffer.from(raw, payload?.encoding === 'base64' ? 'base64' : 'utf8')
  else if (Buffer.isBuffer(raw)) buffer = raw
  else if (ArrayBuffer.isView(raw)) buffer = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  else if (raw instanceof ArrayBuffer) buffer = Buffer.from(raw)
  else buffer = Buffer.from(String(raw), 'utf8')
  await fsp.mkdir(path.dirname(file), { recursive: true })
  await fsp.writeFile(file, buffer)
  return { path: file, bytes: buffer.length }
})

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 980,
    minWidth: 960,
    minHeight: 600,
    frame: false,
    backgroundColor: '#d4d4d4',
    icon: path.join(__dirname, '..', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // Long MCP exports keep rendering while the window is in the background.
      backgroundThrottling: false,
    },
  })

  Menu.setApplicationMenu(null)
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    for (const [id, pending] of pendingMcp) {
      clearTimeout(pending.timer)
      pending.reject(new Error('The Animate editor window closed'))
      pendingMcp.delete(id)
    }
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    win.loadURL('app://./index.html')
  }

  win.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('[animate] failed to load:', code, description)
  })
  win.webContents.on('did-finish-load', async () => {
    console.log('[animate] loaded:', win.webContents.getTitle())
    try {
      const info = await win.webContents.executeJavaScript(
        `({ root: document.getElementById('root')?.children.length ?? -1, screen: document.querySelector('.home-screen') ? 'home' : document.querySelector('.simple-workspace') ? 'simple' : 'pro', canvas: !!document.querySelector('canvas'), theme: document.querySelector('.app-shell')?.className, tools: document.querySelectorAll('.tool-btn, .simple-tool').length })`
      )
      console.log('[animate] render check:', JSON.stringify(info))
    } catch (err) {
      console.error('[animate] render check failed:', err)
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })
}

ipcMain.on('win:minimize', ({ sender }) => BrowserWindow.fromWebContents(sender)?.minimize())
ipcMain.on('win:maximize', ({ sender }) => {
  const win = BrowserWindow.fromWebContents(sender)
  if (!win) return
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
})
ipcMain.on('win:close', ({ sender }) => BrowserWindow.fromWebContents(sender)?.close())

/* ------------------------------------------------------------------ *
 * iPad drawing pad
 * ------------------------------------------------------------------ */

const drawingPad = createDrawingPad({
  getWindow: () => mainWindow,
  pagePath: path.join(__dirname, 'pad.html'),
})

ipcMain.handle('pad:start', () => drawingPad.start())
ipcMain.handle('pad:stop', () => drawingPad.stop())
ipcMain.handle('pad:info', () => drawingPad.status())
ipcMain.on('pad:meta', (_event, meta) => drawingPad.setMeta(meta))
ipcMain.on('pad:brushes', (_event, brushes) => drawingPad.setBrushes(brushes))

app.on('before-quit', () => {
  drawingPad.stop().catch(() => {})
  if (mcpBridge) mcpBridge.stop().catch(() => {})
})

/* ------------------------------------------------------------------ *
 * Video / image export
 * ------------------------------------------------------------------ */

function ffmpegPath() {
  try {
    const bundled = require('ffmpeg-static')
    if (bundled && fs.existsSync(bundled)) return bundled
  } catch (err) {
    console.warn('[animate] ffmpeg-static unavailable:', err.message)
  }
  const unpacked = path.join(
    process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'ffmpeg-static',
    process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
  )
  if (fs.existsSync(unpacked)) return unpacked
  return 'ffmpeg'
}

function safeFileName(name) {
  return String(name || 'Animation').replace(/[<>:"\\|?*\x00-\x1f]/g, '_').slice(0, 80) || 'Animation'
}

const EXPORT_FORMATS = {
  mp4: { ext: 'mp4', name: 'MP4 video', mime: 'video/mp4' },
  webm: { ext: 'webm', name: 'WebM video', mime: 'video/webm' },
  mkv: { ext: 'mkv', name: 'Matroska video', mime: 'video/x-matroska' },
  mov: { ext: 'mov', name: 'QuickTime movie', mime: 'video/quicktime' },
  avi: { ext: 'avi', name: 'AVI video', mime: 'video/x-msvideo' },
  gif: { ext: 'gif', name: 'Animated GIF', mime: 'image/gif' },
  apng: { ext: 'png', name: 'Animated PNG', mime: 'image/png' },
}

function ffmpegArgs(format, payload, inputPattern, output, audioFile = null) {
  const q = Math.max(0, Math.min(100, payload.quality ?? 85))
  const h264Crf = Math.round(40 - q * 0.24)
  const vp9Crf = Math.round(45 - q * 0.35)
  const mpegQ = Math.round(31 - q * 0.29)
  const preset = q >= 90 ? 'slow' : 'medium'
  const withAudio = Boolean(audioFile) && ['mp4', 'mkv', 'mov', 'webm'].includes(format)
  const base = ['-y', '-framerate', String(payload.fps || 24), '-i', inputPattern]
  const audioArgs = []
  if (withAudio) {
    const delayMs = Math.max(0, Math.round((payload.audioDelaySeconds || 0) * 1000))
    const volume = Math.max(0, Math.min(4, payload.audioVolume ?? 1))
    base.push('-i', audioFile)
    // Ensure the mix survives even when the audio track is shorter than the
    // timeline (apad) and trim any tail at the end of the video (-t below).
    base.push('-filter_complex', `[1:a]volume=${volume.toFixed(3)},adelay=${delayMs}|${delayMs},apad=whole_dur=${Math.max(0.01, (payload.totalSeconds || 0))}[aud]`)
    audioArgs.push('-map', '0:v:0', '-map', '[aud]')
  }

  switch (format) {
    case 'mp4':
      return [
        ...base, '-c:v', 'libx264', '-preset', preset, '-crf', String(h264Crf), '-pix_fmt', 'yuv420p',
        ...(q >= 90 ? ['-tune', 'film'] : []), ...audioArgs,
        ...(withAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000'] : []),
        ...(withAudio && payload.totalSeconds ? ['-t', String(payload.totalSeconds)] : []),
        '-movflags', '+faststart', output,
      ]
    case 'mkv':
      return [
        ...base, '-c:v', 'libx264', '-preset', preset, '-crf', String(h264Crf), '-pix_fmt', 'yuv420p', ...audioArgs,
        ...(withAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', ...(payload.totalSeconds ? ['-t', String(payload.totalSeconds)] : [])] : []),
        output,
      ]
    case 'mov':
      return [
        ...base, '-c:v', 'libx264', '-preset', preset, '-crf', String(h264Crf), '-pix_fmt', 'yuv420p', ...audioArgs,
        ...(withAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', ...(payload.totalSeconds ? ['-t', String(payload.totalSeconds)] : [])] : []),
        output,
      ]
    case 'webm':
      return [
        ...base, '-c:v', 'libvpx-vp9', '-crf', String(vp9Crf), '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p', ...audioArgs,
        ...(withAudio ? ['-c:a', 'libopus', '-b:a', '160k', ...(payload.totalSeconds ? ['-t', String(payload.totalSeconds)] : [])] : []),
        output,
      ]
    case 'avi':
      return [...base, '-c:v', 'mpeg4', '-q:v', String(mpegQ), '-pix_fmt', 'yuv420p', output]
    case 'gif':
      return [...base, '-filter_complex', '[0:v]split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse', '-loop', String(payload.loop ?? 0), output]
    case 'apng':
      return [...base, '-c:v', 'apng', '-plays', String(payload.loop ?? 0), '-f', 'apng', output]
    default:
      return [...base, output]
  }
}

function runFFmpeg(binary, args, totalSeconds, sender) {
  return new Promise((resolve, reject) => {
    // -progress is an output option, so insert it before the output filename.
    const withProgress = [...args.slice(0, -1), '-progress', 'pipe:1', '-nostats', args[args.length - 1]]
    const proc = spawn(binary, withProgress, { windowsHide: true })
    let stderr = ''
    const progress = (fraction) => {
      if (!sender.isDestroyed()) sender.send('export:progress', fraction)
    }
    proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000) })
    proc.stdout.on('data', (chunk) => {
      const match = chunk.toString().match(/out_time_ms=(\d+)/)
      if (match && totalSeconds > 0) {
        const fraction = Math.min(0.99, Number(match[1]) / 1e6 / totalSeconds)
        progress(fraction)
      }
    })
    proc.on('error', (err) => reject(new Error(`Could not start ffmpeg: ${err.message}`)))
    proc.on('close', (code) => {
      if (code === 0) { progress(1); resolve() }
      else reject(new Error(stderr.trim().split('\n').slice(-4).join('\n') || `ffmpeg exited with code ${code}`))
    })
  })
}

ipcMain.handle('export:video', async (event, payload) => {
  const format = String(payload.format || 'mp4')
  const safe = safeFileName(payload.name)
  const frames = payload.frames || []
  if (!frames.length) return { cancelled: false, message: 'There are no frames to export' }

  const explicitPath = typeof payload.outputPath === 'string' && payload.outputPath.trim()
    ? resolveBridgePath(payload.outputPath)
    : null

  if (format === 'pngseq') {
    let folder = explicitPath
    if (!folder) {
      const picked = await dialog.showOpenDialog({
        title: 'Choose a folder for the image sequence',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (picked.canceled) return { cancelled: true }
      folder = picked.filePaths[0]
    }
    try {
      await fsp.mkdir(folder, { recursive: true })
      for (let i = 0; i < frames.length; i++) {
        await fsp.writeFile(path.join(folder, `${safe}_${String(i).padStart(5, '0')}.png`), Buffer.from(frames[i]))
      }
      return { cancelled: false, path: folder, frames: frames.length }
    } catch (err) {
      return { cancelled: false, message: err.message }
    }
  }

  const spec = EXPORT_FORMATS[format]
  if (!spec) return { cancelled: false, message: `Unsupported format: ${format}` }

  let output = explicitPath
  if (!output) {
    const saved = await dialog.showSaveDialog({
      title: `Export ${spec.name}`,
      defaultPath: path.join(app.getPath('videos'), `${safe}.${spec.ext}`),
      filters: [{ name: spec.name, extensions: [spec.ext] }, { name: 'All files', extensions: ['*'] }],
    })
    if (saved.canceled) return { cancelled: true }
    output = saved.filePath
  } else {
    try { await fsp.mkdir(path.dirname(output), { recursive: true }) } catch { /* ignore */ }
  }

  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'animate-export-'))
  try {
    // Video formats use fast JPEG intermediates; PNG sequences stay lossless.
    const frameExt = payload.frameFormat === 'jpeg' ? 'jpg' : 'png'
    for (let i = 0; i < frames.length; i++) {
      await fsp.writeFile(path.join(tmp, `frame_${String(i).padStart(5, '0')}.${frameExt}`), Buffer.from(frames[i]))
    }
    // Optional audio bed: decode a data URL (from the project audio track)
    // into a real file so FFmpeg can mux it with the rendered frames.
    let audioFile = null
    const audioSrc = typeof payload.audioSrc === 'string' ? payload.audioSrc : ''
    if (audioSrc.startsWith('data:')) {
      const comma = audioSrc.indexOf(',')
      const header = comma > 5 ? audioSrc.slice(5, comma) : ''
      const mime = header.split(';')[0].trim().toLowerCase()
      const extByMime = {
        'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3',
        'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
        'audio/webm': 'webm', 'audio/flac': 'flac',
      }
      audioFile = path.join(tmp, `audio.${extByMime[mime] || 'bin'}`)
      await fsp.writeFile(audioFile, Buffer.from(audioSrc.slice(comma + 1), 'base64'))
    }
    const stagedOutput = path.join(tmp, `output.${spec.ext}`)
    const exportPayload = {
      ...payload,
      totalSeconds: frames.length / Math.max(1, payload.fps || 24),
    }
    const args = ffmpegArgs(format, exportPayload, path.join(tmp, `frame_%05d.${frameExt}`), stagedOutput, audioFile)
    const seconds = frames.length / Math.max(1, payload.fps || 24)
    await runFFmpeg(ffmpegPath(), args, seconds, event.sender)
    // Only overwrite the user's chosen file after encoding succeeds.
    await fsp.copyFile(stagedOutput, output)
    return { cancelled: false, path: output, audioIncluded: Boolean(audioFile && ['mp4', 'mkv', 'mov', 'webm'].includes(format)) }
  } catch (err) {
    console.error('[animate] export failed:', err.message)
    return { cancelled: false, message: err.message }
  } finally {
    try { await fsp.rm(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

app.whenReady().then(() => {
  protocol.registerFileProtocol('app', (request, callback) => {
    const urlPath = decodeURIComponent(request.url.replace(/^app:\/\//, '').split('?')[0])
    callback({ path: path.normalize(path.join(dist, urlPath || 'index.html')) })
  })
  const bridge = ensureMcpBridge()
  if (bridge.enabled) bridge.start().catch((err) => console.warn('[mcp] start failed:', err.message))
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

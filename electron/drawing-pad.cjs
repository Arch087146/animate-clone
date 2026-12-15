/* ------------------------------------------------------------------ *
 * iPad drawing pad: a tiny LAN-only server that streams pointer input
 * from a Safari page into the renderer. It never touches the internet:
 * it binds to one private LAN address, rejects non-private peers, and
 * every request must carry the per-session token.
 * ------------------------------------------------------------------ */

const http = require('node:http')
const crypto = require('node:crypto')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')

const PORT_CANDIDATES = [47615, 47616, 47617, 47618, 47619]

const isPrivateAddress = (address) => {
  if (!address) return false
  const ip = address.replace(/^::ffff:/i, '')
  if (ip === '127.0.0.1' || ip === '::1') return true
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return false
  const [a, b] = parts
  return a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
}

const isPrivateIPv4 = (address) => {
  if (!address) return false
  const parts = String(address).split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return false
  const [a, b] = parts
  return a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
}

/** Private IPv4 addresses on real network adapters, best first. */
function lanAddresses() {
  const found = []
  const interfaces = os.networkInterfaces()
  for (const [name, list] of Object.entries(interfaces)) {
    if (/^(docker|veth|br-|virbr|vmnet|vboxnet|tun|tap|wg|utun|zt|tailscale|lo)/i.test(name)) continue
    for (const info of list || []) {
      if (info.internal) continue
      if (info.family !== 'IPv4' && info.family !== 4) continue
      if (!isPrivateIPv4(info.address)) continue
      found.push({ address: info.address, name })
    }
  }
  const rank = (address) => (address.startsWith('192.168.') ? 0 : address.startsWith('10.') ? 1 : 2)
  found.sort((a, b) => rank(a.address) - rank(b.address))
  const seen = new Set()
  return found.filter((item) => {
    if (seen.has(item.address)) return false
    seen.add(item.address)
    return true
  })
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('Body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function safePoint(raw) {
  if (!raw || typeof raw !== 'object') return null
  const x = Number(raw.x)
  const y = Number(raw.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const point = { x: clamp(x, -0.1, 1.1), y: clamp(y, -0.1, 1.1) }
  const pressure = Number(raw.p)
  if (Number.isFinite(pressure)) point.p = clamp(pressure, 0, 1)
  return point
}

function safeStyle(raw) {
  const style = raw && typeof raw === 'object' ? raw : {}
  const color = typeof style.color === 'string' && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : '#111111'
  const size = Number(style.size)
  const opacity = Number(style.opacity)
  const brush = typeof style.brush === 'string' && /^[a-z0-9_-]{1,80}$/i.test(style.brush) ? style.brush : 'basic-pen'
  return {
    color,
    size: Number.isFinite(size) ? clamp(size, 0.5, 200) : 6,
    opacity: Number.isFinite(opacity) ? clamp(opacity, 0.05, 1) : 1,
    brush,
  }
}

const BRUSH_FAMILIES = new Set(['Built-in', 'Krita CC0', 'CC0'])
const BRUSH_ID = /^[a-z0-9_-]{1,80}$/i
const PREVIEW_DATA = /^data:image\/png;base64,[a-z0-9+/=]+$/i

function safeBrush(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (typeof raw.id !== 'string' || !BRUSH_ID.test(raw.id)) return null
  if (typeof raw.name !== 'string' || !raw.name.trim()) return null
  const preview = typeof raw.preview === 'string' && raw.preview.length <= 200_000 && PREVIEW_DATA.test(raw.preview)
    ? raw.preview
    : ''
  return {
    id: raw.id,
    name: raw.name.trim().slice(0, 120),
    family: BRUSH_FAMILIES.has(raw.family) ? raw.family : 'CC0',
    category: typeof raw.category === 'string' ? raw.category.slice(0, 60) : 'Brushes',
    preview,
  }
}

function createDrawingPad({ getWindow, pagePath, log = console }) {
  let server = null
  let token = ''
  let port = 0
  let host = ''
  let addresses = []
  let brushes = []
  let meta = {
    width: 1920, height: 1080, name: 'Animation',
    frame: 0, totalFrames: 1, background: '#ffffff',
  }
  const clients = new Map()
  let clientSeq = 0
  let lastClientAt = 0

  const status = () => ({
    running: Boolean(server),
    port,
    host,
    addresses,
    url: server ? `http://${host}:${port}/?t=${token}` : '',
    clients: clients.size,
    connected: clients.size > 0,
    lastClientAt,
  })

  const notifyStatus = () => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send('pad:status', status())
  }

  const writeEvent = (res, payload) => {
    try {
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    } catch {
      /* client went away */
    }
  }

  const broadcast = (payload) => {
    for (const res of clients.values()) writeEvent(res, payload)
  }

  const setMeta = (next) => {
    if (!next || typeof next !== 'object') return
    meta = {
      ...meta,
      ...(Number.isFinite(Number(next.width)) ? { width: clamp(Number(next.width), 1, 20000) } : {}),
      ...(Number.isFinite(Number(next.height)) ? { height: clamp(Number(next.height), 1, 20000) } : {}),
      ...(typeof next.name === 'string' ? { name: next.name.slice(0, 120) } : {}),
      ...(Number.isFinite(Number(next.frame)) ? { frame: Math.max(0, Number(next.frame)) } : {}),
      ...(Number.isFinite(Number(next.totalFrames)) ? { totalFrames: Math.max(1, Number(next.totalFrames)) } : {}),
      ...(typeof next.background === 'string' && /^#[0-9a-f]{3,8}$/i.test(next.background) ? { background: next.background } : {}),
    }
    broadcast({ type: 'meta', meta })
  }

  const setBrushes = (list) => {
    brushes = Array.isArray(list) ? list.slice(0, 400).map(safeBrush).filter(Boolean) : []
    broadcast({ type: 'brushes', count: brushes.length })
  }

  const authorized = (req, url) => {
    const supplied = url.searchParams.get('t') || req.headers['x-pad-token'] || ''
    const expected = token
    if (!expected || typeof supplied !== 'string') return false
    const a = Buffer.from(supplied)
    const b = Buffer.from(expected)
    if (a.length !== b.length) return false
    if (!crypto.timingSafeEqual(a, b)) return false
    return isPrivateAddress(req.socket.remoteAddress)
  }

  const sendJson = (res, code, payload) => {
    const body = JSON.stringify(payload)
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(body)
  }

  const handleStroke = async (req, res) => {
    const body = JSON.parse(await readBody(req))
    const phase = body.phase
    if (!['start', 'move', 'end', 'cancel'].includes(phase)) {
      sendJson(res, 400, { error: 'Unknown stroke phase' })
      return
    }
    const win = getWindow()
    if (!win || win.isDestroyed()) {
      sendJson(res, 503, { error: 'Animate is not ready' })
      return
    }
    const points = Array.isArray(body.points) ? body.points.slice(0, 4096).map(safePoint).filter(Boolean) : []
    if (!points.length) {
      sendJson(res, 400, { error: 'No points' })
      return
    }
    const id = typeof body.id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(body.id) ? body.id : crypto.randomUUID()
    win.webContents.send('pad:input', {
      type: 'stroke',
      phase,
      id,
      points,
      style: safeStyle(body.style),
    })
    lastClientAt = Date.now()
    sendJson(res, 200, { ok: true })
  }

  const handleAction = async (req, res) => {
    const body = JSON.parse(await readBody(req, 16 * 1024))
    if (body.action !== 'undo' && body.action !== 'redo') {
      sendJson(res, 400, { error: 'Unknown action' })
      return
    }
    const win = getWindow()
    if (!win || win.isDestroyed()) {
      sendJson(res, 503, { error: 'Animate is not ready' })
      return
    }
    win.webContents.send('pad:input', { type: 'action', action: body.action })
    lastClientAt = Date.now()
    sendJson(res, 200, { ok: true })
  }

  const handle = async (req, res) => {
    const url = new URL(req.url || '/', 'http://pad.local')
    if (!authorized(req, url)) {
      sendJson(res, 403, { error: 'Not allowed' })
      return
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      let html
      try {
        html = await fs.promises.readFile(pagePath, 'utf8')
      } catch (error) {
        log.error('[pad] could not read pad page:', error.message)
        sendJson(res, 500, { error: 'Pad page missing' })
        return
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      res.end(html)
      return
    }

    if (req.method === 'GET' && url.pathname === '/meta') {
      sendJson(res, 200, meta)
      return
    }

    if (req.method === 'GET' && url.pathname === '/brushes') {
      sendJson(res, 200, { brushes })
      return
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.write('retry: 1500\n\n')
      const id = ++clientSeq
      clients.set(id, res)
      lastClientAt = Date.now()
      writeEvent(res, { type: 'hello', meta })
      const ping = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* ignore */ }
      }, 15000)
      notifyStatus()
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(id)
        notifyStatus()
      })
      return
    }

    if (req.method === 'POST' && url.pathname === '/stroke') {
      await handleStroke(req, res)
      return
    }

    if (req.method === 'POST' && url.pathname === '/action') {
      await handleAction(req, res)
      return
    }

    sendJson(res, 404, { error: 'Not found' })
  }

  const start = async () => {
    if (server) return status()
    token = crypto.randomBytes(18).toString('base64url')
    addresses = lanAddresses()
    host = addresses[0]?.address || '127.0.0.1'

    let lastError = null
    for (const candidate of PORT_CANDIDATES) {
      const next = http.createServer((req, res) => {
        handle(req, res).catch((error) => {
          if (!res.headersSent) sendJson(res, 500, { error: 'Pad server error' })
          log.warn('[pad] request failed:', error.message)
        })
      })
      next.on('clientError', (_error, socket) => socket.destroy())
      try {
        await listen(next, candidate, host)
        server = next
        port = candidate
        break
      } catch (error) {
        lastError = error
        next.close()
      }
    }
    if (!server) {
      throw new Error(lastError?.code === 'EADDRINUSE'
        ? 'The drawing pad port is already in use'
        : `Could not start the drawing pad on ${host}`)
    }
    server.on('error', (error) => log.warn('[pad] server error:', error.message))
    log.log(`[pad] listening on http://${host}:${port}`)
    notifyStatus()
    return status()
  }

  const stop = async () => {
    for (const res of clients.values()) {
      try { res.end() } catch { /* ignore */ }
    }
    clients.clear()
    const running = server
    server = null
    port = 0
    token = ''
    if (running) {
      await new Promise((resolve) => running.close(() => resolve()))
      log.log('[pad] stopped')
    }
    notifyStatus()
    return status()
  }

  return { start, stop, status, setMeta, setBrushes, isPrivateAddress }
}

module.exports = { createDrawingPad, isPrivateAddress, lanAddresses, pagePath: path.join(__dirname, 'pad.html') }

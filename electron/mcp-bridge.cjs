/* ------------------------------------------------------------------ *
 * Local MCP bridge: a loopback-only HTTP endpoint that carries tool
 * calls from the stdio MCP server (or a custom local agent) into the
 * running Electron renderer. Every /invoke request must present the
 * random per-session bearer token, and the endpoint never binds to a
 * non-loopback address.
 * ------------------------------------------------------------------ */

const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const HOST = '127.0.0.1'
const PORT_CANDIDATES = Array.from({ length: 20 }, (_, index) => 47630 + index)
const MAX_BODY_BYTES = 64 * 1024 * 1024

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

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('Request body is too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  if (left.length !== right.length) return false
  return crypto.timingSafeEqual(left, right)
}

function defaultDiscoveryFile() {
  if (process.env.ANIMATE_MCP_DISCOVERY_FILE) return path.resolve(process.env.ANIMATE_MCP_DISCOVERY_FILE)
  return path.join(os.homedir(), '.animate', 'mcp.json')
}

function createMcpBridge({
  invokeRenderer,
  getVersion = () => '0.0.0',
  getConfig = () => ({ command: '', args: [] }),
  settingsPath = '',
  discoveryFile = defaultDiscoveryFile(),
  log = console,
}) {
  let server = null
  let port = 0
  let token = ''
  let enabled = true
  let startedAt = 0
  let lastRequestAt = 0
  let requestCount = 0
  let error = ''
  let starting = null

  const loadSettings = () => {
    try {
      if (!settingsPath || !fs.existsSync(settingsPath)) return
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'))
      if (typeof parsed?.enabled === 'boolean') enabled = parsed.enabled
    } catch (err) {
      log.warn('[mcp] could not read settings:', err.message)
    }
  }

  const saveSettings = () => {
    try {
      if (!settingsPath) return
      fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
      fs.writeFileSync(settingsPath, JSON.stringify({ enabled }, null, 2))
    } catch (err) {
      log.warn('[mcp] could not save settings:', err.message)
    }
  }

  const config = () => {
    const cfg = getConfig() || {}
    const entry = {
      command: String(cfg.command || ''),
      args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
    }
    const standardDiscovery = path.join(os.homedir(), '.animate', 'mcp.json')
    if (path.resolve(discoveryFile) !== path.resolve(standardDiscovery)) {
      return {
        mcpServers: {
          animate: { ...entry, env: { ANIMATE_MCP_DISCOVERY_FILE: discoveryFile } },
        },
      }
    }
    return { mcpServers: { animate: entry } }
  }

  const info = () => {
    const cfg = config()
    return {
      enabled,
      running: Boolean(server),
      host: HOST,
      port,
      url: server ? `http://${HOST}:${port}` : '',
      token: server ? token : '',
      pid: process.pid,
      version: String(getVersion()),
      startedAt,
      lastRequestAt,
      requestCount,
      error,
      discoveryFile,
      config: cfg,
      configJson: JSON.stringify(cfg, null, 2),
    }
  }

  const writeDiscovery = () => {
    try {
      fs.mkdirSync(path.dirname(discoveryFile), { recursive: true, mode: 0o700 })
      fs.writeFileSync(discoveryFile, JSON.stringify({
        url: `http://${HOST}:${port}`,
        host: HOST,
        port,
        token,
        pid: process.pid,
        version: String(getVersion()),
        startedAt: new Date(startedAt).toISOString(),
      }, null, 2), { mode: 0o600 })
      try { fs.chmodSync(discoveryFile, 0o600) } catch { /* Windows ignores chmod */ }
    } catch (err) {
      log.warn('[mcp] could not write discovery file:', err.message)
    }
  }

  const removeDiscovery = () => {
    try {
      if (!discoveryFile || !fs.existsSync(discoveryFile)) return
      const parsed = JSON.parse(fs.readFileSync(discoveryFile, 'utf8'))
      if (parsed?.pid === process.pid) fs.unlinkSync(discoveryFile)
    } catch { /* ignore */ }
  }

  const sendJson = (res, code, payload) => {
    const body = JSON.stringify(payload)
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body),
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(body)
  }

  const authorized = (req) => {
    const auth = String(req.headers.authorization || '')
    const supplied = auth.startsWith('Bearer ')
      ? auth.slice(7).trim()
      : String(req.headers['x-animate-token'] || '')
    return tokensEqual(supplied, token)
  }

  const handle = async (req, res) => {
    const url = new URL(req.url || '/', `http://${HOST}:${port || 1}`)
    const hostHeader = String(req.headers.host || '').toLowerCase()
    if (hostHeader && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(hostHeader)) {
      sendJson(res, 403, { ok: false, error: 'MCP bridge only accepts loopback requests' })
      return
    }
    if (req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(req.headers.origin))) {
      sendJson(res, 403, { ok: false, error: 'Cross-origin requests are not allowed' })
      return
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, name: 'Animate', version: String(getVersion()), mcp: true })
      return
    }
    if (req.method !== 'POST' || (url.pathname !== '/invoke' && url.pathname !== '/mcp')) {
      sendJson(res, 404, { ok: false, error: 'Not found' })
      return
    }
    if (!authorized(req)) {
      sendJson(res, 401, { ok: false, error: 'Missing or invalid MCP token' })
      return
    }
    let payload
    try {
      const raw = await readBody(req)
      payload = JSON.parse(raw || '{}')
    } catch (err) {
      sendJson(res, 400, { ok: false, error: `Invalid request body: ${err.message}` })
      return
    }
    const name = typeof payload?.name === 'string' ? payload.name : ''
    if (!name) {
      sendJson(res, 400, { ok: false, error: 'A tool name is required' })
      return
    }
    const args = payload.args && typeof payload.args === 'object' && !Array.isArray(payload.args) ? payload.args : {}
    requestCount += 1
    lastRequestAt = Date.now()
    try {
      const response = await invokeRenderer(name, args)
      if (response && typeof response === 'object' && 'ok' in response) sendJson(res, 200, response)
      else sendJson(res, 200, { ok: true, result: response })
    } catch (err) {
      sendJson(res, 200, { ok: false, error: err?.message || String(err) })
    }
  }

  const start = async () => {
    if (server) return info()
    if (starting) return starting
    starting = (async () => {
      token = crypto.randomBytes(32).toString('hex')
      error = ''
      const preferred = Number(process.env.ANIMATE_MCP_PORT)
      const candidates = Number.isInteger(preferred) && preferred > 0
        ? [preferred, ...PORT_CANDIDATES.filter((candidate) => candidate !== preferred)]
        : PORT_CANDIDATES
      let lastError = null
      for (const candidate of candidates) {
        const next = http.createServer((req, res) => {
          handle(req, res).catch((err) => {
            if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'MCP bridge error' })
            log.warn('[mcp] request failed:', err.message)
          })
        })
        next.on('clientError', (_err, socket) => socket.destroy())
        // Long exports can render for many minutes; do not let Node's default
        // 5-minute request timeout cut the response off mid-export.
        next.requestTimeout = 0
        next.headersTimeout = 60_000
        next.keepAliveTimeout = 65_000
        try {
          await listen(next, candidate, HOST)
          server = next
          port = candidate
          break
        } catch (err) {
          lastError = err
          try { next.close() } catch { /* ignore */ }
        }
      }
      if (!server) {
        error = lastError?.code === 'EADDRINUSE'
          ? 'No free local MCP port was found (47630-47649 are in use)'
          : `Could not start the MCP bridge: ${lastError?.message || 'unknown error'}`
        log.warn('[mcp]', error)
        return info()
      }
      startedAt = Date.now()
      server.on('error', (err) => {
        error = err.message
        log.warn('[mcp] server error:', err.message)
      })
      writeDiscovery()
      log.log(`[mcp] local bridge listening on http://${HOST}:${port}`)
      return info()
    })()
    try {
      return await starting
    } finally {
      starting = null
    }
  }

  const stop = async () => {
    const running = server
    server = null
    const previousPort = port
    port = 0
    token = ''
    startedAt = 0
    if (running) {
      await new Promise((resolve) => running.close(() => resolve()))
      log.log('[mcp] local bridge stopped')
    }
    removeDiscovery()
    return info()
  }

  const setEnabled = async (value) => {
    enabled = Boolean(value)
    saveSettings()
    if (enabled) await start()
    else await stop()
    return info()
  }

  loadSettings()

  return {
    start,
    stop,
    info,
    setEnabled,
    config,
    get enabled() { return enabled },
    get running() { return Boolean(server) },
    port: () => port,
  }
}

module.exports = {
  createMcpBridge,
  defaultDiscoveryFile,
  HOST,
  PORT_CANDIDATES,
}

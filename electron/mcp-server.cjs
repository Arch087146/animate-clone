/* ------------------------------------------------------------------ *
 * Animate stdio MCP server.
 *
 * Spawned by MCP clients (or by the Animate executable with `--mcp`).
 * Speaks newline-delimited JSON-RPC on stdin/stdout and forwards tool
 * calls to the running Animate desktop app over the authenticated
 * loopback bridge (electron/mcp-bridge.cjs). Logs go to stderr only so
 * stdout stays a clean JSON-RPC stream.
 * ------------------------------------------------------------------ */

const readline = require('node:readline')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { TOOLS, INSTRUCTIONS, PROMPTS, promptText } = require('./mcp-tools.cjs')

const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']
const SERVER_VERSION = '1.0.0'

function discoveryFile() {
  if (process.env.ANIMATE_MCP_DISCOVERY_FILE) return path.resolve(process.env.ANIMATE_MCP_DISCOVERY_FILE)
  return path.join(os.homedir(), '.animate', 'mcp.json')
}

function readDiscovery() {
  const file = discoveryFile()
  if (!fs.existsSync(file)) {
    throw new Error('Animate is not running with the MCP server enabled. Open Animate, go to Preferences -> AI / MCP Server, and turn it on.')
  }
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    throw new Error(`Could not read Animate MCP discovery file (${file}): ${err.message}`)
  }
  if (!parsed || !parsed.port || !parsed.token) throw new Error(`Animate MCP discovery file is incomplete (${file})`)
  return parsed
}

function postInvoke(name, args) {
  return new Promise((resolve, reject) => {
    let info
    try { info = readDiscovery() } catch (err) { reject(err); return }
    const host = '127.0.0.1'
    const body = JSON.stringify({ name, args: args && typeof args === 'object' ? args : {} })
    const req = http.request({
      host,
      port: Number(info.port),
      path: '/invoke',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Authorization: `Bearer ${info.token}`,
      },
      timeout: 30 * 60 * 1000,
    }, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed
        try {
          parsed = JSON.parse(text || '{}')
        } catch {
          reject(new Error(`Animate returned an invalid response (HTTP ${res.statusCode})`))
          return
        }
        if (res.statusCode === 401) {
          reject(new Error('Animate rejected the MCP token. Restart Animate or toggle the MCP server off and on to refresh discovery.'))
          return
        }
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(parsed.error || `Animate MCP bridge returned HTTP ${res.statusCode}`))
          return
        }
        resolve(parsed)
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error('Timed out waiting for Animate to answer'))
    })
    req.on('error', (err) => {
      if (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET') {
        reject(new Error('Could not reach the running Animate app. Make sure Animate is open (and not still starting up).'))
      } else reject(err)
    })
    req.end(body)
  })
}

function cleanResult(result) {
  if (result && typeof result === 'object' && typeof result.__imageBase64 === 'string') {
    const { __imageBase64, mimeType, ...rest } = result
    return {
      content: [
        { type: 'image', data: __imageBase64, mimeType: typeof mimeType === 'string' ? mimeType : 'image/png' },
        { type: 'text', text: JSON.stringify(rest, null, 2) },
      ],
    }
  }
  return { content: [{ type: 'text', text: JSON.stringify(result ?? null, null, 2) }] }
}

async function callTool(name, args) {
  try {
    const response = await postInvoke(name, args)
    if (!response || response.ok === false) {
      const message = response?.error || `Tool ${name} failed`
      return { content: [{ type: 'text', text: String(message) }], isError: true }
    }
    return cleanResult(response.result)
  } catch (err) {
    return { content: [{ type: 'text', text: err?.message || String(err) }], isError: true }
  }
}

function handleMessage(message) {
  if (Array.isArray(message)) return Promise.all(message.map(handleOne)).then((list) => list.filter(Boolean))
  return handleOne(message)
}

async function handleOne(message) {
  if (!message || typeof message !== 'object' || typeof message.method !== 'string') return null
  const { id, method, params = {} } = message
  const isNotification = id === undefined || id === null

  const reply = (result) => (isNotification ? null : { jsonrpc: '2.0', id, result })
  const fail = (code, text) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message: text } })

  try {
    switch (method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : '2024-11-05'
        return reply({
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            prompts: { listChanged: false },
            resources: { listChanged: false },
          },
          serverInfo: { name: 'animate', version: SERVER_VERSION },
          instructions: INSTRUCTIONS,
        })
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
      case 'notifications/roots/list_changed':
        return null
      case 'ping':
        return reply({})
      case 'tools/list':
        return reply({ tools: TOOLS })
      case 'tools/call': {
        const name = String(params?.name || '')
        if (!TOOLS.some((entry) => entry.name === name)) return fail(-32602, `Unknown tool: ${name}`)
        const result = await callTool(name, params?.arguments && typeof params.arguments === 'object' ? params.arguments : {})
        return reply(result)
      }
      case 'prompts/list':
        return reply({ prompts: PROMPTS })
      case 'prompts/get': {
        const name = String(params?.name || '')
        if (!PROMPTS.some((entry) => entry.name === name)) return fail(-32602, `Unknown prompt: ${name}`)
        return reply({
          description: PROMPTS.find((entry) => entry.name === name)?.description,
          messages: [{ role: 'user', content: { type: 'text', text: promptText(name, params?.arguments || {}) } }],
        })
      }
      case 'resources/list':
        return reply({ resources: [] })
      case 'resources/templates/list':
        return reply({ resourceTemplates: [] })
      default:
        if (method.startsWith('notifications/')) return null
        return fail(-32601, `Method not found: ${method}`)
    }
  } catch (err) {
    return fail(-32603, err?.message || String(err))
  }
}

function run() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  let chain = Promise.resolve()

  const send = (message) => {
    if (message === null || message === undefined) return
    process.stdout.write(JSON.stringify(message) + '\n')
  }

  rl.on('line', (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    chain = chain.then(() => handleMessage(parsed)).then((response) => {
      if (Array.isArray(response)) response.forEach(send)
      else send(response)
    }).catch((err) => {
      process.stderr.write(`[animate-mcp] ${err?.stack || err}\n`)
    })
  })
  rl.on('close', () => {
    chain.finally(() => process.exit(0))
  })
  process.stdin.on('error', () => {})
  process.stdout.on('error', () => {})
}

module.exports = { run, callTool, discoveryFile }

if (require.main === module) run()

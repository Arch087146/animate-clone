import { ART_HANDLERS } from './mcpArt'
import type { McpApi, McpArgs } from './mcpCore'
import { OUTPUT_HANDLERS } from './mcpOutput'
import { PROJECT_HANDLERS } from './mcpProject'

export type McpHandler = (api: McpApi, args: McpArgs) => Promise<unknown> | unknown

export const MCP_HANDLERS: Record<string, McpHandler> = {
  ...PROJECT_HANDLERS,
  ...ART_HANDLERS,
  ...OUTPUT_HANDLERS,
}

export type McpResponse = { ok: true; result: unknown } | { ok: false; error: string }

/** Runs one tool by name. Exported for tests and non-bridge callers. */
export async function invokeMcpTool(api: McpApi, name: string, rawArgs: unknown): Promise<McpResponse> {
  try {
    const handler = Object.prototype.hasOwnProperty.call(MCP_HANDLERS, name) ? MCP_HANDLERS[name] : undefined
    if (!handler) {
      const known = Object.keys(MCP_HANDLERS).sort().join(', ')
      return { ok: false, error: `Unknown tool "${name}". Available tools: ${known}` }
    }
    if (rawArgs !== undefined && rawArgs !== null && (typeof rawArgs !== 'object' || Array.isArray(rawArgs))) {
      return { ok: false, error: 'Tool arguments must be a JSON object' }
    }
    const args = (rawArgs ?? {}) as McpArgs
    const result = await handler(api, args)
    return { ok: true, result: result === undefined ? null : result }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Installs the renderer side of the Electron MCP bridge. Requests are queued
 * so two bridge calls can never mutate the project at the same time.
 */
export function installMcpBridge(api: McpApi): () => void {
  const subscribe = typeof window !== 'undefined' ? window.electronAPI?.onMcpRequest : undefined
  if (!subscribe) return () => undefined
  let tail: Promise<unknown> = Promise.resolve()
  const unsubscribe = subscribe((payload) => {
    const run = async (): Promise<McpResponse> => {
      const name = payload && typeof payload.name === 'string' ? payload.name : ''
      if (!name) return { ok: false, error: 'A tool name is required' }
      return invokeMcpTool(api, name, payload.args)
    }
    const next = tail.then(run, run)
    tail = next.catch(() => undefined)
    return next
  })
  return () => {
    try { unsubscribe?.() } catch { /* ignore */ }
  }
}

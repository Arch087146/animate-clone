import { useEffect, useState } from 'react'
import { Icon } from '../Icon'
import { useStore } from '../store'

type McpInfo = Awaited<ReturnType<NonNullable<Window['electronAPI']>['mcpInfo']>>

/** Animate-style Preferences dialog for the settings people change most. */
export function PreferencesDialog() {
  const { state, dispatch } = useStore()
  const { showPreferences } = state
  const [mcp, setMcp] = useState<McpInfo | null>(null)
  const [mcpBusy, setMcpBusy] = useState(false)
  const [mcpCopied, setMcpCopied] = useState('')

  const close = () => dispatch({ type: 'SET_PREFERENCES_OPEN', open: false })

  useEffect(() => {
    if (!showPreferences) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [showPreferences])

  useEffect(() => {
    if (!showPreferences) return
    const api = window.electronAPI
    if (!api?.mcpInfo) return
    let cancelled = false
    const refresh = () => {
      api.mcpInfo().then((info) => { if (!cancelled) setMcp(info) }).catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(refresh, 2000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [showPreferences])

  const toggleMcp = async () => {
    const api = window.electronAPI
    if (!api?.mcpSetEnabled || mcpBusy) return
    setMcpBusy(true)
    try {
      const info = await api.mcpSetEnabled(!(mcp?.enabled ?? true))
      setMcp(info)
      dispatch({ type: 'STATUS', message: info.enabled ? (info.running ? 'MCP server enabled' : 'MCP server enabled (could not start)') : 'MCP server disabled' })
    } catch (err) {
      dispatch({ type: 'STATUS', message: `MCP: ${(err as Error).message}` })
    } finally {
      setMcpBusy(false)
    }
  }

  const copyMcp = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      try { document.execCommand('copy') } catch { /* ignore */ }
      area.remove()
    }
    setMcpCopied(label)
    window.setTimeout(() => setMcpCopied(''), 1500)
  }

  if (!showPreferences) return null

  const toggle = (key: 'loop' | 'onionSkin' | 'showRulers' | 'showGrid' | 'snapToGrid' | 'showBones' | 'onionKeyframesOnly' | 'showTimeline', label: string, hint: string) => (
    <label className="preference-row pref-toggle">
      <input type="checkbox" data-label={label} checked={state[key]} onChange={() => dispatch({ type: 'TOGGLE', key })} />
      <span><b>{label}</b><small>{hint}</small></span>
    </label>
  )

  return (
    <div className="modal-backdrop preferences-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="preferences-modal" role="dialog" aria-label="Preferences">
        <div className="publish-titlebar">
          <Icon name="sliders" size={15} />
          <span>Preferences</span>
          <button title="Close" onClick={close}><Icon name="close" size={13} /></button>
        </div>

        <div className="preferences-body">
          <div className="preferences-section">
            <div className="panel-subhead">Appearance</div>
            <div className="preference-row">
              <label>Theme</label>
              <div className="pref-segment">
                {(['dark', 'light'] as const).map((theme) => (
                  <button key={theme} data-label={`${theme} theme`} className={state.theme === theme ? 'active' : ''}
                    onClick={() => dispatch({ type: 'SET_THEME', theme })}>
                    <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={13} /> {theme === 'dark' ? 'Dark' : 'Light'}
                  </button>
                ))}
              </div>
            </div>
            <div className="preference-row">
              <label>Interface</label>
              <div className="pref-segment">
                {([
                  { mode: 'simple', label: 'Simple', icon: 'beginner' },
                  { mode: 'paperPro', label: 'Pro', icon: 'pro' },
                  { mode: 'flip', label: 'Tablet', icon: 'grid' },
                  { mode: 'pro', label: 'Animate Pro', icon: 'pro' },
                ] as const).map((item) => (
                  <button key={item.mode} data-label={`${item.mode} mode`} className={state.mode === item.mode || (item.mode === 'simple' && state.mode === 'simpleNormal') || (item.mode === 'flip' && state.mode === 'flipPaper') ? 'active' : ''}
                    onClick={() => {
                      const paperSkin = state.mode === 'simple' || state.mode === 'paperPro' || state.mode === 'flipPaper'
                      if (item.mode === 'flip') {
                        if (state.mode !== 'flipPaper' && state.mode !== 'flip') localStorage.setItem('animate-flip-return', state.mode)
                        dispatch({ type: 'SET_MODE', mode: paperSkin ? 'flipPaper' : 'flip' })
                        return
                      }
                      if (item.mode === 'simple') {
                        dispatch({ type: 'SET_MODE', mode: paperSkin ? 'simple' : 'simpleNormal' })
                        return
                      }
                      dispatch({ type: 'SET_MODE', mode: item.mode })
                    }}>
                    <Icon name={item.icon} size={13} /> {item.label}
                  </button>
                ))}
              </div>
            </div>
            {toggle('showTimeline', 'Show Timeline', 'Dock the timeline at the bottom of the editor.')}
          </div>

          <div className="preferences-section">
            <div className="panel-subhead">Stage</div>
            {toggle('showRulers', 'Show Rulers', 'Display rulers along the top and left edges.')}
            {toggle('showGrid', 'Show Grid', 'Overlay a 20 px grid on the stage.')}
            {toggle('snapToGrid', 'Snap to Grid', 'Align shapes to grid intersections while drawing.')}
            {toggle('showBones', 'Show Bones', 'Display the armature overlay on the stage.')}
            <div className="preference-row">
              <label htmlFor="pref-fps">Frame rate</label>
              <input id="pref-fps" type="number" min="1" max="60" value={state.project.fps}
                onChange={(e) => dispatch({ type: 'SET_PROJECT_PROP', prop: 'fps', value: Math.max(1, Math.min(60, Number(e.target.value))) })} />
              <span>fps</span>
            </div>
            <div className="preference-row">
              <label htmlFor="pref-frames">Timeline length</label>
              <input id="pref-frames" type="number" min="1" max="1000" value={state.project.totalFrames}
                onChange={(e) => dispatch({ type: 'SET_PROJECT_PROP', prop: 'totalFrames', value: Number(e.target.value) })} />
              <span>frames</span>
            </div>
          </div>

          <div className="preferences-section mcp-preferences">
            <div className="panel-subhead">AI / MCP Server</div>
            {window.electronAPI?.mcpInfo ? (
              <>
                <label className="preference-row pref-toggle">
                  <input type="checkbox" data-label="MCP Server" checked={mcp?.enabled ?? true} disabled={!mcp || mcpBusy} onChange={toggleMcp} />
                  <span>
                    <b>MCP Server</b>
                    <small>Let local AI agents (Claude Desktop, Cursor, Codex, etc.) drive Animate through the Model Context Protocol.</small>
                  </span>
                </label>
                <div className="preference-row mcp-status-row">
                  <label>Status</label>
                  <span className={`mcp-status ${mcp?.running ? 'running' : ''}`}>
                    {!mcp ? 'Checking…'
                      : mcp.error ? mcp.error
                        : mcp.running ? `Running on ${mcp.url} (port ${mcp.port})`
                          : mcp.enabled ? 'Enabled, not running yet' : 'Off'}
                  </span>
                </div>
                {mcp && (
                  <>
                    <div className="preference-row mcp-config-row">
                      <label>stdio config</label>
                      <div className="mcp-config-box">
                        <textarea readOnly value={mcp.configJson} data-label="MCP config JSON" spellCheck={false} rows={5} />
                        <div className="mcp-config-actions">
                          <button type="button" data-label="Copy MCP config" onClick={() => copyMcp(mcp.configJson, 'config')}>
                            {mcpCopied === 'config' ? 'Copied!' : 'Copy config'}
                          </button>
                          <button type="button" data-label="Copy MCP discovery" onClick={() => copyMcp(mcp.discoveryFile, 'discovery')}>
                            {mcpCopied === 'discovery' ? 'Copied!' : 'Copy discovery path'}
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="preference-row">
                      <label>Discovery file</label>
                      <span className="mcp-meta" title={mcp.discoveryFile}>{mcp.discoveryFile}</span>
                    </div>
                    <div className="preference-row">
                      <label>Requests served</label>
                      <span className="mcp-meta">
                        {mcp.requestCount} · v{mcp.version} · PID {mcp.pid}
                        {mcp.token ? ` · token ${mcp.token.slice(0, 6)}…` : ''}
                      </span>
                    </div>
                    <div className="preference-row mcp-help-row">
                      <span className="mcp-help">
                        Add the JSON above to your MCP client, or run <code>Animate --mcp</code> as a stdio server.
                        Animate keeps the token private in the discovery file; the HTTP bridge only listens on 127.0.0.1.
                      </span>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="preference-row">
                <span className="mcp-help">The MCP server is available in the Animate desktop app.</span>
              </div>
            )}
          </div>

          <div className="preferences-section">
            <div className="panel-subhead">Timeline &amp; Playback</div>
            {toggle('loop', 'Loop Playback', 'Restart automatically when playback reaches the end.')}
            {toggle('onionSkin', 'Onion Skin', 'Show ghosted nearby frames behind the current frame.')}
            {toggle('onionKeyframesOnly', 'Keyframes Only', 'Ghost only real keyframes instead of every frame.')}
            <div className="preference-row">
              <label htmlFor="pref-onion-range">Onion range</label>
              <input id="pref-onion-range" type="range" min="0" max="5" value={state.onionRange}
                onChange={(e) => dispatch({ type: 'SET_ONION_RANGE', range: Number(e.target.value) })} />
              <span>{state.onionRange}</span>
            </div>
            <div className="preference-row">
              <label htmlFor="pref-onion-opacity">Ghost opacity</label>
              <input id="pref-onion-opacity" type="range" min="0.02" max="0.8" step="0.02" value={state.onionOpacity}
                onChange={(e) => dispatch({ type: 'SET_ONION_OPACITY', opacity: Number(e.target.value) })} />
              <span>{Math.round(state.onionOpacity * 100)}%</span>
            </div>
          </div>
        </div>

        <div className="publish-footer">
          <button className="wide-btn pref-reset" onClick={() => {
            dispatch({ type: 'SET_THEME', theme: 'dark' })
            dispatch({ type: 'SET_MODE', mode: 'pro' })
            if (!state.showTimeline) dispatch({ type: 'TOGGLE', key: 'showTimeline' })
            if (!state.showRulers) dispatch({ type: 'TOGGLE', key: 'showRulers' })
            if (!state.showBones) dispatch({ type: 'TOGGLE', key: 'showBones' })
            if (state.showGrid) dispatch({ type: 'TOGGLE', key: 'showGrid' })
            if (state.snapToGrid) dispatch({ type: 'TOGGLE', key: 'snapToGrid' })
            if (!state.loop) dispatch({ type: 'TOGGLE', key: 'loop' })
            if (state.onionSkin) dispatch({ type: 'TOGGLE', key: 'onionSkin' })
            if (state.onionKeyframesOnly) dispatch({ type: 'TOGGLE', key: 'onionKeyframesOnly' })
            dispatch({ type: 'SET_ONION_RANGE', range: 2 })
            dispatch({ type: 'SET_ONION_OPACITY', opacity: 0.16 })
            dispatch({ type: 'STATUS', message: 'Preferences reset to defaults' })
          }}>Reset to defaults</button>
          <div>
            <button className="publish-cancel" onClick={close}>Cancel</button>
            <button className="publish-export" onClick={close}>Done</button>
          </div>
        </div>
      </div>
    </div>
  )
}

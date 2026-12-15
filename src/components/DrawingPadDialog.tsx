import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Icon } from '../Icon'
import { streamPadBrushCatalog } from '../padBrushes'
import { useStore } from '../store'

/** Pair an iPad as a pressure-sensitive drawing pad over the local Wi-Fi. */
export function DrawingPadDialog() {
  const { state, dispatch } = useStore()
  const open = state.showDrawingPad
  const [status, setStatus] = useState<PadStatus | null>(null)
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const close = () => dispatch({ type: 'SET_DRAWING_PAD_OPEN', open: false })

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (!open) return
    const api = window.drawingPad
    if (!api) {
      setError('The drawing pad runs in the desktop app.')
      return
    }
    let cancelled = false
    setBusy(true)
    setError('')
    api.info()
      .then((info) => {
        if (cancelled) return null
        setStatus(info)
        return info.running ? info : api.start()
      })
      .then((info) => { if (!cancelled && info) setStatus(info) })
      .catch((err) => { if (!cancelled) setError(err?.message || 'Could not start the pad') })
      .finally(() => { if (!cancelled) setBusy(false) })
    const off = api.onStatus((next) => { if (!cancelled) setStatus(next) })
    return () => { cancelled = true; off() }
  }, [open])

  useEffect(() => {
    if (!open || !status?.running) return
    const api = window.drawingPad
    if (!api) return
    let unsubscribe: (() => void) | null = null
    // Wait a tick so the dialog can paint before previews are rendered.
    const timer = window.setTimeout(() => {
      unsubscribe = streamPadBrushCatalog((brushes) => api.setBrushes(brushes))
    }, 80)
    return () => {
      window.clearTimeout(timer)
      unsubscribe?.()
    }
  }, [open, status?.running])

  useEffect(() => {
    if (!status?.url) { setQr(''); return }
    let cancelled = false
    QRCode.toDataURL(status.url, { margin: 1, width: 440, color: { dark: '#141414', light: '#ffffff' } })
      .then((url) => { if (!cancelled) setQr(url) })
      .catch(() => { if (!cancelled) setQr('') })
    return () => { cancelled = true }
  }, [status?.url])

  if (!open) return null

  const start = async () => {
    const api = window.drawingPad
    if (!api) return
    setBusy(true)
    setError('')
    try {
      setStatus(await api.start())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the pad')
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    const api = window.drawingPad
    if (!api) return
    setBusy(true)
    setError('')
    try {
      setStatus(await api.stop())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not stop the pad')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!status?.url) return
    try {
      await navigator.clipboard.writeText(status.url)
    } catch {
      const input = document.querySelector<HTMLInputElement>('.pad-url input')
      input?.select()
      document.execCommand?.('copy')
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const running = Boolean(status?.running)
  const connected = Boolean(status?.connected)
  const onlyLocalhost = running && status?.host === '127.0.0.1'

  return (
    <div className="modal-backdrop pad-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
      <div className="preferences-modal pad-modal" role="dialog" aria-label="iPad drawing pad">
        <div className="publish-titlebar">
          <Icon name="tablet" size={15} />
          <span>iPad Drawing Pad</span>
          <button title="Close" onClick={close}><Icon name="close" size={13} /></button>
        </div>

        <div className="pad-body">
          <div className="pad-head">
            <div>
              <b>Draw on your iPad, right into this project.</b>
              <p>Open the pad in Safari on the same Wi-Fi. Apple Pencil pressure is applied to your strokes, and your palm is ignored.</p>
            </div>
            <span className={`pad-state ${connected ? 'connected' : running ? 'ready' : 'off'}`}>
              <i />
              {connected ? `${status?.clients ?? 1} iPad connected` : running ? 'Waiting for iPad' : 'Not running'}
            </span>
          </div>

          {error && <div className="pad-error">{error}</div>}
          {onlyLocalhost && (
            <div className="pad-warning">No Wi-Fi or LAN address was found. Connect this computer to the same network as the iPad and restart the pad.</div>
          )}

          {running && status?.url ? (
            <>
              <div className="pad-pair">
                <div className="pad-qr">
                  {qr ? <img src={qr} alt="QR code for the iPad drawing pad" /> : <span>QR…</span>}
                </div>
                <div className="pad-pair-info">
                  <label>Scan with the iPad camera</label>
                  <div className="pad-url">
                    <input readOnly value={status.url} onFocus={(e) => e.currentTarget.select()} />
                    <button onClick={copy}><Icon name="copy" size={13} /> {copied ? 'Copied' : 'Copy'}</button>
                  </div>
                  <small>
                    Or type the address in Safari. Only this session's token opens the pad, and only devices on your
                    private LAN can reach it.
                  </small>
                  <div className="pad-facts">
                    <span>Port <b>{status.port}</b></span>
                    <span>{status.addresses.length > 1 ? `${status.addresses.length} networks found` : 'Local network only'}</span>
                  </div>
                </div>
              </div>

              <ol className="pad-steps">
                <li>Connect the iPad to the same Wi-Fi as this computer.</li>
                <li>Scan the code, or open the address in <b>Safari</b>.</li>
                <li>Tap <b>Share → Add to Home Screen</b> to use it full screen.</li>
                <li>Draw. Choose any brush on the pad; strokes land on the current layer and frame.</li>
              </ol>

              <div className="pad-note">
                If the QR page does not load, allow port {status.port} for Animate in your firewall
                (Windows Security, macOS Firewall or your Linux firewall), then try again.
              </div>
            </>
          ) : (
            <div className="pad-stopped">
              <Icon name="tablet" size={30} />
              <b>{busy ? 'Starting the pad…' : 'The pad is stopped'}</b>
              <span>Start it to get a QR code and address for your iPad.</span>
            </div>
          )}
        </div>

        <div className="pad-actions">
          <button className="pad-secondary" onClick={close}>Close</button>
          {running
            ? <button className="pad-secondary danger" disabled={busy} onClick={stop}>Stop pad</button>
            : <button className="pad-primary" disabled={busy} onClick={start}><Icon name="play" size={12} /> Start pad</button>}
        </div>
      </div>
    </div>
  )
}

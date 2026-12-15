import { BRUSHES, brushCategory, renderBrushPreview } from './brushes'

let metadataCache: PadBrush[] | null = null
let fullCatalog: PadBrush[] | null = null
let generating = false
const subscribers = new Set<(list: PadBrush[]) => void>()

/** Names, families and categories only — cheap enough to send immediately. */
export function padBrushMetadata(): PadBrush[] {
  if (!metadataCache) {
    metadataCache = BRUSHES.map((brush) => ({
      id: brush.id,
      name: brush.name,
      family: brush.family,
      category: brushCategory(brush),
      preview: '',
    }))
  }
  return metadataCache
}

function emit(list: PadBrush[]) {
  for (const send of subscribers) {
    try { send(list) } catch { /* the pad may be gone */ }
  }
}

function generatePreviews() {
  generating = true
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 32
  const previews = new Map<string, string>()
  let index = 0
  const step = () => {
    const started = performance.now()
    // Render in ~10 ms slices so the rest of the app keeps responding.
    while (index < BRUSHES.length && performance.now() - started < 10) {
      const brush = BRUSHES[index]
      try {
        renderBrushPreview(canvas, brush, '#242833')
        previews.set(brush.id, canvas.toDataURL('image/png'))
      } catch {
        previews.set(brush.id, '')
      }
      index++
    }
    if (index < BRUSHES.length) {
      window.setTimeout(step, 0)
      return
    }
    fullCatalog = padBrushMetadata().map((brush) => ({
      ...brush,
      preview: previews.get(brush.id) ?? '',
    }))
    generating = false
    emit(fullCatalog)
  }
  window.setTimeout(step, 0)
}

/**
 * Sends the brush list to the pad in two passes: names first, then the same
 * list again with rendered previews. Returns an unsubscribe function.
 */
export function streamPadBrushCatalog(send: (list: PadBrush[]) => void): () => void {
  subscribers.add(send)
  send(fullCatalog ?? padBrushMetadata())
  if (!fullCatalog && !generating) generatePreviews()
  return () => { subscribers.delete(send) }
}

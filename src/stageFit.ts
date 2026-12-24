import type { Project } from './types'
import type { Action } from './store'

/** Padding (in CSS pixels) kept clear around the artboard when fitting it to the stage. */
function fitPadding(mode: string) {
  const simple = mode === 'simple' || mode === 'simpleNormal'
  // Simple mode has a hand-drawn rail floating over the left edge of the stage.
  return simple ? { x: 52, left: 104, y: 40 } : { x: 26, left: 26, y: 26 }
}

/** Largest zoom (0.1–8) at which the whole artboard fits inside a viewport of the given size. */
export function fitZoomFor(project: Pick<Project, 'width' | 'height'>, viewport: { width: number; height: number }, mode: string): number {
  const pad = fitPadding(mode)
  const availableW = Math.max(40, viewport.width - pad.left - pad.x)
  const availableH = Math.max(40, viewport.height - pad.y * 2)
  const zoom = Math.min(availableW / Math.max(1, project.width), availableH / Math.max(1, project.height))
  return Math.max(0.1, Math.min(8, Math.floor(zoom * 1000) / 1000))
}

export interface StageFit {
  zoom: number
  pan: { x: number; y: number }
}

/** Measures the live `.stage-viewport` and returns the zoom/pan that fits the artboard. */
export function measureStageFit(project: Pick<Project, 'width' | 'height'>, mode: string): StageFit | null {
  if (typeof document === 'undefined') return null
  const viewport = document.querySelector('.stage-viewport') as HTMLElement | null
  if (!viewport) return null
  const rect = viewport.getBoundingClientRect()
  if (rect.width < 20 || rect.height < 20) return null
  const zoom = fitZoomFor(project, rect, mode)
  const simple = mode === 'simple' || mode === 'simpleNormal'
  return { zoom, pan: { x: simple ? 14 : 0, y: 0 } }
}

/** Fits the artboard in the window (used by Fit buttons, View ▸ Fit in Window and auto-fit). */
export function fitStage(dispatch: (action: Action) => void, project: Pick<Project, 'width' | 'height'>, mode: string): boolean {
  const fit = measureStageFit(project, mode)
  if (!fit) return false
  dispatch({ type: 'SET_ZOOM', zoom: fit.zoom })
  dispatch({ type: 'SET_PAN', pan: fit.pan })
  return true
}

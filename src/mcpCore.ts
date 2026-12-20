import type { Action } from './store'
import {
  createKeyframe,
  type AppState,
  type Bone,
  type Keyframe,
  type Layer,
  type Point,
  type Project,
  type Selection,
  type Shape,
} from './types'
import { findKeyframeIndex, getActiveKeyframe, getRenderBones, getRenderShapes } from './utils'

export type McpArgs = Record<string, any>

export interface McpApi {
  getState: () => AppState
  dispatch: (action: Action) => void
  getHistory: () => { past: number; future: number }
}

export const TOOL_IDS = [
  'selection', 'subselection', 'lasso', 'pen', 'text', 'line', 'rectangle', 'oval',
  'rectPrimitive', 'ovalPrimitive', 'polyStar', 'pencil', 'brush', 'eraser', 'inkBottle',
  'paintBucket', 'eyedropper', 'hand', 'zoom', 'bone', 'motionPath',
] as const

export const MODES = ['simple', 'simpleNormal', 'paperPro', 'pro', 'flip', 'flipPaper'] as const
export const SHAPE_TYPES = [
  'rectangle', 'oval', 'line', 'text', 'path', 'polyStar', 'rectPrimitive', 'ovalPrimitive', 'image',
] as const
export const PANELS = [
  'properties', 'library', 'color', 'swatches', 'align', 'info', 'transform',
  'motionPresets', 'debug', 'publish', 'document', 'about',
] as const
export const LAYER_PATCH_KEYS = ['name', 'visible', 'locked', 'outline', 'color', 'height', 'opacity'] as const

export const deepClone = <T>(value: T): T => structuredClone(value)

export const settle = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Dispatches one action and waits for React to commit the new store state. */
export async function applyAction(api: McpApi, action: Action): Promise<AppState> {
  api.dispatch(action)
  await settle()
  await settle()
  return api.getState()
}

export interface CommitOptions {
  selection?: Selection
  currentFrame?: number
  status?: string
  markSaved?: boolean
}

/** Writes a whole project through the history-tracked SET_PROJECT action. */
export async function commitProject(
  api: McpApi,
  project: Project,
  options: CommitOptions = {},
): Promise<AppState> {
  api.dispatch({
    type: 'SET_PROJECT',
    project,
    ...(options.selection ? { selection: options.selection } : {}),
    ...(options.currentFrame !== undefined ? { currentFrame: options.currentFrame } : {}),
    ...(options.status ? { status: options.status } : {}),
    ...(options.markSaved !== undefined ? { markSaved: options.markSaved } : {}),
  })
  await settle()
  await settle()
  return api.getState()
}

export const cloneProject = (project: Project): Project => deepClone(project)

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const clampInt = (value: number, min: number, max: number) => clamp(Math.round(value), min, max)

export function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

export function requireNumber(value: unknown, label: string): number {
  const n = finiteNumber(value)
  if (n === null) throw new Error(`${label} must be a finite number`)
  return n
}

export function optionalNumber(args: McpArgs, key: string): number | undefined {
  if (!(key in args) || args[key] === undefined || args[key] === null) return undefined
  return requireNumber(args[key], key)
}

export function frameNumber(value: unknown, fallback: number, totalFrames: number, label = 'frame'): number {
  const n = finiteNumber(value)
  const frame = n === null ? fallback : Math.round(n)
  if (frame < 0 || frame >= totalFrames) {
    throw new Error(`${label} ${frame} is out of range (valid: 0..${Math.max(0, totalFrames - 1)})`)
  }
  return frame
}

export function resolveLayerId(project: Project, selection: Selection, layerId?: unknown): string {
  if (typeof layerId === 'string' && layerId.trim()) {
    const layer = project.layers.find((entry) => entry.id === layerId)
    if (!layer) throw new Error(`Layer not found: ${layerId}`)
    return layer.id
  }
  const selected = selection.layerId && project.layers.find((entry) => entry.id === selection.layerId)
  if (selected) return selected.id
  const first = project.layers[0]
  if (!first) throw new Error('The project has no layers')
  return first.id
}

export function resolveLayer(project: Project, selection: Selection, layerId?: unknown): Layer {
  const id = resolveLayerId(project, selection, layerId)
  return project.layers.find((entry) => entry.id === id)!
}

export function cloneShapes(shapes: Shape[]): Shape[] {
  return deepClone(shapes ?? [])
}

export function cloneBones(bones: Bone[] | undefined): Bone[] {
  return deepClone(bones ?? [])
}

export function pointsBounds(points: Point[]): { x: number; y: number; width: number; height: number } {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 }
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

export function normalizePoint(raw: unknown, label = 'point'): Point {
  if (!raw || typeof raw !== 'object') throw new Error(`${label} must be an object with x and y`)
  const data = raw as Record<string, unknown>
  const point: Point = {
    x: requireNumber(data.x, `${label}.x`),
    y: requireNumber(data.y, `${label}.y`),
  }
  const pressure = finiteNumber(data.pressure)
  if (pressure !== null) point.pressure = clamp(pressure, 0, 1)
  return point
}

export function normalizePoints(raw: unknown, label = 'points'): Point[] {
  if (!Array.isArray(raw)) throw new Error(`${label} must be an array`)
  return raw.map((entry, index) => normalizePoint(entry, `${label}[${index}]`))
}

/** Finds the keyframe that is displaying on a layer at `frame`. */
export function activeKeyframeOf(layer: Layer, frame: number): Keyframe | null {
  return getActiveKeyframe(layer, frame)
}

/**
 * Makes sure `layer.frames[frame]` holds a real keyframe, auto-keying an
 * in-between from the rendered pose just like the GUI's ensureKeyframe.
 * Mutates the (already cloned) project in place and returns the keyframe.
 */
export function ensureKeyframeAt(
  project: Project,
  layerId: string,
  frame: number,
  options: { allowLocked?: boolean } = {},
): { layer: Layer; keyframe: Keyframe } {
  const layer = project.layers.find((entry) => entry.id === layerId)
  if (!layer) throw new Error(`Layer not found: ${layerId}`)
  if (!options.allowLocked && layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
  if (frame < 0 || frame >= project.totalFrames) {
    throw new Error(`frame ${frame} is out of range (valid: 0..${project.totalFrames - 1})`)
  }
  if (!Array.isArray(layer.frames) || layer.frames.length < project.totalFrames) {
    const frames = Array(Math.max(project.totalFrames, layer.frames?.length ?? 0)).fill(null) as (Keyframe | null)[]
    ;(layer.frames ?? []).forEach((kf, index) => { if (kf) frames[index] = kf })
    layer.frames = frames
  }
  const existing = layer.frames[frame]
  if (existing) {
    existing.start = frame
    return { layer, keyframe: existing }
  }

  const idx = findKeyframeIndex(layer, frame)
  const previous = idx >= 0 ? layer.frames[idx] : null
  let shapes = previous ? cloneShapes(previous.shapes) : []
  let bones = previous ? cloneBones(previous.bones) : []
  if (previous && frame > previous.start && (previous.tween !== 'none' || (previous.bones?.length ?? 0) > 0)) {
    const scoped: Project = { ...project, layers: [{ ...layer, visible: true }] }
    const rendered = new Map(getRenderShapes(scoped, frame).map((entry) => [entry.shape.id, entry.shape]))
    shapes = cloneShapes(previous.shapes.map((shape) => rendered.get(shape.id) ?? shape))
    bones = cloneBones(getRenderBones(scoped, frame))
  }
  let nextStart = project.totalFrames
  for (let i = frame + 1; i < layer.frames.length; i++) {
    if (layer.frames[i]) { nextStart = i; break }
  }
  const keyframe = createKeyframe(frame, shapes, bones)
  keyframe.duration = Math.max(1, nextStart - frame)
  if (previous) {
    keyframe.tween = previous.tween
    keyframe.ease = previous.ease
    if (previous.label !== undefined) keyframe.label = previous.label
    if (previous.motionPaths) keyframe.motionPaths = deepClone(previous.motionPaths)
    if (previous.motionPathTimes) keyframe.motionPathTimes = deepClone(previous.motionPathTimes)
    if (previous.motionPathOrient) keyframe.motionPathOrient = deepClone(previous.motionPathOrient)
    layer.frames[previous.start] = {
      ...previous,
      duration: Math.max(1, frame - previous.start),
    }
  }
  layer.frames[frame] = keyframe
  return { layer, keyframe }
}

export interface ShapeLocation {
  layerId: string
  layer: Layer
  keyframe: Keyframe
  shape: Shape
}

/**
 * Locates a shape at a frame. With `preferredLayerId`, that layer is searched
 * first; otherwise all layers are searched in order.
 */
export function locateShape(
  project: Project,
  shapeId: string,
  frame: number,
  preferredLayerId?: string,
): ShapeLocation | null {
  const preferred = preferredLayerId ? project.layers.find((layer) => layer.id === preferredLayerId) : null
  const layers = preferred ? [preferred, ...project.layers.filter((layer) => layer.id !== preferred.id)] : project.layers
  for (const layer of layers) {
    const keyframe = getActiveKeyframe(layer, frame)
    const shape = keyframe?.shapes.find((entry) => entry.id === shapeId)
    if (keyframe && shape) return { layerId: layer.id, layer, keyframe, shape }
  }
  return null
}

/** Resolves the tool's shape + layer at a frame, with friendly errors. */
export function resolveShapeLocation(
  project: Project,
  selection: Selection,
  frame: number,
  shapeIdArg?: unknown,
  layerIdArg?: unknown,
  allowSelectionFallback = true,
): ShapeLocation {
  const explicitLayer = typeof layerIdArg === 'string' && layerIdArg.trim() ? layerIdArg : undefined
  const preferredLayerId = explicitLayer ?? (selection.layerId && project.layers.some((l) => l.id === selection.layerId) ? selection.layerId : undefined)
  let shapeId: string | undefined
  if (typeof shapeIdArg === 'string' && shapeIdArg.trim()) shapeId = shapeIdArg
  else if (allowSelectionFallback && selection.shapeId) shapeId = selection.shapeId
  if (!shapeId) throw new Error('No shape selected. Pass shapeId or select a shape first.')
  if (explicitLayer && !project.layers.some((l) => l.id === explicitLayer)) throw new Error(`Layer not found: ${explicitLayer}`)
  const found = locateShape(project, shapeId, frame, preferredLayerId)
  if (!found) throw new Error(`Shape ${shapeId} was not found on any layer at frame ${frame}`)
  if (explicitLayer && found.layerId !== explicitLayer) {
    throw new Error(`Shape ${shapeId} is not on layer ${explicitLayer} at frame ${frame}`)
  }
  return found
}

/**
 * Clones a project, auto-keys `frame` on the target layer, and returns the
 * mutable working copy plus the exact shape/frame so callers can patch it.
 */
export function beginShapeEdit(
  source: Project,
  layerId: string,
  shapeId: string,
  frame: number,
): { project: Project; layer: Layer; keyframe: Keyframe; shape: Shape } {
  const project = cloneProject(source)
  const { layer, keyframe } = ensureKeyframeAt(project, layerId, frame)
  const shape = keyframe.shapes.find((entry) => entry.id === shapeId)
  if (!shape) throw new Error(`Shape ${shapeId} is not present on layer "${layer.name}" at frame ${frame}`)
  return { project, layer, keyframe, shape }
}

/** GUI-style geometry patch: moving/resizing a shape moves and scales its points too. */
export function geometryPatch(shape: Shape, patch: Partial<Shape>): Partial<Shape> {
  const touchesGeometry = 'x' in patch || 'y' in patch || 'width' in patch || 'height' in patch
  if (!touchesGeometry || 'points' in patch) return patch
  if (!shape.points?.length) return patch
  const sx = shape.width ? (patch.width ?? shape.width) / shape.width : 1
  const sy = shape.height ? (patch.height ?? shape.height) / shape.height : 1
  const dx = (patch.x ?? shape.x) - shape.x
  const dy = (patch.y ?? shape.y) - shape.y
  return {
    ...patch,
    points: shape.points.map((point) => ({
      x: shape.x + dx + (point.x - shape.x) * sx,
      y: shape.y + dy + (point.y - shape.y) * sy,
      ...(point.pressure == null ? {} : { pressure: point.pressure }),
    })),
  }
}

export function translateShapePatch(shape: Shape, dx: number, dy: number): Partial<Shape> {
  if (!dx && !dy) return {}
  return {
    x: shape.x + dx,
    y: shape.y + dy,
    ...(shape.points
      ? {
          points: shape.points.map((point) => ({
            x: point.x + dx,
            y: point.y + dy,
            ...(point.pressure == null ? {} : { pressure: point.pressure }),
          })),
        }
      : {}),
  }
}

/** Resizes frames arrays after changing totalFrames. */
export function resizeProjectFrames(project: Project, totalFrames: number): void {
  project.totalFrames = totalFrames
  project.layers = project.layers.map((layer) => {
    const frames = Array(totalFrames).fill(null) as (Keyframe | null)[]
    layer.frames?.forEach((kf, index) => {
      if (kf && index < totalFrames) frames[index] = kf
    })
    return { ...layer, frames }
  })
}

export function layerSummary(layer: Layer, includeShapes = false): Record<string, any> {
  const keyframes: Record<string, any>[] = []
  for (let i = 0; i < layer.frames.length; i++) {
    const kf = layer.frames[i]
    if (!kf) continue
    const entry: Record<string, any> = {
      frame: kf.start,
      frameNumber: kf.start + 1,
      duration: kf.duration,
      endFrame: kf.start + kf.duration - 1,
      tween: kf.tween,
      ease: kf.ease,
      shapeCount: kf.shapes.length,
      shapeIds: kf.shapes.map((shape) => shape.id),
      bones: (kf.bones ?? []).map((bone) => ({
        id: bone.id, name: bone.name, parentId: bone.parentId ?? null,
        x1: bone.x1, y1: bone.y1, x2: bone.x2, y2: bone.y2,
      })),
    }
    if (kf.label !== undefined) entry.label = kf.label
    if (kf.motionPaths) entry.motionPathShapeIds = Object.keys(kf.motionPaths)
    if (includeShapes) entry.shapes = deepClone(kf.shapes)
    keyframes.push(entry)
  }
  return {
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    locked: layer.locked,
    outline: layer.outline,
    color: layer.color,
    height: layer.height,
    opacity: layer.opacity ?? 1,
    keyframes,
  }
}

/** Compact but complete editor snapshot used by animate_get_state and after mutations. */
export function buildStateSummary(state: AppState, options: { includeProject?: boolean; includeShapes?: boolean } = {}): Record<string, any> {
  const project = state.project
  const selectedLayerId = state.selection.layerId ?? project.layers[0]?.id ?? null
  const summary: Record<string, any> = {
    editor: {
      tool: state.tool,
      fillColor: state.fillColor,
      strokeColor: state.strokeColor,
      strokeWidth: state.strokeWidth,
      zoom: state.zoom,
      pan: state.pan,
      currentFrame: state.currentFrame,
      frameNumber: state.currentFrame + 1,
      playing: state.playing,
      loop: state.loop,
      theme: state.theme,
      mode: state.mode,
      screen: state.screen,
      activePanel: state.activePanel,
      selection: state.selection,
      onionSkin: state.onionSkin,
      onionRange: state.onionRange,
      onionOpacity: state.onionOpacity,
      onionKeyframesOnly: state.onionKeyframesOnly,
      showRulers: state.showRulers,
      showGrid: state.showGrid,
      snapToGrid: state.snapToGrid,
      showBones: state.showBones,
      showTimeline: state.showTimeline,
      toolSettings: state.toolSettings,
      dirty: state.dirty,
      statusMessage: state.statusMessage,
      clipboardShapes: state.clipboard?.length ?? 0,
      hasFrameClipboard: !!state.frameClipboard,
    },
    project: {
      name: project.name,
      width: project.width,
      height: project.height,
      fps: project.fps,
      totalFrames: project.totalFrames,
      backgroundColor: project.backgroundColor,
      layerCount: project.layers.length,
      libraryCount: (project.library ?? []).length,
      backgroundImage: project.backgroundImage
        ? { ...project.backgroundImage, src: undefined, hasSrc: true }
        : null,
    },
    rotoscope: state.rotoscope ? { ...state.rotoscope, srcLength: state.rotoscope.src?.length ?? 0 } : null,
    audioTrack: state.audioTrack ? { ...state.audioTrack, srcLength: state.audioTrack.src?.length ?? 0 } : null,
    layers: project.layers.map((layer) => layerSummary(layer)),
    library: (project.library ?? []).map((item) => ({
      id: item.id, name: item.name, type: item.type, folder: !!item.folder, shapeCount: item.shapes.length,
    })),
    activeFrame: {
      frame: state.currentFrame,
      frameNumber: state.currentFrame + 1,
      layers: [] as Record<string, any>[],
    },
  }

  const includeShapes = options.includeShapes !== false
  if (includeShapes) {
    const rendered = getRenderShapes(project, state.currentFrame)
    const layerIds = options.includeShapes === true
      ? project.layers.map((layer) => layer.id)
      : [selectedLayerId].filter((id): id is string => !!id)
    summary.activeFrame.layers = layerIds.map((layerId) => {
      const layer = project.layers.find((entry) => entry.id === layerId)!
      const shapes = rendered.filter((entry) => entry.layer.id === layerId).map((entry) => entry.shape)
      const kf = getActiveKeyframe(layer, state.currentFrame)
      return {
        layerId,
        layerName: layer.name,
        keyframeStart: kf?.start ?? null,
        shapes: deepClone(shapes),
      }
    })
  }

  if (options.includeProject) summary.project.full = deepClone(project)
  return summary
}

export function requireElectron() {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined
  if (!api) throw new Error('This MCP tool needs the Animate desktop app (the browser preview is not enough).')
  return api
}

/** Ensures a filename ends with the expected extension (case-insensitive). */
export function withExtension(filePath: string, extension: string): string {
  const ext = extension.startsWith('.') ? extension : `.${extension}`
  const base = filePath.replace(/[\\/]+$/, '')
  const lastSegment = base.split(/[\\/]/).pop() ?? base
  if (lastSegment.toLowerCase().endsWith(ext.toLowerCase())) return base
  if (!/\.[^./\\]+$/.test(lastSegment)) return `${base}${ext}`
  return base
}

import { BRUSHES } from './brushes'
import { normalizeProject, preloadProjectImages } from './io'
import {
  MODES,
  PANELS,
  TOOL_IDS,
  LAYER_PATCH_KEYS,
  applyAction,
  beginShapeEdit,
  buildStateSummary,
  clamp,
  clampInt,
  cloneBones,
  cloneProject,
  cloneShapes,
  commitProject,
  deepClone,
  ensureKeyframeAt,
  finiteNumber,
  frameNumber,
  geometryPatch,
  layerSummary,
  requireElectron,
  requireNumber,
  resolveLayer,
  resolveLayerId,
  settle,
  withExtension,
  type McpApi,
  type McpArgs,
} from './mcpCore'
import { poseStepFrames } from './poseActions'
import { addRecent } from './recents'
import type { Action } from './store'
import {
  CANVAS_PRESETS,
  TEMPLATES,
  createTemplateProject,
  type CanvasPreset,
} from './templates'
import {
  createKeyframe,
  createShape,
  createToolSettings,
  uid,
  type AppMode,
  type AppScreen,
  type Bone,
  type Keyframe,
  type Layer,
  type Point,
  type Project,
  type Selection,
  type Shape,
  type ToolId,
  type ToolSettings,
} from './types'
import { findKeyframeIndex, getActiveKeyframe } from './utils'

function badOp(op: unknown, ops: readonly string[]): never {
  throw new Error(`Unknown op "${String(op)}". Valid ops: ${ops.join(', ')}`)
}

function prepareReplacementShapes(raw: unknown): Shape[] {
  if (!Array.isArray(raw)) throw new Error('shapes must be an array of shape objects')
  return raw.map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error(`shapes[${index}] must be an object`)
    const clone = deepClone(entry) as Record<string, any>
    const base = createShape()
    return {
      ...base,
      ...clone,
      id: typeof clone.id === 'string' && clone.id ? clone.id : uid('shape'),
      points: Array.isArray(clone.points) ? deepClone(clone.points) : undefined,
    } as Shape
  })
}

function prepareReplacementBones(raw: unknown): Bone[] {
  if (!Array.isArray(raw)) throw new Error('bones must be an array of bone objects')
  return raw.map((entry, index) => {
    if (!entry || typeof entry !== 'object') throw new Error(`bones[${index}] must be an object`)
    const clone = deepClone(entry) as Record<string, any>
    const x1 = requireNumber(clone.x1, `bones[${index}].x1`)
    const y1 = requireNumber(clone.y1, `bones[${index}].y1`)
    const x2 = requireNumber(clone.x2, `bones[${index}].x2`)
    const y2 = requireNumber(clone.y2, `bones[${index}].y2`)
    return {
      ...clone,
      id: typeof clone.id === 'string' && clone.id ? clone.id : uid('bone'),
      name: typeof clone.name === 'string' && clone.name ? clone.name : `Bone ${index + 1}`,
      parentId: clone.parentId ?? null,
      x1, y1, x2, y2,
    } as Bone
  })
}

/**
 * Mirrors the reducer's INSERT_KEYFRAME for one layer on a working copy.
 * `blank` makes an empty keyframe; otherwise the active artwork is copied.
 */
function insertKeyframeOn(
  project: Project,
  layerId: string,
  frame: number,
  blank: boolean,
  replaceShapes?: Shape[],
  replaceBones?: Bone[],
): Keyframe {
  const layer = project.layers.find((entry) => entry.id === layerId)
  if (!layer) throw new Error(`Layer not found: ${layerId}`)
  if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
  if (frame < 0 || frame >= project.totalFrames) {
    throw new Error(`frame ${frame} is out of range (valid: 0..${project.totalFrames - 1})`)
  }
  if (!Array.isArray(layer.frames) || layer.frames.length < project.totalFrames) {
    const frames = Array(project.totalFrames).fill(null) as (Keyframe | null)[]
    layer.frames.forEach((kf, index) => { if (kf && index < project.totalFrames) frames[index] = kf })
    layer.frames = frames
  }
  const idx = findKeyframeIndex(layer, frame)
  const previous = idx >= 0 ? layer.frames[idx] : null
  let nextStart = project.totalFrames
  for (let i = frame + 1; i < layer.frames.length; i++) {
    if (layer.frames[i]) { nextStart = i; break }
  }
  const shapes = blank ? [] : previous ? cloneShapes(previous.shapes) : []
  const bones = blank ? [] : previous ? cloneBones(previous.bones) : []
  if (previous && previous.start < frame) {
    layer.frames[previous.start] = {
      ...previous,
      duration: Math.max(1, frame - previous.start),
      tween: 'none',
    }
  }
  const keyframe = createKeyframe(frame, replaceShapes ?? shapes, replaceBones ?? bones)
  if (!blank && previous) {
    keyframe.tween = previous.tween
    keyframe.ease = previous.ease
    if (previous.motionPaths) keyframe.motionPaths = deepClone(previous.motionPaths)
    if (previous.motionPathTimes) keyframe.motionPathTimes = deepClone(previous.motionPathTimes)
    if (previous.motionPathOrient) keyframe.motionPathOrient = deepClone(previous.motionPathOrient)
  }
  keyframe.duration = Math.max(1, nextStart - frame)
  layer.frames[frame] = keyframe
  return keyframe
}

function keyframeBrief(kf: Keyframe): Record<string, any> {
  return {
    frame: kf.start,
    frameNumber: kf.start + 1,
    duration: kf.duration,
    endFrame: kf.start + kf.duration - 1,
    tween: kf.tween,
    ease: kf.ease,
    label: kf.label,
    shapes: kf.shapes.map((shape) => ({ id: shape.id, name: shape.name, type: shape.type })),
    bones: (kf.bones ?? []).map((bone) => ({ id: bone.id, name: bone.name })),
  }
}

/* ------------------------------------------------------------------ *
 * Project + document tools
 * ------------------------------------------------------------------ */

function toolGetState(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const options: { includeProject?: boolean; includeShapes?: boolean } = {}
  if (args.includeProject === true) options.includeProject = true
  if (args.includeShapes === true) options.includeShapes = true
  else if (args.includeShapes === false) options.includeShapes = false
  const summary = buildStateSummary(state, options)
  summary.history = api.getHistory()
  summary.availableTemplates = TEMPLATES.map(({ id, name, description }) => ({ id, name, description }))
  summary.availablePresets = CANVAS_PRESETS.map(({ id, name, width, height, fps }) => ({ id, name, width, height, fps }))
  return summary
}

async function toolNewProject(api: McpApi, args: McpArgs) {
  const templateList = TEMPLATES.map((entry) => entry.id)
  let templateId = args.templateId === undefined || args.templateId === null || args.templateId === '' ? 'blank' : String(args.templateId)
  if (!templateList.includes(templateId)) {
    throw new Error(`Unknown template "${templateId}". Valid templates: ${templateList.join(', ')}`)
  }
  let preset: CanvasPreset | undefined
  if (args.presetId !== undefined && args.presetId !== null && args.presetId !== '') {
    preset = CANVAS_PRESETS.find((entry) => entry.id === String(args.presetId))
    if (!preset) throw new Error(`Unknown preset "${String(args.presetId)}". Valid presets: ${CANVAS_PRESETS.map((p) => p.id).join(', ')}`)
  }
  const project = deepClone(createTemplateProject(templateId, preset))
  if (args.name !== undefined && args.name !== null) {
    const name = String(args.name).trim()
    if (!name) throw new Error('name cannot be empty')
    project.name = name
  }
  const width = finiteNumber(args.width)
  const height = finiteNumber(args.height)
  if (width !== null) project.width = clampInt(width, 1, 8192)
  if (height !== null) project.height = clampInt(height, 1, 8192)
  const fps = finiteNumber(args.fps)
  if (fps !== null) project.fps = Math.round(clamp(fps, 1, 120))
  if (typeof args.backgroundColor === 'string' && args.backgroundColor.trim()) project.backgroundColor = args.backgroundColor
  if (args.totalFrames !== undefined && args.totalFrames !== null) {
    const total = clampInt(requireNumber(args.totalFrames, 'totalFrames'), 1, 1000)
    project.totalFrames = total
    project.layers = project.layers.map((layer) => {
      const frames = Array(total).fill(null) as (Keyframe | null)[]
      layer.frames.forEach((kf, index) => { if (kf && index < total) frames[index] = kf })
      return { ...layer, frames }
    })
  }
  const normalized = normalizeProject(deepClone(project))
  normalized.layers = normalized.layers.map((layer, index) => {
    const frames = Array(normalized.totalFrames).fill(null) as (Keyframe | null)[]
    layer.frames.forEach((kf, frameIndex) => { if (kf && frameIndex < normalized.totalFrames) frames[frameIndex] = kf })
    return { ...layer, frames, id: layer.id || `layer_${index}` }
  })
  const first = normalized.layers[0]
  const selection: Selection = { layerId: first?.id ?? null, shapeId: null, boneId: null }
  addRecent(normalized)
  const next = await commitProject(api, deepClone(normalized), {
    selection,
    currentFrame: 0,
    status: `Created ${normalized.name}`,
    markSaved: true,
  })
  return {
    created: true,
    templateId,
    ...buildStateSummary(next, { includeShapes: true }),
  }
}

async function toolOpenProject(api: McpApi, args: McpArgs) {
  let raw: unknown
  let sourcePath: string | undefined
  if (typeof args.path === 'string' && args.path.trim()) {
    const res = await requireElectron().mcpFsRead({ path: args.path, encoding: 'utf8' })
    sourcePath = res.path
    try {
      raw = JSON.parse(res.data)
    } catch (err) {
      throw new Error(`Could not parse project JSON at ${res.path}: ${(err as Error).message}`)
    }
  } else if (args.data !== undefined && args.data !== null) {
    raw = typeof args.data === 'string' ? JSON.parse(args.data) : args.data
  } else {
    throw new Error('Pass a project file path or inline project data')
  }
  const project = normalizeProject(deepClone(raw))
  await preloadProjectImages(project)
  addRecent(project)
  const next = await applyAction(api, { type: 'LOAD_PROJECT', project })
  return {
    opened: true,
    ...(sourcePath ? { path: sourcePath } : {}),
    ...buildStateSummary(next, { includeShapes: true }),
  }
}

async function toolSaveProject(api: McpApi, args: McpArgs) {
  if (typeof args.path !== 'string' || !args.path.trim()) throw new Error('A destination path is required')
  const file = withExtension(args.path.trim(), '.json')
  const state = api.getState()
  const pretty = args.pretty !== false
  const json = (pretty ? JSON.stringify(state.project, null, 2) : JSON.stringify(state.project)) + '\n'
  const result = await requireElectron().mcpFsWrite({ path: file, data: json, encoding: 'utf8' })
  addRecent(state.project)
  const markSaved = args.markSaved !== false
  if (markSaved) await applyAction(api, { type: 'MARK_SAVED' })
  const after = api.getState()
  return {
    saved: true,
    path: result.path,
    bytes: result.bytes,
    projectName: state.project.name,
    layerCount: state.project.layers.length,
    totalFrames: state.project.totalFrames,
    dirty: after.dirty,
  }
}

async function toolUpdateProject(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = cloneProject(state.project)
  const changed: string[] = []
  if (args.name !== undefined) {
    const name = String(args.name).trim()
    if (!name) throw new Error('name cannot be empty')
    project.name = name
    changed.push('name')
  }
  for (const key of ['width', 'height'] as const) {
    if (args[key] !== undefined) {
      project[key] = clampInt(requireNumber(args[key], key), 1, 8192)
      changed.push(key)
    }
  }
  if (args.fps !== undefined) {
    project.fps = Math.round(clamp(requireNumber(args.fps, 'fps'), 1, 120))
    changed.push('fps')
  }
  if (args.backgroundColor !== undefined) {
    if (typeof args.backgroundColor !== 'string' || !args.backgroundColor.trim()) throw new Error('backgroundColor must be a color string')
    project.backgroundColor = args.backgroundColor
    changed.push('backgroundColor')
  }
  if (args.totalFrames !== undefined) {
    const total = clampInt(requireNumber(args.totalFrames, 'totalFrames'), 1, 1000)
    project.totalFrames = total
    project.layers = project.layers.map((layer) => {
      const frames = Array(total).fill(null) as (Keyframe | null)[]
      layer.frames.forEach((kf, index) => { if (kf && index < total) frames[index] = kf })
      return { ...layer, frames }
    })
    changed.push('totalFrames')
  }
  if (!changed.length) throw new Error('Pass at least one of name, width, height, fps, totalFrames, backgroundColor')
  const next = await commitProject(api, project, {
    selection: state.selection,
    currentFrame: state.currentFrame,
    status: `Updated project ${changed.join(', ')}`,
  })
  return {
    updated: true,
    changed,
    ...buildStateSummary(next, { includeShapes: false }),
  }
}

async function toolHistory(api: McpApi, args: McpArgs) {
  const action = String(args.action || '')
  if (action !== 'undo' && action !== 'redo') throw new Error('action must be "undo" or "redo"')
  const before = api.getHistory()
  const next = await applyAction(api, { type: action === 'undo' ? 'UNDO' : 'REDO' })
  return {
    action,
    performed: action === 'undo' ? before.past > 0 : before.future > 0,
    history: api.getHistory(),
    dirty: next.dirty,
    projectName: next.project.name,
    currentFrame: next.currentFrame,
    layerCount: next.project.layers.length,
    statusMessage: next.statusMessage,
  }
}

async function toolDispatch(api: McpApi, args: McpArgs) {
  const actions: Action[] = []
  if (args.action !== undefined) {
    if (!args.action || typeof args.action !== 'object' || typeof args.action.type !== 'string') {
      throw new Error('action must be an object with a string "type"')
    }
    actions.push(args.action as Action)
  }
  if (args.actions !== undefined) {
    if (!Array.isArray(args.actions)) throw new Error('actions must be an array of action objects')
    args.actions.forEach((entry: unknown, index: number) => {
      if (!entry || typeof entry !== 'object' || typeof (entry as any).type !== 'string') {
        throw new Error(`actions[${index}] must be an object with a string "type"`)
      }
      actions.push(entry as Action)
    })
  }
  if (!actions.length) throw new Error('Pass "action" or "actions"')
  let state = api.getState()
  for (const action of actions) {
    state = await applyAction(api, action)
  }
  return {
    applied: actions.length,
    actionTypes: actions.map((action) => action.type),
    history: api.getHistory(),
    dirty: state.dirty,
    currentFrame: state.currentFrame,
    selection: state.selection,
    statusMessage: state.statusMessage,
    projectName: state.project.name,
    totalFrames: state.project.totalFrames,
    layerCount: state.project.layers.length,
  }
}

const TOGGLE_KEYS = [
  'onionSkin', 'onionKeyframesOnly', 'loop', 'showRulers', 'showGrid', 'snapToGrid', 'showBones', 'showTimeline',
] as const

const NUMBER_TOOL_SETTINGS: Record<string, { min: number; max: number; integer?: boolean }> = {
  brushSize: { min: 0.1, max: 500 },
  brushOpacity: { min: 0, max: 1 },
  flowScale: { min: 0, max: 3 },
  spacingScale: { min: 0, max: 4 },
  scatterScale: { min: 0, max: 4 },
  smoothing: { min: 0, max: 1 },
  eraserSize: { min: 1, max: 1000 },
  cornerRadius: { min: 0, max: 2000 },
  starSides: { min: 3, max: 60, integer: true },
  starInnerRadius: { min: 0.02, max: 0.98 },
  fontSize: { min: 1, max: 2000 },
  motionPathDuration: { min: 1, max: 1000, integer: true },
  motionPathSpeed: { min: 0.25, max: 4 },
  poseSpeed: { min: 0.25, max: 4 },
}

const BOOLEAN_TOOL_SETTINGS = ['bold', 'italic', 'motionPathUseDrawingSpeed', 'motionPathOrient'] as const
const ENUM_TOOL_SETTINGS: Record<string, readonly string[]> = {
  poseMode: ['character', 'part'],
  playbackMode: ['loop', 'once', 'pingpong'],
  symmetry: ['off', 'vertical', 'horizontal', 'both'],
}

function validateToolSettingsPatch(raw: unknown): Partial<ToolSettings> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('toolSettings must be an object')
  const patch = raw as Record<string, unknown>
  const allowed = Object.keys(createToolSettings()) as (keyof ToolSettings)[]
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key as keyof ToolSettings)) {
      throw new Error(`Unknown toolSettings key "${key}". Allowed: ${allowed.join(', ')}`)
    }
    if (key === 'brushId') {
      if (typeof value !== 'string' || !BRUSHES.some((brush) => brush.id === value)) {
        throw new Error(`Unknown brushId "${String(value)}". Search ids with animate_brush_library.`)
      }
      result[key] = value
    } else if (key === 'fontFamily') {
      if (typeof value !== 'string' || !value.trim()) throw new Error('fontFamily must be a non-empty string')
      result[key] = value
    } else if (key in NUMBER_TOOL_SETTINGS) {
      const spec = NUMBER_TOOL_SETTINGS[key]
      const n = requireNumber(value, `toolSettings.${key}`)
      result[key] = clamp(spec.integer ? Math.round(n) : n, spec.min, spec.max)
    } else if ((BOOLEAN_TOOL_SETTINGS as readonly string[]).includes(key)) {
      if (typeof value !== 'boolean') throw new Error(`toolSettings.${key} must be a boolean`)
      result[key] = value
    } else if (key in ENUM_TOOL_SETTINGS) {
      if (typeof value !== 'string' || !ENUM_TOOL_SETTINGS[key].includes(value)) {
        throw new Error(`toolSettings.${key} must be one of: ${ENUM_TOOL_SETTINGS[key].join(', ')}`)
      }
      result[key] = value
    }
  }
  return result as Partial<ToolSettings>
}

async function toolSetView(api: McpApi, args: McpArgs) {
  let state = api.getState()
  const actions: Action[] = []

  if (args.tool !== undefined) {
    if (!TOOL_IDS.includes(args.tool as ToolId)) throw new Error(`Unknown tool "${String(args.tool)}". Valid tools: ${TOOL_IDS.join(', ')}`)
    actions.push({ type: 'SET_TOOL', tool: args.tool as ToolId })
  }
  if (args.fill !== undefined) {
    if (typeof args.fill !== 'string') throw new Error('fill must be a color string')
    actions.push({ type: 'SET_FILL', color: args.fill })
  }
  if (args.stroke !== undefined) {
    if (typeof args.stroke !== 'string') throw new Error('stroke must be a color string')
    actions.push({ type: 'SET_STROKE', color: args.stroke })
  }
  if (args.color !== undefined) {
    if (typeof args.color !== 'string') throw new Error('color must be a color string')
    actions.push({ type: 'SET_FILL', color: args.color })
    actions.push({ type: 'SET_STROKE', color: args.color })
  }
  if (args.strokeWidth !== undefined) {
    actions.push({ type: 'SET_STROKE_WIDTH', width: Math.max(0, requireNumber(args.strokeWidth, 'strokeWidth')) })
  }
  if (args.zoom !== undefined) {
    actions.push({ type: 'SET_ZOOM', zoom: clamp(requireNumber(args.zoom, 'zoom'), 0.1, 8) })
  }
  if (args.pan !== undefined) {
    if (!args.pan || typeof args.pan !== 'object') throw new Error('pan must be {x, y}')
    actions.push({ type: 'SET_PAN', pan: { x: requireNumber(args.pan.x, 'pan.x'), y: requireNumber(args.pan.y, 'pan.y') } })
  }
  if (args.currentFrame !== undefined) {
    const frame = Math.round(requireNumber(args.currentFrame, 'currentFrame'))
    if (frame < 0 || frame >= state.project.totalFrames) {
      throw new Error(`currentFrame ${frame} is out of range (valid: 0..${state.project.totalFrames - 1})`)
    }
    actions.push({ type: 'SET_CURRENT_FRAME', frame })
  }
  if (args.playing !== undefined) {
    if (typeof args.playing !== 'boolean') throw new Error('playing must be a boolean')
    actions.push({ type: 'SET_PLAYING', playing: args.playing })
  }
  if (args.onionRange !== undefined) {
    actions.push({ type: 'SET_ONION_RANGE', range: clampInt(requireNumber(args.onionRange, 'onionRange'), 0, 5) })
  }
  if (args.onionOpacity !== undefined) {
    actions.push({ type: 'SET_ONION_OPACITY', opacity: clamp(requireNumber(args.onionOpacity, 'onionOpacity'), 0.02, 0.8) })
  }
  if (args.theme !== undefined) {
    if (args.theme !== 'dark' && args.theme !== 'light') throw new Error('theme must be "dark" or "light"')
    actions.push({ type: 'SET_THEME', theme: args.theme })
  }
  if (args.mode !== undefined) {
    if (!MODES.includes(args.mode as AppMode)) throw new Error(`mode must be one of: ${MODES.join(', ')}`)
    actions.push({ type: 'SET_MODE', mode: args.mode as AppMode })
  }
  if (args.screen !== undefined) {
    if (args.screen !== 'home' && args.screen !== 'editor') throw new Error('screen must be "home" or "editor"')
    actions.push({ type: 'SET_SCREEN', screen: args.screen as AppScreen })
  }
  if (args.activePanel !== undefined) {
    if (!PANELS.includes(args.activePanel as (typeof PANELS)[number])) {
      throw new Error(`activePanel must be one of: ${PANELS.join(', ')}`)
    }
    actions.push({ type: 'SET_ACTIVE_PANEL', panel: args.activePanel as string })
  }
  if (args.toolSettings !== undefined) {
    const patch = validateToolSettingsPatch(args.toolSettings)
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue
      actions.push({ type: 'SET_TOOL_SETTING', key: key as keyof ToolSettings, value: value as number | string | boolean })
    }
  }
  if (actions.length) {
    api.dispatch(actions[0])
    for (let i = 1; i < actions.length; i++) api.dispatch(actions[i])
    await settle()
    await settle()
    state = api.getState()
  }

  // Boolean settings are toggles in the reducer, so only toggle mismatches.
  const toggleActions: Action[] = []
  for (const key of TOGGLE_KEYS) {
    if (args[key] === undefined) continue
    if (typeof args[key] !== 'boolean') throw new Error(`${key} must be a boolean`)
    if (state[key] !== args[key]) toggleActions.push({ type: 'TOGGLE', key })
  }
  if (toggleActions.length) {
    toggleActions.forEach((action) => api.dispatch(action))
    await settle()
    await settle()
    state = api.getState()
  }

  if (args.selection !== undefined) {
    if (!args.selection || typeof args.selection !== 'object' || Array.isArray(args.selection)) {
      throw new Error('selection must be an object like {layerId, shapeId, boneId}')
    }
    const sel = args.selection as Record<string, unknown>
    const current = state.selection
    const layerChanged = 'layerId' in sel && sel.layerId !== current.layerId
    let layerId: string | null = 'layerId' in sel ? ((sel.layerId as string | null) ?? null) : current.layerId
    let shapeId: string | null = 'shapeId' in sel ? ((sel.shapeId as string | null) ?? null) : (layerChanged ? null : current.shapeId)
    let boneId: string | null | undefined = 'boneId' in sel ? ((sel.boneId as string | null) ?? null) : (layerChanged ? null : current.boneId)
    if (layerId !== null && !state.project.layers.some((layer) => layer.id === layerId)) {
      throw new Error(`Selection layer not found: ${layerId}`)
    }
    if (shapeId && !layerId) throw new Error('Cannot select a shape without a layerId')
    if (layerId) {
      const layer = state.project.layers.find((entry) => entry.id === layerId)!
      const kf = getActiveKeyframe(layer, state.currentFrame)
      if (shapeId && !kf?.shapes.some((shape) => shape.id === shapeId)) {
        throw new Error(`Shape ${shapeId} is not on layer "${layer.name}" at frame ${state.currentFrame}`)
      }
      if (boneId && !(kf?.bones ?? []).some((bone) => bone.id === boneId)) {
        throw new Error(`Bone ${boneId} is not on layer "${layer.name}" at frame ${state.currentFrame}`)
      }
    } else {
      shapeId = null
      boneId = null
    }
    if (typeof shapeId === 'string') boneId = boneId ?? null
    const selection: Selection = { layerId, shapeId }
    if (boneId !== undefined) selection.boneId = boneId
    state = await applyAction(api, { type: 'SET_SELECTION', selection })
  }

  const summary = buildStateSummary(state, { includeShapes: false })
  return {
    updated: true,
    editor: summary.editor,
    project: summary.project,
    activeFrame: summary.activeFrame,
    history: api.getHistory(),
  }
}

/* ------------------------------------------------------------------ *
 * Layer tools
 * ------------------------------------------------------------------ */

function validateLayerPatch(raw: unknown): Record<string, any> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('patch must be an object')
  const patch: Record<string, any> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(LAYER_PATCH_KEYS as readonly string[]).includes(key)) {
      throw new Error(`Unsupported layer field "${key}". Allowed: ${LAYER_PATCH_KEYS.join(', ')}`)
    }
    if (key === 'name') {
      if (typeof value !== 'string' || !value.trim()) throw new Error('Layer name must be a non-empty string')
      patch.name = value.trim()
    } else if (key === 'visible' || key === 'locked' || key === 'outline') {
      if (typeof value !== 'boolean') throw new Error(`Layer ${key} must be a boolean`)
      patch[key] = value
    } else if (key === 'color') {
      if (typeof value !== 'string' || !value.trim()) throw new Error('Layer color must be a color string')
      patch.color = value
    } else if (key === 'height') {
      patch.height = clamp(requireNumber(value, 'layer.height'), 8, 300)
    } else if (key === 'opacity') {
      patch.opacity = clamp(requireNumber(value, 'layer.opacity'), 0, 1)
    }
  }
  return patch
}

async function toolLayer(api: McpApi, args: McpArgs) {
  const op = String(args.op || '')
  const ops = ['add', 'update', 'delete', 'duplicate', 'reorder', 'toggle_all'] as const
  if (!(ops as readonly string[]).includes(op)) badOp(args.op, ops)
  let state = api.getState()
  const project = state.project

  if (op === 'add') {
    state = await applyAction(api, { type: 'ADD_LAYER' })
    const newId = state.selection.layerId
    if (!newId) throw new Error('Could not add a layer')
    const patch: Record<string, any> = {}
    if (args.name !== undefined) {
      if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('name must be a non-empty string')
      patch.name = args.name.trim()
    }
    if (args.patch !== undefined) Object.assign(patch, validateLayerPatch(args.patch))
    if (Object.keys(patch).length) {
      state = await applyAction(api, { type: 'UPDATE_LAYER', layerId: newId, patch })
    }
    const layer = state.project.layers.find((entry) => entry.id === newId)!
    return { added: true, layer: layerSummary(layer), selection: state.selection, layerOrder: state.project.layers.map((entry) => entry.id) }
  }

  const layer = resolveLayer(project, state.selection, args.layerId)

  if (op === 'update') {
    const patch: Record<string, any> = {}
    if (args.name !== undefined) {
      if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('name must be a non-empty string')
      patch.name = args.name.trim()
    }
    if (args.patch !== undefined) Object.assign(patch, validateLayerPatch(args.patch))
    if (!Object.keys(patch).length) throw new Error('Pass name or patch with fields to update')
    state = await applyAction(api, { type: 'UPDATE_LAYER', layerId: layer.id, patch })
    const updated = state.project.layers.find((entry) => entry.id === layer.id)!
    return { updated: true, layer: layerSummary(updated) }
  }

  if (op === 'delete') {
    if (project.layers.length <= 1) throw new Error('Cannot delete the last layer')
    state = await applyAction(api, { type: 'DELETE_LAYER', layerId: layer.id })
    return {
      deleted: true,
      layerId: layer.id,
      layers: state.project.layers.map((entry) => ({ id: entry.id, name: entry.name })),
      selection: state.selection,
    }
  }

  if (op === 'duplicate') {
    const before = new Set(project.layers.map((entry) => entry.id))
    state = await applyAction(api, { type: 'DUPLICATE_LAYER', layerId: layer.id })
    const created = state.project.layers.find((entry) => !before.has(entry.id))
    return {
      duplicated: true,
      sourceLayerId: layer.id,
      layer: created ? layerSummary(created) : null,
      layerOrder: state.project.layers.map((entry) => entry.id),
    }
  }

  if (op === 'reorder') {
    const direction = String(args.direction || '')
    if (direction !== 'up' && direction !== 'down') throw new Error('direction must be "up" or "down"')
    const beforeOrder = project.layers.map((entry) => entry.id).join('|')
    state = await applyAction(api, { type: 'REORDER_LAYER', layerId: layer.id, direction })
    const moved = state.project.layers.map((entry) => entry.id).join('|') !== beforeOrder
    return {
      reordered: moved,
      layerId: layer.id,
      direction,
      layers: state.project.layers.map((entry) => ({ id: entry.id, name: entry.name })),
    }
  }

  // toggle_all
  const key = String(args.key || '')
  if (key !== 'visible' && key !== 'locked' && key !== 'outline') throw new Error('key must be visible, locked or outline')
  const value = args.value === undefined ? true : args.value
  if (typeof value !== 'boolean') throw new Error('value must be a boolean')
  state = await applyAction(api, { type: 'TOGGLE_ALL_LAYERS', key, value })
  return {
    updated: true,
    key,
    value,
    layers: state.project.layers.map((entry) => ({ id: entry.id, name: entry.name, [key]: (entry as any)[key] })),
  }
}

/* ------------------------------------------------------------------ *
 * Timeline / keyframe tools
 * ------------------------------------------------------------------ */

async function toolKeyframe(api: McpApi, args: McpArgs) {
  const op = String(args.op || '')
  const ops = [
    'insert', 'insert_blank', 'remove', 'copy_frame', 'paste_frame', 'duplicate_frame',
    'clear_all', 'auto_inbetween', 'set_tween', 'set_ease', 'set_label', 'insert_frame',
    'remove_frame', 'add_pose',
  ] as const
  if (!(ops as readonly string[]).includes(op)) badOp(args.op, ops)
  let state = api.getState()
  const project = state.project
  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const selectionBase = { layerId: layer.id, shapeId: null as string | null, boneId: null as string | null }

  if (op === 'insert' || op === 'insert_blank') {
    const working = cloneProject(project)
    const blank = op === 'insert_blank' || args.blank === true
    const replacementShapes = args.shapes !== undefined ? prepareReplacementShapes(args.shapes) : undefined
    const replacementBones = args.bones !== undefined ? prepareReplacementBones(args.bones) : undefined
    const kf = insertKeyframeOn(working, layer.id, frame, blank, replacementShapes, replacementBones)
    const next = await commitProject(api, working, {
      selection: selectionBase,
      currentFrame: frame,
      status: `Inserted ${blank ? 'blank ' : ''}keyframe at frame ${frame}`,
    })
    return {
      inserted: true,
      blank,
      layerId: layer.id,
      keyframe: keyframeBrief(kf),
      selection: next.selection,
      totalFrames: next.project.totalFrames,
    }
  }

  if (op === 'remove') {
    if (frame === 0) throw new Error('Frame 0 keyframe cannot be removed; use clear_all or delete the layer instead')
    if (!layer.frames[frame]) throw new Error(`No keyframe starts at frame ${frame} on layer "${layer.name}"`)
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer.id)!
    target.frames[frame] = null
    let nextStart = working.totalFrames
    for (let i = frame + 1; i < target.frames.length; i++) {
      if (target.frames[i]) { nextStart = i; break }
    }
    const prevIdx = findKeyframeIndex(target, frame - 1)
    if (prevIdx >= 0) {
      const prev = target.frames[prevIdx]!
      target.frames[prevIdx] = { ...prev, duration: Math.max(1, nextStart - prev.start) }
    }
    const next = await commitProject(api, working, {
      selection: selectionBase,
      currentFrame: state.currentFrame,
      status: `Removed keyframe at frame ${frame}`,
    })
    return {
      removed: true,
      layerId: layer.id,
      frame,
      keyframes: layerSummary(next.project.layers.find((entry) => entry.id === layer.id)!).keyframes.map((k: Record<string, any>) => ({ frame: k.frame, duration: k.duration, tween: k.tween })),
    }
  }

  if (op === 'copy_frame') {
    if (!getActiveKeyframe(layer, frame)) throw new Error(`There is no frame artwork to copy at frame ${frame} on layer "${layer.name}"`)
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    state = await applyAction(api, { type: 'COPY_FRAME' })
    return {
      copied: true,
      layerId: layer.id,
      sourceFrame: frame,
      sourceKeyframeStart: getActiveKeyframe(layer, frame)?.start ?? null,
      clipboardShapeCount: state.frameClipboard?.shapes.length ?? 0,
      hasFrameClipboard: !!state.frameClipboard,
      statusMessage: state.statusMessage,
    }
  }

  if (op === 'paste_frame') {
    if (!state.frameClipboard) throw new Error('Frame clipboard is empty. Use copy_frame first.')
    if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    const beforeIds = new Set(layer.frames.map((kf) => kf?.id).filter(Boolean))
    state = await applyAction(api, { type: 'PASTE_FRAME' })
    const pastedLayer = state.project.layers.find((entry) => entry.id === layer.id)!
    const pastedKf = pastedLayer.frames[frame]
    if (!pastedKf || beforeIds.has(pastedKf.id)) throw new Error('Paste failed: the frame could not be written') // should not happen
    return {
      pasted: true,
      layerId: layer.id,
      keyframe: keyframeBrief(pastedKf),
      selection: state.selection,
      totalFrames: state.project.totalFrames,
      statusMessage: state.statusMessage,
    }
  }

  if (op === 'duplicate_frame') {
    if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
    if (!getActiveKeyframe(layer, frame)) throw new Error(`There is no frame artwork to duplicate at frame ${frame} on layer "${layer.name}"`)
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    const beforeIds = new Set(layer.frames.map((kf) => kf?.id).filter(Boolean))
    state = await applyAction(api, { type: 'DUPLICATE_FRAME' })
    const dupLayer = state.project.layers.find((entry) => entry.id === layer.id)!
    const createdKf = dupLayer.frames.find((kf) => kf && !beforeIds.has(kf.id))
    if (!createdKf) throw new Error('Duplicate failed: no new frame was created')
    return {
      duplicated: true,
      layerId: layer.id,
      sourceFrame: frame,
      newFrame: state.currentFrame,
      totalFrames: state.project.totalFrames,
      keyframe: keyframeBrief(createdKf),
      selection: state.selection,
      statusMessage: state.statusMessage,
    }
  }

  if (op === 'clear_all') {
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer.id)!
    const first = target.frames[0] ?? getActiveKeyframe(target, 0)
    target.frames = Array(working.totalFrames).fill(null) as (Keyframe | null)[]
    const cleared = createKeyframe(0, first ? cloneShapes(first.shapes) : [], first ? cloneBones(first.bones) : [])
    cleared.duration = Math.max(1, working.totalFrames)
    target.frames[0] = cleared
    const next = await commitProject(api, working, {
      selection: selectionBase,
      currentFrame: 0,
      status: 'Cleared keyframes',
    })
    return {
      cleared: true,
      layerId: layer.id,
      keyframe: keyframeBrief(cleared),
      selection: next.selection,
      currentFrame: next.currentFrame,
    }
  }

  if (op === 'auto_inbetween') {
    const count = clampInt(finiteNumber(args.count) ?? 2, 1, 6)
    if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
    if (!getActiveKeyframe(layer, frame)) throw new Error(`No keyframe span covers frame ${frame} on layer "${layer.name}"`)
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    const beforeFrames = new Set(layer.frames.map((kf, index) => (kf ? index : -1)).filter((index) => index >= 0))
    state = await applyAction(api, { type: 'AUTO_INBETWEEN', layerId: layer.id, count })
    const afterLayer = state.project.layers.find((entry) => entry.id === layer.id)!
    const addedFrames = afterLayer.frames
      .map((kf, index) => (kf && !beforeFrames.has(index) ? index : -1))
      .filter((index) => index >= 0)
    return {
      inbetweened: addedFrames.length > 0,
      added: addedFrames.length,
      addedFrames,
      layerId: layer.id,
      count,
      keyframes: layerSummary(afterLayer).keyframes.map((k: Record<string, any>) => ({ frame: k.frame, duration: k.duration, tween: k.tween, shapeCount: k.shapeCount })),
      statusMessage: state.statusMessage,
    }
  }

  if (op === 'set_tween' || op === 'set_ease' || op === 'set_label') {
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer.id)!
    const idx = findKeyframeIndex(target, frame)
    if (idx < 0) throw new Error(`No keyframe covers frame ${frame} on layer "${layer.name}"`)
    const kf = target.frames[idx]!
    if (op === 'set_tween') {
      const tween = String(args.tween || '')
      if (tween !== 'none' && tween !== 'motion' && tween !== 'shape') throw new Error('tween must be "none", "motion" or "shape"')
      kf.tween = tween
    } else if (op === 'set_ease') {
      kf.ease = clamp(requireNumber(args.ease, 'ease'), -1, 1)
    } else {
      if (args.label === undefined || args.label === null) throw new Error('label is required for set_label')
      kf.label = String(args.label)
    }
    const selection: Selection = {
      layerId: layer.id,
      shapeId: state.selection.shapeId && kf.shapes.some((shape) => shape.id === state.selection.shapeId) ? state.selection.shapeId : null,
      boneId: state.selection.boneId && (kf.bones ?? []).some((bone) => bone.id === state.selection.boneId) ? state.selection.boneId : null,
    }
    const next = await commitProject(api, working, {
      selection,
      currentFrame: state.currentFrame,
      status: op === 'set_tween' ? `Set tween: ${kf.tween}` : op === 'set_ease' ? `Set ease: ${kf.ease}` : `Labeled keyframe`,
    })
    return {
      updated: true,
      op,
      layerId: layer.id,
      keyframeStart: kf.start,
      keyframe: keyframeBrief(kf),
      selection: next.selection,
    }
  }

  if (op === 'insert_frame' || op === 'remove_frame') {
    if (op === 'insert_frame') {
      state = await applyAction(api, { type: 'INSERT_FRAME', frame })
      return {
        inserted: true,
        insertedAt: frame,
        totalFrames: state.project.totalFrames,
        currentFrame: state.currentFrame,
        layerKeyframeFrames: state.project.layers.map((entry) => ({
          layerId: entry.id,
          frames: entry.frames.map((kf, index) => (kf ? index : -1)).filter((index) => index >= 0),
        })),
      }
    }
    if (project.totalFrames <= 1) throw new Error('Cannot remove the only frame')
    state = await applyAction(api, { type: 'REMOVE_FRAME', frame })
    return {
      removed: true,
      removedFrame: frame,
      totalFrames: state.project.totalFrames,
      currentFrame: state.currentFrame,
      layerKeyframeFrames: state.project.layers.map((entry) => ({
        layerId: entry.id,
        frames: entry.frames.map((kf, index) => (kf ? index : -1)).filter((index) => index >= 0),
      })),
    }
  }

  // add_pose (F6)
  const working = cloneProject(project)
  const replacementShapes = args.shapes !== undefined ? prepareReplacementShapes(args.shapes) : undefined
  const replacementBones = args.bones !== undefined ? prepareReplacementBones(args.bones) : undefined
  const kf = insertKeyframeOn(working, layer.id, frame, false, replacementShapes, replacementBones)
  kf.tween = 'motion'
  const nextFrame = Math.min(working.totalFrames - 1, frame + poseStepFrames(state.toolSettings.poseSpeed))
  const next = await commitProject(api, working, {
    selection: selectionBase,
    currentFrame: nextFrame,
    status: `Pose added · next at frame ${nextFrame + 1}`,
  })
  return {
    poseAdded: true,
    layerId: layer.id,
    keyframe: keyframeBrief(kf),
    nextFrame,
    currentFrame: next.currentFrame,
    tween: 'motion',
    selection: next.selection,
  }
}

export const PROJECT_HANDLERS: Record<string, (api: McpApi, args: McpArgs) => Promise<any> | any> = {
  animate_get_state: toolGetState,
  animate_new_project: toolNewProject,
  animate_open_project: toolOpenProject,
  animate_save_project: toolSaveProject,
  animate_update_project: toolUpdateProject,
  animate_history: toolHistory,
  animate_dispatch: toolDispatch,
  animate_set_view: toolSetView,
  animate_layer: toolLayer,
  animate_keyframe: toolKeyframe,
}

// Re-exported for the art module so it can use the same insert logic.
export { insertKeyframeOn, prepareReplacementShapes }

/** Shared F6 pose action used by both animate_keyframe and animate_bone. */
export async function performAddPose(api: McpApi, args: McpArgs) {
  return toolKeyframe(api, { ...args, op: 'add_pose' })
}

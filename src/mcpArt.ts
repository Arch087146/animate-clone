import { BRUSHES, BRUSH_CATEGORIES, brushCategory, getBrush, matchesBrushQuery, smoothPoints } from './brushes'
import { preloadImage } from './draw'
import { renderProjectFrame } from './io'
import {
  applyAction,
  beginShapeEdit,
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
  normalizePoints,
  pointsBounds,
  requireElectron,
  requireNumber,
  resolveLayer,
  resolveLayerId,
  resolveShapeLocation,
  type McpApi,
  type McpArgs,
} from './mcpCore'
import { performAddPose, prepareReplacementShapes } from './mcpProject'
import { waveNoise } from './mcpRandom'
import { styleGuide } from './mcpStyles'
import {
  createKeyframe,
  createShape,
  uid,
  type AudioTrackState,
  type BackgroundImageState,
  type Bone,
  type Keyframe,
  type Layer,
  type LibraryItem,
  type Point,
  type Project,
  type RotoscopeState,
  type Selection,
  type Shape,
  type ShapeType,
} from './types'
import { distanceToSegment, getActiveKeyframe, pointInShape } from './utils'

const SHAPE_TYPES: readonly ShapeType[] = [
  'rectangle', 'oval', 'line', 'text', 'path', 'polyStar', 'rectPrimitive', 'ovalPrimitive', 'image',
]

const SHAPE_FIELD_KEYS = new Set([
  'id', 'name', 'type', 'x', 'y', 'width', 'height', 'rotation', 'fill', 'stroke', 'strokeWidth',
  'opacity', 'visible', 'locked', 'points', 'imageSrc', 'text', 'fontSize', 'fontFamily', 'fontBold',
  'fontItalic', 'cornerRadius', 'innerRadius', 'sides', 'closed', 'boneId', 'flipX', 'flipY', 'brush',
  'fontWeight', 'letterSpacing', 'lineHeight', 'textAlign', 'shadowColor', 'shadowBlur', 'shadowOffsetX',
  'shadowOffsetY', 'blendMode', 'filter',
])

const SHAPE_NUMBER_KEYS = new Set([
  'x', 'y', 'width', 'height', 'rotation', 'strokeWidth', 'opacity', 'fontSize', 'cornerRadius', 'innerRadius', 'sides',
  'fontWeight', 'letterSpacing', 'lineHeight', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
])
const SHAPE_BOOLEAN_KEYS = new Set([
  'visible', 'locked', 'closed', 'fontBold', 'fontItalic', 'flipX', 'flipY',
])
const SHAPE_STRING_KEYS = new Set([
  'name', 'fill', 'stroke', 'imageSrc', 'text', 'fontFamily', 'shadowColor', 'blendMode', 'filter', 'textAlign',
])
const BLEND_MODES = new Set([
  'normal', 'source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity', 'lighter',
  'add', 'plus-lighter', 'light', 'copy', 'destination-over', 'destination-out', 'source-atop',
])
const TEXT_ALIGNS = new Set(['left', 'center', 'right', 'start', 'end'])

function badValue(label: string, expectation: string): never {
  throw new Error(`${label} ${expectation}`)
}

function defaultShapeName(type: ShapeType): string {
  switch (type) {
    case 'polyStar': return 'Star'
    case 'rectPrimitive': return 'Rectangle Primitive'
    case 'ovalPrimitive': return 'Oval Primitive'
    default: return type.charAt(0).toUpperCase() + type.slice(1)
  }
}

function sanitizeBrush(raw: unknown, fallbackSize = 4, label = 'brush'): NonNullable<Shape['brush']> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) badValue(label, 'must be an object like {id, size, opacity}')
  const data = raw as Record<string, unknown>
  const id = typeof data.id === 'string' ? data.id : ''
  if (!BRUSHES.some((brush) => brush.id === id)) {
    throw new Error(`Unknown brush id "${id}" in ${label}. Search brush presets with animate_brush_library.`)
  }
  const size = data.size === undefined || data.size === null
    ? fallbackSize
    : Math.max(0.1, requireNumber(data.size, `${label}.size`))
  const opacity = data.opacity === undefined || data.opacity === null
    ? 1
    : clamp(requireNumber(data.opacity, `${label}.opacity`), 0, 1)
  const brush: NonNullable<Shape['brush']> = { id, size, opacity }
  for (const key of ['flowScale', 'spacingScale', 'scatterScale'] as const) {
    if (data[key] !== undefined && data[key] !== null) {
      brush[key] = clamp(requireNumber(data[key], `${label}.${key}`), 0, 4)
    }
  }
  if (data.seed !== undefined && data.seed !== null && String(data.seed)) brush.seed = String(data.seed)
  return brush
}

/** Validates a partial Shape object for add_shape / update_shape. */
function sanitizeShapeFields(raw: unknown, options: { allowId?: boolean; label?: string } = {}): Partial<Shape> {
  const label = options.label ?? 'shape'
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) badValue(label, 'must be an object of shape fields')
  const data = raw as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (!SHAPE_FIELD_KEYS.has(key)) {
      throw new Error(`Unknown shape field "${key}" in ${label}. Allowed fields: ${[...SHAPE_FIELD_KEYS].join(', ')}`)
    }
    if (key === 'id') {
      if (!options.allowId) throw new Error(`${label}.id cannot be changed`)
      if (typeof value !== 'string' || !value.trim()) badValue(`${label}.id`, 'must be a non-empty string')
      result.id = value.trim()
    } else if (key === 'type') {
      if (typeof value !== 'string' || !SHAPE_TYPES.includes(value as ShapeType)) {
        throw new Error(`${label}.type must be one of: ${SHAPE_TYPES.join(', ')}`)
      }
      result.type = value
    } else if (key === 'points') {
      if (value === null || value === undefined) result.points = undefined
      else result.points = normalizePoints(value, `${label}.points`)
    } else if (key === 'brush') {
      if (value === null || value === undefined) result.brush = undefined
      else result.brush = sanitizeBrush(value, 4, `${label}.brush`)
    } else if (key === 'boneId') {
      if (value === null) result.boneId = null
      else if (typeof value === 'string') result.boneId = value
      else badValue(`${label}.boneId`, 'must be a string or null')
    } else if (SHAPE_NUMBER_KEYS.has(key)) {
      if (value === null || value === undefined) continue
      const n = requireNumber(value, `${label}.${key}`)
      if (key === 'width' || key === 'height') {
        if (n < 0) throw new Error(`${label}.${key} cannot be negative`)
        result[key] = n
      } else if (key === 'opacity') result[key] = clamp(n, 0, 1)
      else if (key === 'strokeWidth') result[key] = Math.max(0, n)
      else if (key === 'fontSize') result[key] = Math.max(1, n)
      else if (key === 'cornerRadius') result[key] = Math.max(0, n)
      else if (key === 'innerRadius') result[key] = clamp(n, 0.02, 0.98)
      else if (key === 'sides') result[key] = clampInt(n, 3, 120)
      else if (key === 'fontWeight') result[key] = clampInt(n, 100, 900)
      else if (key === 'shadowBlur') result[key] = Math.max(0, n)
      else if (key === 'lineHeight') result[key] = Math.max(1, n)
      else result[key] = n
    } else if (SHAPE_BOOLEAN_KEYS.has(key)) {
      if (typeof value !== 'boolean') badValue(`${label}.${key}`, 'must be a boolean')
      result[key] = value
    } else if (SHAPE_STRING_KEYS.has(key)) {
      if (typeof value !== 'string') badValue(`${label}.${key}`, 'must be a string')
      if (key === 'name' && !value.trim()) badValue(`${label}.name`, 'cannot be empty')
      if (key === 'blendMode') {
        const mode = value.trim().toLowerCase()
        if (mode && !BLEND_MODES.has(mode)) {
          throw new Error(`${label}.blendMode "${value}" is not supported. Use one of: ${[...BLEND_MODES].join(', ')}`)
        }
        result[key] = mode === 'normal' ? '' : mode
      } else if (key === 'textAlign') {
        if (!TEXT_ALIGNS.has(value)) throw new Error(`${label}.textAlign must be one of: ${[...TEXT_ALIGNS].join(', ')}`)
        result[key] = value
      } else {
        result[key] = value
      }
    }
  }
  return result as Partial<Shape>
}

function validateBrushId(id: unknown, label = 'brushId'): NonNullable<Shape['brush']>['id'] {
  if (typeof id !== 'string' || !id.trim()) throw new Error(`${label} must be a brush preset id (string)`)
  if (!BRUSHES.some((brush) => brush.id === id)) {
    throw new Error(`Unknown brush id "${id}". Search the ${BRUSHES.length} presets with animate_brush_library.`)
  }
  return id
}

function shapeIdsInProject(project: Project): Set<string> {
  const ids = new Set<string>()
  for (const layer of project.layers) {
    for (const kf of layer.frames) {
      if (!kf) continue
      for (const shape of kf.shapes) ids.add(shape.id)
    }
  }
  return ids
}

function shapeSummary(shape: Shape): Record<string, any> {
  return deepClone({
    ...shape,
    ...(shape.imageSrc ? { imageSrc: undefined, hasImageSrc: true, imageSrcLength: shape.imageSrc.length } : {}),
  })
}

function selectionAfterEdit(stateSelection: Selection, layerId: string, kf: Keyframe, patch: Partial<Selection> = {}): Selection {
  const shapeId = 'shapeId' in patch
    ? (patch.shapeId && kf.shapes.some((shape) => shape.id === patch.shapeId) ? patch.shapeId : null)
    : (stateSelection.shapeId && kf.shapes.some((shape) => shape.id === stateSelection.shapeId) ? stateSelection.shapeId : null)
  const boneId = 'boneId' in patch
    ? (patch.boneId && (kf.bones ?? []).some((bone) => bone.id === patch.boneId) ? patch.boneId : null)
    : (stateSelection.boneId && (kf.bones ?? []).some((bone) => bone.id === stateSelection.boneId) ? stateSelection.boneId : null)
  return { layerId, shapeId, boneId }
}

/* ------------------------------------------------------------------ *
 * Shapes
 * ------------------------------------------------------------------ */

async function toolAddShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  if (!args.type || typeof args.type !== 'string' || !SHAPE_TYPES.includes(args.type as ShapeType)) {
    throw new Error(`type must be one of: ${SHAPE_TYPES.join(', ')}`)
  }
  const raw: Record<string, unknown> = { type: args.type }
  const directKeys = [
    'name', 'x', 'y', 'width', 'height', 'rotation', 'fill', 'stroke', 'strokeWidth', 'opacity', 'visible', 'locked',
    'points', 'closed', 'text', 'fontSize', 'fontFamily', 'fontBold', 'fontItalic', 'fontWeight', 'letterSpacing',
    'lineHeight', 'textAlign', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'blendMode', 'filter',
    'cornerRadius', 'innerRadius', 'sides', 'brush', 'imageSrc', 'boneId', 'flipX', 'flipY',
  ]
  for (const key of directKeys) {
    if (key in args && args[key] !== undefined) raw[key] = args[key]
  }
  if (args.props !== undefined) {
    if (!args.props || typeof args.props !== 'object' || Array.isArray(args.props)) throw new Error('props must be an object')
    Object.assign(raw, args.props)
  }
  const fields = sanitizeShapeFields(raw, { allowId: true, label: 'shape' })
  const type = (fields.type ?? args.type) as ShapeType
  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const usedIds = shapeIdsInProject(project)

  let requestedId: string | undefined
  if (typeof fields.id === 'string') {
    if (usedIds.has(fields.id)) throw new Error(`Shape id "${fields.id}" already exists. Omit props.id to generate a new one.`)
    requestedId = fields.id
  }
  const id = requestedId ?? uid('shape')
  const settings = state.toolSettings
  const points = fields.points
  let x = fields.x
  let y = fields.y
  let width = fields.width
  let height = fields.height

  if (type === 'path' && (!points || !points.length)) {
    throw new Error('path shapes need a non-empty points array')
  }
  if (type === 'line') {
    if (!points) {
      x = x ?? 60
      y = y ?? 60
      width = width ?? 120
      height = height ?? 0
      fields.points = [{ x, y }, { x: x + width, y: y + height }]
    } else {
      if (points.length < 2) throw new Error('line shapes need at least 2 points')
    }
  }
  if ((type === 'path' || type === 'line') && fields.points?.length) {
    const bounds = pointsBounds(fields.points)
    x = x ?? bounds.x
    y = y ?? bounds.y
    width = width ?? bounds.width
    height = height ?? bounds.height
  }
  if (type === 'image') {
    const src = fields.imageSrc
    if (typeof src !== 'string' || !src.trim()) throw new Error('image shapes need imageSrc (a data URL)')
    let natural: { width: number; height: number } | null = null
    try {
      const img = await preloadImage(src)
      natural = { width: img.naturalWidth || img.width || 300, height: img.naturalHeight || img.height || 200 }
    } catch {
      natural = null
    }
    width = width ?? natural?.width ?? 300
    height = height ?? natural?.height ?? 200
  }
  x = x ?? 60
  y = y ?? 60
  width = width ?? 100
  height = height ?? (type === 'line' ? 0 : 80)

  const fontSize = fields.fontSize ?? settings.fontSize
  const typeDefaults: Partial<Shape> = {}
  if (type === 'text') {
    typeDefaults.text = fields.text ?? 'Text'
    typeDefaults.fontSize = fontSize
    typeDefaults.fontFamily = fields.fontFamily ?? settings.fontFamily
    typeDefaults.fontBold = fields.fontBold ?? settings.bold
    typeDefaults.fontItalic = fields.fontItalic ?? settings.italic
    if (fields.width === undefined) width = Math.max(60, Math.round(fontSize * 5.5))
    if (fields.height === undefined) height = Math.round(fontSize * 1.3)
  } else if (type === 'polyStar') {
    typeDefaults.sides = fields.sides ?? settings.starSides
    typeDefaults.innerRadius = fields.innerRadius ?? settings.starInnerRadius
  } else if (type === 'rectPrimitive') {
    typeDefaults.cornerRadius = fields.cornerRadius ?? settings.cornerRadius
  }

  const closed = fields.closed ?? (type === 'line' || type === 'path' ? false : undefined)
  const fillDefault = type === 'line' || (type === 'path' && !closed) ? 'none' : state.fillColor
  const strokeDefault = type === 'image' ? 'none' : state.strokeColor
  const strokeWidthDefault = type === 'image' ? 0 : state.strokeWidth
  const shape: Shape = {
    ...createShape({ id, type }),
    ...typeDefaults,
    ...fields,
    id,
    type,
    name: fields.name ?? defaultShapeName(type),
    x, y, width, height,
    fill: fields.fill ?? fillDefault,
    stroke: fields.stroke ?? strokeDefault,
    strokeWidth: fields.strokeWidth ?? strokeWidthDefault,
    points: fields.points,
    ...(closed !== undefined ? { closed } : {}),
  }

  const working = cloneProject(project)
  const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
  keyframe.shapes.push(shape)
  const select = args.select !== false
  const selection: Selection = select
    ? { layerId: layer.id, shapeId: shape.id, boneId: null }
    : selectionAfterEdit(state.selection, layer.id, keyframe)
  const next = await commitProject(api, working, {
    selection,
    currentFrame: frame,
    status: `Added ${shape.name}`,
  })
  return {
    added: true,
    layerId: targetLayer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    selection: next.selection,
    shapeCount: keyframe.shapes.length,
  }
}

async function toolUpdateShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  if (args.patch === undefined) throw new Error('patch is required')
  const clean = sanitizeShapeFields(args.patch, { allowId: false, label: 'patch' })
  if (!Object.keys(clean).length) throw new Error('patch must contain at least one shape field')
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const { project: working, layer, keyframe, shape } = beginShapeEdit(project, loc.layerId, loc.shape.id, frame)
  const touchesGeometry = 'x' in clean || 'y' in clean || 'width' in clean || 'height' in clean
  const patch = touchesGeometry ? geometryPatch(shape, clean) : clean
  Object.assign(shape, patch)
  const select = args.select === true
  const selection: Selection = select
    ? { layerId: layer.id, shapeId: shape.id, boneId: null }
    : { ...state.selection }
  const next = await commitProject(api, working, {
    selection,
    currentFrame: state.currentFrame,
    status: `Updated ${shape.name}`,
  })
  return {
    updated: true,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    selection: next.selection,
  }
}

async function toolDeleteShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const working = cloneProject(project)
  const target = working.layers.find((layer) => layer.id === loc.layerId)!
  let removedFrom = 0
  target.frames = target.frames.map((kf) => {
    if (!kf) return kf
    const count = kf.shapes.filter((shape) => shape.id === loc.shape.id).length
    if (!count) return kf
    removedFrom += 1
    return { ...kf, shapes: kf.shapes.filter((shape) => shape.id !== loc.shape.id) }
  })
  if (!removedFrom) throw new Error(`Shape ${loc.shape.id} was not found on layer "${target.name}"`)
  const selection: Selection = state.selection.layerId === target.id && state.selection.shapeId === loc.shape.id
    ? { ...state.selection, shapeId: null }
    : { ...state.selection }
  const next = await commitProject(api, working, {
    selection,
    currentFrame: state.currentFrame,
    status: `Deleted ${loc.shape.name}`,
  })
  return {
    deleted: true,
    layerId: target.id,
    shapeId: loc.shape.id,
    shapeName: loc.shape.name,
    removedFromKeyframes: removedFrom,
    selection: next.selection,
  }
}

async function toolDuplicateShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const offsetX = args.offsetX === undefined ? 16 : requireNumber(args.offsetX, 'offsetX')
  const offsetY = args.offsetY === undefined ? 16 : requireNumber(args.offsetY, 'offsetY')
  const working = cloneProject(project)
  const { layer, keyframe } = ensureKeyframeAt(working, loc.layerId, frame)
  const source = keyframe.shapes.find((shape) => shape.id === loc.shape.id)
  if (!source) throw new Error(`Shape ${loc.shape.id} is not present on layer "${layer.name}" at frame ${frame}`)
  const copy: Shape = {
    ...deepClone(source),
    id: uid('shape'),
    name: `${source.name} copy`,
    x: source.x + offsetX,
    y: source.y + offsetY,
    points: source.points?.map((pt) => ({
      x: pt.x + offsetX,
      y: pt.y + offsetY,
      ...(pt.pressure == null ? {} : { pressure: pt.pressure }),
    })),
  }
  keyframe.shapes.push(copy)
  const next = await commitProject(api, working, {
    selection: { layerId: layer.id, shapeId: copy.id, boneId: null },
    currentFrame: frame,
    status: `Duplicated ${source.name}`,
  })
  return {
    duplicated: true,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    sourceShapeId: source.id,
    shape: shapeSummary(copy),
    selection: next.selection,
  }
}

async function toolArrangeShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const direction = String(args.direction || '')
  if (direction !== 'front' && direction !== 'back') throw new Error('direction must be "front" or "back"')
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const working = cloneProject(project)
  const layer = working.layers.find((entry) => entry.id === loc.layerId)!
  let moved = 0
  layer.frames = layer.frames.map((kf) => {
    if (!kf) return kf
    const index = kf.shapes.findIndex((shape) => shape.id === loc.shape.id)
    if (index < 0) return kf
    moved += 1
    const shapes = [...kf.shapes]
    const [shape] = shapes.splice(index, 1)
    shapes.splice(direction === 'front' ? shapes.length : 0, 0, shape)
    return { ...kf, shapes }
  })
  if (!moved) throw new Error(`Shape ${loc.shape.id} was not found on layer "${layer.name}"`)
  const next = await commitProject(api, working, {
    selection: { layerId: layer.id, shapeId: loc.shape.id, boneId: state.selection.boneId ?? null },
    currentFrame: state.currentFrame,
    status: direction === 'front' ? `Brought ${loc.shape.name} to front` : `Sent ${loc.shape.name} to back`,
  })
  const active = getActiveKeyframe(layer, frame)
  return {
    arranged: true,
    layerId: layer.id,
    shapeId: loc.shape.id,
    direction,
    updatedKeyframes: moved,
    stackingIndex: active ? active.shapes.findIndex((shape) => shape.id === loc.shape.id) : -1,
    stackingCount: active?.shapes.length ?? 0,
    selection: next.selection,
  }
}

async function toolShapeClipboard(api: McpApi, args: McpArgs) {
  const op = String(args.op || '')
  if (!['copy', 'cut', 'paste', 'duplicate'].includes(op)) {
    throw new Error('op must be one of: copy, cut, paste, duplicate')
  }
  let state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const layer = resolveLayer(project, state.selection, args.layerId)

  const copyFrom = async (sourceFrame: number, sourceLayer: Layer, shapeIdArg?: unknown) => {
    const located = resolveShapeLocation(project, state.selection, sourceFrame, shapeIdArg, sourceLayer.id)
    const activeLayer = project.layers.find((entry) => entry.id === sourceLayer.id)!
    const kf = getActiveKeyframe(activeLayer, sourceFrame)
    if (!kf?.shapes.some((shape) => shape.id === located.shape.id)) {
      throw new Error(`Shape ${located.shape.id} is not present in the active keyframe at frame ${sourceFrame}`)
    }
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame: sourceFrame })
    state = await applyAction(api, { type: 'COPY_SHAPE', layerId: sourceLayer.id, shapeId: located.shape.id })
    if (!state.clipboard.length) throw new Error('Copy failed: no shape was placed on the clipboard')
    return located
  }

  if (op === 'copy' || op === 'cut') {
    const located = await copyFrom(frame, layer, args.shapeId)
    if (op === 'cut') {
      state = await applyAction(api, { type: 'DELETE_SHAPE', layerId: layer.id, shapeId: located.shape.id })
      if (state.selection.layerId === layer.id && state.selection.shapeId === located.shape.id) {
        state = await applyAction(api, { type: 'SET_SELECTION', selection: { ...state.selection, shapeId: null } })
      }
    }
    return {
      op,
      layerId: layer.id,
      shapeId: located.shape.id,
      shapeName: located.shape.name,
      clipboardCount: state.clipboard.length,
      selection: state.selection,
      currentFrame: state.currentFrame,
      statusMessage: state.statusMessage,
    }
  }

  // paste / duplicate use the selected/target layer and frame.
  const targetLayer = resolveLayer(project, state.selection, args.layerId)
  if (op === 'duplicate') {
    await copyFrom(frame, targetLayer, args.shapeId)
    state = await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    const fresh = api.getState()
    const selectionLayer = fresh.project.layers.find((entry) => entry.id === targetLayer.id)
    if (!selectionLayer) throw new Error(`Layer not found: ${targetLayer.id}`)
    state = await applyAction(api, { type: 'SET_SELECTION', selection: { layerId: targetLayer.id, shapeId: null, boneId: null } })
  }
  if (!state.clipboard.length) throw new Error('The shape clipboard is empty. Use op "copy" first.')
  if (targetLayer.locked) throw new Error(`Layer "${targetLayer.name}" is locked`)

  // PASTE_SHAPE reads selection.layerId and state.currentFrame from the store.
  await applyAction(api, { type: 'SET_SELECTION', selection: { layerId: targetLayer.id, shapeId: null, boneId: null } })
  await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
  const beforeIds = new Set(getActiveKeyframe(targetLayer, frame)?.shapes.map((shape) => shape.id) ?? [])
  state = await applyAction(api, { type: 'PASTE_SHAPE' })
  const pastedLayer = state.project.layers.find((entry) => entry.id === targetLayer.id)!
  const kf = getActiveKeyframe(pastedLayer, frame)
  const pasted = (kf?.shapes ?? []).filter((shape) => !beforeIds.has(shape.id))
  if (!pasted.length) throw new Error('Paste failed: no shapes were added')
  const select = args.select !== false
  if (!select) {
    state = await applyAction(api, { type: 'SET_SELECTION', selection: { layerId: targetLayer.id, shapeId: null, boneId: state.selection.boneId ?? null } })
  }
  return {
    op,
    layerId: targetLayer.id,
    frame,
    keyframeStart: kf?.start ?? null,
    pastedCount: pasted.length,
    shapes: pasted.map(shapeSummary),
    selection: state.selection,
    currentFrame: state.currentFrame,
    statusMessage: state.statusMessage,
  }
}

async function toolTransformShape(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const dx = args.dx === undefined ? 0 : requireNumber(args.dx, 'dx')
  const dy = args.dy === undefined ? 0 : requireNumber(args.dy, 'dy')
  const absX = args.x === undefined ? undefined : requireNumber(args.x, 'x')
  const absY = args.y === undefined ? undefined : requireNumber(args.y, 'y')
  const scale = args.scale === undefined ? undefined : requireNumber(args.scale, 'scale')
  const scaleX = args.scaleX === undefined ? undefined : requireNumber(args.scaleX, 'scaleX')
  const scaleY = args.scaleY === undefined ? undefined : requireNumber(args.scaleY, 'scaleY')
  const anchor = args.anchor === undefined ? 'topleft' : String(args.anchor)
  if (anchor !== 'topleft' && anchor !== 'center') throw new Error('anchor must be "topleft" or "center"')

  const { project: working, layer, keyframe, shape } = beginShapeEdit(project, loc.layerId, loc.shape.id, frame)
  const patch: Partial<Shape> = {}
  let breakPatch: Partial<Shape> | null = null
  if (args.breakApart === true) {
    const { x, y, width, height } = shape
    const points = shape.type === 'line' || shape.type === 'path'
      ? (shape.points ?? [{ x, y }, { x: x + width, y: y + height }]).map((pt) => ({ ...pt }))
      : [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
    breakPatch = { type: 'path', points, closed: shape.type !== 'line', brush: undefined, text: undefined }
  }

  let targetW = args.width !== undefined ? requireNumber(args.width, 'width') : shape.width * (scaleX ?? scale ?? 1)
  let targetH = args.height !== undefined ? requireNumber(args.height, 'height') : shape.height * (scaleY ?? scale ?? 1)
  if (targetW < 0 || targetH < 0) throw new Error('width/height cannot be negative')
  if (!Number.isFinite(targetW) || !Number.isFinite(targetH)) throw new Error('scale produced an invalid size')
  const hasGeometryChange = dx !== 0 || dy !== 0 || absX !== undefined || absY !== undefined
    || targetW !== shape.width || targetH !== shape.height
  if (hasGeometryChange) {
    const oldX = shape.x
    const oldY = shape.y
    const oldW = shape.width
    const oldH = shape.height
    let newX = anchor === 'center' ? oldX + (oldW - targetW) / 2 : oldX
    let newY = anchor === 'center' ? oldY + (oldH - targetH) / 2 : oldY
    if (absX !== undefined) newX = absX
    else newX += dx
    if (absY !== undefined) newY = absY
    else newY += dy
    const baseShape: Shape = breakPatch ? { ...shape, ...breakPatch } : shape
    Object.assign(patch, geometryPatch(baseShape, { x: newX, y: newY, width: targetW, height: targetH }))
  }

  let rotation = shape.rotation
  if (args.rotateBy !== undefined) rotation += requireNumber(args.rotateBy, 'rotateBy')
  if (args.rotation !== undefined) rotation = requireNumber(args.rotation, 'rotation')
  if (rotation !== shape.rotation) patch.rotation = rotation

  let flipX = shape.flipX
  let flipY = shape.flipY
  if (args.flipX !== undefined) {
    if (typeof args.flipX !== 'boolean') throw new Error('flipX must be a boolean')
    flipX = args.flipX
  } else if (args.toggleFlipX === true) flipX = !flipX
  if (args.flipY !== undefined) {
    if (typeof args.flipY !== 'boolean') throw new Error('flipY must be a boolean')
    flipY = args.flipY
  } else if (args.toggleFlipY === true) flipY = !flipY
  if (flipX !== shape.flipX) patch.flipX = !!flipX
  if (flipY !== shape.flipY) patch.flipY = !!flipY

  if (breakPatch) Object.assign(patch, breakPatch)
  if (!Object.keys(patch).length) {
    return { transformed: false, layerId: layer.id, frame, shape: shapeSummary(shape), selection: state.selection }
  }
  Object.assign(shape, patch)
  const next = await commitProject(api, working, {
    selection: { layerId: layer.id, shapeId: shape.id, boneId: null },
    currentFrame: state.currentFrame,
    status: `Transformed ${shape.name}`,
  })
  return {
    transformed: true,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    selection: next.selection,
  }
}

function distributeAxis(shapes: Shape[], axis: 'x' | 'y'): number {
  if (shapes.length < 3) return 0
  const sizeKey = axis === 'x' ? 'width' : 'height'
  const posKey = axis === 'x' ? 'x' : 'y'
  const centerOf = (shape: Shape) => shape[posKey] + shape[sizeKey] / 2
  const sorted = [...shapes].sort((a, b) => centerOf(a) - centerOf(b))
  const start = centerOf(sorted[0])
  const step = (centerOf(sorted[sorted.length - 1]) - start) / (sorted.length - 1)
  let changed = 0
  sorted.forEach((shape, index) => {
    const nextPos = start + step * index - shape[sizeKey] / 2
    if (Math.abs(nextPos - shape[posKey]) < 1e-9) return
    Object.assign(shape, geometryPatch(shape, { [posKey]: nextPos }))
    changed += 1
  })
  return changed
}

async function toolAlignShapes(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const mode = String(args.mode || 'align')
  if (mode !== 'align' && mode !== 'distribute') throw new Error('mode must be "align" or "distribute"')
  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const working = cloneProject(project)
  const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
  const shapes = keyframe.shapes
  if (!shapes.length) throw new Error(`Layer "${layer.name}" has no shapes at frame ${frame}`)

  let ids: string[]
  if (Array.isArray(args.shapeIds) && args.shapeIds.length) {
    ids = args.shapeIds.map((id: unknown) => String(id))
  } else if (mode === 'align') {
    const selected = state.selection.shapeId && shapes.some((shape) => shape.id === state.selection.shapeId)
      ? state.selection.shapeId
      : null
    if (!selected) throw new Error('No shape selected on this layer/frame. Pass shapeIds or select a shape first.')
    ids = [selected]
  } else {
    ids = shapes.map((shape) => shape.id)
  }
  const uniqueIds = [...new Set(ids)]
  const targets = uniqueIds.map((id) => {
    const shape = shapes.find((entry) => entry.id === id)
    if (!shape) throw new Error(`Shape ${id} is not on layer "${layer.name}" at frame ${frame}`)
    return shape
  })

  let changed = 0
  let updatedIds: string[] = []
  let usedBounds: { x: number; y: number; width: number; height: number } = { x: 0, y: 0, width: project.width, height: project.height }

  if (mode === 'align') {
    const direction = String(args.direction || '')
    const alignDirs = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const
    if (!(alignDirs as readonly string[]).includes(direction)) {
      throw new Error(`direction for align must be one of: ${alignDirs.join(', ')}`)
    }
    const relativeTo = args.relativeTo !== undefined ? String(args.relativeTo) : (targets.length > 1 ? 'selection' : 'stage')
    if (relativeTo !== 'stage' && relativeTo !== 'selection') throw new Error('relativeTo must be "stage" or "selection"')
    if (relativeTo === 'selection') {
      const minX = Math.min(...targets.map((shape) => shape.x))
      const minY = Math.min(...targets.map((shape) => shape.y))
      const maxX = Math.max(...targets.map((shape) => shape.x + shape.width))
      const maxY = Math.max(...targets.map((shape) => shape.y + shape.height))
      usedBounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    } else {
      usedBounds = { x: 0, y: 0, width: project.width, height: project.height }
    }
    const b = usedBounds
    for (const shape of targets) {
      const next: Partial<Shape> =
        direction === 'left' ? { x: b.x }
          : direction === 'center' ? { x: b.x + (b.width - shape.width) / 2 }
            : direction === 'right' ? { x: b.x + b.width - shape.width }
              : direction === 'top' ? { y: b.y }
                : direction === 'middle' ? { y: b.y + (b.height - shape.height) / 2 }
                  : { y: b.y + b.height - shape.height }
      Object.assign(shape, geometryPatch(shape, next))
      changed += 1
      updatedIds.push(shape.id)
    }
  } else {
    const rawDirection = String(args.direction || 'horizontal')
    if (rawDirection !== 'horizontal' && rawDirection !== 'vertical' && rawDirection !== 'both') {
      throw new Error('direction for distribute must be "horizontal", "vertical" or "both"')
    }
    const rawTargets = args.shapeIds ? targets : shapes
    if (rawTargets.length < 3) throw new Error('Distribute needs at least 3 shapes on the layer keyframe')
    if (rawDirection === 'horizontal' || rawDirection === 'both') changed += distributeAxis(rawTargets, 'x')
    if (rawDirection === 'vertical' || rawDirection === 'both') changed += distributeAxis(rawTargets, 'y')
    updatedIds = rawTargets.map((shape) => shape.id)
  }

  const selection: Selection = state.selection.layerId === layer.id
    ? selectionAfterEdit(state.selection, layer.id, keyframe)
    : state.selection
  const next = await commitProject(api, working, {
    selection,
    currentFrame: state.currentFrame,
    status: mode === 'align' ? `Aligned ${targets.length} shape(s)` : `Distributed ${updatedIds.length} shape(s)`,
  })
  return {
    aligned: mode === 'align',
    mode,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    direction: args.direction ?? (mode === 'align' ? 'left' : 'horizontal'),
    relativeTo: mode === 'align' ? (args.relativeTo ?? (targets.length > 1 ? 'selection' : 'stage')) : undefined,
    bounds: usedBounds,
    shapeIds: updatedIds,
    shapesMoved: changed,
    selection: next.selection,
  }
}

/* ------------------------------------------------------------------ *
 * Brush drawing library
 * ------------------------------------------------------------------ */

function toolBrushLibrary(_api: McpApi, args: McpArgs) {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  const category = typeof args.category === 'string' ? args.category.trim() : ''
  const limit = clampInt(finiteNumber(args.limit) ?? 40, 1, 200)
  const categoryCounts: Record<string, number> = {}
  for (const brush of BRUSHES) {
    const name = brushCategory(brush)
    categoryCounts[name] = (categoryCounts[name] ?? 0) + 1
  }
  const categories = [...new Set([...BRUSH_CATEGORIES, ...Object.keys(categoryCounts)])].map((name) => ({
    name, count: categoryCounts[name] ?? 0,
  }))
  if (category) {
    const valid = categories.some((entry) => entry.name.toLowerCase() === category.toLowerCase())
    if (!valid) throw new Error(`Unknown brush category "${category}". Categories: ${categories.map((c) => c.name).join(', ')}`)
  }
  const matches = BRUSHES.filter((brush) => {
    if (category && brushCategory(brush).toLowerCase() !== category.toLowerCase()) return false
    return matchesBrushQuery(brush, query)
  })
  return {
    total: BRUSHES.length,
    matched: matches.length,
    returned: Math.min(matches.length, limit),
    query: query || undefined,
    category: category || undefined,
    categories,
    brushes: matches.slice(0, limit).map((brush) => ({
      id: brush.id,
      name: brush.name,
      family: brush.family,
      category: brushCategory(brush),
      description: brush.description,
      defaultSize: brush.params.size,
      cleanStroke: brush.params.cleanStroke ?? null,
      stamp: brush.params.stamp ?? null,
      texture: brush.params.texture ?? null,
      wetness: brush.params.wetness ?? 0,
    })),
  }
}

function applyStrokePressure(points: Point[], mode: string, seed: string): Point[] {
  if (!points.length) return points
  const n = points.length
  return points.map((point, i) => {
    const t = n <= 1 ? 0.5 : i / (n - 1)
    const next: Point = { x: point.x, y: point.y }
    if (mode === 'none') return next
    if (mode === 'as-provided') {
      if (point.pressure != null) next.pressure = clamp(point.pressure, 0, 1)
      return next
    }
    if (mode === 'pen') {
      const wobble = waveNoise(`${seed}:pressure`, t, 1.7)
      const base = point.pressure != null ? point.pressure : 0.72
      next.pressure = clamp(base + wobble * 0.22 + Math.sin(Math.PI * t) * 0.08, 0.2, 1)
      return next
    }
    // taper: light ends, full body
    const edge = Math.min(1, 2 * Math.min(t, 1 - t) * 1.9)
    const factor = 0.28 + 0.72 * Math.pow(edge, 0.55)
    next.pressure = clamp((point.pressure ?? 1) * factor, 0.05, 1)
    return next
  })
}

function jitterStroke(points: Point[], amplitude: number, seed: string): Point[] {
  if (amplitude <= 0 || points.length < 2) return points
  const n = points.length
  const result = points.map((point, i) => {
    const t = n <= 1 ? 0 : i / (n - 1)
    const prev = points[Math.max(0, i - 1)]
    const next = points[Math.min(n - 1, i + 1)]
    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const len = Math.hypot(tx, ty) || 1
    const nx = -ty / len
    const ny = tx / len
    const normalOffset = amplitude * (0.68 * waveNoise(`${seed}:w1`, t, 3.2) + 0.32 * waveNoise(`${seed}:w2`, t, 8.5))
    const tangentOffset = amplitude * 0.22 * waveNoise(`${seed}:t1`, t, 4.1)
    return {
      x: point.x + nx * normalOffset + (tx / len) * tangentOffset,
      y: point.y + ny * normalOffset + (ty / len) * tangentOffset,
      ...(point.pressure == null ? {} : { pressure: point.pressure }),
    }
  })
  // Slight hand-drawn overshoot past both ends along the stroke direction.
  const first = result[0]
  const firstNext = points[1]
  const firstLen = Math.hypot(firstNext.x - points[0].x, firstNext.y - points[0].y) || 1
  const back = Math.min(amplitude * 0.9, firstLen * 0.3)
  first.x -= ((firstNext.x - points[0].x) / firstLen) * back
  first.y -= ((firstNext.y - points[0].y) / firstLen) * back
  const last = result[n - 1]
  const lastPrev = points[n - 2]
  const lastLen = Math.hypot(points[n - 1].x - lastPrev.x, points[n - 1].y - lastPrev.y) || 1
  const forward = Math.min(amplitude * 1.25, lastLen * 0.3)
  last.x += ((points[n - 1].x - lastPrev.x) / lastLen) * forward
  last.y += ((points[n - 1].y - lastPrev.y) / lastLen) * forward
  return result
}

async function toolDrawStroke(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  if (!Array.isArray(args.points)) throw new Error('points must be an array of {x, y} stage points')
  const rawPoints = normalizePoints(args.points, 'points')
  if (rawPoints.length < 2) throw new Error('A stroke needs at least 2 points')
  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const settings = state.toolSettings
  const brushId = args.brushId === undefined || args.brushId === null || args.brushId === ''
    ? validateBrushId(settings.brushId || 'basic-pen', 'toolSettings.brushId')
    : validateBrushId(args.brushId, 'brushId')
  const brushPreset = getBrush(brushId)
  const size = args.size === undefined ? (settings.brushSize || brushPreset.params.size) : requireNumber(args.size, 'size')
  if (!(size > 0)) throw new Error('size must be greater than 0')
  const opacity = args.opacity === undefined ? (settings.brushOpacity ?? 1) : requireNumber(args.opacity, 'opacity')
  const flowScale = args.flowScale === undefined ? (settings.flowScale ?? 1) : requireNumber(args.flowScale, 'flowScale')
  const spacingScale = args.spacingScale === undefined ? (settings.spacingScale ?? 1) : requireNumber(args.spacingScale, 'spacingScale')
  const scatterScale = args.scatterScale === undefined ? (settings.scatterScale ?? 1) : requireNumber(args.scatterScale, 'scatterScale')
  const smoothing = args.smoothing === undefined ? 0.25 : requireNumber(args.smoothing, 'smoothing')
  const jitter = args.jitter === undefined ? 0 : requireNumber(args.jitter, 'jitter')
  if (jitter < 0) throw new Error('jitter cannot be negative')
  const pressureMode = args.pressure === undefined ? 'as-provided' : String(args.pressure)
  if (!['as-provided', 'pen', 'taper', 'none'].includes(pressureMode)) {
    throw new Error('pressure must be one of: as-provided, pen, taper, none')
  }
  const color = typeof args.color === 'string' && args.color.trim() ? args.color : state.strokeColor
  const fill = typeof args.fill === 'string' && args.fill.trim() ? args.fill : 'none'
  const closed = args.closed === true
  const first = rawPoints[0]
  const last = rawPoints[rawPoints.length - 1]
  const seed = args.seed !== undefined && args.seed !== null && String(args.seed)
    ? String(args.seed)
    : `stroke-${brushId}-${rawPoints.length}-${Math.round(first.x)}-${Math.round(first.y)}-${Math.round(last.x)}-${Math.round(last.y)}`

  let points = clamp(smoothing, 0, 1) > 0 ? smoothPoints(rawPoints, clamp(smoothing, 0, 1)) : rawPoints
  points = jitterStroke(points, jitter, seed)
  points = applyStrokePressure(points, pressureMode, seed)
  if (closed && points.length > 2) {
    // Close the loop without duplicating the first point.
    const a = points[0]
    const b = points[points.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) points = points.slice(0, -1)
  }

  const shape: Shape = createShape({
    id: uid('shape'),
    name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `${brushPreset.name} Stroke`,
    type: 'path',
    x: 0, y: 0, width: project.width, height: project.height,
    fill, stroke: color, strokeWidth: size, opacity: clamp(opacity, 0, 1),
    brush: {
      id: brushId, size, opacity: clamp(opacity, 0, 1),
      flowScale: clamp(flowScale, 0, 4), spacingScale: clamp(spacingScale, 0.2, 4), scatterScale: clamp(scatterScale, 0, 4),
      seed,
    },
    points,
    closed,
  })
  const working = cloneProject(project)
  const { keyframe } = ensureKeyframeAt(working, layer.id, frame)
  keyframe.shapes.push(shape)
  const select = args.select !== false
  const selection: Selection = select
    ? { layerId: layer.id, shapeId: shape.id, boneId: null }
    : selectionAfterEdit(state.selection, layer.id, keyframe)
  const next = await commitProject(api, working, {
    selection,
    currentFrame: frame,
    status: `Drew ${shape.name}`,
  })
  return {
    drawn: true,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    brush: { id: brushId, name: brushPreset.name, family: brushPreset.family, category: brushCategory(brushPreset), defaultSize: brushPreset.params.size },
    pointCount: points.length,
    bounds: pointsBounds(points),
    pressure: pressureMode,
    jitter,
    seed,
    smoothing: clamp(smoothing, 0, 1),
    selection: next.selection,
  }
}

/* ------------------------------------------------------------------ *
 * Eraser, eyedropper, break apart
 * ------------------------------------------------------------------ */

async function toolErase(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const x = requireNumber(args.x, 'x')
  const y = requireNumber(args.y, 'y')
  const point: Point = { x, y }
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const radius = args.radius === undefined ? (state.toolSettings.eraserSize || 20) / 2 : requireNumber(args.radius, 'radius')
  if (!(radius > 0)) throw new Error('radius must be greater than 0')
  const onlyLayer = typeof args.layerId === 'string' && args.layerId.trim() ? args.layerId.trim() : undefined
  const onlyShape = typeof args.shapeId === 'string' && args.shapeId.trim() ? args.shapeId.trim() : undefined
  if (onlyLayer && !project.layers.some((layer) => layer.id === onlyLayer)) throw new Error(`Layer not found: ${onlyLayer}`)

  const working = cloneProject(project)
  const erased: { layerId: string; shapeId: string; shapeName: string; action: 'trimmed' | 'deleted'; removedPoints?: number }[] = []

  for (const layer of [...working.layers].reverse()) {
    if (onlyLayer && layer.id !== onlyLayer) continue
    if (!layer.visible || layer.locked) continue
    const kf = getActiveKeyframe(layer, frame)
    if (!kf) continue
    const nextShapes: Shape[] = []
    for (const shape of [...kf.shapes].reverse()) {
      if (!shape.visible) { nextShapes.unshift(shape); continue }
      if (onlyShape && shape.id !== onlyShape) { nextShapes.unshift(shape); continue }
      if (shape.type === 'path' && shape.points?.length) {
        const remaining = shape.points.filter((pt) => Math.hypot(pt.x - point.x, pt.y - point.y) > radius)
        if (remaining.length === shape.points.length) { nextShapes.unshift(shape); continue }
        const removed = shape.points.length - remaining.length
        if (remaining.length < 2) {
          erased.push({ layerId: layer.id, shapeId: shape.id, shapeName: shape.name, action: 'deleted', removedPoints: removed })
          continue
        }
        const xs = remaining.map((pt) => pt.x)
        const ys = remaining.map((pt) => pt.y)
        nextShapes.unshift({
          ...shape,
          points: remaining,
          x: Math.min(...xs), y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
        })
        erased.push({ layerId: layer.id, shapeId: shape.id, shapeName: shape.name, action: 'trimmed', removedPoints: removed })
      } else if (pointInShape(shape, point)) {
        erased.push({ layerId: layer.id, shapeId: shape.id, shapeName: shape.name, action: 'deleted' })
      } else {
        nextShapes.unshift(shape)
      }
    }
    kf.shapes = nextShapes.reverse()
  }

  if (!erased.length) {
    return {
      erased: false,
      x, y, radius, frame,
      count: 0, shapes: [],
      message: 'Nothing was hit by the eraser at this point',
    }
  }
  const erasedIds = new Set(erased.filter((entry) => entry.action === 'deleted').map((entry) => entry.layerId + ':' + entry.shapeId))
  const selection: Selection = state.selection.shapeId && state.selection.layerId
    && erasedIds.has(state.selection.layerId + ':' + state.selection.shapeId)
    ? { ...state.selection, shapeId: null }
    : { ...state.selection }
  const next = await commitProject(api, working, {
    selection,
    currentFrame: state.currentFrame,
    status: `Erased ${erased.length} shape(s)`,
  })
  return {
    erased: true,
    x, y, radius, frame,
    count: erased.length,
    shapes: erased,
    selection: next.selection,
  }
}

async function toolPickColor(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const x = requireNumber(args.x, 'x')
  const y = requireNumber(args.y, 'y')
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  if (x < 0 || y < 0 || x >= project.width || y >= project.height) {
    throw new Error(`Point (${x}, ${y}) is outside the ${project.width}x${project.height} stage`)
  }
  const canvas = renderProjectFrame(project, frame)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create a 2D canvas context')
  const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(x)))
  const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(y)))
  const data = ctx.getImageData(px, py, 1, 1).data
  const r = data[0], g = data[1], b = data[2], a = data[3]
  const hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`
  const apply = args.apply !== false
  let fillColor = state.fillColor
  let statusMessage = state.statusMessage
  if (apply) {
    const next = await applyAction(api, { type: 'SET_FILL', color: hex })
    fillColor = next.fillColor
    statusMessage = next.statusMessage
  }
  return {
    x, y, frame, pixelX: px, pixelY: py,
    r, g, b, a,
    hex,
    rgba: `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`,
    applied: apply,
    fillColor,
    statusMessage,
  }
}

async function toolBreakApart(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const { project: working, layer, keyframe, shape } = beginShapeEdit(project, loc.layerId, loc.shape.id, frame)
  const { x, y, width, height } = shape
  const points = shape.type === 'line' || shape.type === 'path'
    ? (shape.points ?? [{ x, y }, { x: x + width, y: y + height }]).map((pt) => ({ ...pt }))
    : [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }]
  const patch: Partial<Shape> = { type: 'path', points, closed: shape.type !== 'line', brush: undefined, text: undefined }
  Object.assign(shape, patch)
  const next = await commitProject(api, working, {
    selection: { layerId: layer.id, shapeId: shape.id, boneId: null },
    currentFrame: state.currentFrame,
    status: `Broke apart ${shape.name} into a path`,
  })
  return {
    brokenApart: true,
    layerId: layer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    selection: next.selection,
  }
}

/* ------------------------------------------------------------------ *
 * Motion paths
 * ------------------------------------------------------------------ */

async function toolMotionPath(api: McpApi, args: McpArgs) {
  const op = String(args.op || '')
  if (!['set', 'update', 'remove'].includes(op)) throw new Error('op must be "set", "update" or "remove"')
  let state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const loc = resolveShapeLocation(project, state.selection, frame, args.shapeId, args.layerId)
  const layer = loc.layer
  if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
  const activeKf = getActiveKeyframe(layer, frame)
  if (!activeKf) throw new Error(`No keyframe covers frame ${frame} on layer "${layer.name}"`)
  const selectionBase: Selection = { layerId: layer.id, shapeId: loc.shape.id, boneId: null }

  if (op === 'remove') {
    if (!activeKf.motionPaths?.[loc.shape.id]) {
      throw new Error(`Shape ${loc.shape.id} has no motion path on the keyframe at frame ${frame}`)
    }
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    state = await applyAction(api, { type: 'REMOVE_MOTION_PATH', layerId: layer.id, shapeId: loc.shape.id })
    const afterLayer = state.project.layers.find((entry) => entry.id === layer.id)!
    const afterKf = getActiveKeyframe(afterLayer, frame)
    return {
      removed: true,
      layerId: layer.id,
      shapeId: loc.shape.id,
      frame,
      currentFrame: state.currentFrame,
      tween: afterKf?.tween ?? 'none',
      remainingPaths: Object.keys(afterKf?.motionPaths ?? {}),
      statusMessage: state.statusMessage,
      selection: state.selection,
    }
  }

  if (!Array.isArray(args.points)) throw new Error('points must be an array of 2+ stage points')
  const points = normalizePoints(args.points, 'points')
  if (points.length < 2) throw new Error('A motion path needs at least 2 points')
  let times: number[] | undefined
  if (args.times !== undefined && args.times !== null) {
    if (!Array.isArray(args.times)) throw new Error('times must be an array aligned with points')
    if (args.times.length !== points.length) throw new Error('times must have the same length as points')
    times = (args.times as unknown[]).map((value, index) => clamp(requireNumber(value, `times[${index}]`), 0, 1))
  }

  if (op === 'update') {
    if (!activeKf.motionPaths?.[loc.shape.id]) {
      throw new Error(`Shape ${loc.shape.id} has no existing motion path at frame ${frame}. Use op "set" first.`)
    }
    await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
    await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
    state = await applyAction(api, { type: 'UPDATE_MOTION_PATH', layerId: layer.id, shapeId: loc.shape.id, points, times })
    const afterLayer = state.project.layers.find((entry) => entry.id === layer.id)!
    const afterKf = getActiveKeyframe(afterLayer, frame)
    return {
      updated: true,
      layerId: layer.id,
      shapeId: loc.shape.id,
      frame,
      currentFrame: state.currentFrame,
      motionPath: afterKf?.motionPaths?.[loc.shape.id] ?? null,
      motionPathTimes: afterKf?.motionPathTimes?.[loc.shape.id] ?? null,
      tween: afterKf?.tween ?? 'none',
      statusMessage: state.statusMessage,
      selection: state.selection,
    }
  }

  // set — the reducer reads state.currentFrame and state.toolSettings, so move
  // the playhead/selection first and wait for React to commit.
  if (args.orient !== undefined && typeof args.orient !== 'boolean') throw new Error('orient must be a boolean')
  await applyAction(api, { type: 'SET_SELECTION', selection: selectionBase })
  await applyAction(api, { type: 'SET_CURRENT_FRAME', frame })
  if (args.orient !== undefined) {
    await applyAction(api, { type: 'SET_TOOL_SETTING', key: 'motionPathOrient', value: args.orient })
  }
  state = await applyAction(api, { type: 'SET_MOTION_PATH', layerId: layer.id, shapeId: loc.shape.id, points, times })
  const afterLayer = state.project.layers.find((entry) => entry.id === layer.id)!
  const afterKf = getActiveKeyframe(afterLayer, frame)
  if (!afterKf?.motionPaths?.[loc.shape.id]) throw new Error('Motion path was not created (the shape or layer may have changed)')
  const path = afterKf.motionPaths[loc.shape.id]
  return {
    motionPathSet: true,
    layerId: layer.id,
    shapeId: loc.shape.id,
    frame,
    currentFrame: state.currentFrame,
    keyframeStart: afterKf.start,
    spanEndFrame: afterKf.start + afterKf.duration - 1,
    tween: afterKf.tween,
    motionPath: path,
    motionPathTimes: afterKf.motionPathTimes?.[loc.shape.id] ?? null,
    motionPathOrient: afterKf.motionPathOrient?.[loc.shape.id] ?? false,
    totalFrames: state.project.totalFrames,
    statusMessage: state.statusMessage,
    selection: state.selection,
  }
}

/* ------------------------------------------------------------------ *
 * Bones / rigging
 * ------------------------------------------------------------------ */

const BONE_NUMBER_KEYS = ['x1', 'y1', 'x2', 'y2', 'rotationMin', 'rotationMax', 'translateXMin', 'translateXMax', 'translateYMin', 'translateYMax', 'ease'] as const
const BONE_BOOLEAN_KEYS = ['connected', 'locked', 'rotationEnabled', 'translateXEnabled', 'translateYEnabled'] as const

function sanitizeBonePatch(raw: unknown, label = 'bone'): Partial<Bone> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) badValue(label, 'must be an object')
  const data = raw as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(data)) {
    if (key === 'id') throw new Error(`${label}.id cannot be changed`)
    if (key === 'name') {
      if (typeof value !== 'string' || !value.trim()) badValue(`${label}.name`, 'must be a non-empty string')
      patch.name = value.trim()
    } else if (key === 'parentId' || key === 'boneId') {
      if (value !== null && typeof value !== 'string') badValue(`${label}.${key}`, 'must be a string or null')
      patch[key] = value
    } else if ((BONE_NUMBER_KEYS as readonly string[]).includes(key)) {
      if (value === null || value === undefined) continue
      const n = requireNumber(value, `${label}.${key}`)
      patch[key] = key === 'ease' ? clamp(n, -1, 1) : n
    } else if ((BONE_BOOLEAN_KEYS as readonly string[]).includes(key)) {
      if (typeof value !== 'boolean') badValue(`${label}.${key}`, 'must be a boolean')
      patch[key] = value
    } else {
      throw new Error(`Unknown bone field "${key}" in ${label}`)
    }
  }
  return patch as Partial<Bone>
}

function prepareBones(raw: unknown, label = 'bones'): Bone[] {
  if (!Array.isArray(raw)) badValue(label, 'must be an array of bone objects')
  return raw.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) badValue(`${label}[${index}]`, 'must be an object')
    const data = entry as Record<string, any>
    const x1 = requireNumber(data.x1, `${label}[${index}].x1`)
    const y1 = requireNumber(data.y1, `${label}[${index}].y1`)
    const x2 = requireNumber(data.x2, `${label}[${index}].x2`)
    const y2 = requireNumber(data.y2, `${label}[${index}].y2`)
    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : `Bone ${index + 1}`
    const cleaned: Record<string, unknown> = { ...data, name, x1, y1, x2, y2 }
    delete cleaned.id
    const patch = sanitizeBonePatch(cleaned, `${label}[${index}]`)
    return {
      ...patch,
      id: typeof data.id === 'string' && data.id ? data.id : uid('bone'),
      name,
      parentId: data.parentId ?? null,
      x1, y1, x2, y2,
    } as Bone
  })
}

function boneSummary(bone: Bone): Record<string, any> {
  return deepClone(bone)
}

async function toolBone(api: McpApi, args: McpArgs) {
  const op = String(args.op || '')
  const ops = ['add', 'update', 'pose', 'set_bones', 'delete', 'bind', 'attach', 'add_pose'] as const
  if (!(ops as readonly string[]).includes(op)) badValue('op', `must be one of: ${ops.join(', ')}`)
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)

  if (op === 'add') {
    const layer = resolveLayer(project, state.selection, args.layerId)
    if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
    const raw: Record<string, unknown> = {
      x1: args.x1, y1: args.y1, x2: args.x2, y2: args.y2,
      parentId: args.parentId ?? null,
    }
    if (args.name !== undefined) raw.name = args.name
    if (args.connected !== undefined) raw.connected = args.connected
    if (args.locked !== undefined) raw.locked = args.locked
    if (args.patch !== undefined) Object.assign(raw, sanitizeBonePatch(args.patch, 'patch'))
    const parsed = prepareBones([raw], 'bone')[0]
    const working = cloneProject(project)
    const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
    const bones = cloneBones(keyframe.bones)
    if (parsed.parentId && !bones.some((bone) => bone.id === parsed.parentId)) {
      // The parent may live on an earlier keyframe copied into this one.
      throw new Error(`Parent bone not found on the keyframe at frame ${frame}: ${parsed.parentId}`)
    }
    bones.push(parsed)
    keyframe.bones = bones
    const next = await commitProject(api, working, {
      selection: { layerId: layer.id, shapeId: null, boneId: parsed.id },
      currentFrame: frame,
      status: `Added bone ${parsed.name}`,
    })
    return {
      added: true,
      layerId: targetLayer.id,
      frame,
      keyframeStart: keyframe.start,
      bone: boneSummary(parsed),
      bones: keyframe.bones.map(boneSummary),
      selection: next.selection,
    }
  }

  if (op === 'update') {
    if (args.boneId === undefined && args.patch?.id === undefined) throw new Error('boneId is required for update')
    const boneId = String(args.boneId ?? args.patch.id)
    const explicit: Record<string, unknown> = {}
    if (args.patch !== undefined) Object.assign(explicit, args.patch)
    for (const key of ['name', 'x1', 'y1', 'x2', 'y2', 'parentId', 'connected', 'locked'] as const) {
      if (args[key] !== undefined) explicit[key] = args[key]
    }
    const patch = sanitizeBonePatch(explicit, 'bone')
    if (!Object.keys(patch).length) throw new Error('Pass at least one field to update (or patch)')
    const working = cloneProject(project)
    let updatedFrames = 0
    const seen = new Set<string>()
    working.layers = working.layers.map((layer) => ({
      ...layer,
      frames: layer.frames.map((kf) => {
        if (!kf) return kf
        let changed = false
        const bones = (kf.bones ?? []).map((bone) => {
          if (bone.id !== boneId) return bone
          changed = true
          seen.add(layer.id)
          return { ...bone, ...patch }
        })
        if (!changed) return kf
        updatedFrames += 1
        return { ...kf, bones }
      }),
    }))
    if (!updatedFrames) throw new Error(`Bone not found: ${boneId}`)
    // If the bone was renamed/bound, keep a valid selection.
    const next = await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: `Updated bone ${patch.name ?? boneId}`,
    })
    const atFrame = updatedFrames ? seen.size : 0
    return {
      updated: true,
      boneId,
      patch,
      updatedFrames,
      layers: [...seen],
      activeFramesChecked: atFrame,
      selection: next.selection,
    }
  }

  if (op === 'pose' || op === 'set_bones') {
    if (!Array.isArray(args.bones)) throw new Error('bones must be an array of full bone objects for pose/set_bones')
    const layer = resolveLayer(project, state.selection, args.layerId)
    if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
    const bones = prepareBones(args.bones, 'bones')
    const shapePatches = Array.isArray(args.shapePatches)
      ? (args.shapePatches as unknown[]).map((entry, index) => {
          if (!entry || typeof entry !== 'object') throw new Error(`shapePatches[${index}] must be an object`)
          const data = entry as Record<string, any>
          return { id: String(data.id ?? ''), patch: sanitizeShapeFields(data.patch ?? {}, { label: `shapePatches[${index}].patch` }) }
        })
      : []
    const working = cloneProject(project)
    const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
    keyframe.bones = bones
    for (const entry of shapePatches) {
      const shape = keyframe.shapes.find((item) => item.id === entry.id)
      if (shape) Object.assign(shape, entry.patch)
    }
    const selection = selectionAfterEdit(state.selection, layer.id, keyframe, {
      shapeId: state.selection.layerId === layer.id ? state.selection.shapeId : null,
      boneId: state.selection.layerId === layer.id ? state.selection.boneId : null,
    })
    const next = await commitProject(api, working, {
      selection,
      currentFrame: frame,
      status: `${op === 'pose' ? 'Posed' : 'Set'} ${bones.length} bone(s)`,
    })
    return {
      posed: true,
      op,
      layerId: targetLayer.id,
      frame,
      keyframeStart: keyframe.start,
      bones: keyframe.bones.map(boneSummary),
      shapeCount: keyframe.shapes.length,
      selection: next.selection,
    }
  }

  if (op === 'delete') {
    if (typeof args.boneId !== 'string' || !args.boneId.trim()) throw new Error('boneId is required for delete')
    const boneId = args.boneId.trim()
    let layer: Layer | undefined
    if (typeof args.layerId === 'string' && args.layerId.trim()) layer = resolveLayer(project, state.selection, args.layerId)
    else {
      const preferred = state.selection.layerId ? project.layers.find((entry) => entry.id === state.selection.layerId) : undefined
      const hasBone = (candidate: Layer) => candidate.frames.some((kf) => (kf?.bones ?? []).some((bone) => bone.id === boneId))
      layer = preferred && hasBone(preferred) ? preferred : project.layers.find(hasBone)
    }
    if (!layer) throw new Error(`Bone not found: ${boneId}`)
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer!.id)!
    let found = false
    target.frames = target.frames.map((kf) => {
      if (!kf) return kf
      const removed = (kf.bones ?? []).find((bone) => bone.id === boneId)
      if (!removed) {
        return {
          ...kf,
          shapes: kf.shapes.map((shape) => (shape.boneId === boneId ? { ...shape, boneId: null } : shape)),
        }
      }
      found = true
      return {
        ...kf,
        bones: (kf.bones ?? [])
          .filter((bone) => bone.id !== boneId)
          .map((bone) => (bone.parentId === boneId ? { ...bone, parentId: removed.parentId ?? null } : bone)),
        shapes: kf.shapes.map((shape) => (shape.boneId === boneId ? { ...shape, boneId: null } : shape)),
      }
    })
    if (!found) throw new Error(`Bone not found on layer "${layer.name}": ${boneId}`)
    const next = await commitProject(api, working, {
      selection: { layerId: target.id, shapeId: null, boneId: null },
      currentFrame: state.currentFrame,
      status: 'Deleted bone',
    })
    return {
      deleted: true,
      layerId: target.id,
      boneId,
      selection: next.selection,
    }
  }

  if (op === 'bind') {
    const layer = resolveLayer(project, state.selection, args.layerId)
    const activeKf = getActiveKeyframe(layer, frame)
    const bones = activeKf?.bones ?? []
    if (!layer.visible || !activeKf || !bones.length) {
      throw new Error(`No bones on layer "${layer.name}" at frame ${frame} to bind shapes to`)
    }
    const maxArea = project.width * project.height * 0.35
    const bindings: { shapeId: string; shapeName: string; boneId: string; boneName: string; distance: number }[] = []
    const map = new Map<string, string>()
    for (const shape of activeKf.shapes) {
      if (shape.width * shape.height > maxArea) continue
      const center = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 }
      let best: { bone: Bone; d: number } | null = null
      for (const bone of bones) {
        const d = distanceToSegment(center, { x: bone.x1, y: bone.y1 }, { x: bone.x2, y: bone.y2 })
        if (!best || d < best.d) best = { bone, d }
      }
      if (best && best.d < Math.max(project.width, project.height) * 0.3) {
        map.set(shape.id, best.bone.id)
        bindings.push({ shapeId: shape.id, shapeName: shape.name, boneId: best.bone.id, boneName: best.bone.name, distance: best.d })
      }
    }
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer.id)!
    target.frames = target.frames.map((kf) => kf ? {
      ...kf,
      shapes: kf.shapes.map((shape) => (map.has(shape.id) ? { ...shape, boneId: map.get(shape.id) } : shape)),
    } : kf)
    const next = await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: `Bound ${bindings.length} shape(s) to bones`,
    })
    return {
      bound: bindings.length,
      layerId: layer.id,
      frame,
      bindings,
      candidateShapes: activeKf.shapes.length,
      bonesAvailable: bones.length,
      selection: next.selection,
    }
  }

  if (op === 'attach') {
    const layer = resolveLayer(project, state.selection, args.layerId)
    const shapeId = args.shapeId ?? state.selection.shapeId
    if (typeof shapeId !== 'string' || !shapeId.trim()) throw new Error('shapeId is required for attach (or select a shape first)')
    const boneValue = args.bone !== undefined ? args.bone : args.boneId
    if (boneValue === undefined) throw new Error('bone is required for attach ("boneId" or null to detach)')
    if (boneValue !== null && typeof boneValue !== 'string') throw new Error('bone must be a bone id string or null')
    const boneId = boneValue === null ? null : boneValue
    if (boneId) {
      const kfAt = getActiveKeyframe(layer, frame)
      const exists = project.layers.some((entry) => entry.frames.some((kf) => (kf?.bones ?? []).some((bone) => bone.id === boneId)))
      if (!exists) throw new Error(`Bone not found: ${boneId}`)
      if (!kfAt) throw new Error(`No keyframe at frame ${frame}`)
    }
    const working = cloneProject(project)
    const target = working.layers.find((entry) => entry.id === layer.id)!
    let updatedFrames = 0
    target.frames = target.frames.map((kf) => {
      if (!kf) return kf
      let changed = false
      const shapes = kf.shapes.map((shape) => {
        if (shape.id !== shapeId) return shape
        changed = true
        return { ...shape, boneId }
      })
      if (!changed) return kf
      updatedFrames += 1
      return { ...kf, shapes }
    })
    if (!updatedFrames) throw new Error(`Shape ${shapeId} was not found on layer "${layer.name}"`)
    const next = await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: boneId ? 'Attached shape to bone' : 'Detached shape from bone',
    })
    return {
      attached: true,
      layerId: layer.id,
      shapeId,
      boneId,
      updatedFrames,
      selection: next.selection,
    }
  }

  // add_pose (F6)
  return performAddPose(api, args)
}

/* ------------------------------------------------------------------ *
 * Library / symbols
 * ------------------------------------------------------------------ */

async function toolLibrary(api: McpApi, args: McpArgs) {
  const op = String(args.op || 'list')
  const ops = ['list', 'add', 'folder', 'delete', 'place'] as const
  if (!(ops as readonly string[]).includes(op)) badValue('op', `must be one of: ${ops.join(', ')}`)
  const state = api.getState()
  const project = state.project
  const library = project.library ?? []

  if (op === 'list') {
    const items = library.map((item) => ({
      id: item.id, name: item.name, type: item.type, folder: !!item.folder,
      shapeCount: item.shapes.length,
      shapes: item.shapes.map((shape) => ({ id: shape.id, name: shape.name, type: shape.type })),
    }))
    const result: Record<string, any> = { op, count: items.length, items }
    if (typeof args.itemId === 'string' && args.itemId.trim()) {
      const item = library.find((entry) => entry.id === args.itemId)
      if (!item) throw new Error(`Library item not found: ${args.itemId}`)
      result.item = deepClone(item)
    }
    return result
  }

  if (op === 'add' || op === 'folder') {
    let item: LibraryItem
    if (op === 'folder') {
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Folder ${library.length + 1}`
      item = { id: uid('folder'), name, type: 'Graphic', folder: true, shapes: [] }
    } else {
      const validTypes = ['Graphic', 'Button', 'Movie Clip', 'Sound'] as const
      const type = args.type === undefined ? 'Graphic' : String(args.type)
      if (!(validTypes as readonly string[]).includes(type)) {
        throw new Error(`type must be one of: ${validTypes.join(', ')}`)
      }
      let shapes: Shape[]
      let defaultName = 'Symbol'
      if (args.shapes !== undefined) {
        if (!Array.isArray(args.shapes) || !args.shapes.length) throw new Error('shapes must be a non-empty array of shape objects')
        shapes = prepareReplacementShapes(args.shapes)
        defaultName = shapes[0]?.name ?? 'Symbol'
      } else {
        const source = projectedShapeSource(project, state, args.shapeId, args.layerId)
        if (!source) throw new Error('Pass shapes, shapeId or select a shape to turn into a symbol')
        shapes = [deepClone(source)]
        defaultName = source.name
      }
      const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `${defaultName} Symbol`
      item = { id: uid('symbol'), name, type: type as LibraryItem['type'], shapes }
    }
    const working = cloneProject(project)
    working.library = [...(working.library ?? []), item]
    const next = await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: op === 'folder' ? `Created folder ${item.name}` : `Created symbol ${item.name}`,
    })
    return {
      created: true,
      op,
      item: { id: item.id, name: item.name, type: item.type, folder: !!item.folder, shapeCount: item.shapes.length, shapes: item.shapes.map((shape) => ({ id: shape.id, name: shape.name, type: shape.type })) },
      libraryCount: working.library.length,
      selection: next.selection,
    }
  }

  if (!args.itemId || typeof args.itemId !== 'string') throw new Error(`itemId is required for ${op}`)
  const item = library.find((entry) => entry.id === args.itemId)
  if (!item) throw new Error(`Library item not found: ${args.itemId}`)

  if (op === 'delete') {
    const working = cloneProject(project)
    working.library = (working.library ?? []).filter((entry) => entry.id !== item.id)
    const next = await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: 'Deleted symbol',
    })
    return {
      deleted: true,
      itemId: item.id,
      itemName: item.name,
      libraryCount: working.library.length,
      selection: next.selection,
    }
  }

  // place
  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  if (item.folder) throw new Error(`"${item.name}" is a folder, not a symbol`)
  if (!item.shapes.length) throw new Error(`"${item.name}" has no artwork to place`)
  const copies: Shape[] = item.shapes.map((source) => ({
    ...deepClone(source),
    id: uid('shape'),
    name: `${item.name} instance`,
    x: source.x + 40,
    y: source.y + 40,
    points: source.points?.map((pt) => ({
      x: pt.x + 40, y: pt.y + 40, ...(pt.pressure == null ? {} : { pressure: pt.pressure }),
    })),
  }))
  const working = cloneProject(project)
  const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
  keyframe.shapes.push(...copies)
  const next = await commitProject(api, working, {
    selection: { layerId: targetLayer.id, shapeId: copies[0]?.id ?? null, boneId: null },
    currentFrame: frame,
    status: `Placed ${item.name}`,
  })
  return {
    placed: true,
    layerId: targetLayer.id,
    frame,
    keyframeStart: keyframe.start,
    itemId: item.id,
    itemName: item.name,
    count: copies.length,
    shapeIds: copies.map((shape) => shape.id),
    shapes: copies.map(shapeSummary),
    selection: next.selection,
  }
}

/** Finds a source shape for a symbol (explicit shapeId or current selection). */
function projectedShapeSource(project: Project, state: ReturnType<McpApi['getState']>, shapeIdArg: unknown, layerIdArg: unknown): Shape | null {
  const loc = locateShapeForLibrary(project, state, shapeIdArg, layerIdArg)
  return loc ? deepClone(loc) : null
}

function locateShapeForLibrary(project: Project, state: ReturnType<McpApi['getState']>, shapeIdArg: unknown, layerIdArg: unknown): Shape | null {
  const shapeId = typeof shapeIdArg === 'string' && shapeIdArg.trim() ? shapeIdArg.trim() : state.selection.shapeId
  if (!shapeId) return null
  const layer = resolveLayer(project, state.selection, layerIdArg)
  const kf = getActiveKeyframe(layer, state.currentFrame)
  return kf?.shapes.find((shape) => shape.id === shapeId) ?? null
}

/* ------------------------------------------------------------------ *
 * Imported images, backgrounds, rotoscope and audio
 * ------------------------------------------------------------------ */

function baseNameOf(filePath: string): string {
  const cleaned = filePath.replace(/[?#].*$/, '').replace(/[\\/]+$/, '')
  const segment = cleaned.split(/[\\/]/).pop() ?? ''
  const dot = segment.lastIndexOf('.')
  return (dot > 0 ? segment.slice(0, dot) : segment) || 'Imported'
}

async function readSrcFromArgs(args: McpArgs, options: { allowDataUrl?: boolean; allowSrc?: boolean } = {}): Promise<{ src: string; name: string; readPath?: string } | null> {
  const allowDataUrl = options.allowDataUrl !== false
  const allowSrc = options.allowSrc !== false
  if (allowSrc && typeof args.src === 'string' && args.src.trim()) {
    return { src: args.src.trim(), name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Asset' }
  }
  if (allowDataUrl && typeof args.dataUrl === 'string' && args.dataUrl.trim()) {
    const src = args.dataUrl.trim()
    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Imported'
    return { src, name }
  }
  if (typeof args.path === 'string' && args.path.trim()) {
    const res = await requireElectron().mcpFsRead({ path: args.path.trim(), encoding: 'dataUrl' })
    const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : baseNameOf(res.path)
    return { src: res.data, name, readPath: res.path }
  }
  return null
}

async function toolImportImage(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  let src: string
  let baseName: string
  let sourcePath: string | undefined
  const toLibrary = args.toLibrary === true
  const asBackground = args.asBackground === true
  if (typeof args.path === 'string' && args.path.trim()) {
    const res = await requireElectron().mcpFsRead({ path: args.path.trim(), encoding: 'dataUrl' })
    src = res.data
    sourcePath = res.path
    baseName = baseNameOf(res.path)
  } else if (typeof args.dataUrl === 'string' && args.dataUrl.trim()) {
    src = args.dataUrl.trim()
    baseName = 'Imported'
  } else {
    throw new Error('Pass path (file on disk) or dataUrl for import_image')
  }
  if (!/^data:image\//i.test(src)) throw new Error('import_image needs an image (data:image/... data URL or image file)')
  let img: HTMLImageElement
  try { img = await preloadImage(src) } catch { throw new Error('Could not decode the image data') }
  const naturalWidth = img.naturalWidth || img.width || 1
  const naturalHeight = img.naturalHeight || img.height || 1
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : baseName
  const xArg = args.x === undefined ? undefined : requireNumber(args.x, 'x')
  const yArg = args.y === undefined ? undefined : requireNumber(args.y, 'y')
  const wArg = args.width === undefined ? undefined : requireNumber(args.width, 'width')
  const hArg = args.height === undefined ? undefined : requireNumber(args.height, 'height')
  if (wArg !== undefined && !(wArg > 0)) throw new Error('width must be greater than 0')
  if (hArg !== undefined && !(hArg > 0)) throw new Error('height must be greater than 0')

  if (asBackground) {
    const scale = Math.min(project.width / naturalWidth, project.height / naturalHeight, 1)
    const width = wArg ?? Math.max(20, naturalWidth * scale)
    const height = hArg ?? Math.max(20, naturalHeight * scale)
    const backgroundImage: BackgroundImageState = {
      src, name,
      opacity: 1,
      x: xArg ?? (project.width - width) / 2,
      y: yArg ?? (project.height - height) / 2,
      width, height, rotation: 0,
    }
    const working = cloneProject(project)
    working.backgroundImage = backgroundImage
    await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: `Added frame background ${name}`,
    })
    return {
      imported: true,
      mode: 'background',
      ...(sourcePath ? { sourcePath } : {}),
      naturalWidth, naturalHeight,
      backgroundImage: { ...backgroundImage, src: undefined, hasSrc: true, srcLength: src.length },
      srcLength: src.length,
    }
  }

  if (toLibrary) {
    const width = wArg ?? naturalWidth
    const height = hArg ?? naturalHeight
    const shape = createShape({
      id: uid('shape'), name, type: 'image', imageSrc: src,
      x: 0, y: 0, width, height,
      fill: 'none', stroke: 'none', strokeWidth: 0,
    })
    const item: LibraryItem = { id: uid('symbol'), name, type: 'Graphic', shapes: [shape] }
    const working = cloneProject(project)
    working.library = [...(working.library ?? []), item]
    await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: `Imported ${name} to the Library`,
    })
    return {
      imported: true,
      mode: 'library',
      ...(sourcePath ? { sourcePath } : {}),
      naturalWidth, naturalHeight,
      item: { id: item.id, name: item.name, type: item.type, shapeCount: 1 },
      shape: shapeSummary(shape),
    }
  }

  const layer = resolveLayer(project, state.selection, args.layerId)
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const scale = Math.min((project.width * 0.7) / naturalWidth, (project.height * 0.7) / naturalHeight, 1)
  const width = wArg ?? Math.max(1, naturalWidth * scale)
  const height = hArg ?? Math.max(1, naturalHeight * scale)
  const x = xArg ?? (project.width - width) / 2
  const y = yArg ?? (project.height - height) / 2
  const shape = createShape({
    id: uid('shape'), name, type: 'image', imageSrc: src,
    x, y, width, height,
    fill: 'none', stroke: 'none', strokeWidth: 0,
  })
  const working = cloneProject(project)
  const { layer: targetLayer, keyframe } = ensureKeyframeAt(working, layer.id, frame)
  keyframe.shapes.push(shape)
  const select = args.select !== false
  const selection: Selection = select
    ? { layerId: targetLayer.id, shapeId: shape.id, boneId: null }
    : selectionAfterEdit(state.selection, targetLayer.id, keyframe)
  const next = await commitProject(api, working, {
    selection,
    currentFrame: frame,
    status: `Imported ${name}`,
  })
  return {
    imported: true,
    mode: 'stage',
    ...(sourcePath ? { sourcePath } : {}),
    naturalWidth, naturalHeight,
    layerId: targetLayer.id,
    frame,
    keyframeStart: keyframe.start,
    shape: shapeSummary(shape),
    selection: next.selection,
  }
}

async function toolSetBackgroundImage(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const existing = project.backgroundImage ?? null
  if (args.clear === true) {
    const working = cloneProject(project)
    working.backgroundImage = null
    await commitProject(api, working, {
      selection: { ...state.selection },
      currentFrame: state.currentFrame,
      status: 'Removed frame background',
    })
    return { cleared: true, backgroundImage: null }
  }
  const incoming = await readSrcFromArgs(args, { allowDataUrl: true, allowSrc: true })
  if (!incoming && !existing) throw new Error('Pass path, dataUrl, src, or clear=true (there is no existing background to update)')
  const src = incoming?.src ?? existing!.src
  let naturalWidth = 1
  let naturalHeight = 1
  if (incoming) {
    try {
      const img = await preloadImage(src)
      naturalWidth = img.naturalWidth || img.width || 1
      naturalHeight = img.naturalHeight || img.height || 1
    } catch {
      if (!existing || existing.src !== src) throw new Error('Could not decode the background image')
      naturalWidth = existing.width || 1
      naturalHeight = existing.height || 1
    }
  }
  let background: BackgroundImageState
  if (existing) {
    background = { ...existing, src }
  } else {
    const scale = Math.min(project.width / naturalWidth, project.height / naturalHeight, 1)
    const width = naturalWidth * scale
    const height = naturalHeight * scale
    background = {
      src, name: incoming?.name ?? 'Background', opacity: 0.85,
      x: (project.width - width) / 2, y: (project.height - height) / 2,
      width, height, rotation: 0,
    }
  }
  if (args.name !== undefined) {
    if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('name must be a non-empty string')
    background.name = args.name.trim()
  } else if (incoming && !existing) {
    background.name = incoming.name
  }
  if (args.opacity !== undefined) background.opacity = clamp(requireNumber(args.opacity, 'opacity'), 0, 1)
  for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
    if (args[key] !== undefined) background[key] = requireNumber(args[key], key)
  }
  const working = cloneProject(project)
  working.backgroundImage = background
  await commitProject(api, working, {
    selection: { ...state.selection },
    currentFrame: state.currentFrame,
    status: existing ? 'Updated frame background' : 'Added frame background',
  })
  return {
    updated: true,
    created: !existing,
    backgroundImage: { ...background, src: undefined, hasSrc: true, srcLength: background.src.length },
  }
}

async function loadAudioDuration(src: string): Promise<number> {
  if (typeof Audio === 'undefined') return 0
  return new Promise((resolve) => {
    let settled = false
    const audio = new Audio()
    const done = (value: number) => {
      if (settled) return
      settled = true
      audio.removeAttribute('src')
      resolve(value)
    }
    const timer = window.setTimeout(() => done(0), 4000)
    audio.addEventListener('loadedmetadata', () => {
      window.clearTimeout(timer)
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0
      done(duration)
    }, { once: true })
    audio.addEventListener('error', () => { window.clearTimeout(timer); done(0) }, { once: true })
    try { audio.preload = 'metadata'; audio.src = src } catch { window.clearTimeout(timer); done(0) }
  })
}

async function toolSetRotoscope(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const existing = state.rotoscope ?? null
  if (args.clear === true) {
    const next = await applyAction(api, { type: 'SET_ROTOSCOPE', value: null })
    return { cleared: true, rotoscope: next.rotoscope }
  }
  const incoming = await readSrcFromArgs(args, { allowDataUrl: true, allowSrc: false })
  if (!incoming && !existing) throw new Error('Pass path or dataUrl for the reference video/image, or clear=true')
  const value: RotoscopeState = existing
    ? { ...existing, ...(incoming ? { src: incoming.src } : {}) }
    : {
        src: incoming!.src, name: incoming!.name, opacity: 0.45, visible: true,
        includeInExport: false, offsetX: 0, offsetY: 0, scale: 1,
      }
  if (args.name !== undefined) {
    if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('name must be a non-empty string')
    value.name = args.name.trim()
  } else if (incoming && !existing) value.name = incoming.name
  if (args.opacity !== undefined) value.opacity = clamp(requireNumber(args.opacity, 'opacity'), 0, 1)
  if (args.scale !== undefined) {
    const scale = requireNumber(args.scale, 'scale')
    if (!(scale > 0)) throw new Error('scale must be greater than 0')
    value.scale = scale
  }
  if (args.offsetX !== undefined) value.offsetX = requireNumber(args.offsetX, 'offsetX')
  if (args.offsetY !== undefined) value.offsetY = requireNumber(args.offsetY, 'offsetY')
  for (const key of ['visible', 'includeInExport'] as const) {
    if (args[key] !== undefined) {
      if (typeof args[key] !== 'boolean') throw new Error(`${key} must be a boolean`)
      value[key] = args[key]
    }
  }
  const next = await applyAction(api, { type: 'SET_ROTOSCOPE', value })
  const current = next.rotoscope
  return {
    updated: true,
    created: !existing,
    rotoscope: current ? { ...current, src: undefined, hasSrc: true, srcLength: current.src?.length ?? 0 } : null,
  }
}

async function toolSetAudioTrack(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const existing = state.audioTrack ?? null
  if (args.clear === true) {
    const next = await applyAction(api, { type: 'SET_AUDIO_TRACK', value: null })
    return { cleared: true, audioTrack: next.audioTrack }
  }
  const incoming = await readSrcFromArgs(args, { allowDataUrl: true, allowSrc: false })
  if (!incoming && !existing) throw new Error('Pass path or dataUrl for the audio clip, or clear=true')
  let duration = existing?.duration ?? 0
  if (args.duration !== undefined) {
    duration = requireNumber(args.duration, 'duration')
    if (duration < 0) throw new Error('duration cannot be negative')
  } else if (incoming) {
    duration = await loadAudioDuration(incoming.src)
  }
  const value: AudioTrackState = existing
    ? { ...existing, ...(incoming ? { src: incoming.src } : {}), duration }
    : {
        src: incoming!.src, name: incoming!.name, duration,
        volume: 0.8, muted: false, startFrame: state.currentFrame,
      }
  if (args.name !== undefined) {
    if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('name must be a non-empty string')
    value.name = args.name.trim()
  } else if (incoming && !existing) value.name = incoming.name
  if (args.volume !== undefined) value.volume = clamp(requireNumber(args.volume, 'volume'), 0, 1)
  if (args.muted !== undefined) {
    if (typeof args.muted !== 'boolean') throw new Error('muted must be a boolean')
    value.muted = args.muted
  }
  if (args.startFrame !== undefined) {
    const startFrame = Math.round(requireNumber(args.startFrame, 'startFrame'))
    if (startFrame < 0 || startFrame >= state.project.totalFrames) {
      throw new Error(`startFrame ${startFrame} is out of range (0..${state.project.totalFrames - 1})`)
    }
    value.startFrame = startFrame
  }
  const next = await applyAction(api, { type: 'SET_AUDIO_TRACK', value })
  const current = next.audioTrack
  return {
    updated: true,
    created: !existing,
    audioTrack: current ? { ...current, src: undefined, hasSrc: true, srcLength: current.src?.length ?? 0 } : null,
  }
}

/* ------------------------------------------------------------------ *
 * Frame-by-frame line boil
 * ------------------------------------------------------------------ */

function jitterBoilShape(source: Shape, amplitude: number, rotationJitter: number, onlyPaths: boolean, keyBase: string): Shape {
  const shape = deepClone(source)
  const noise = (suffix: string) => waveNoise(`${keyBase}:${suffix}`, 0.37, 1)
  if ((shape.type === 'path' || shape.type === 'line') && shape.points?.length) {
    const points = shape.points.map((point, index, list) => {
      const t = list.length <= 1 ? 0 : index / (list.length - 1)
      const dx = amplitude * (0.68 * waveNoise(`${keyBase}:x1`, t, 2.3) + 0.32 * waveNoise(`${keyBase}:x2`, t, 6.1))
      const dy = amplitude * (0.68 * waveNoise(`${keyBase}:y1`, t, 2.3) + 0.32 * waveNoise(`${keyBase}:y2`, t, 6.1))
      return { ...point, x: point.x + dx, y: point.y + dy }
    })
    shape.points = points
    if (shape.type === 'line') {
      const bounds = pointsBounds(points)
      shape.x = bounds.x
      shape.y = bounds.y
      shape.width = bounds.width
      shape.height = bounds.height
    }
    return shape
  }
  if (onlyPaths) return shape
  const shift = amplitude * 0.55
  shape.x += shift * noise('px')
  shape.y += shift * noise('py')
  if (rotationJitter > 0) shape.rotation += rotationJitter * noise('rot')
  return shape
}

async function toolBoil(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const layer = resolveLayer(project, state.selection, args.layerId)
  if (layer.locked) throw new Error(`Layer "${layer.name}" is locked`)
  const startFrame = frameNumber(args.startFrame, state.currentFrame, project.totalFrames)
  const frameCount = clampInt(args.frameCount === undefined ? 4 : requireNumber(args.frameCount, 'frameCount'), 1, 60)
  const amplitude = args.amplitude === undefined ? 1.4 : requireNumber(args.amplitude, 'amplitude')
  if (amplitude < 0) throw new Error('amplitude cannot be negative')
  const rotationJitter = args.rotationJitter === undefined ? 0.8 : requireNumber(args.rotationJitter, 'rotationJitter')
  if (rotationJitter < 0) throw new Error('rotationJitter cannot be negative')
  const seed = args.seed !== undefined && args.seed !== null && String(args.seed) ? String(args.seed) : 'boil'
  const onlyPaths = args.onlyPaths === true

  const working = cloneProject(project)
  // Materialise the artwork at startFrame (auto-keying an in-between pose).
  ensureKeyframeAt(working, layer.id, startFrame)
  const neededTotal = Math.max(working.totalFrames, startFrame + frameCount)
  if (neededTotal > working.totalFrames) {
    const nextTotal = Math.min(1000, neededTotal)
    if (startFrame + frameCount > nextTotal) throw new Error(`Cannot boil ${frameCount} frames from frame ${startFrame}: timeline is capped at 1000 frames`)
    working.totalFrames = nextTotal
    working.layers = working.layers.map((entry) => {
      const frames: (Keyframe | null)[] = Array(nextTotal).fill(null)
      entry.frames.forEach((kf, index) => { if (kf && index < nextTotal) frames[index] = kf })
      return { ...entry, frames }
    })
  }
  const targetLayer = working.layers.find((entry) => entry.id === layer.id)!
  const sourceKf = targetLayer.frames[startFrame]
  if (!sourceKf) throw new Error(`No artwork on layer "${layer.name}" at frame ${startFrame} to boil`)
  const sourceShapes = cloneShapes(sourceKf.shapes)
  const sourceBones = cloneBones(sourceKf.bones)
  const lastFrame = startFrame + frameCount - 1
  let nextStart = working.totalFrames
  for (let i = lastFrame + 1; i < targetLayer.frames.length; i++) {
    if (targetLayer.frames[i]) { nextStart = i; break }
  }
  const frames = [...targetLayer.frames]
  const generated: { frame: number; keyframeId: string; shapeCount: number; duration: number }[] = []
  for (let i = 0; i < frameCount; i++) {
    const frame = startFrame + i
    let kf: Keyframe
    if (i === 0) {
      kf = {
        ...deepClone(sourceKf),
        start: frame,
        tween: 'none',
        ease: 0,
        motionPaths: undefined,
        motionPathTimes: undefined,
        motionPathOrient: undefined,
        shapes: sourceShapes.map((shape) => ({ ...deepClone(shape) })),
        bones: sourceBones.map((bone) => ({ ...deepClone(bone) })),
      }
    } else {
      const shapes = sourceShapes.map((shape) => jitterBoilShape(shape, amplitude, rotationJitter, onlyPaths, `${seed}:f${i}:${shape.id}`))
      kf = createKeyframe(frame, shapes, sourceBones.map((bone) => ({ ...deepClone(bone) })))
      kf.tween = 'none'
      kf.ease = 0
    }
    kf.duration = i === frameCount - 1 ? Math.max(1, nextStart - frame) : 1
    frames[frame] = kf
    generated.push({ frame, keyframeId: kf.id, shapeCount: kf.shapes.length, duration: kf.duration })
  }
  targetLayer.frames = frames
  const keptShape = state.selection.layerId === layer.id && state.selection.shapeId
    && sourceShapes.some((shape) => shape.id === state.selection.shapeId) ? state.selection.shapeId : null
  const keptBone = state.selection.layerId === layer.id && state.selection.boneId
    && sourceBones.some((bone) => bone.id === state.selection.boneId) ? state.selection.boneId : null
  const next = await commitProject(api, working, {
    selection: { layerId: layer.id, shapeId: keptShape, boneId: keptBone },
    currentFrame: startFrame,
    status: `Boiled ${frameCount} frames from frame ${startFrame + 1}`,
  })
  return {
    boiled: true,
    layerId: layer.id,
    startFrame,
    endFrame: lastFrame,
    frameCount,
    frames: generated,
    totalFrames: next.project.totalFrames,
    currentFrame: next.currentFrame,
    amplitude,
    rotationJitter,
    seed,
    onlyPaths,
    selection: next.selection,
  }
}

/* ------------------------------------------------------------------ *
 * Style guide
 * ------------------------------------------------------------------ */

function toolStyleGuide(_api: McpApi, args: McpArgs) {
  const style = args.style === undefined ? 'all' : String(args.style)
  if (!['studio', 'handmade', 'all'].includes(style)) throw new Error('style must be "studio", "handmade" or "all"')
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : undefined
  const result = styleGuide(style, name)
  if (name && !result.recipes.length) {
    throw new Error(`Unknown style recipe "${name}". Call animate_style_guide without name to list all recipes.`)
  }
  return result
}

export const ART_HANDLERS: Record<string, (api: McpApi, args: McpArgs) => Promise<any> | any> = {
  animate_add_shape: toolAddShape,
  animate_update_shape: toolUpdateShape,
  animate_delete_shape: toolDeleteShape,
  animate_duplicate_shape: toolDuplicateShape,
  animate_arrange_shape: toolArrangeShape,
  animate_shape_clipboard: toolShapeClipboard,
  animate_transform_shape: toolTransformShape,
  animate_align_shapes: toolAlignShapes,
  animate_draw_stroke: toolDrawStroke,
  animate_brush_library: toolBrushLibrary,
  animate_erase: toolErase,
  animate_pick_color: toolPickColor,
  animate_break_apart: toolBreakApart,
  animate_motion_path: toolMotionPath,
  animate_bone: toolBone,
  animate_library: toolLibrary,
  animate_import_image: toolImportImage,
  animate_set_background_image: toolSetBackgroundImage,
  animate_set_rotoscope: toolSetRotoscope,
  animate_set_audio_track: toolSetAudioTrack,
  animate_boil: toolBoil,
  animate_style_guide: toolStyleGuide,
}

export { SHAPE_TYPES, sanitizeShapeFields, sanitizeBrush, shapeSummary }

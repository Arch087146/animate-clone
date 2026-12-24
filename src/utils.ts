import type { Bone, Keyframe, Layer, Point, Project, Shape } from './types'

export function getActiveKeyframe(layer: Layer, frame: number): Keyframe | null {
  for (let i = frame; i >= 0; i--) {
    const kf = layer.frames[i]
    if (kf && kf.start + kf.duration > frame) return kf
  }
  return null
}

export function findKeyframeIndex(layer: Layer, frame: number): number {
  for (let i = frame; i >= 0; i--) {
    const kf = layer.frames[i]
    if (kf && kf.start + kf.duration > frame) return i
  }
  return -1
}

export function getNextKeyframe(layer: Layer, index: number): Keyframe | null {
  for (let i = index + 1; i < layer.frames.length; i++) {
    if (layer.frames[i]) return layer.frames[i]
  }
  return null
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = parseInt(h || '000000', 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgbToHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`
}

export function lerpColor(a: string, b: string, t: number): string {
  if (!a?.startsWith('#') || !b?.startsWith('#')) return t < 0.5 ? a : b
  const [r1, g1, b1] = hexToRgb(a)
  const [r2, g2, b2] = hexToRgb(b)
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t)
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function easeValue(t: number, ease: number): number {
  if (!ease) return t
  if (ease > 0) return Math.pow(t, 1 + ease * 2)
  return 1 - Math.pow(1 - t, 1 - ease * 2)
}

function interpolateShape(a: Shape, b: Shape | undefined, t: number, shapeTween: boolean): Shape {
  if (!b) return a
  const base: Shape = { ...a }
  base.x = lerp(a.x, b.x, t)
  base.y = lerp(a.y, b.y, t)
  base.rotation = lerp(a.rotation, b.rotation, t)
  base.opacity = lerp(a.opacity, b.opacity, t)
  if (shapeTween) {
    base.width = lerp(a.width, b.width, t)
    base.height = lerp(a.height, b.height, t)
    base.fill = lerpColor(a.fill, b.fill, t)
    base.stroke = lerpColor(a.stroke, b.stroke, t)
    base.strokeWidth = lerp(a.strokeWidth, b.strokeWidth, t)
    if (a.fontSize !== undefined && b.fontSize !== undefined) base.fontSize = lerp(a.fontSize, b.fontSize, t)
    if (a.letterSpacing !== undefined && b.letterSpacing !== undefined) base.letterSpacing = lerp(a.letterSpacing, b.letterSpacing, t)
    if (a.shadowBlur !== undefined && b.shadowBlur !== undefined) base.shadowBlur = lerp(a.shadowBlur, b.shadowBlur, t)
    if (a.points && b.points && a.points.length === b.points.length) {
      base.points = a.points.map((p, i) => ({
        x: lerp(p.x, b.points![i].x, t),
        y: lerp(p.y, b.points![i].y, t),
        ...(p.pressure == null && b.points![i].pressure == null
          ? {}
          : { pressure: lerp(p.pressure ?? 1, b.points![i].pressure ?? 1, t) }),
      }))
    }
  } else {
    // Motion tweens also animate scale-like properties for shapes without
    // editable point geometry (images, primitives, text, symbols) plus
    // typography tracking/glow, matching Flash-style motion tweening.
    if (!a.points?.length) {
      base.width = lerp(a.width, b.width, t)
      base.height = lerp(a.height, b.height, t)
    }
    if (a.fontSize !== undefined && b.fontSize !== undefined) base.fontSize = lerp(a.fontSize, b.fontSize, t)
    if (a.letterSpacing !== undefined && b.letterSpacing !== undefined) base.letterSpacing = lerp(a.letterSpacing, b.letterSpacing, t)
    if (a.shadowBlur !== undefined && b.shadowBlur !== undefined) base.shadowBlur = lerp(a.shadowBlur, b.shadowBlur, t)
    if (a.strokeWidth !== undefined && b.strokeWidth !== undefined && a.strokeWidth !== b.strokeWidth) {
      base.strokeWidth = lerp(a.strokeWidth, b.strokeWidth, t)
    }
  }
  return base
}

/* ------------------------------------------------------------------------- */
/* Bone math                                                                  */
/* ------------------------------------------------------------------------- */

/** A rigid transform: p' = (cos·x − sin·y + tx, sin·x + cos·y + ty). */
export interface RigidTransform {
  cos: number
  sin: number
  tx: number
  ty: number
}

export const identityTransform = (): RigidTransform => ({ cos: 1, sin: 0, tx: 0, ty: 0 })

function angleDelta(from: number, to: number): number {
  let a = to - from
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

/** Transforms from the rest bone pose to `current`. */
export function boneTransform(rest: Bone, current: Bone): RigidTransform {
  const restAngle = Math.atan2(rest.y2 - rest.y1, rest.x2 - rest.x1)
  const currentAngle = Math.atan2(current.y2 - current.y1, current.x2 - current.x1)
  const delta = angleDelta(restAngle, currentAngle)
  const cos = Math.cos(delta)
  const sin = Math.sin(delta)
  return {
    cos,
    sin,
    tx: current.x1 - (cos * rest.x1 - sin * rest.y1),
    ty: current.y1 - (sin * rest.x1 + cos * rest.y1),
  }
}

const applyTransform = (m: RigidTransform, p: Point): Point => ({
  x: m.cos * p.x - m.sin * p.y + m.tx,
  y: m.sin * p.x + m.cos * p.y + m.ty,
  ...(p.pressure == null ? {} : { pressure: p.pressure }),
})

const multiplyTransforms = (a: RigidTransform, b: RigidTransform): RigidTransform => ({
  cos: a.cos * b.cos - a.sin * b.sin,
  sin: a.sin * b.cos + a.cos * b.sin,
  tx: a.cos * b.tx - a.sin * b.ty + a.tx,
  ty: a.sin * b.tx + a.cos * b.ty + a.ty,
})

const invertTransform = (m: RigidTransform): RigidTransform => ({
  cos: m.cos,
  sin: -m.sin,
  // The inverse of a rotation is its transpose; undo the translation last.
  tx: -(m.cos * m.tx + m.sin * m.ty),
  ty: -(-m.sin * m.tx + m.cos * m.ty),
})

const transformAngle = (m: RigidTransform) => Math.atan2(m.sin, m.cos)

function lerpTransform(a: RigidTransform, b: RigidTransform, t: number, anchor: Point): RigidTransform {
  const delta = angleDelta(transformAngle(a), transformAngle(b))
  const angle = transformAngle(a) + delta * t
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  // Interpolate where the anchor (usually the joint) travels, not the raw
  // translation vector. That keeps a rotating limb's pivot fixed.
  const pa = applyTransform(a, anchor)
  const pb = applyTransform(b, anchor)
  const px = lerp(pa.x, pb.x, t)
  const py = lerp(pa.y, pb.y, t)
  return {
    cos,
    sin,
    tx: px - (cos * anchor.x - sin * anchor.y),
    ty: py - (sin * anchor.x + cos * anchor.y),
  }
}

/**
 * Applies a rigid transform to a shape. Paths move their vertices (their
 * `rotation` is already baked into the canvas transform), primitives rotate
 * around their centre just like when a bone is posed on the stage.
 */
function transformShape(shape: Shape, m: RigidTransform): Shape {
  if (Math.abs(m.cos - 1) < 1e-9 && Math.abs(m.sin) < 1e-9 && Math.abs(m.tx) < 1e-9 && Math.abs(m.ty) < 1e-9) {
    return shape
  }
  if (shape.points?.length) {
    const points = shape.points.map((p) => applyTransform(m, p))
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    return {
      ...shape,
      points,
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    }
  }
  const center = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 }
  const moved = applyTransform(m, center)
  return {
    ...shape,
    x: moved.x - shape.width / 2,
    y: moved.y - shape.height / 2,
    rotation: shape.rotation + (transformAngle(m) * 180) / Math.PI,
  }
}

/** The first keyframe each bone appears in becomes its rest pose. */
function boneRestMap(layer: Layer): Map<string, Bone> {
  const rests = new Map<string, Bone>()
  for (const kf of layer.frames) {
    if (!kf) continue
    for (const bone of kf.bones ?? []) {
      if (!rests.has(bone.id)) rests.set(bone.id, bone)
    }
  }
  return rests
}

interface BonePose {
  /** Interpolated geometry used for drawing and hit-testing. */
  bone: Bone
  /** Rest pose → current pose transform, used to skin bound artwork. */
  matrix: RigidTransform
}

/** Resolves every bone in a layer at `frame`, following parents like Animate's armature. */
export function getBonePoses(layer: Layer, frame: number): Map<string, BonePose> {
  const poses = new Map<string, BonePose>()
  const idx = findKeyframeIndex(layer, frame)
  if (idx < 0) return poses
  const kf = layer.frames[idx]!
  const bones = kf.bones ?? []
  if (!bones.length) return poses
  const next = getNextKeyframe(layer, idx)
  // Armature layers behave like Animate's pose spans: bones ease between
  // consecutive keyframes even when the keyframe itself has no tween set.
  const animated = !!(next && next.start > kf.start && (kf.tween !== 'none' || (kf.bones?.length ?? 0) > 0))
  const raw = animated ? Math.max(0, Math.min(1, (frame - kf.start) / (next!.start - kf.start))) : 0
  const rests = boneRestMap(layer)

  const startMatrices = new Map<string, RigidTransform>()
  const endMatrices = new Map<string, RigidTransform>()
  const nextBones = animated ? new Map((next!.bones ?? []).map((b) => [b.id, b])) : null
  for (const bone of bones) {
    const rest = rests.get(bone.id) ?? bone
    startMatrices.set(bone.id, boneTransform(rest, bone))
  }
  if (animated) {
    for (const bone of next!.bones ?? []) {
      const rest = rests.get(bone.id) ?? bone
      endMatrices.set(bone.id, boneTransform(rest, bone))
    }
  }

  const byId = new Map(bones.map((b) => [b.id, b]))
  const visiting = new Set<string>()
  const resolve = (bone: Bone): BonePose => {
    const cached = poses.get(bone.id)
    if (cached) return cached
    const rest = rests.get(bone.id) ?? bone
    const start = startMatrices.get(bone.id) ?? identityTransform()
    let matrix = start
    if (animated) {
      const end = endMatrices.get(bone.id)
      if (end) {
        const parent = bone.parentId ? byId.get(bone.parentId) : null
        const parentStart = parent ? startMatrices.get(parent.id) : undefined
        const parentEnd = parent ? endMatrices.get(parent.id) : undefined
        if (parent && parentStart && parentEnd && bone.connected !== false && !visiting.has(parent.id)) {
          // Interpolate the child's pose in its parent's space so connected
          // limbs never stretch or detach while the parent rotates.
          visiting.add(bone.id)
          const parentPose = resolve(parent)
          visiting.delete(bone.id)
          const localStart = multiplyTransforms(invertTransform(parentStart), start)
          const localEnd = multiplyTransforms(invertTransform(parentEnd), end)
          const local = lerpTransform(localStart, localEnd, easeValue(raw, bone.ease ?? kf.ease), { x: rest.x1, y: rest.y1 })
          matrix = multiplyTransforms(parentPose.matrix, local)
        } else {
          matrix = lerpTransform(start, end, easeValue(raw, bone.ease ?? kf.ease), { x: rest.x1, y: rest.y1 })
        }
      }
    }
    const head = applyTransform(matrix, { x: rest.x1, y: rest.y1 })
    const tail = applyTransform(matrix, { x: rest.x2, y: rest.y2 })
    const pose: BonePose = {
      bone: { ...bone, x1: head.x, y1: head.y, x2: tail.x, y2: tail.y },
      matrix,
    }
    poses.set(bone.id, pose)
    return pose
  }

  for (const bone of bones) resolve(bone)
  return poses
}

/** Keeps the keyframe's own bone properties while using the animated geometry. */
export function getRenderBoneList(layer: Layer, frame: number): Bone[] {
  return [...getBonePoses(layer, frame).values()].map((p) => p.bone)
}

/** Samples a polyline track at 0..1. Times preserve drawn mouse speed when available. */
export function pointOnPath(
  points: Point[],
  t: number,
  times?: number[],
): { point: Point; angle: number } | null {
  if (!points.length) return null
  if (points.length === 1) return { point: points[0], angle: 0 }
  const weights: number[] = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const distance = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    const weight = times && times.length === points.length
      ? Math.max(0.001, times[i] - times[i - 1])
      : distance
    weights.push(weight)
    total += weight
  }
  if (total <= 0) return { point: points[0], angle: 0 }
  const target = Math.max(0, Math.min(1, t)) * total
  let travelled = 0
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i]
    if (travelled + weight >= target || i === weights.length - 1) {
      const local = weight > 0 ? Math.min(1, Math.max(0, (target - travelled) / weight)) : 0
      const a = points[i]
      const b = points[i + 1]
      return {
        point: { x: a.x + (b.x - a.x) * local, y: a.y + (b.y - a.y) * local },
        angle: Math.atan2(b.y - a.y, b.x - a.x),
      }
    }
    travelled += weight
  }
  const last = points[points.length - 1]
  return { point: last, angle: 0 }
}

export interface RenderShape {
  shape: Shape
  layer: Layer
  keyframe: Keyframe | null
  interpolated: boolean
}

export function getRenderShapes(project: Project, frame: number): RenderShape[] {
  const result: RenderShape[] = []
  for (const layer of project.layers) {
    if (!layer.visible) continue
    const idx = findKeyframeIndex(layer, frame)
    if (idx < 0) continue
    const kf = layer.frames[idx]!
    const next = getNextKeyframe(layer, idx)
    const animated = !!(next && kf.tween !== 'none' && next.start > kf.start)
    const boneAnimated = !!(next && next.start > kf.start && (kf.tween !== 'none' || (kf.bones?.length ?? 0) > 0))
    const raw = animated || boneAnimated ? (frame - kf.start) / (next!.start - kf.start) : 0
    const t = easeValue(Math.max(0, Math.min(1, raw)), kf.ease)
    const shapeTween = kf.tween === 'shape'
    const nextById = animated || boneAnimated ? new Map(next!.shapes.map((s) => [s.id, s])) : null
    const bonePoses = (kf.bones ?? []).length ? getBonePoses(layer, frame) : null
    const rests = bonePoses ? boneRestMap(layer) : null
    // Matrices at each end of the span let bound artwork keep its exact
    // offset from the bone instead of drifting between poses.
    const startMatrices = new Map<string, RigidTransform>()
    const endMatrices = new Map<string, RigidTransform>()
    if (bonePoses && rests) {
      for (const bone of kf.bones ?? []) {
        startMatrices.set(bone.id, boneTransform(rests.get(bone.id) ?? bone, bone))
      }
      if (animated || boneAnimated) {
        for (const bone of next!.bones ?? []) {
          endMatrices.set(bone.id, boneTransform(rests.get(bone.id) ?? bone, bone))
        }
      }
    }

    const shapes = kf.shapes.map((shape) => {
      const endShape = nextById?.get(shape.id)
      let rendered = animated ? interpolateShape(shape, endShape, t, shapeTween) : shape
      if (animated) {
        const path = kf.motionPaths?.[shape.id]
        if (path && path.length > 1 && !shape.boneId) {
          const sample = pointOnPath(path, t, kf.motionPathTimes?.[shape.id])
          if (sample) {
            rendered = {
              ...rendered,
              x: sample.point.x - rendered.width / 2,
              y: sample.point.y - rendered.height / 2,
              ...(kf.motionPathOrient?.[shape.id] ? { rotation: (sample.angle * 180) / Math.PI } : {}),
            }
          }
        }
        // Motion tweens interpolate the bounds (x/y) but leave absolute path
        // points untouched. Carry the points along with the interpolated
        // position so path/brush artwork actually travels during the tween.
        if (!shapeTween && !shape.boneId && shape.points?.length) {
          const dx = rendered.x - shape.x
          const dy = rendered.y - shape.y
          if (dx !== 0 || dy !== 0) {
            rendered = {
              ...rendered,
              points: shape.points.map((point) => ({ ...point, x: point.x + dx, y: point.y + dy })),
            }
          }
        }
      }

      const pose = shape.boneId ? bonePoses?.get(shape.boneId) : undefined
      if (!pose) return rendered
      const startMatrix = startMatrices.get(shape.boneId!) ?? identityTransform()
      const localStart = transformShape(shape, invertTransform(startMatrix))
      const endMatrix = boneAnimated ? endMatrices.get(shape.boneId!) : undefined
      if (!endMatrix || !endShape) return transformShape(localStart, pose.matrix)
      // Interpolate in bone space, then apply the animated bone transform.
      const localEnd = transformShape(endShape, invertTransform(endMatrix))
      const local = interpolateShape(localStart, localEnd, t, shapeTween)
      return transformShape(local, pose.matrix)
    })

    const layerOpacity = layer.opacity ?? 1
    for (const shape of shapes) {
      if (shape.visible) {
        result.push({
          shape: layerOpacity === 1 ? shape : { ...shape, opacity: shape.opacity * layerOpacity },
          layer,
          keyframe: kf,
          interpolated: animated || (boneAnimated && !!shape.boneId),
        })
      }
    }
  }
  return result
}

export function getRenderBones(project: Project, frame: number): Bone[] {
  const result: Bone[] = []
  for (const layer of project.layers) {
    if (!layer.visible) continue
    const poses = getBonePoses(layer, frame)
    for (const pose of poses.values()) result.push(pose.bone)
  }
  return result
}

export function pointInShape(shape: Shape, p: Point): boolean {
  const cx = shape.x + shape.width / 2
  const cy = shape.y + shape.height / 2
  let { x, y } = p
  if (shape.rotation) {
    const rad = (-shape.rotation * Math.PI) / 180
    const dx = x - cx
    const dy = y - cy
    x = cx + dx * Math.cos(rad) - dy * Math.sin(rad)
    y = cy + dx * Math.sin(rad) + dy * Math.cos(rad)
  }
  if (shape.type === 'oval' || shape.type === 'ovalPrimitive') {
    const rx = Math.max(1, shape.width / 2)
    const ry = Math.max(1, shape.height / 2)
    return ((x - cx) ** 2) / (rx ** 2) + ((y - cy) ** 2) / (ry ** 2) <= 1
  }
  if (shape.type === 'line' && shape.points?.length === 2) {
    const [a, b] = shape.points
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy || 1
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2))
    const px = a.x + t * dx
    const py = a.y + t * dy
    return Math.hypot(x - px, y - py) <= Math.max(5, shape.strokeWidth + 3)
  }
  if (shape.type === 'path' && shape.points && shape.points.length > 1) {
    return shape.points.some((pt) => Math.hypot(x - pt.x, y - pt.y) < 7)
  }
  const pad = 2
  return x >= shape.x - pad && x <= shape.x + shape.width + pad && y >= shape.y - pad && y <= shape.y + shape.height + pad
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export function shapeBounds(shape: Shape) {
  if (shape.type === 'line' && shape.points?.length === 2) {
    const [a, b] = shape.points
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    }
  }
  return { x: shape.x, y: shape.y, width: shape.width, height: shape.height }
}

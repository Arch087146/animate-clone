import { drawBackgroundPicture, drawBones, drawShape } from './draw'
import { captureFrames, videoFrameFormat, type ExportOptions, type VideoFormat } from './exportVideo'
import { buildAnimationHTML } from './io'
import {
  clamp,
  clampInt,
  finiteNumber,
  frameNumber,
  requireElectron,
  requireNumber,
  withExtension,
  type McpApi,
  type McpArgs,
} from './mcpCore'
import type { Project } from './types'
import { getRenderBones, getRenderShapes } from './utils'

const RENDER_FORMATS = ['mp4', 'webm', 'mkv', 'mov', 'avi', 'gif', 'apng', 'pngseq', 'sheet', 'html', 'json'] as const
type RenderFormat = (typeof RENDER_FORMATS)[number]

const FORMAT_EXT: Record<RenderFormat, string> = {
  mp4: '.mp4', webm: '.webm', mkv: '.mkv', mov: '.mov', avi: '.avi', gif: '.gif', apng: '.png',
  pngseq: '', sheet: '.png', html: '.html', json: '.json',
}

function evenSize(project: Project, scale: number): { width: number; height: number } {
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2)
  return { width: even(project.width * scale), height: even(project.height * scale) }
}

/** Renders a project frame into a canvas at `scale` (used by render_frame). */
function paintScaledFrame(
  canvas: HTMLCanvasElement,
  project: Project,
  frame: number,
  scale: number,
  includeBones: boolean,
): void {
  const width = Math.max(1, Math.round(project.width * scale))
  const height = Math.max(1, Math.round(project.height * scale))
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create a 2D canvas context')
  ctx.setTransform(width / project.width, 0, 0, height / project.height, 0, 0)
  ctx.globalAlpha = 1
  ctx.fillStyle = project.backgroundColor
  ctx.fillRect(0, 0, project.width, project.height)
  drawBackgroundPicture(ctx, project.backgroundImage)
  for (const { shape } of getRenderShapes(project, frame)) drawShape(ctx, shape)
  if (includeBones) {
    const bones = getRenderBones(project, frame)
    if (bones.length) drawBones(ctx, bones, null, width / project.width)
  }
}

function base64FromDataUrl(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
}

/* ------------------------------------------------------------------ *
 * animate_render_frame
 * ------------------------------------------------------------------ */

async function toolRenderFrame(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const frame = frameNumber(args.frame, state.currentFrame, project.totalFrames)
  const scale = args.scale === undefined ? 1 : requireNumber(args.scale, 'scale')
  if (!(scale > 0)) throw new Error('scale must be greater than 0')
  if (scale > 16) throw new Error('scale is too large (max 16)')
  const format = args.format === undefined ? 'png' : String(args.format).toLowerCase()
  if (format !== 'png' && format !== 'jpeg' && format !== 'jpg') throw new Error('format must be "png" or "jpeg"')
  const isJpeg = format !== 'png'
  const quality = args.quality === undefined ? 92 : clamp(requireNumber(args.quality, 'quality'), 0, 100)
  const includeBones = args.includeBones === true
  const width = Math.max(1, Math.round(project.width * scale))
  const height = Math.max(1, Math.round(project.height * scale))
  if (width > 8192 || height > 8192) throw new Error(`Rendered image ${width}x${height} is too large (max 8192 per side)`)
  const canvas = document.createElement('canvas')
  paintScaledFrame(canvas, project, frame, scale, includeBones)
  const mimeType = isJpeg ? 'image/jpeg' : 'image/png'
  const dataUrl = isJpeg ? canvas.toDataURL('image/jpeg', quality / 100) : canvas.toDataURL('image/png')
  const imageBase64 = base64FromDataUrl(dataUrl)
  const result: Record<string, any> = {
    __imageBase64: imageBase64,
    mimeType,
    frame,
    frameNumber: frame + 1,
    format: isJpeg ? 'jpeg' : 'png',
    width,
    height,
    scale,
    includeBones,
    projectName: project.name,
    totalFrames: project.totalFrames,
    byteLength: Math.floor((imageBase64.length * 3) / 4),
  }
  if (typeof args.outputPath === 'string' && args.outputPath.trim()) {
    const ext = isJpeg ? '.jpg' : '.png'
    const file = withExtension(args.outputPath.trim(), ext)
    const saved = await requireElectron().mcpFsWrite({
      path: file,
      data: imageBase64,
      encoding: 'base64',
    })
    result.savedPath = saved.path
    result.bytes = saved.bytes
  }
  return result
}

/* ------------------------------------------------------------------ *
 * Sprite sheet helper (path-based, no downloads)
 * ------------------------------------------------------------------ */

async function buildSpriteSheet(project: Project, options: ExportOptions, outputPath: string) {
  const total = Math.max(1, project.totalFrames)
  const cell = evenSize(project, options.scale)
  const cols = Math.ceil(Math.sqrt(total))
  const rows = Math.ceil(total / cols)
  const sheetWidth = cols * cell.width
  const sheetHeight = rows * cell.height
  if (sheetWidth > 16384 || sheetHeight > 16384) {
    throw new Error(`Sprite sheet ${sheetWidth}x${sheetHeight} is too large (max 16384 per side). Reduce scale or frame count.`)
  }
  const sheet = document.createElement('canvas')
  sheet.width = sheetWidth
  sheet.height = sheetHeight
  const ctx = sheet.getContext('2d')
  if (!ctx) throw new Error('Could not create a 2D canvas context for the sprite sheet')
  const source = document.createElement('canvas')
  const frames: { filename: string; frame: number; x: number; y: number; width: number; height: number }[] = []
  const baseName = project.name.replace(/[<>:"\\|?*\x00-\x1f]/g, '_').trim() || 'Animation'
  for (let f = 0; f < total; f++) {
    paintScaledFrame(source, project, f, options.scale, options.includeBones)
    // Keep the even output cell size for atlas consistency.
    const x = (f % cols) * cell.width
    const y = Math.floor(f / cols) * cell.height
    ctx.drawImage(source, x, y, cell.width, cell.height)
    frames.push({
      filename: `${baseName}_${String(f).padStart(4, '0')}.png`,
      frame: f, x, y, width: cell.width, height: cell.height,
    })
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }
  const output = withExtension(outputPath, '.png')
  const atlasPath = output.replace(/\.png$/i, '') + '_atlas.json'
  const imageName = output.split(/[\\/]/).pop() ?? `${baseName}_spritesheet.png`
  const atlas = {
    frames,
    meta: {
      app: 'Animate',
      image: imageName,
      size: { w: sheetWidth, h: sheetHeight },
      columns: cols,
      rows,
      cell: { width: cell.width, height: cell.height },
      frameCount: total,
      scale: options.scale,
      fps: options.fps || project.fps,
    },
  }
  const pngBase64 = base64FromDataUrl(sheet.toDataURL('image/png'))
  const electron = requireElectron()
  const savedSheet = await electron.mcpFsWrite({ path: output, data: pngBase64, encoding: 'base64' })
  let savedAtlas: { path: string; bytes: number }
  try {
    savedAtlas = await electron.mcpFsWrite({
      path: atlasPath,
      data: JSON.stringify(atlas, null, 2) + '\n',
      encoding: 'utf8',
    })
  } catch (err) {
    throw new Error(`Saved sprite sheet to ${savedSheet.path}, but could not write atlas ${atlasPath}: ${(err as Error).message}`)
  }
  return {
    path: savedSheet.path,
    bytes: savedSheet.bytes,
    atlasPath: savedAtlas.path,
    atlasBytes: savedAtlas.bytes,
    width: sheetWidth,
    height: sheetHeight,
    cellWidth: cell.width,
    cellHeight: cell.height,
    columns: cols,
    rows,
    frames: total,
    imageName,
  }
}

/* ------------------------------------------------------------------ *
 * animate_export
 * ------------------------------------------------------------------ */

async function toolExport(api: McpApi, args: McpArgs) {
  const state = api.getState()
  const project = state.project
  const format = String(args.format || '').toLowerCase() as RenderFormat
  if (!(RENDER_FORMATS as readonly string[]).includes(format)) {
    throw new Error(`format must be one of: ${RENDER_FORMATS.join(', ')}`)
  }
  if (typeof args.outputPath !== 'string' || !args.outputPath.trim()) {
    throw new Error('outputPath is required (a file path, or a folder path for pngseq)')
  }
  const rawOutput = args.outputPath.trim()
  const fps = args.fps === undefined ? project.fps : requireNumber(args.fps, 'fps')
  if (!(fps > 0)) throw new Error('fps must be greater than 0')
  if (fps > 240) throw new Error('fps is too large (max 240)')
  const quality = args.quality === undefined ? 85 : clamp(requireNumber(args.quality, 'quality'), 0, 100)
  const scale = args.scale === undefined ? 1 : requireNumber(args.scale, 'scale')
  if (!(scale > 0)) throw new Error('scale must be greater than 0')
  if (scale > 8) throw new Error('scale is too large (max 8)')
  const loop = args.loop === undefined ? 0 : clampInt(requireNumber(args.loop, 'loop'), 0, 65535)
  const includeBones = args.includeBones === true
  const electron = requireElectron()

  if (format === 'html') {
    const file = withExtension(rawOutput, '.html')
    const html = buildAnimationHTML(project, { fps })
    const saved = await electron.mcpFsWrite({ path: file, data: html, encoding: 'utf8' })
    return {
      exported: true,
      format,
      path: saved.path,
      bytes: saved.bytes,
      frames: project.totalFrames,
      width: project.width,
      height: project.height,
      fps,
      projectName: project.name,
    }
  }

  if (format === 'json') {
    const file = withExtension(rawOutput, '.json')
    const json = JSON.stringify(project, null, 2) + '\n'
    const saved = await electron.mcpFsWrite({ path: file, data: json, encoding: 'utf8' })
    return {
      exported: true,
      format,
      path: saved.path,
      bytes: saved.bytes,
      projectName: project.name,
      layers: project.layers.length,
      totalFrames: project.totalFrames,
    }
  }

  const options: ExportOptions = {
    format: format as VideoFormat,
    fps, quality, scale, loop, includeBones,
  }

  if (format === 'sheet') {
    const sheet = await buildSpriteSheet(project, options, rawOutput)
    return {
      exported: true,
      format,
      ...sheet,
      fps,
      scale,
      quality,
      includeBones,
      projectName: project.name,
    }
  }

  const size = evenSize(project, scale)
  const output = format === 'pngseq' ? rawOutput : withExtension(rawOutput, FORMAT_EXT[format])
  const frames = await captureFrames(project, options, () => undefined)
  // Video exports mix in the project audio track unless the caller opts out.
  const audioState = (state as any).audioTrack
  const includeAudio = args.audio !== false
    && format !== 'gif' && format !== 'apng' && format !== 'avi' && format !== 'pngseq'
    && Boolean(audioState?.src) && !audioState?.muted
  const result = await electron.exportVideo({
    name: project.name,
    format,
    fps,
    width: size.width,
    height: size.height,
    quality,
    scale,
    loop,
    frameFormat: videoFrameFormat(format as VideoFormat),
    frames,
    outputPath: output,
    ...(includeAudio ? {
      audioSrc: audioState.src,
      audioVolume: audioState.volume ?? 1,
      audioDelaySeconds: (audioState.startFrame ?? 0) / Math.max(1, project.fps),
    } : {}),
  })
  if (result.cancelled) throw new Error(`Export was cancelled (no output written for ${rawOutput})`)
  if (result.message) throw new Error(result.message)
  const base: Record<string, any> = {
    exported: true,
    format,
    path: result.path ?? output,
    frames: project.totalFrames,
    width: size.width,
    height: size.height,
    fps,
    quality,
    scale,
    loop,
    includeBones,
    projectName: project.name,
    audioIncluded: Boolean(result.audioIncluded),
  }
  if (format === 'pngseq') {
    base.frameCount = frames.length
    base.folder = result.path ?? output
    const safe = project.name.replace(/[<>:"\\|?*\x00-\x1f]/g, '_').slice(0, 80) || 'Animation'
    base.firstFile = `${safe}_00000.png`
    base.pattern = `${safe}_%05d.png`
    base.frames = frames.length
  }
  return base
}

export const OUTPUT_HANDLERS: Record<string, (api: McpApi, args: McpArgs) => Promise<any> | any> = {
  animate_render_frame: toolRenderFrame,
  animate_export: toolExport,
}

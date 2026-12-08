import { useEffect, useRef, useState } from 'react'
import { drawBones, drawShape } from '../draw'
import { getRenderBones, getRenderShapes } from '../utils'
import type { Project } from '../types'

/** A tiny canvas preview of one frame. Only paints when it is near the viewport. */
export function FrameThumb({
  project,
  frame,
  className = 'simple-frame-thumb',
  width = 82,
  height = 50,
}: {
  project: Project
  frame: number
  className?: string
  width?: number
  height?: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [inView, setInView] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { rootMargin: '280px' },
    )
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!inView) return
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const scale = Math.min(width / project.width, height / project.height)
    const offsetX = (width - project.width * scale) / 2
    const offsetY = (height - project.height * scale) / 2
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#fffdf6'
    ctx.fillRect(0, 0, width, height)
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * offsetX, dpr * offsetY)
    ctx.fillStyle = project.backgroundColor || '#ffffff'
    ctx.fillRect(0, 0, project.width, project.height)
    const renderShapes = getRenderShapes(project, frame)
    for (const { shape } of renderShapes) drawShape(ctx, shape)
    // Bone-only rigs would otherwise look empty; artworks keep a clean preview.
    const bones = renderShapes.length ? [] : getRenderBones(project, frame)
    if (bones.length) {
      ctx.globalAlpha = 0.7
      drawBones(ctx, bones, null, scale)
      ctx.globalAlpha = 1
    }
  }, [project, frame, inView, width, height])

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />
}

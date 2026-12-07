import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { BRUSHES, BRUSH_CATEGORIES, brushCategory, getBrush } from '../brushes'
import { drawBones, drawShape } from '../draw'
import { Icon } from '../Icon'
import { exportAnimationHTML } from '../io'
import { addPose } from '../poseActions'
import { useStore } from '../store'
import { getActiveKeyframe, getRenderBones, getRenderShapes } from '../utils'
import { Stage } from './Stage'
import type { Bone, Project, Shape, ToolId } from '../types'

const SIMPLE_TOOLS: { id: ToolId; label: string; icon: string; hint: string }[] = [
  { id: 'selection', label: 'Select', icon: 'selection', hint: 'Tap a shape to select it. Drag to move it, or pull the corner handles to resize.' },
  { id: 'pencil', label: 'Draw', icon: 'pencil', hint: 'Drag on the paper to draw with a pencil. Pick a brush below to change how the line looks.' },
  { id: 'brush', label: 'Paint', icon: 'brush', hint: 'Drag on the paper to paint with a brush preset. Open the brush box for more choices.' },
  { id: 'paintBucket', label: 'Fill', icon: 'paintBucket', hint: 'Pick a color, then tap inside a shape to fill it with that color.' },
  { id: 'text', label: 'Text', icon: 'text', hint: 'Tap the paper to add text, then rewrite the words in More → Quick edit.' },
  { id: 'eraser', label: 'Erase', icon: 'eraser', hint: 'Drag across a drawing to rub part of it away. Change the eraser size in More.' },
  { id: 'bone', label: 'Bones', icon: 'bone', hint: 'Drag to draw a bone. Drag from a bone’s end joint to add a child limb, then pose it with the Select tool.' },
  { id: 'motionPath', label: 'Motion', icon: 'motionPath', hint: 'Select a shape, then drag on the paper to draw the track it should follow.' },
]

const PRIMARY_TOOL_IDS: ToolId[] = ['pencil', 'brush', 'eraser', 'selection', 'paintBucket']
const PRIMARY_TOOLS = PRIMARY_TOOL_IDS
  .map((id) => SIMPLE_TOOLS.find((tool) => tool.id === id))
  .filter((tool): tool is (typeof SIMPLE_TOOLS)[number] => Boolean(tool))
const TOOL_BY_ID = new Map(SIMPLE_TOOLS.map((tool) => [tool.id, tool]))

const CATEGORY_LABELS: Record<string, string> = {
  'Pencils & Lineart': 'Lineart',
  'Brushes & Glazing': 'Glazing',
  'Textured Brushes': 'Textured',
  'Textures & Effects': 'Effects',
  'CC0 Tips': 'Tips',
}

const CATEGORY_COLORS: Record<string, string> = {
  'Pencils & Lineart': '#5d4037',
  Essentials: '#0d47a1',
  'Brushes & Glazing': '#7b1fa2',
  'Textured Brushes': '#6d4c41',
  Water: '#0277bd',
  'Textures & Effects': '#c62828',
  'CC0 Tips': '#00897b',
}

const KRITA_CATEGORY_CHIPS = BRUSH_CATEGORIES
  .filter((category) => BRUSHES.some((brush) => brushCategory(brush) === category))
  .map((category) => ({
    category,
    label: CATEGORY_LABELS[category] ?? category,
    color: CATEGORY_COLORS[category] ?? '#455a64',
  }))

const COLORS = ['#2f2a25', '#fffaf0', '#e94f37', '#f28c38', '#f2c14e', '#5a9e5a', '#46b5a7', '#3e7cb1', '#7a5c9e', '#d96a8b', '#a97452', '#ff8a5c']

const PAPER_COLORS: { color: string; label: string }[] = [
  { color: '#ffffff', label: 'White' },
  { color: '#fffdf6', label: 'Cream' },
  { color: '#f6efe0', label: 'Ivory' },
  { color: '#efe1c8', label: 'Warm' },
  { color: '#e7f0f5', label: 'Sky' },
  { color: '#dfe8dc', label: 'Sage' },
  { color: '#f3e4e8', label: 'Rose' },
  { color: '#2a2622', label: 'Ink' },
]

const SYMMETRY_OPTIONS: { value: 'off' | 'vertical' | 'horizontal' | 'both'; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'vertical', label: 'Left ↔ right' },
  { value: 'horizontal', label: 'Top ↕ bottom' },
  { value: 'both', label: 'Four-way' },
]

const PLAYBACK_LABELS: Record<'loop' | 'once' | 'pingpong', string> = {
  loop: 'Loop',
  once: 'Once',
  pingpong: 'Pong',
}

const PLAYBACK_ORDER: ('loop' | 'once' | 'pingpong')[] = ['loop', 'pingpong', 'once']

type PopoverKind = 'more' | 'color' | 'layers' | null

/** A tiny paper thumbnail of one frame. Only paints when it is near the viewport. */
function FrameThumb({ project, frame }: { project: Project; frame: number }) {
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
    const width = 82
    const height = 50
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
  }, [project, frame, inView])

  return <canvas ref={canvasRef} className="simple-frame-thumb" aria-hidden="true" />
}

export function SimpleMode() {
  const { state, dispatch } = useStore()
  const { project, currentFrame, tool, toolSettings: settings } = state
  const onAddPose = () => addPose({ dispatch, currentFrame, totalFrames: project.totalFrames, speed: settings.poseSpeed })
  const layer = project.layers.find((l) => l.id === state.selection.layerId) ?? project.layers[0]
  const kf = layer ? getActiveKeyframe(layer, currentFrame) : null
  const shape = kf?.shapes.find((s) => s.id === state.selection.shapeId)
  const bone = kf?.bones.find((b) => b.id === state.selection.boneId)
  const activeTool = TOOL_BY_ID.get(tool) ?? SIMPLE_TOOLS[0]
  const activeCategory = brushCategory(getBrush(settings.brushId))
  const brushSize = tool === 'eraser' ? settings.eraserSize : settings.brushSize
  const keyframeCount = layer ? layer.frames.filter(Boolean).length : 0

  const [popover, setPopover] = useState<PopoverKind>(null)
  const [hintOpen, setHintOpen] = useState(true)
  const [thumbProject, setThumbProject] = useState(project)
  const moreRef = useRef<HTMLDivElement>(null)
  const colorRef = useRef<HTMLDivElement>(null)
  const layersRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const activeFrameRef = useRef<HTMLButtonElement | null>(null)

  // Start Simple Mode posing one limb at a time (Animate's default); the
  // whole-character mode stays available in the Armature box.
  useEffect(() => {
    if (state.toolSettings.poseMode !== 'part') {
      dispatch({ type: 'SET_TOOL_SETTING', key: 'poseMode', value: 'part' })
    }
    // Only when the editor opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keep thumbnails a beat behind the live drawing so a stroke never waits on them.
  useEffect(() => {
    const timer = window.setTimeout(() => setThumbProject(project), 220)
    return () => window.clearTimeout(timer)
  }, [project])

  useEffect(() => {
    if (!popover) return
    const closeOnDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('[data-sm-anchor]')) return
      if (moreRef.current?.contains(target) || colorRef.current?.contains(target) || layersRef.current?.contains(target)) return
      setPopover(null)
    }
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPopover(null)
    }
    document.addEventListener('pointerdown', closeOnDown)
    window.addEventListener('keydown', closeOnKey)
    return () => {
      document.removeEventListener('pointerdown', closeOnDown)
      window.removeEventListener('keydown', closeOnKey)
    }
  }, [popover])

  useEffect(() => {
    activeFrameRef.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })
  }, [currentFrame])

  const directionRef = useRef(1)

  // Simple Mode has no Timeline panel mounted, so it owns its playback clock.
  useEffect(() => {
    if (!state.playing) {
      directionRef.current = 1
      return
    }
    const mode = settings.playbackMode ?? 'loop'
    const lastFrame = Math.max(0, project.totalFrames - 1)
    const id = window.setInterval(() => {
      if (lastFrame === 0) {
        if (mode === 'once') dispatch({ type: 'SET_PLAYING', playing: false })
        return
      }
      const next = currentFrame + directionRef.current
      if (next > lastFrame) {
        if (mode === 'pingpong') {
          directionRef.current = -1
          dispatch({ type: 'SET_CURRENT_FRAME', frame: Math.max(0, lastFrame - 1) })
        } else if (mode === 'loop') {
          dispatch({ type: 'SET_CURRENT_FRAME', frame: 0 })
        } else {
          dispatch({ type: 'SET_PLAYING', playing: false })
          dispatch({ type: 'SET_CURRENT_FRAME', frame: lastFrame })
        }
      } else if (next < 0) {
        directionRef.current = 1
        dispatch({ type: 'SET_CURRENT_FRAME', frame: Math.min(lastFrame, 1) })
      } else {
        dispatch({ type: 'SET_CURRENT_FRAME', frame: next })
      }
    }, 1000 / Math.max(1, project.fps))
    return () => window.clearInterval(id)
  }, [state.playing, currentFrame, project.totalFrames, project.fps, settings.playbackMode, dispatch])

  const cyclePlayback = () => {
    const current = settings.playbackMode ?? 'loop'
    const next = PLAYBACK_ORDER[(PLAYBACK_ORDER.indexOf(current) + 1) % PLAYBACK_ORDER.length]
    dispatch({ type: 'SET_TOOL_SETTING', key: 'playbackMode', value: next })
    if (state.loop !== (next === 'loop')) dispatch({ type: 'TOGGLE', key: 'loop' })
  }

  const toggleSmooth = () => {
    if (!kf) return
    dispatch({ type: 'SET_KEYFRAME_TWEEN', tween: kf.tween === 'none' ? 'motion' : 'none' })
  }

  const setPaper = (color: string) => {
    dispatch({ type: 'SET_PROJECT_PROP', prop: 'backgroundColor', value: color })
  }

  const setSymmetry = (value: 'off' | 'vertical' | 'horizontal' | 'both') => {
    dispatch({ type: 'SET_TOOL_SETTING', key: 'symmetry', value })
  }

  const chooseTool = (id: ToolId) => {
    dispatch({ type: 'SET_TOOL', tool: id })
    setPopover(null)
  }

  const setToolSetting = (key: 'brushSize' | 'eraserSize' | 'smoothing', value: number) => {
    dispatch({ type: 'SET_TOOL_SETTING', key, value })
  }

  const chooseBrush = (id: string) => {
    dispatch({ type: 'SET_TOOL_SETTING', key: 'brushId', value: id })
    dispatch({ type: 'SET_TOOL', tool: 'brush' })
    setPopover(null)
  }

  const jumpFrame = (frame: number) => {
    dispatch({ type: 'SET_CURRENT_FRAME', frame: Math.max(0, Math.min(project.totalFrames - 1, frame)) })
  }

  const zoomBy = (factor: number) => {
    dispatch({ type: 'SET_ZOOM', zoom: Math.max(0.1, Math.min(8, state.zoom * factor)) })
  }

  const fitStage = () => {
    dispatch({ type: 'SET_ZOOM', zoom: 1 })
    dispatch({ type: 'SET_PAN', pan: { x: 0, y: 0 } })
  }

  const patchShape = (patch: Partial<Shape>) => {
    if (shape && layer) dispatch({ type: 'UPDATE_SHAPE', layerId: layer.id, shapeId: shape.id, patch })
  }

  const patchBone = (patch: Partial<Bone>) => {
    if (bone) dispatch({ type: 'SET_BONE_PROP', boneId: bone.id, patch })
  }

  const growShape = () => {
    if (!shape) return
    const cx = shape.x + shape.width / 2
    const cy = shape.y + shape.height / 2
    patchShape({
      width: shape.width * 1.2,
      height: shape.height * 1.2,
      x: cx - shape.width * 0.6,
      y: cy - shape.height * 0.6,
      points: shape.points?.map((p) => ({ x: cx + (p.x - cx) * 1.2, y: cy + (p.y - cy) * 1.2 })),
    })
  }

  const makeItMove = () => {
    if (!shape || !layer) {
      dispatch({ type: 'STATUS', message: 'Select a shape first, then press Make it move' })
      return
    }
    const start = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 }
    const path = [
      start,
      { x: start.x + 45, y: start.y - 80 },
      { x: start.x + 95, y: start.y - 35 },
    ]
    dispatch({ type: 'SET_MOTION_PATH', layerId: layer.id, shapeId: shape.id, points: path })
    dispatch({ type: 'STATUS', message: 'Motion path added — press Play to watch it follow the track!' })
  }

  const publishHTML = () => {
    exportAnimationHTML(project)
    dispatch({ type: 'STATUS', message: 'HTML animation exported' })
  }

  const progress = project.totalFrames > 1 ? (currentFrame / (project.totalFrames - 1)) * 100 : 0
  const frames = Array.from({ length: project.totalFrames }, (_, index) => index)

  return (
    <div className="simple-workspace">
      <header className="simple-header">
        <div className="simple-brand">
          <button className="simple-home-btn" title="Back to home" aria-label="Back to home" onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'home' })}>
            <Icon name="home" size={17} />
          </button>
          <span className="simple-logo">Ani<span>mate</span><small>paper studio</small></span>
          <span className="simple-doc">
            <b>{project.name}</b>
            <small>{project.width} × {project.height} · {project.totalFrames} frames · {project.fps} fps</small>
          </span>
          <span className="simple-tool-chip">
            <Icon name={activeTool.icon} size={14} />
            <b>{activeTool.label}</b>
          </span>
        </div>

        <div className="simple-header-actions">
          <div className="simple-btn-cluster">
            <button className="simple-icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={() => dispatch({ type: 'UNDO' })}><Icon name="undo" size={17} /></button>
            <button className="simple-icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={() => dispatch({ type: 'REDO' })}><Icon name="redo" size={17} /></button>
          </div>
          <div className="simple-btn-cluster">
            <button className={`simple-icon-btn ${state.onionSkin ? 'active' : ''}`} title="Onion skin: show nearby frames" aria-label="Toggle onion skin" onClick={() => dispatch({ type: 'TOGGLE', key: 'onionSkin' })}><Icon name="onion" size={17} /></button>
            <button className={`simple-play-btn ${state.playing ? 'playing' : ''}`} title={state.playing ? 'Stop (Enter)' : 'Play (Enter)'} onClick={() => dispatch({ type: 'SET_PLAYING', playing: !state.playing })}>
              <Icon name={state.playing ? 'stop' : 'play'} size={16} />
              <span>{state.playing ? 'Stop' : 'Play'}</span>
            </button>
            <button className={`simple-icon-btn ${settings.playbackMode === 'loop' ? 'active' : ''}`} title={`Playback: ${PLAYBACK_LABELS[settings.playbackMode ?? 'loop']} — click to change`} aria-label={`Playback ${PLAYBACK_LABELS[settings.playbackMode ?? 'loop']}`} onClick={cyclePlayback}><Icon name="redo" size={17} /></button>
            <button className="simple-icon-btn" title={state.theme === 'dark' ? 'Switch to paper theme' : 'Switch to ink theme'} aria-label="Switch theme" onClick={() => dispatch({ type: 'SET_THEME', theme: state.theme === 'dark' ? 'light' : 'dark' })}><Icon name={state.theme === 'dark' ? 'sun' : 'moon'} size={17} /></button>
          </div>
          <button className="simple-pro-btn" title="Switch to Pro Mode" onClick={() => dispatch({ type: 'SET_MODE', mode: 'pro' })}><Icon name="pro" size={14} /> Pro</button>
          <button className="simple-export-btn" title="Export video, GIF and more" onClick={() => dispatch({ type: 'SET_PUBLISH_OPEN', open: true })}><Icon name="export" size={15} /> Export</button>
        </div>
      </header>

      <div className="simple-main">
        <div className="simple-stage-shell">
          <div className="simple-rail" role="toolbar" aria-label="Canvas helpers">
            <button
              data-sm-anchor
              className={`simple-rail-btn ${popover === 'layers' ? 'active' : ''}`}
              title="Layers"
              aria-label="Layers"
              onClick={() => setPopover(popover === 'layers' ? null : 'layers')}
            ><Icon name="layers" size={18} /></button>
            <button
              className={`simple-rail-btn ${state.onionSkin ? 'active' : ''}`}
              title="Onion skin"
              aria-label="Toggle onion skin"
              onClick={() => dispatch({ type: 'TOGGLE', key: 'onionSkin' })}
            ><Icon name="onion" size={18} /></button>
            <button
              className={`simple-rail-btn ${state.showGrid ? 'active' : ''}`}
              title="Paper grid"
              aria-label="Toggle grid"
              onClick={() => dispatch({ type: 'TOGGLE', key: 'showGrid' })}
            ><Icon name="grid" size={18} /></button>
            <button className="simple-rail-btn" title="Fit the paper in the window" aria-label="Fit stage" onClick={fitStage}><Icon name="center" size={18} /></button>
            <button className={`simple-rail-btn ${hintOpen ? 'active' : ''}`} title="Show the how-to note" aria-label="Toggle how-to note" onClick={() => setHintOpen(!hintOpen)}><Icon name="lightbulb" size={18} /></button>
          </div>

          <Stage compact />

          {hintOpen && (
            <aside className="simple-hint" key={tool}>
              <button className="simple-hint-close" title="Hide note" aria-label="Hide note" onClick={() => setHintOpen(false)}><Icon name="close" size={12} /></button>
              <span className="simple-hint-kicker">How to {activeTool.label.toLowerCase()}</span>
              <p>{activeTool.hint}</p>
              <button className="simple-hint-link" onClick={() => dispatch({ type: 'SET_TUTORIALS_OPEN', open: true })}>Show me a guide <Icon name="arrowRight" size={12} /></button>
            </aside>
          )}

          <div className="simple-zoom-pill" role="group" aria-label="Zoom">
            <button title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.25)}><Icon name="minus" size={12} /></button>
            <button className="simple-zoom-value" title="Reset zoom" onClick={fitStage}>{Math.round(state.zoom * 100)}%</button>
            <button title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.25)}><Icon name="plus" size={12} /></button>
          </div>

          {popover === 'layers' && (
            <div className="simple-popover simple-layer-pop" ref={layersRef} role="dialog" aria-label="Layers">
              <div className="simple-paper-tape" />
              <div className="simple-popover-head">
                <h2>Layers</h2>
                <button className="simple-popover-close" title="Close" aria-label="Close layers" onClick={() => setPopover(null)}><Icon name="close" size={12} /></button>
              </div>
              <div className="simple-layer-list">
                {[...project.layers].reverse().map((item) => (
                  <div key={item.id} className={`simple-layer-row ${item.id === layer?.id ? 'active' : ''}`}>
                    <button className="simple-layer-pick" onClick={() => dispatch({ type: 'SET_SELECTION', selection: { layerId: item.id, shapeId: null } })}>
                      <Icon name="layers" size={14} />
                      <span>{item.name}</span>
                    </button>
                    <button
                      className={`simple-layer-eye ${item.visible ? '' : 'off'}`}
                      title={item.visible ? 'Hide layer' : 'Show layer'}
                      aria-label={item.visible ? 'Hide layer' : 'Show layer'}
                      onClick={() => dispatch({ type: 'UPDATE_LAYER', layerId: item.id, patch: { visible: !item.visible } })}
                    ><Icon name={item.visible ? 'eye' : 'eyeOff'} size={14} /></button>
                  </div>
                ))}
              </div>
              <button className="simple-layer-add" onClick={() => dispatch({ type: 'ADD_LAYER' })}><Icon name="plus" size={13} /> Add layer</button>
            </div>
          )}
        </div>
      </div>

      <section className="simple-timeline" aria-label="Timeline">
        <div className="simple-timeline-top">
          <span className="simple-frame-readout">Frame <b>{currentFrame + 1}</b> / {project.totalFrames}</span>
          <input
            className="simple-scrub"
            type="range"
            min="0"
            max={Math.max(0, project.totalFrames - 1)}
            value={currentFrame}
            style={{ '--scrub': `${progress}%` } as CSSProperties}
            aria-label="Scrub timeline"
            onChange={(e) => jumpFrame(Number(e.target.value))}
          />
          <span className="simple-pose-count">{keyframeCount} {keyframeCount === 1 ? 'pose' : 'poses'}</span>
        </div>

        <div className="simple-timeline-controls">
          <button className="simple-tl-btn simple-tl-add" onClick={onAddPose}><Icon name="plus" size={14} /> Add pose</button>
          <button className={`simple-tl-btn ${kf && kf.tween !== 'none' ? 'active' : ''}`} title="Smoothly move from this pose to the next" onClick={toggleSmooth}><Icon name="sparkle" size={13} /> Smooth</button>
          <button className="simple-tl-btn" title="Duplicate this frame" onClick={() => dispatch({ type: 'DUPLICATE_FRAME' })}><Icon name="duplicateFrame" size={14} /> Duplicate</button>
          <button className="simple-tl-btn simple-tl-danger" title="Delete this frame" onClick={() => dispatch({ type: 'REMOVE_FRAME' })}><Icon name="trash" size={14} /></button>
          <span className="simple-tl-sep" />
          <button className="simple-tl-icon" title="Previous frame" aria-label="Previous frame" onClick={() => jumpFrame(currentFrame - 1)}><Icon name="stepBack" size={14} /></button>
          <button className={`simple-tl-icon ${state.playing ? 'active' : ''}`} title="Play / stop" aria-label="Play or stop" onClick={() => dispatch({ type: 'SET_PLAYING', playing: !state.playing })}><Icon name={state.playing ? 'stop' : 'play'} size={14} /></button>
          <button className="simple-tl-icon" title="Next frame" aria-label="Next frame" onClick={() => jumpFrame(currentFrame + 1)}><Icon name="stepForward" size={14} /></button>
          <span className="simple-tl-sep" />
          <button className={`simple-tl-btn ${state.onionSkin ? 'active' : ''}`} title="Show nearby frames under the drawing" onClick={() => dispatch({ type: 'TOGGLE', key: 'onionSkin' })}><Icon name="onion" size={14} /> Ghost</button>
          <button className={`simple-tl-btn ${settings.playbackMode === 'loop' ? 'active' : ''}`} title="Click to switch: loop, ping-pong, or play once" onClick={cyclePlayback}><Icon name="redo" size={13} /> {PLAYBACK_LABELS[settings.playbackMode ?? 'loop']}</button>
          <span className="simple-fps-pill">{project.fps} fps</span>
        </div>

        <div className="simple-frame-strip" ref={stripRef}>
          {frames.map((frame) => {
            const active = frame === currentFrame
            const hasKey = Boolean(layer?.frames[frame])
            return (
              <button
                key={frame}
                ref={active ? (el) => { activeFrameRef.current = el } : undefined}
                className={`simple-frame ${active ? 'active' : ''} ${hasKey ? 'has-key' : ''}`}
                title={`Go to frame ${frame + 1}${hasKey ? ' (pose)' : ''}`}
                onClick={() => jumpFrame(frame)}
              >
                <FrameThumb project={thumbProject} frame={frame} />
                <span className="simple-frame-num">{frame + 1}</span>
                {hasKey && <span className="simple-frame-key" aria-hidden="true" />}
              </button>
            )
          })}
          <button className="simple-frame simple-frame-new" onClick={onAddPose} title="Add a pose at the next frame">
            <Icon name="plus" size={18} />
            <span>New pose</span>
          </button>
        </div>
      </section>

      <footer className="simple-bottom">
        <div className="simple-dock" role="toolbar" aria-label="Drawing tools">
          {PRIMARY_TOOLS.map((item, index) => (
            <button
              key={item.id}
              className={`simple-dock-btn ${tool === item.id ? 'active' : ''}`}
              style={{ '--tilt': `${index % 2 ? 0.7 : -0.8}deg` } as CSSProperties}
              title={item.hint}
              onClick={() => chooseTool(item.id)}
            >
              <span className="simple-dock-icon"><Icon name={item.icon} size={22} /></span>
              <span className="simple-dock-label">{item.label}</span>
            </button>
          ))}
          <span className="simple-dock-sep" />
          <button
            data-sm-anchor
            className={`simple-dock-btn ${popover === 'color' ? 'active' : ''}`}
            style={{ '--tilt': '0.6deg' } as CSSProperties}
            title="Choose a color"
            onClick={() => setPopover(popover === 'color' ? null : 'color')}
          >
            <span className="simple-dock-icon"><span className="simple-color-dot" style={{ background: state.fillColor }} /></span>
            <span className="simple-dock-label">Color</span>
          </button>
          <button
            data-sm-anchor
            className={`simple-dock-btn ${popover === 'more' ? 'active' : ''}`}
            style={{ '--tilt': '-0.5deg' } as CSSProperties}
            title="More tools and settings"
            onClick={() => setPopover(popover === 'more' ? null : 'more')}
          >
            <span className="simple-dock-icon"><Icon name="settings" size={22} /></span>
            <span className="simple-dock-label">More</span>
          </button>
        </div>

        {popover === 'color' && (
          <div className="simple-popover simple-color-pop" ref={colorRef} role="dialog" aria-label="Color">
            <div className="simple-paper-tape" />
            <div className="simple-popover-head">
              <h2>Color</h2>
              <button className="simple-popover-close" title="Close" aria-label="Close color" onClick={() => setPopover(null)}><Icon name="close" size={12} /></button>
            </div>
            <div className="simple-swatches">
              {!COLORS.includes(state.fillColor) && (
                <button
                  className="active"
                  style={{ background: state.fillColor }}
                  title={state.fillColor}
                  aria-label={`Current fill color ${state.fillColor}`}
                  onClick={() => dispatch({ type: 'SET_FILL', color: state.fillColor })}
                />
              )}
              {COLORS.map((color) => (
                <button
                  key={color}
                  className={state.fillColor === color ? 'active' : ''}
                  style={{ background: color }}
                  title={color}
                  aria-label={`Fill color ${color}`}
                  onClick={() => dispatch({ type: 'SET_FILL', color })}
                />
              ))}
            </div>
            <div className="simple-color-fields">
              <label>Fill <input type="color" value={state.fillColor.startsWith('#') ? state.fillColor : '#2f2a25'} onChange={(e) => dispatch({ type: 'SET_FILL', color: e.target.value })} /></label>
              <label>Line <input type="color" value={state.strokeColor} onChange={(e) => dispatch({ type: 'SET_STROKE', color: e.target.value })} /></label>
            </div>
            <label className="simple-slider-row">
              <span>Line width <b>{state.strokeWidth}px</b></span>
              <input type="range" min="1" max="24" value={state.strokeWidth} onChange={(e) => dispatch({ type: 'SET_STROKE_WIDTH', width: Number(e.target.value) })} />
            </label>
          </div>
        )}

        {popover === 'more' && (
          <div className="simple-popover simple-more-pop" ref={moreRef} role="dialog" aria-label="More tools">
            <div className="simple-paper-tape" />
            <div className="simple-popover-head">
              <h2>Studio box</h2>
              <button className="simple-popover-close" title="Close" aria-label="Close more tools" onClick={() => setPopover(null)}><Icon name="close" size={12} /></button>
            </div>

            <div className="simple-more-tools">
              {SIMPLE_TOOLS.map((item) => (
                <button key={item.id} className={tool === item.id ? 'active' : ''} title={item.hint} onClick={() => chooseTool(item.id)}>
                  <Icon name={item.icon} size={17} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>

            <div className="simple-more-columns">
              <section>
                <h3>Brush box</h3>
                <div className="simple-brush-chips">
                  {KRITA_CATEGORY_CHIPS.map((chip) => (
                    <button
                      key={chip.category}
                      className={activeCategory === chip.category ? 'active' : ''}
                      style={{ '--chip-color': chip.color } as CSSProperties}
                      onClick={() => {
                        const first = BRUSHES.find((brush) => brushCategory(brush) === chip.category)
                        if (first) chooseBrush(first.id)
                      }}
                    >{chip.label}</button>
                  ))}
                </div>
                <label className="simple-slider-row">
                  <span>Brush size <b>{brushSize}px</b></span>
                  <input type="range" min="1" max="80" value={brushSize} onChange={(e) => setToolSetting(tool === 'eraser' ? 'eraserSize' : 'brushSize', Number(e.target.value))} />
                </label>
                <label className="simple-slider-row">
                  <span>Smoothing <b>{Math.round(settings.smoothing * 100)}%</b></span>
                  <input type="range" min="0" max="0.9" step="0.05" value={settings.smoothing} onChange={(e) => setToolSetting('smoothing', Number(e.target.value))} />
                </label>
                <label className="simple-slider-row">
                  <span>Onion range <b>{state.onionRange}</b></span>
                  <input type="range" min="1" max="5" value={state.onionRange} onChange={(e) => dispatch({ type: 'SET_ONION_RANGE', range: Number(e.target.value) })} />
                </label>
                <label className="simple-check-row">
                  <input type="checkbox" checked={state.onionKeyframesOnly} onChange={() => dispatch({ type: 'TOGGLE', key: 'onionKeyframesOnly' })} />
                  <span>Ghost poses only</span>
                </label>
              </section>

              <section>
                <h3>Quick edit</h3>
                {shape ? (
                  <>
                    {shape.type === 'text' && (
                      <>
                        <label className="simple-text-field">
                          <span>Words</span>
                          <textarea
                            rows={2}
                            value={shape.text ?? ''}
                            onChange={(e) => patchShape({ text: e.target.value })}
                          />
                        </label>
                        <label className="simple-slider-row">
                          <span>Font size <b>{Math.round(shape.fontSize ?? 28)}px</b></span>
                          <input
                            type="range" min="8" max="140"
                            value={shape.fontSize ?? 28}
                            onChange={(e) => patchShape({ fontSize: Number(e.target.value) })}
                          />
                        </label>
                        <div className="simple-text-style">
                          <button className={shape.fontBold ? 'active' : ''} onClick={() => patchShape({ fontBold: !shape.fontBold })}><b>B</b></button>
                          <button className={shape.fontItalic ? 'active' : ''} onClick={() => patchShape({ fontItalic: !shape.fontItalic })}><i>I</i></button>
                        </div>
                      </>
                    )}
                    <label className="simple-slider-row">
                      <span>Opacity <b>{Math.round(shape.opacity * 100)}%</b></span>
                      <input type="range" min="0.1" max="1" step="0.05" value={shape.opacity} onChange={(e) => patchShape({ opacity: Number(e.target.value) })} />
                    </label>
                    <label className="simple-slider-row">
                      <span>Rotate <b>{Math.round(shape.rotation)}°</b></span>
                      <input type="range" min="-180" max="180" value={shape.rotation} onChange={(e) => patchShape({ rotation: Number(e.target.value) })} />
                    </label>
                    <button className="simple-make-move" onClick={makeItMove}><Icon name="sparkle" size={14} /> Make it move</button>
                    <div className="simple-edit-actions">
                      <button onClick={() => dispatch({ type: 'DUPLICATE_SHAPE', layerId: layer!.id, shapeId: shape.id })}><Icon name="copy" size={13} /> Copy</button>
                      <button onClick={growShape}>Bigger</button>
                      <button className="danger" onClick={() => dispatch({ type: 'DELETE_SHAPE', layerId: layer!.id, shapeId: shape.id })}><Icon name="trash" size={13} /> Delete</button>
                    </div>
                  </>
                ) : (
                  <p className="simple-more-empty">Pick something on the paper with Select, or draw a shape, and its quick edits will appear here.</p>
                )}
                <div className="simple-more-links">
                  <button onClick={() => dispatch({ type: 'SET_TUTORIALS_OPEN', open: true })}><Icon name="book" size={14} /> Guides</button>
                  <button onClick={() => dispatch({ type: 'SET_PREFERENCES_OPEN', open: true })}><Icon name="settings" size={14} /> Preferences</button>
                  <button onClick={() => dispatch({ type: 'SET_THEME', theme: state.theme === 'dark' ? 'light' : 'dark' })}><Icon name={state.theme === 'dark' ? 'sun' : 'moon'} size={14} /> {state.theme === 'dark' ? 'Paper' : 'Dark'} theme</button>
                  <button onClick={publishHTML}><Icon name="export" size={14} /> Publish HTML</button>
                  <button onClick={() => dispatch({ type: 'SET_MODE', mode: 'pro' })}><Icon name="pro" size={14} /> Pro Mode</button>
                </div>
              </section>
            </div>

            <div className="simple-more-extra">
              <section>
                <h3>Paper</h3>
                <div className="simple-paper-swatches">
                  {PAPER_COLORS.map((paper) => (
                    <button
                      key={paper.color}
                      className={project.backgroundColor.toLowerCase() === paper.color.toLowerCase() ? 'active' : ''}
                      style={{ background: paper.color }}
                      title={`${paper.label} paper`}
                      aria-label={`${paper.label} paper`}
                      onClick={() => setPaper(paper.color)}
                    />
                  ))}
                </div>
              </section>
              <section>
                <h3>Mirror drawing</h3>
                <div className="simple-brush-chips">
                  {SYMMETRY_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      className={(settings.symmetry ?? 'off') === option.value ? 'active' : ''}
                      onClick={() => setSymmetry(option.value)}
                    >{option.label}</button>
                  ))}
                </div>
              </section>
              <section className="simple-rig">
                <h3>Armature</h3>
                <div className="simple-brush-chips">
                  <button className={settings.poseMode === 'character' ? 'active' : ''} onClick={() => dispatch({ type: 'SET_TOOL_SETTING', key: 'poseMode', value: 'character' })}>Whole character</button>
                  <button className={settings.poseMode === 'part' ? 'active' : ''} onClick={() => dispatch({ type: 'SET_TOOL_SETTING', key: 'poseMode', value: 'part' })}>Single part</button>
                  <button className={state.showBones ? 'active' : ''} onClick={() => dispatch({ type: 'TOGGLE', key: 'showBones' })}>Show bones</button>
                </div>
                <div className="simple-rig-grid">
                  <button onClick={() => dispatch({ type: 'BIND_SHAPES_TO_BONES' })}><Icon name="layers" size={13} /> Bind artwork</button>
                  <button disabled={!shape || !bone} onClick={() => shape && bone && dispatch({ type: 'ATTACH_SHAPE', shapeId: shape.id, boneId: bone.id })}><Icon name="link" size={13} /> Attach shape</button>
                  <button className="danger" disabled={!bone} onClick={() => bone && dispatch({ type: 'DELETE_BONE', boneId: bone.id })}><Icon name="trash" size={13} /> Delete bone</button>
                </div>
                {bone ? (
                  <>
                    <p className="simple-rig-name"><b>{bone.name}</b> · {Math.round(Math.hypot(bone.x2 - bone.x1, bone.y2 - bone.y1))} px · {Math.round((Math.atan2(bone.y2 - bone.y1, bone.x2 - bone.x1) * 180) / Math.PI)}°</p>
                    <label className="simple-check-row">
                      <input type="checkbox" checked={!!bone.rotationEnabled} onChange={(e) => patchBone({ rotationEnabled: e.target.checked })} />
                      <span>Limit rotation</span>
                    </label>
                    <div className="simple-num-row">
                      <label>Min <input type="number" min={-360} max={0} value={Math.round(bone.rotationMin ?? -90)} onChange={(e) => patchBone({ rotationMin: Number(e.target.value), rotationEnabled: true })} /></label>
                      <label>Max <input type="number" min={0} max={360} value={Math.round(bone.rotationMax ?? 90)} onChange={(e) => patchBone({ rotationMax: Number(e.target.value), rotationEnabled: true })} /></label>
                    </div>
                  </>
                ) : (
                  <p className="simple-more-empty">Draw bones with the Bones tool, then press <b>Bind artwork</b> so a drawing follows its limb.</p>
                )}
              </section>
              <section>
                <h3>Speed</h3>
                <label className="simple-slider-row">
                  <span>Frames per second <b>{project.fps}</b></span>
                  <input
                    type="range" min="6" max="30"
                    value={project.fps}
                    onChange={(e) => dispatch({ type: 'SET_PROJECT_PROP', prop: 'fps', value: Number(e.target.value) })}
                  />
                </label>
              </section>
            </div>

            <p className="simple-more-tip"><b>Tip:</b> press <kbd>Enter</kbd> to play, <kbd>F6</kbd> for the next pose, and <kbd>Ctrl+Z</kbd> to undo.</p>
          </div>
        )}
      </footer>
    </div>
  )
}

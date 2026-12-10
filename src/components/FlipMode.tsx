import { useEffect, useRef, useState } from 'react'
import { BRUSHES, brushCategory, getBrush } from '../brushes'
import { Icon } from '../Icon'
import { addPose } from '../poseActions'
import { useStore } from '../store'
import { FrameThumb } from './FrameThumb'
import { SkinSwitch } from './SkinSwitch'
import { Stage } from './Stage'
import { WindowControls } from './WindowControls'
import { WorkspaceSwitch } from './WorkspaceSwitch'
import type { Layer, ToolId } from '../types'

const FLIP_COLORS = ['#1f2430', '#ffffff', '#ff5a45', '#ff9f43', '#ffd93d', '#4cd964', '#34c3a6', '#2f8cff', '#7b61ff', '#ff5fa2', '#a06a4a', '#ff8a5c']

const brushByName = (needle: string, fallback = 'basic-pen') =>
  BRUSHES.find((brush) => brush.name.toLowerCase().includes(needle))?.id ?? fallback

const FLIP_TOOLS: {
  key: string
  label: string
  icon: string
  tool: ToolId
  brushId?: string
  size?: number
}[] = [
  { key: 'pencil', label: 'Pencil', icon: 'pencil', tool: 'pencil', brushId: 'basic-pen' },
  { key: 'eraser', label: 'Eraser', icon: 'eraser', tool: 'eraser' },
  { key: 'select', label: 'Select', icon: 'selection', tool: 'selection' },
  { key: 'fill', label: 'Fill', icon: 'paintBucket', tool: 'paintBucket' },
  { key: 'marker', label: 'Marker', icon: 'marker', tool: 'brush', brushId: brushByName('glazing round', 'basic-pen'), size: 16 },
  { key: 'inkpen', label: 'Ink Pen', icon: 'inkPen', tool: 'brush', brushId: 'basic-pen-fine' },
  { key: 'crayon', label: 'Crayon', icon: 'crayon', tool: 'brush', brushId: brushByName('textured crease', 'basic-pen'), size: 10 },
  { key: 'spray', label: 'Spray', icon: 'spray', tool: 'brush', brushId: brushByName('splatters', 'basic-pen'), size: 28 },
  { key: 'watercolor', label: 'Watercolor', icon: 'watercolor', tool: 'brush', brushId: brushByName('water edges', 'basic-pen'), size: 24 },
  { key: 'charcoal', label: 'Charcoal', icon: 'charcoal', tool: 'brush', brushId: brushByName('charcoal', 'basic-pen'), size: 18 },
  { key: 'calligraphy', label: 'Calligraphy', icon: 'calligraphy', tool: 'brush', brushId: brushByName('bristle flat', 'basic-pen'), size: 14 },
]

type FlipPopover = 'brush' | 'color' | 'more' | null

function FlipLayerCard({ item, active }: { item: Layer; active: boolean }) {
  const { dispatch } = useStore()
  const opacity = item.opacity ?? 1
  return (
    <div className={`flip-layer ${active ? 'active' : ''}`}>
      <div className="flip-layer-main">
        <button
          className="flip-layer-icon"
          title={item.visible ? 'Hide layer' : 'Show layer'}
          onClick={() => dispatch({ type: 'UPDATE_LAYER', layerId: item.id, patch: { visible: !item.visible } })}
        ><Icon name={item.visible ? 'eye' : 'eyeOff'} size={15} /></button>
        <button
          className="flip-layer-icon"
          title={item.locked ? 'Unlock layer' : 'Lock layer'}
          onClick={() => dispatch({ type: 'UPDATE_LAYER', layerId: item.id, patch: { locked: !item.locked } })}
        ><Icon name={item.locked ? 'lock' : 'unlock'} size={13} /></button>
        <button className="flip-layer-name" onClick={() => dispatch({ type: 'SET_SELECTION', selection: { layerId: item.id, shapeId: null } })}>
          <b>{item.name}</b>
          <span>Normal · {Math.round(opacity * 100)}%</span>
        </button>
        <button className="flip-layer-dots" title="Layer options"><Icon name="dots" size={14} /></button>
      </div>
      <div className="flip-layer-opacity">
        <Icon name="watercolor" size={13} />
        <input
          type="range" min="0.05" max="1" step="0.05"
          value={opacity}
          aria-label={`${item.name} opacity`}
          onChange={(e) => dispatch({ type: 'UPDATE_LAYER', layerId: item.id, patch: { opacity: Number(e.target.value) } })}
        />
        <b>{Math.round(opacity * 100)}<small>%</small></b>
      </div>
    </div>
  )
}

export function FlipMode() {
  const { state, dispatch } = useStore()
  const { project, currentFrame, tool, toolSettings: settings } = state
  const layer = project.layers.find((l) => l.id === state.selection.layerId) ?? project.layers[0]
  const [popover, setPopover] = useState<FlipPopover>(null)
  const [thumbProject, setThumbProject] = useState(project)
  const [flipGrid, setFlipGrid] = useState(true)
  const [flipBones, setFlipBones] = useState(false)
  const activeCardRef = useRef<HTMLButtonElement | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const rotoRef = useRef<HTMLVideoElement | null>(null)
  const bgInputRef = useRef<HTMLInputElement | null>(null)
  const rotoInputRef = useRef<HTMLInputElement | null>(null)
  const audioInputRef = useRef<HTMLInputElement | null>(null)
  const directionRef = useRef(1)

  useEffect(() => {
    const timer = window.setTimeout(() => setThumbProject(project), 220)
    return () => window.clearTimeout(timer)
  }, [project])

  useEffect(() => {
    activeCardRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [currentFrame])

  // Playback clock lives here because the Pro Timeline panel is not mounted.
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

  // Audio track: one clip starting on a chosen frame, with live play/stop.
  useEffect(() => {
    if (!state.audioTrack) {
      audioRef.current?.pause()
      audioRef.current = null
      return
    }
    const audio = new Audio(state.audioTrack.src)
    audio.volume = state.audioTrack.volume
    audio.muted = state.audioTrack.muted
    audioRef.current = audio
    return () => {
      audio.pause()
      audioRef.current = null
    }
  }, [state.audioTrack?.src])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !state.audioTrack) return
    audio.volume = state.audioTrack.volume
    audio.muted = state.audioTrack.muted
  }, [state.audioTrack?.volume, state.audioTrack?.muted])

  useEffect(() => {
    const audio = audioRef.current
    if (!audio || !state.audioTrack) return
    if (state.playing) {
      const offset = Math.max(0, (currentFrame - state.audioTrack.startFrame) / Math.max(1, project.fps))
      try { audio.currentTime = offset } catch { /* not seekable yet */ }
      void audio.play().catch(() => {})
    } else {
      audio.pause()
    }
    // Only start/stop with playback; frame changes must not restart the clip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.playing])

  // Keep the rotoscope guide on the matching video frame.
  useEffect(() => {
    const video = rotoRef.current
    if (!video || !state.rotoscope) return
    const time = currentFrame / Math.max(1, project.fps)
    if (Number.isFinite(video.duration) && time > video.duration) return
    if (Math.abs(video.currentTime - time) > 0.02) {
      try { video.currentTime = time } catch { /* metadata not ready */ }
    }
  }, [currentFrame, project.fps, state.rotoscope?.src])

  const isBrushActive = (item: (typeof FLIP_TOOLS)[number]) => {
    if (item.tool !== tool) return false
    if (item.tool !== 'brush') return true
    return settings.brushId === item.brushId
  }

  const chooseTool = (item: (typeof FLIP_TOOLS)[number]) => {
    dispatch({ type: 'SET_TOOL', tool: item.tool })
    if (item.brushId) dispatch({ type: 'SET_TOOL_SETTING', key: 'brushId', value: item.brushId })
    if (item.size) dispatch({ type: 'SET_TOOL_SETTING', key: 'brushSize', value: item.size })
    setPopover(null)
  }

  const jump = (frame: number) => dispatch({ type: 'SET_CURRENT_FRAME', frame: Math.max(0, Math.min(project.totalFrames - 1, frame)) })
  const onAddPose = () => addPose({ dispatch, currentFrame, totalFrames: project.totalFrames, speed: settings.poseSpeed })
  const activeTool = FLIP_TOOLS.find(isBrushActive)
  const activeBrush = getBrush(settings.brushId)
  const sizeValue = tool === 'eraser' ? settings.eraserSize : settings.brushSize
  const canvasW = project.width * state.zoom
  const canvasH = project.height * state.zoom

  const goBack = () => {
    const saved = localStorage.getItem('animate-flip-return')
    dispatch({ type: 'SET_MODE', mode: saved === 'pro' || saved === 'paperPro' || saved === 'simpleNormal' ? saved : 'simple' })
  }

  const cyclePlayback = () => {
    const order = ['loop', 'pingpong', 'once'] as const
    const current = settings.playbackMode ?? 'loop'
    const next = order[(order.indexOf(current) + 1) % order.length]
    dispatch({ type: 'SET_TOOL_SETTING', key: 'playbackMode', value: next })
    if (state.loop !== (next === 'loop')) dispatch({ type: 'TOGGLE', key: 'loop' })
  }

  const setFrameBackground = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const src = String(reader.result)
      const img = new Image()
      img.onload = () => {
        const scale = Math.min(project.width / img.naturalWidth, project.height / img.naturalHeight, 1)
        const width = Math.max(20, img.naturalWidth * scale)
        const height = Math.max(20, img.naturalHeight * scale)
        dispatch({
          type: 'SET_BACKGROUND_IMAGE',
          value: {
            src, name: file.name, opacity: 0.85,
            x: (project.width - width) / 2, y: (project.height - height) / 2,
            width, height, rotation: 0,
          },
        })
      }
      img.src = src
    }
    reader.readAsDataURL(file)
  }

  const setRotoscope = (file: File) => {
    const src = URL.createObjectURL(file)
    dispatch({
      type: 'SET_ROTOSCOPE',
      value: {
        src, name: file.name, opacity: 0.45, visible: true,
        includeInExport: false, offsetX: 0, offsetY: 0, scale: 1,
      },
    })
  }

  const setAudio = (file: File) => {
    const src = URL.createObjectURL(file)
    const audio = new Audio(src)
    audio.addEventListener('loadedmetadata', () => {
      dispatch({
        type: 'SET_AUDIO_TRACK',
        value: { src, name: file.name, duration: audio.duration || 0, volume: 0.8, muted: false, startFrame: currentFrame },
      })
    })
  }

  return (
    <div className="flip-shell">
      <header className="flip-topbar">
        <button className="flip-back" title="Back" aria-label="Back" onClick={goBack}>
          <Icon name="back" size={22} />
        </button>

        <div className="flip-switches">
          <WorkspaceSwitch className="flip-workspace-switch" />
          <SkinSwitch className="flip-skin-switch" />
        </div>

        <div className="flip-top-actions">
          <div className="flip-undo-group">
            <button title="Undo (Ctrl+Z)" onClick={() => dispatch({ type: 'UNDO' })}><Icon name="undo" size={20} /></button>
            <button title="Redo (Ctrl+Shift+Z)" onClick={() => dispatch({ type: 'REDO' })}><Icon name="redo" size={20} /></button>
          </div>
          <div className="flip-undo-group flip-pad-group">
            <button title="Draw on your iPad" aria-label="iPad drawing pad" onClick={() => dispatch({ type: 'SET_DRAWING_PAD_OPEN', open: true })}><Icon name="tablet" size={20} /></button>
          </div>

          <div className="flip-brush-group">
            <button
              className={`flip-brush-btn ${popover === 'brush' ? 'active' : ''}`}
              title="Brush settings"
              onClick={() => setPopover(popover === 'brush' ? null : 'brush')}
            ><Icon name={activeTool?.icon ?? 'brush'} size={21} /></button>
            <button
              className={`flip-more-btn ${popover === 'more' ? 'active' : ''}`}
              title="More studio tools"
              onClick={() => setPopover(popover === 'more' ? null : 'more')}
            ><Icon name="dots" size={19} /></button>
          </div>

          <button className={`flip-play ${state.playing ? 'playing' : ''}`} title={state.playing ? 'Stop' : 'Play'} onClick={() => dispatch({ type: 'SET_PLAYING', playing: !state.playing })}>
            <Icon name={state.playing ? 'stop' : 'play'} size={16} />
            <span>{state.playing ? 'STOP' : 'PLAY'}</span>
          </button>

          <div className="flip-transport-group">
            <button title={`Playback: ${settings.playbackMode ?? 'loop'}`} onClick={cyclePlayback}><Icon name="loop" size={20} /></button>
            <button title={state.audioTrack?.muted ? 'Unmute' : 'Mute'} onClick={() => state.audioTrack && dispatch({ type: 'SET_AUDIO_TRACK', value: { ...state.audioTrack, muted: !state.audioTrack.muted } })}>
              <Icon name={state.audioTrack?.muted ? 'mute' : 'volume'} size={20} />
            </button>
          </div>

          <button className="flip-export" title="Export animation" onClick={() => dispatch({ type: 'SET_PUBLISH_OPEN', open: true })}><Icon name="export" size={20} /></button>
          <WindowControls />
        </div>
      </header>

      <div className="flip-body">
        <aside className="flip-rail">
          <small className="flip-rail-label">DRAW</small>
          {FLIP_TOOLS.map((item) => (
            <button key={item.key} className={`flip-tool ${isBrushActive(item) ? 'active' : ''}`} onClick={() => chooseTool(item)}>
              <span className="flip-tool-icon"><Icon name={item.icon} size={22} /></span>
              <span className="flip-tool-label">{item.label}</span>
            </button>
          ))}

          <button className="flip-tool" onClick={() => setPopover('brush')}>
            <span className="flip-tool-icon"><Icon name="styles" size={22} /></span>
            <span className="flip-tool-label">Styles</span>
          </button>
          <button className="flip-tool flip-color-tool" onClick={() => setPopover('color')}>
            <span className="flip-swatch" style={{ background: state.fillColor }} />
            <span className="flip-tool-label">Color</span>
          </button>
          <button className="flip-tool" onClick={() => setPopover('brush')}>
            <span className="flip-tool-icon"><Icon name="sliders" size={22} /></span>
            <span className="flip-tool-label">Brush</span>
          </button>

          <small className="flip-rail-label flip-canvas-label">CANVAS</small>
          <div className="flip-canvas-toggles">
            <button
              className={state.audioTrack && !state.audioTrack.muted ? 'active' : ''}
              title={state.audioTrack ? (state.audioTrack.muted ? 'Unmute sound' : 'Mute sound') : 'No sound yet'}
              onClick={() => state.audioTrack && dispatch({ type: 'SET_AUDIO_TRACK', value: { ...state.audioTrack, muted: !state.audioTrack.muted } })}
            ><Icon name={state.audioTrack?.muted ? 'mute' : 'speaker'} size={17} /></button>
            <button className={flipGrid ? 'active' : ''} title="Toggle grid" onClick={() => setFlipGrid(!flipGrid)}><Icon name="grid" size={17} /></button>
            <button className={state.onionSkin ? 'active' : ''} title="Toggle onion skin" onClick={() => dispatch({ type: 'TOGGLE', key: 'onionSkin' })}><Icon name="eye" size={17} /></button>
          </div>
        </aside>

        <main className="flip-stage">
          <Stage compact showGrid={flipGrid} showBones={flipBones} />

          {state.rotoscope?.visible && (
            <div
              className="flip-roto"
              style={{
                width: canvasW, height: canvasH,
                transform: `translate(calc(-50% + ${state.pan.x}px), calc(-50% + ${state.pan.y}px))`,
                opacity: state.rotoscope.opacity,
              }}
            >
              <video
                ref={rotoRef}
                src={state.rotoscope.src}
                muted
                playsInline
                style={{ transform: `translate(${state.rotoscope.offsetX * state.zoom}px, ${state.rotoscope.offsetY * state.zoom}px) scale(${state.rotoscope.scale})` }}
              />
            </div>
          )}

          <div
            className="flip-floating-size"
            style={{ left: `max(10px, calc(50% - ${canvasW / 2 + 34}px))`, top: `max(14px, calc(50% - ${canvasH / 2 + 40}px))` }}
            title={activeTool ? `${activeTool.label} · ${sizeValue}px` : `${sizeValue}px`}
            onClick={() => setPopover('brush')}
          >
            <Icon name={activeTool?.icon ?? 'brush'} size={18} />
            <i />
            <i />
          </div>
          <div className="flip-stage-dots" aria-hidden="true"><i /><i /></div>
          <button className="flip-zoom" title="Fit the paper" onClick={() => { dispatch({ type: 'SET_ZOOM', zoom: 1 }); dispatch({ type: 'SET_PAN', pan: { x: 0, y: 0 } }) }}>
            <span className="flip-zoom-chevron"><Icon name="chevronUp" size={12} /></span>
            <span>{Math.round(state.zoom * 100)}<small>%</small></span>
          </button>
        </main>

        <aside className="flip-panel">
          <div className="flip-actions-row">
            <button className="flip-add-frame" title="Add frame" onClick={onAddPose}><Icon name="plus" size={20} /></button>
            <div className="flip-action-group">
              <button title="Duplicate frame" onClick={() => dispatch({ type: 'DUPLICATE_FRAME' })}><Icon name="duplicateFrame" size={18} /></button>
              <button title="Delete frame" onClick={() => dispatch({ type: 'REMOVE_FRAME' })}><Icon name="trash" size={18} /></button>
              <button className="flip-auto-btn" title="Auto inbetweens" onClick={() => dispatch({ type: 'AUTO_INBETWEEN', layerId: layer?.id, count: 2 })}>
                <Icon name="magic" size={18} />
                <span className="flip-pro-badge">PRO</span>
              </button>
              <button title="Add music or voice over" onClick={() => audioInputRef.current?.click()}><Icon name="speaker" size={18} /></button>
            </div>
          </div>

          <div className="flip-actions-row flip-actions-row2">
            <div className="flip-action-group">
              <button title="Copy frame" onClick={() => dispatch({ type: 'COPY_FRAME' })}><Icon name="copy" size={17} /></button>
              <button title="Paste frame" onClick={() => dispatch({ type: 'PASTE_FRAME' })}><Icon name="paste" size={17} /></button>
            </div>
            <div className="flip-frame-nav">
              <button title="Previous frame" onClick={() => jump(currentFrame - 1)}><Icon name="stepBack" size={14} /></button>
              <b>{currentFrame + 1}/{project.totalFrames}</b>
              <button title="Next frame" onClick={() => jump(currentFrame + 1)}><Icon name="stepForward" size={14} /></button>
            </div>
          </div>

          {state.onionSkin && (
            <div className="flip-onion-note">
              <Icon name="copy" size={11} />
              onion from frame {Math.max(1, currentFrame + 1 - Math.max(1, state.onionRange))}
            </div>
          )}

          <div className="flip-frame-list">
            {Array.from({ length: project.totalFrames }, (_, frame) => {
              const kf = layer?.frames[frame]
              const label = kf?.label
              const active = frame === currentFrame
              const hasAudio = Boolean(state.audioTrack && state.audioTrack.startFrame === frame)
              return (
                <button
                  key={frame}
                  ref={active ? (el) => { activeCardRef.current = el } : undefined}
                  className={`flip-frame-card ${active ? 'active' : ''}`}
                  onClick={() => jump(frame)}
                  title={`Go to frame ${frame + 1}`}
                >
                  <span className="flip-frame-thumb">
                    <FrameThumb project={thumbProject} frame={frame} className="flip-thumb-canvas" width={54} height={46} />
                    <i>{frame + 1}</i>
                  </span>
                  <span className="flip-frame-copy">
                    <b>{label || `Frame ${frame + 1}`}</b>
                    {kf && <small><i className="flip-key-dot" />{label ? `Frame ${frame + 1}` : 'Pose'}</small>}
                    {hasAudio && (
                      <small className="flip-audio-line">
                        <Icon name="music" size={10} />
                        {state.audioTrack?.name}
                      </small>
                    )}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flip-speed">
            <div className="flip-speed-head"><span>Speed</span><b>{project.fps}fps</b></div>
            <div className="flip-speed-control">
              <button title="Slower" onClick={() => dispatch({ type: 'SET_PROJECT_PROP', prop: 'fps', value: Math.max(6, project.fps - 1) })}><Icon name="minus" size={11} /></button>
              <input
                type="range" min="6" max="30"
                value={project.fps}
                aria-label="Frames per second"
                onChange={(e) => dispatch({ type: 'SET_PROJECT_PROP', prop: 'fps', value: Number(e.target.value) })}
              />
              <button title="Faster" onClick={() => dispatch({ type: 'SET_PROJECT_PROP', prop: 'fps', value: Math.min(30, project.fps + 1) })}><Icon name="plus" size={11} /></button>
            </div>
          </div>

          <div className="flip-layers">
            <div className="flip-layers-head">
              <span>Layers</span>
              <button className="flip-add-layer" onClick={() => dispatch({ type: 'ADD_LAYER' })}><Icon name="plus" size={12} /> Add</button>
              <span className="flip-layers-pro">PRO</span>
            </div>
            <div className="flip-layer-list">
              {[...project.layers].reverse().map((item) => (
                <FlipLayerCard key={item.id} item={item} active={item.id === layer?.id} />
              ))}
            </div>
          </div>
        </aside>
      </div>

      {popover === 'brush' && (
        <div className="flip-popover flip-pop-brush" role="dialog" aria-label="Brush settings">
          <div className="flip-pop-head"><b>Brush</b><button onClick={() => setPopover(null)}><Icon name="close" size={12} /></button></div>
          <p className="flip-pop-brush-name">{activeBrush.name}</p>
          <label>Size <b>{settings.brushSize}px</b>
            <input type="range" min="1" max="80" value={settings.brushSize} onChange={(e) => dispatch({ type: 'SET_TOOL_SETTING', key: 'brushSize', value: Number(e.target.value) })} />
          </label>
          <label>Smoothing <b>{Math.round(settings.smoothing * 100)}%</b>
            <input type="range" min="0" max="0.9" step="0.05" value={settings.smoothing} onChange={(e) => dispatch({ type: 'SET_TOOL_SETTING', key: 'smoothing', value: Number(e.target.value) })} />
          </label>
          <label>Eraser <b>{settings.eraserSize}px</b>
            <input type="range" min="2" max="80" value={settings.eraserSize} onChange={(e) => dispatch({ type: 'SET_TOOL_SETTING', key: 'eraserSize', value: Number(e.target.value) })} />
          </label>
          <div className="flip-pop-chips">
            {['Pencils & Lineart', 'Brushes & Glazing', 'Textured Brushes', 'Water', 'Textures & Effects'].map((category) => {
              const first = BRUSHES.find((brush) => brushCategory(brush) === category)
              if (!first) return null
              return <button key={category} onClick={() => dispatch({ type: 'SET_TOOL_SETTING', key: 'brushId', value: first.id })}>{category.split(' ')[0]}</button>
            })}
          </div>
        </div>
      )}

      {popover === 'color' && (
        <div className="flip-popover flip-pop-color" role="dialog" aria-label="Color">
          <div className="flip-pop-head"><b>Color</b><button onClick={() => setPopover(null)}><Icon name="close" size={12} /></button></div>
          <div className="flip-pop-swatches">
            {FLIP_COLORS.map((color) => (
              <button key={color} className={state.fillColor === color ? 'active' : ''} style={{ background: color }} onClick={() => dispatch({ type: 'SET_FILL', color })} aria-label={color} />
            ))}
          </div>
          <div className="flip-pop-fields">
            <label>Fill <input type="color" value={state.fillColor} onChange={(e) => dispatch({ type: 'SET_FILL', color: e.target.value })} /></label>
            <label>Line <input type="color" value={state.strokeColor} onChange={(e) => dispatch({ type: 'SET_STROKE', color: e.target.value })} /></label>
          </div>
        </div>
      )}

      {popover === 'more' && (
        <div className="flip-popover flip-pop-more" role="dialog" aria-label="Studio extras">
          <div className="flip-pop-head"><b>Studio extras</b><button onClick={() => setPopover(null)}><Icon name="close" size={12} /></button></div>

          <section>
            <h4>Rotoscope</h4>
            {state.rotoscope ? (
              <>
                <p className="flip-pop-file">{state.rotoscope.name}</p>
                <label>Video opacity <b>{Math.round(state.rotoscope.opacity * 100)}%</b>
                  <input type="range" min="0.05" max="1" step="0.05" value={state.rotoscope.opacity} onChange={(e) => dispatch({ type: 'SET_ROTOSCOPE', value: { ...state.rotoscope!, opacity: Number(e.target.value) } })} />
                </label>
                <label className="flip-pop-row"><input type="checkbox" checked={state.rotoscope.visible} onChange={(e) => dispatch({ type: 'SET_ROTOSCOPE', value: { ...state.rotoscope!, visible: e.target.checked } })} /> Show guide</label>
                <label className="flip-pop-row"><input type="checkbox" checked={state.rotoscope.includeInExport} onChange={(e) => dispatch({ type: 'SET_ROTOSCOPE', value: { ...state.rotoscope!, includeInExport: e.target.checked } })} /> Include in export</label>
                <button className="flip-pop-danger" onClick={() => dispatch({ type: 'SET_ROTOSCOPE', value: null })}>Remove video</button>
              </>
            ) : (
              <button className="flip-pop-wide" onClick={() => rotoInputRef.current?.click()}><Icon name="film" size={15} /> Import a video to trace</button>
            )}
          </section>

          <section>
            <h4>Frame background</h4>
            {project.backgroundImage ? (
              <>
                <p className="flip-pop-file">{project.backgroundImage.name}</p>
                <label>Opacity <b>{Math.round(project.backgroundImage.opacity * 100)}%</b>
                  <input type="range" min="0.05" max="1" step="0.05" value={project.backgroundImage.opacity} onChange={(e) => dispatch({ type: 'SET_BACKGROUND_IMAGE', value: { ...project.backgroundImage!, opacity: Number(e.target.value) } })} />
                </label>
                <button className="flip-pop-danger" onClick={() => dispatch({ type: 'SET_BACKGROUND_IMAGE', value: null })}>Remove background</button>
              </>
            ) : (
              <button className="flip-pop-wide" onClick={() => bgInputRef.current?.click()}><Icon name="image" size={15} /> Put a picture behind the frames</button>
            )}
          </section>

          <section>
            <h4>Auto inbetweens</h4>
            <p className="flip-pop-note">Fill the current pose span with evenly spaced drawings.</p>
            <div className="flip-pop-split">
              <button onClick={() => dispatch({ type: 'AUTO_INBETWEEN', layerId: layer?.id, count: 1 })}>1</button>
              <button onClick={() => dispatch({ type: 'AUTO_INBETWEEN', layerId: layer?.id, count: 2 })}>2</button>
              <button onClick={() => dispatch({ type: 'AUTO_INBETWEEN', layerId: layer?.id, count: 3 })}>3</button>
            </div>
          </section>

          {state.audioTrack && (
            <section>
              <h4>Sound</h4>
              <p className="flip-pop-file">{state.audioTrack.name}</p>
              <label>Volume <b>{Math.round(state.audioTrack.volume * 100)}%</b>
                <input type="range" min="0" max="1" step="0.05" value={state.audioTrack.volume} onChange={(e) => dispatch({ type: 'SET_AUDIO_TRACK', value: { ...state.audioTrack!, volume: Number(e.target.value) } })} />
              </label>
              <button className="flip-pop-wide" onClick={() => dispatch({ type: 'SET_AUDIO_TRACK', value: { ...state.audioTrack!, startFrame: currentFrame } })}>Start on frame {currentFrame + 1}</button>
              <button className="flip-pop-danger" onClick={() => dispatch({ type: 'SET_AUDIO_TRACK', value: null })}>Remove sound</button>
            </section>
          )}

          <section>
            <h4>Canvas</h4>
            <div className="flip-pop-split">
              <button className={flipGrid ? 'active' : ''} onClick={() => setFlipGrid(!flipGrid)}>Grid</button>
              <button className={flipBones ? 'active' : ''} onClick={() => setFlipBones(!flipBones)}>Bones</button>
              <button onClick={() => { dispatch({ type: 'SET_TOOL', tool: 'bone' }); setPopover(null) }}>Bone tool</button>
            </div>
          </section>
        </div>
      )}

      <input ref={bgInputRef} className="flip-hidden-input" type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) setFrameBackground(file); e.target.value = '' }} />
      <input ref={rotoInputRef} className="flip-hidden-input" type="file" accept="video/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) setRotoscope(file); e.target.value = '' }} />
      <input ref={audioInputRef} className="flip-hidden-input" type="file" accept="audio/*" onChange={(e) => { const file = e.target.files?.[0]; if (file) setAudio(file); e.target.value = '' }} />
    </div>
  )
}

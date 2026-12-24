/* Tool catalog + prompts exposed by the Animate stdio MCP server.
 * These schemas are sent to MCP clients in tools/list; execution happens in
 * the Electron renderer via electron/mcp-bridge.cjs. Frame numbers are 0-based
 * (frame 0 is the first frame), matching the project format on disk. */

const S = (description, extra = {}) => ({ type: 'string', description, ...extra })
const N = (description, extra = {}) => ({ type: 'number', description, ...extra })
const I = (description, extra = {}) => ({ type: 'integer', description, ...extra })
const B = (description) => ({ type: 'boolean', description })
const A = (description, items, extra = {}) => ({ type: 'array', description, items, ...extra })
const O = (description, properties, required = []) => ({ type: 'object', description, properties, required })
const point = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, pressure: { type: 'number', minimum: 0, maximum: 1 } }, required: ['x', 'y'] }
const color = (description) => ({ type: 'string', description: description + ' (CSS color like #1473e6 or "none")' })
const layerId = S('Layer id. Defaults to the selected layer (or first layer).')
const shapeId = S('Shape id. Defaults to the selected shape.')
const frame = I('0-based frame number. Defaults to the current frame.')

const tool = (name, description, properties = {}, required = []) => ({
  name, description,
  inputSchema: { type: 'object', properties, required },
})

const TOOLS = [
  tool('animate_get_state', 'Inspect the open project and editor state. Returns document settings, layers, keyframes, active-frame shapes/bones, selection, tool/color settings, library, undo depth and UI state. Set includeProject=true to get the full project JSON.', {
    includeProject: B('Include the full project object (layers, all keyframes, shapes, bones, library).'),
    includeShapes: B('Include shapes of every layer at the active frame (default true for the selected layer).'),
  }),

  tool('animate_new_project', 'Create a new project (replaces the current one after an undo step). Use templateId for built-in templates or start blank with custom size, fps and frame count.', {
    name: S('Project name.'),
    templateId: S('Template: blank, bouncing, stickman, walkcycle, logo, sunrise. Default blank.'),
    presetId: S('Canvas preset: default, hd1080, hd720, square, portrait, classic, wide, icon.'),
    width: I('Stage width in pixels (1..8192).'),
    height: I('Stage height in pixels (1..8192).'),
    fps: N('Playback frames per second (1..120).'),
    totalFrames: I('Timeline length in frames (1..1000).'),
    backgroundColor: color('Stage background'),
  }),

  tool('animate_open_project', 'Open a project JSON file from disk (path) or from an inline project object/JSON string (data).', {
    path: S('Absolute file path on this computer.'),
    data: { description: 'Project object or JSON string to load.' },
  }),

  tool('animate_save_project', 'Save the current project as an Animate JSON file at a path without any dialog. Relative paths resolve inside Documents.', {
    path: S('Destination .json file path (required).'),
    pretty: B('Pretty-print JSON (default true).'),
    markSaved: B('Clear the dirty flag (default true).'),
  }),

  tool('animate_update_project', 'Change document properties: name, size, fps, total frames or background color. Increasing totalFrames extends every layer.', {
    name: S('New project name.'),
    width: I('Stage width (1..8192).'),
    height: I('Stage height (1..8192).'),
    fps: N('Frame rate (1..120).'),
    totalFrames: I('Timeline length (1..1000).'),
    backgroundColor: color('Stage background'),
  }),

  tool('animate_history', 'Undo or redo the last project edit, like Ctrl+Z / Ctrl+Shift+Z.', {
    action: S('"undo" or "redo".', { enum: ['undo', 'redo'] }),
  }),

  tool('animate_dispatch', 'Escape hatch: dispatch one or more raw Animate store actions exactly as the GUI does (e.g. {"type":"SET_FILL","color":"#ff0000"}). Any GUI action in the reducer is accepted; see get_state for the resulting state.', {
    action: O('A single store action object.', { type: S('Action type.') }),
    actions: A('Multiple store actions applied in order.', { type: 'object' }),
  }),

  tool('animate_set_view', 'Control the editor UI and tools: active tool, fill/stroke, stroke width, zoom, pan, current frame, playback, theme, workspace mode, screen, active panel, selection, onion skin, grid/rulers/bones visibility, tool settings (brush id/size/opacity, smoothing, eraser size, corner radius, star options, font, motion path options, pose options, playbackMode, symmetry), loop and timeline visibility.', {
    tool: S('Tool id: selection, subselection, lasso, pen, text, line, rectangle, oval, rectPrimitive, ovalPrimitive, polyStar, pencil, brush, eraser, inkBottle, paintBucket, eyedropper, hand, zoom, bone, motionPath.'),
    fill: color('Fill / fill color'),
    stroke: color('Stroke color'),
    strokeWidth: N('Stroke width in pixels'),
    color: color('Shorthand to set both fill and stroke'),
    zoom: N('Stage zoom (0.1..8)'),
    pan: O('Stage pan', { x: N('x'), y: N('y') }, ['x', 'y']),
    currentFrame: I('Move playhead to a 0-based frame.'),
    playing: B('Start/stop playback.'),
    loop: B('Loop playback.'),
    onionSkin: B('Show onion skin.'),
    onionRange: I('Onion skin range in frames (0..5).'),
    onionOpacity: N('Onion ghost opacity (0.02..0.8).'),
    onionKeyframesOnly: B('Ghost only keyframes.'),
    showRulers: B('Show rulers.'),
    showGrid: B('Show grid.'),
    snapToGrid: B('Snap to grid.'),
    showBones: B('Show bone overlay.'),
    showTimeline: B('Show timeline.'),
    theme: S('"dark" or "light".', { enum: ['dark', 'light'] }),
    mode: S('Workspace mode: simple, simpleNormal, paperPro, pro, flip, flipPaper.', { enum: ['simple', 'simpleNormal', 'paperPro', 'pro', 'flip', 'flipPaper'] }),
    screen: S('"home" or "editor".', { enum: ['home', 'editor'] }),
    activePanel: S('Right panel: properties, library, color, swatches, align, info, transform, motionPresets, debug, publish, document, about.'),
    selection: O('Set selection.', { layerId: S('layer id or null'), shapeId: S('shape id or null'), boneId: S('bone id or null') }),
    toolSettings: O('Partial ToolSettings patch (brushId, brushSize, brushOpacity, flowScale, spacingScale, scatterScale, smoothing, eraserSize, cornerRadius, starSides, starInnerRadius, fontSize, fontFamily, bold, italic, motionPathDuration, motionPathSpeed, motionPathUseDrawingSpeed, motionPathOrient, poseMode, poseSpeed, playbackMode, symmetry).', {}),
  }),

  tool('animate_layer', 'Manage layers: add, update properties (name, visible, locked, outline, color, height, opacity), delete, duplicate, reorder up/down, or toggle a property on all layers.', {
    op: S('Operation', { enum: ['add', 'update', 'delete', 'duplicate', 'reorder', 'toggle_all'] }),
    layerId,
    name: S('Name for add/update.'),
    patch: O('Partial layer patch for update.', {}),
    direction: S('"up" or "down" for reorder.', { enum: ['up', 'down'] }),
    key: S('Property for toggle_all (visible, locked, outline).'),
    value: B('Value for toggle_all.'),
  }),

  tool('animate_keyframe', 'Timeline and keyframe operations on a layer (defaults to selected layer): insert (copy current artwork), insert blank, remove keyframe, copy/paste/duplicate frame or keyframe, clear all keyframes, auto_inbetween, set_tween (none/motion/shape), set_ease (-1..1), set_label, insert_frame, remove_frame, add_pose (F6).', {
    op: S('Operation', { enum: ['insert', 'insert_blank', 'remove', 'copy_frame', 'paste_frame', 'duplicate_frame', 'clear_all', 'auto_inbetween', 'set_tween', 'set_ease', 'set_label', 'insert_frame', 'remove_frame', 'add_pose'] }),
    frame,
    layerId,
    blank: B('Insert a blank keyframe instead of a copy.'),
    count: I('Number of auto in-between frames (1..6).'),
    tween: S('Tween type', { enum: ['none', 'motion', 'shape'] }),
    ease: N('Ease value (-1..1).'),
    label: S('Keyframe label.'),
    shapes: A('Optional replacement shapes after insert.', { type: 'object' }),
    bones: A('Optional replacement bones after insert.', { type: 'object' }),
  }),

  tool('animate_add_shape', 'Add a shape or text to a layer keyframe. Types: rectangle, oval, line, text, path, polyStar, rectPrimitive, ovalPrimitive, image. Props override any Shape field. Points are absolute stage coordinates; for path/line bounds are derived when omitted. Fills/strokes accept gradients: "linear-gradient(135deg, #0b1026 0%, #4cc9f0 100%)" or "radial-gradient(circle at 50% 45%, 70%, #ffffff 0%, rgba(255,255,255,0) 100%)". Shapes also support shadowColor/shadowBlur/shadowOffsetX/shadowOffsetY, blendMode (screen, overlay, multiply, soft-light...), filter ("blur(12px) brightness(1.1)"). Text supports fontWeight, letterSpacing, lineHeight, textAlign.', {
    type: S('Shape type', { enum: ['rectangle', 'oval', 'line', 'text', 'path', 'polyStar', 'rectPrimitive', 'ovalPrimitive', 'image'] }),
    name: S('Shape name.'),
    x: N('Left / x position.'), y: N('Top / y position.'),
    width: N('Width.'), height: N('Height.'),
    rotation: N('Rotation in degrees around shape center.'),
    fill: S('Fill color, or a linear-gradient(...) / radial-gradient(...) string.'), stroke: S('Stroke color or gradient string.'), strokeWidth: N('Stroke width.'), opacity: N('0..1 opacity.'),
    visible: B('Visible'), locked: B('Locked'),
    points: A('Path/line points.', point),
    closed: B('Close path.'),
    text: S('Text content (use \\n for multiple lines).'), fontSize: N('Font size.'), fontFamily: S('Font family.'), fontBold: B('Bold.'), fontItalic: B('Italic.'),
    fontWeight: N('Numeric font weight 100..900.'), letterSpacing: N('Extra letter spacing in px.'), lineHeight: N('Line height in px.'), textAlign: S('Text anchor: left, center, right.', { enum: ['left', 'center', 'right'] }),
    shadowColor: S('Glow/drop-shadow color (CSS color).'), shadowBlur: N('Shadow blur radius (0 = off).'), shadowOffsetX: N('Shadow X offset.'), shadowOffsetY: N('Shadow Y offset.'),
    blendMode: S('Composite operation: normal, screen, overlay, multiply, soft-light, color-dodge, lighten, lighter, luminosity, ...'),
    filter: S('Canvas filter string, e.g. "blur(12px) brightness(1.15)".'),
    cornerRadius: N('Corner radius for rectPrimitive.'),
    innerRadius: N('Inner radius for polyStar.'), sides: I('Star sides.'),
    brush: O('Brush settings for path strokes: {id,size,opacity,flowScale,spacingScale,scatterScale}.', {}),
    imageSrc: S('Data URL for image shapes.'),
    boneId: S('Bind to bone id or null.'),
    flipX: B('Flip horizontal.'), flipY: B('Flip vertical.'),
    props: O('Extra raw Shape fields.', {}),
    layerId, frame,
    select: B('Select the new shape (default true).'),
  }),

  tool('animate_update_shape', 'Update properties of an existing shape (any Shape fields, e.g. fill, stroke, strokeWidth, opacity, text, fontSize, x, y, width, height, rotation, points, brush, visible, locked, flipX, flipY). Points follow x/y/width/height changes.', {
    shapeId, layerId, frame,
    patch: O('Fields to merge into the shape.', {}),
    select: B('Select the shape.'),
  }),

  tool('animate_delete_shape', 'Delete a shape from its layer, like pressing Delete in Animate.', { shapeId, layerId, frame }),

  tool('animate_duplicate_shape', 'Duplicate a shape (like Ctrl+D), offset by 16px and selected.', { shapeId, layerId, frame, offsetX: N('X offset (default 16).'), offsetY: N('Y offset (default 16).') }),

  tool('animate_arrange_shape', 'Change stacking order of a shape: bring to front or send to back.', {
    shapeId, layerId, frame,
    direction: S('"front" or "back".', { enum: ['front', 'back'] }),
  }),

  tool('animate_shape_clipboard', 'Copy, cut, paste or duplicate shapes via the app clipboard. Copy/cut use shapeId; paste inserts at the selected layer/current frame.', {
    op: S('Operation', { enum: ['copy', 'cut', 'paste', 'duplicate'] }),
    shapeId, layerId, frame,
    select: B('Select pasted shape (default true).'),
  }),

  tool('animate_transform_shape', 'Transform a shape: translate (dx/dy or x/y), resize (width/height, scale, scaleX, scaleY), rotate (rotation absolute or rotateBy delta), flip (flipX/flipY or toggleFlipX/toggleFlipY), or break apart into a path. Path points are transformed with the shape.', {
    shapeId, layerId, frame,
    dx: N('Translate horizontally.'), dy: N('Translate vertically.'),
    x: N('Absolute x.'), y: N('Absolute y.'),
    width: N('New width.'), height: N('New height.'),
    scale: N('Uniform scale multiplier (1 = 100%).'), scaleX: N('Horizontal scale multiplier.'), scaleY: N('Vertical scale multiplier.'),
    anchor: S('Scale anchor: "topleft" (default, like Properties panel) or "center".', { enum: ['topleft', 'center'] }),
    rotation: N('Absolute rotation in degrees.'), rotateBy: N('Rotate by delta degrees.'),
    flipX: B('Set horizontal flip flag.'), flipY: B('Set vertical flip flag.'),
    toggleFlipX: B('Toggle horizontal flip.'), toggleFlipY: B('Toggle vertical flip.'),
    breakApart: B('Convert to an editable path with its corner points, like Ctrl+B.'),
  }),

  tool('animate_align_shapes', 'Align shapes on the stage or to selection bounds, or distribute 3+ shapes evenly horizontally or vertically. With one shape or relativeTo="stage" aligns to the stage; otherwise shapeIds (default: selected shape) align to their combined bounds.', {
    mode: S('"align" or "distribute".', { enum: ['align', 'distribute'] }),
    direction: S('For align: left, center, right, top, middle, bottom. For distribute: horizontal or vertical.', { enum: ['left', 'center', 'right', 'top', 'middle', 'bottom', 'horizontal', 'vertical', 'both'] }),
    shapeIds: A('Shape ids to operate on (default: selected shape, or all shapes for distribute).', { type: 'string' }),
    layerId, frame,
    relativeTo: S('"stage" or "selection". Default stage for a single shape, selection for multiple.', { enum: ['stage', 'selection'] }),
  }),

  tool('animate_draw_stroke', 'Draw a freehand brush/pencil stroke through stage-space points. Supports any of the 183 built-in/Krita/CC0 brushes, stylus-like pressure, smoothing, deterministic hand-drawn wobble/overshoot, and optional frame-by-frame boil seed. This is the primary tool for handmade/illustrative artwork.', {
    points: A('Stroke points in absolute stage coordinates. Pressure is optional (0..1).', point),
    layerId, frame,
    brushId: S('Brush preset id (default current tool brush or basic-pen). Use animate_brush_library to search.'),
    color: color('Stroke color (default current stroke color).'),
    fill: color('Fill color for closed strokes (optional).'),
    size: N('Brush size in pixels.'), opacity: N('0..1 stroke opacity.'),
    flowScale: N('0..2 flow multiplier.'), spacingScale: N('0..3 spacing multiplier.'), scatterScale: N('0..3 scatter multiplier.'),
    smoothing: N('0..1 point smoothing (default 0.25).'),
    closed: B('Close path (for filled silhouettes). Default false.'),
    pressure: S('Pressure style: "as-provided", "pen" (wobble variation), "taper" (light ends), or "none".', { enum: ['as-provided', 'pen', 'taper', 'none'] }),
    jitter: N('Hand-drawn wobble amplitude in px (0 = clean). Adds deterministic low-frequency wobble and slight overshoot.'),
    seed: S('Seed for deterministic jitter / brush texture.'),
    name: S('Shape name.'),
    select: B('Select the new shape (default true).'),
  }),

  tool('animate_brush_library', 'Search the 183 brush presets (Basic, Krita CC0, CC0) by name/category/description, or list categories/brushes. Use returned ids with animate_draw_stroke and animate_add_shape.', {
    query: S('Search text, e.g. "pencil", "water", "charcoal", "ink", "crayon".'),
    category: S('Optional exact category filter.'),
    limit: I('Max results (default 40, max 200).'),
  }),

  tool('animate_erase', 'Erase at a stage point like the Eraser tool: trims path points within radius, or removes non-path shapes hit at the point (on the keyframe at frame).', {
    x: N('Stage x.'), y: N('Stage y.'),
    radius: N('Eraser radius in px (default tool eraserSize / 2).'),
    layerId, shapeId, frame,
  }),

  tool('animate_pick_color', 'Eyedropper: read the rendered pixel color at a stage coordinate of the current frame. Also sets the active fill color unless apply=false.', {
    x: N('Stage x.'), y: N('Stage y.'), frame, apply: B('Set fill color (default true).'),
  }),

  tool('animate_break_apart', 'Break a shape apart into an editable path (like Ctrl+B). Text becomes its bounding path, primitives become their corner polygon, lines become open paths.', { shapeId, layerId, frame }),

  tool('animate_motion_path', 'Create, update or remove a motion path for a shape. set creates an end keyframe and a motion tween using the current motion path tool settings; update edits the active path points; remove deletes the guide.', {
    op: S('Operation', { enum: ['set', 'update', 'remove'] }),
    shapeId, layerId, frame,
    points: A('Path points in stage space (2+ points).', point),
    times: A('Optional normalized 0..1 draw times aligned with points.', { type: 'number' }),
    orient: B('Rotate shape along the path.'),
  }),

  tool('animate_bone', 'Rigging and posing: add a bone, update a bone on all frames (update), set/replace bones on the current keyframe (pose / set_bones), delete a bone, auto-bind shapes near bones (bind), attach/detach a shape to a bone, or add a new pose keyframe (add_pose).', {
    op: S('Operation', { enum: ['add', 'update', 'pose', 'set_bones', 'delete', 'bind', 'attach', 'add_pose'] }),
    layerId, frame,
    boneId: S('Target bone id.'),
    name: S('Bone name.'),
    x1: N('Head x.'), y1: N('Head y.'), x2: N('Tail x.'), y2: N('Tail y.'),
    parentId: S('Parent bone id or null.'),
    connected: B('Connected to parent.'), locked: B('Locked bone.'),
    bones: A('Full bones array for pose / set_bones.', { type: 'object' }),
    patch: O('Bone fields to update.', {}),
    shapeId: S('Shape for attach.'),
    bone: S('Bone id for attach, or null to detach.'),
  }),

  tool('animate_library', 'Manage the document Library / symbols: list items, add a symbol from shapes (explicit shapes or selected shape), create a folder, delete an item, or place a library item on the stage.', {
    op: S('Operation', { enum: ['list', 'add', 'folder', 'delete', 'place'] }),
    itemId: S('Library item id for delete/place.'),
    name: S('Symbol or folder name.'),
    type: S('Symbol type: Graphic, Button, Movie Clip, Sound.', { enum: ['Graphic', 'Button', 'Movie Clip', 'Sound'] }),
    shapes: A('Shapes for the symbol (defaults to selected shape).', { type: 'object' }),
    shapeId: S('Source shape id (default selected).'),
    layerId: S('Layer for place (default selected layer).'),
  }),

  tool('animate_import_image', 'Import an image file (or data URL) into the project as an image shape on the stage, as a symbol in the library (toLibrary=true), or as the Frame Background picture (asBackground=true). Fits to stage when width/height omitted.', {
    path: S('Image file path on this computer.'),
    dataUrl: S('Image data URL (alternative to path).'),
    layerId, frame,
    x: N('Stage x (default centered).'), y: N('Stage y (default centered).'),
    width: N('Width (default natural size fitted to 70% of stage).'), height: N('Height.'),
    name: S('Shape / symbol name.'),
    toLibrary: B('Add as a library symbol instead of stage shape.'),
    asBackground: B('Set as stage frame background picture.'),
    select: B('Select imported shape (default true).'),
  }),

  tool('animate_set_background_image', 'Set or clear the project background picture (drawn behind all layers and included in exports). Can read an image from path or dataUrl; partial updates keep existing fields.', {
    clear: B('Remove the background picture.'),
    path: S('Image file path.'), dataUrl: S('Image data URL.'),
    src: S('Raw image/video data URL.'),
    name: S('Display name.'), opacity: N('0..1 opacity.'), x: N('Left x.'), y: N('Top y.'), width: N('Width.'), height: N('Height.'), rotation: N('Rotation degrees.'),
  }),

  tool('animate_set_rotoscope', 'Set or clear the Rotoscope reference video (Tablet Studio / Flip-style guide). Accepts video or image path/dataUrl; partial updates keep existing fields.', {
    clear: B('Remove rotoscope.'),
    path: S('Video/image file path.'), dataUrl: S('Video/image data URL.'),
    name: S('Display name.'), opacity: N('0..1 opacity.'), visible: B('Show guide.'),
    includeInExport: B('Include in export.'), offsetX: N('Offset X.'), offsetY: N('Offset Y.'), scale: N('Scale multiplier.'),
  }),

  tool('animate_set_audio_track', 'Set or clear the project audio track. Accepts audio path/dataUrl, volume, mute and start frame.', {
    clear: B('Remove audio.'),
    path: S('Audio file path.'), dataUrl: S('Audio data URL.'),
    name: S('Track name.'), duration: N('Duration in seconds.'), volume: N('0..1 volume.'), muted: B('Mute track.'), startFrame: I('0-based start frame.'),
  }),

  tool('animate_render_frame', 'Render one frame of the project to PNG or JPEG using the same renderer as export. Returns an inline image plus metadata; optionally saves to outputPath on disk.', {
    frame: I('0-based frame (default current frame).'),
    scale: N('Output scale multiplier (default 1).'),
    format: S('"png" or "jpeg" (default png).', { enum: ['png', 'jpeg'] }),
    quality: N('JPEG quality 0..100 (default 92).'),
    includeBones: B('Draw bone overlay (default false).'),
    outputPath: S('Optional file path to write the image to.'),
  }),

  tool('animate_export', 'Export the project non-interactively to outputPath (no dialogs). Formats: mp4, webm, mkv, mov, avi, gif, apng (FFmpeg via desktop app), pngseq (outputPath is a folder), sheet (PNG sprite sheet + JSON atlas), html (self-contained animation), json (project). Video exports (mp4, webm, mkv, mov) mix in the project audio track when present unless audio=false. Returns saved path(s).', {
    format: S('Output format', { enum: ['mp4', 'webm', 'mkv', 'mov', 'avi', 'gif', 'apng', 'pngseq', 'sheet', 'html', 'json'] }),
    outputPath: S('Destination file path, or a folder path for pngseq (required).'),
    fps: N('Output fps (default project fps).'),
    quality: N('Video/image quality 0..100 (default 85; values >= 90 use slower/high-quality encoding).'),
    scale: N('Output scale multiplier (default 1).'),
    loop: I('Loop count 0 = forever (GIF/APNG).'),
    includeBones: B('Include bone overlay in export (default false).'),
    audio: B('Mix the project audio track into mp4/webm/mkv/mov exports (default true).'),
  }),

  tool('animate_style_guide', 'Get concrete recipes, palettes, brush ids, easing and workflow steps for high-quality styles. Call before authoring to match a requested look. Styles: studio (clean flat vector, polished motion graphics, cel-shaded, luxury brand), handmade (ink & wash, pencil sketch, crayon/charcoal, watercolor storybook, paper cutout, rough frame-by-frame line boil), or all.', {
    style: S('Style group: studio, handmade, or all (default all).'),
    name: S('Specific style id to return only that recipe (optional).'),
  }),

  tool('animate_boil', 'Create a handmade frame-by-frame "line boil" from the artwork on startFrame: duplicates that keyframe onto following frames, jittering path points/shape transforms with deterministic per-frame noise so lines wiggle like redrawn/traced animation. Can be combined with onion skin and export.', {
    layerId: S('Layer to boil (default selected layer).'),
    startFrame: I('Source keyframe frame (default current frame).'),
    frameCount: I('Number of frames to generate including the source frame (default 4, max 60).'),
    amplitude: N('Jitter amplitude in pixels (default 1.4).'),
    rotationJitter: N('Extra rotation jitter in degrees for primitives (default 0.8).'),
    seed: S('Deterministic seed (default "boil").'),
    onlyPaths: B('Only jitter path strokes (default false: also shifts/rotates primitives slightly).'),
  }),
]

const INSTRUCTIONS = `Animate MCP drives the live Animate desktop app with full GUI parity. Frame numbers are 0-based. Start with animate_get_state, create or open a project, then build artwork, keyframes/tweens/bones, and export with animate_export to a real path. For polished results request style recipes via animate_style_guide first: "studio" styles use clean shapes, restrained palettes, consistent stroke widths, shape/motion tweens with eased timing, and crisp alignment; "handmade" styles use textured Krita/CC0 brushes, organic point paths, jittered strokes (animate_draw_stroke jitter/seed), frame-by-frame drawing, and animate_boil line boil. Use animate_render_frame between steps to inspect your work, and animate_dispatch as an escape hatch for any GUI store action.`

const PROMPTS = [
  {
    name: 'studio_animation',
    description: 'Create a polished, studio-grade animation end to end using the open Animate project.',
    arguments: [{ name: 'brief', description: 'What to animate, mood, duration and aspect ratio.', required: true }],
  },
  {
    name: 'handmade_animation',
    description: 'Create a handmade, hand-drawn looking animation with textured brushes, rough strokes and frame-by-frame line boil.',
    arguments: [{ name: 'brief', description: 'What to animate and the hand-made medium (pencil, ink, watercolor, crayon...).', required: true }],
  },
]

function promptText(name, args = {}) {
  if (name === 'studio_animation') {
    return [
      'You are directing a polished studio-grade animation inside Animate using its MCP tools.',
      `Brief: ${args.brief || 'a short studio-style animated scene'}`,
      '',
      'Workflow:',
      '1. Call animate_get_state and animate_style_guide with style="studio" to pick a recipe/palette.',
      '2. Create/resize the project with animate_new_project (or animate_update_project), choose an intentional background.',
      '3. Build the composition with animate_add_shape / animate_draw_stroke on purpose-named layers; use gradients of flat shapes, highlights, shadows and consistent stroke weights. Align with animate_align_shapes.',
      '4. Animate with animate_keyframe + animate_transform_shape / animate_motion_path / animate_update_shape / animate_bone. Use motion tweens for movement, shape tweens where topology matches, ease values for anticipation/ease-out, and overlapping action timing (offset layers by 2-5 frames).',
      '5. Inspect key frames with animate_render_frame, fix composition/timing, then export with animate_export (mp4 or gif) and confirm the output path.',
      'Prefer clean studio timing and crisp design over noisy effects. Keep the scene readable and centered in its stage.',
    ].join('\n')
  }
  if (name === 'handmade_animation') {
    return [
      'You are animating a handmade, hand-drawn short inside Animate using its MCP tools.',
      `Brief: ${args.brief || 'a short hand-drawn scene'}`,
      '',
      'Workflow:',
      '1. Call animate_get_state and animate_style_guide with style="handmade" to choose a medium, paper tone, textured brush ids and palette.',
      '2. Set up a warm paper-toned project with animate_new_project; add a subtle paper-grain texture or rough border.',
      '3. Draw artwork with animate_draw_stroke using Krita/CC0 pencil/ink/watercolor brushes, pressure="pen", smoothing ~0.2-0.4, deterministic jitter/seed for organic edges, and layered loose construction strokes. Use closed paths for color fills, animate_align_shapes sparingly (hand-made imperfection is good).',
      '4. Animate on twos/threes with keyframes, per-keyframe redraws of strokes/shapes, slight rotation/scale shifts, squash/stretch, and animate_boil for line boil. Keep timing snappy and expressive.',
      '5. Inspect frames with animate_render_frame and export with animate_export (gif or mp4).',
    ].join('\n')
  }
  throw new Error(`Unknown prompt: ${name}`)
}

module.exports = { TOOLS, INSTRUCTIONS, PROMPTS, promptText }

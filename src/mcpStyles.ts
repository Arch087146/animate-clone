export interface StyleRecipe {
  id: string
  name: string
  group: 'studio' | 'handmade'
  summary: string
  fps: number
  palette: string[]
  paper: string
  brushes: { purpose: string; id: string; size: number; note?: string }[]
  stroke: { width: number; color: string; note: string }
  shapes: string[]
  timing: string
  workflow: string[]
  avoid: string[]
}

export const STYLE_RECIPES: StyleRecipe[] = [
  {
    id: 'flat-vector',
    name: 'Flat Vector Studio',
    group: 'studio',
    summary: 'Clean geometric shapes, crisp edges, confident flat colors and smooth motion-tweened movement. Ideal for explainers, UI loops and character motion in a modern studio style.',
    fps: 30,
    palette: ['#0f172a', '#1d4ed8', '#38bdf8', '#f8fafc', '#f59e0b', '#ef4444'],
    paper: '#f4f6fb',
    brushes: [
      { purpose: 'clean outlines', id: 'basic-pen', size: 4, note: 'Use shape strokes instead of textured brushes.' },
      { purpose: 'fine detail', id: 'basic-pen-fine', size: 2 },
    ],
    stroke: { width: 3, color: '#0f172a', note: 'Keep one consistent outline weight (2-4 px). Use "none" on background shapes.' },
    shapes: ['rectangle', 'oval', 'rectPrimitive', 'polyStar', 'line', 'text'],
    timing: 'Block motion with strong ease-out (ease 0.45-0.7), overlap secondary elements by 3-5 frames, hold accents 6-10 frames.',
    workflow: [
      'Create a 1280x720 or 1080x1080 project at 30 fps, 60-90 frames, warm off-white or deep navy background.',
      'Lay out big flat background shapes first, then midground, then hero shapes on named layers.',
      'Use animate_align_shapes to center the hero and align peripheral elements to a grid.',
      'Create keyframes and motion tweens: move scale/position/rotation from A to B with ease 0.5; use shape tweens only when shapes share point topology.',
      'Render frames with animate_render_frame to check silhouette and contrast, then export mp4.',
    ],
    avoid: ['textured brushes on key shapes', 'more than 5-6 core colors', 'linear motion with no easing'],
  },
  {
    id: 'motion-graphics',
    name: 'Polished Motion Graphics',
    group: 'studio',
    summary: 'Layered kinetic typography, clean geometry, accent lines and rhythmic transitions. Great for brand stings, titles and social promos.',
    fps: 30,
    palette: ['#080b14', '#e2e8f0', '#22d3ee', '#f472b6', '#facc15', '#ffffff'],
    paper: '#080b14',
    brushes: [
      { purpose: 'clean lines', id: 'basic-pen', size: 5 },
      { purpose: 'fine hairlines', id: 'basic-pen-fine', size: 2 },
    ],
    stroke: { width: 3, color: '#e2e8f0', note: 'Use hairline accent lines and bold single-color filled shapes for contrast.' },
    shapes: ['rectangle', 'rectPrimitive', 'oval', 'polyStar', 'line', 'text'],
    timing: 'Snappy 8-14 frame transitions, scale overshoot (1.0 -> 1.08 -> 1.0), staggered letters/elements by 1-2 frames.',
    workflow: [
      'Dark background with 2-3 neon accents; create a 30 fps project of 45-75 frames.',
      'Build bold typography and simple geometric accent shapes (bars, rings, stars) on separate layers.',
      'Animate entrance with shape tweens on width/height/opacity, add rotation and motion paths for orbiting rings.',
      'Stagger elements by 1-3 frames for rhythm; end on a clean held logo/title for 12-15 frames.',
      'Check frames and export mp4.',
    ],
    avoid: ['muddy low-contrast colors', 'simultaneous motion of every element'],
  },
  {
    id: 'cel-shaded',
    name: 'Cel-Shaded Cartoon',
    group: 'studio',
    summary: 'Bold ink outlines, saturated cel fills, simple highlight/shadow shapes and expressive character motion.',
    fps: 24,
    palette: ['#1a1a2e', '#ffffff', '#ffb703', '#fb8500', '#3a86ff', '#8338ec', '#ff006e'],
    paper: '#fff8e7',
    brushes: [
      { purpose: 'ink outline', id: 'krita_cc0_c4_thin_brush_regular_7', size: 5 },
      { purpose: 'variable line', id: 'basic-pen', size: 5 },
      { purpose: 'detail', id: 'basic-pen-fine', size: 2.5 },
    ],
    stroke: { width: 4, color: '#1a1a2e', note: 'Use uniform dark ink outlines; add slightly thinner interior detail lines.' },
    shapes: ['oval', 'rectangle', 'path', 'polyStar', 'text'],
    timing: 'Animate on twos (hold poses 2 frames), use easing for anticipation and settle, exaggerated squash/stretch on impacts.',
    workflow: [
      'Warm paper background at 24 fps for 48-72 frames.',
      'Block character with big simple ovals/rectangles, then add ink outline strokes and highlight shapes as separate fills.',
      'Key pose shapes and use motion tweens for arcs; add 1-2 drawing frames of squash/stretch at contact.',
      'Use animate_boil lightly on linework only (amplitude 0.8-1.2, onlyPaths=true) if you want a lively hand-inked feel.',
      'Render key poses and export.',
    ],
    avoid: ['soft gradients', 'tiny noisy details', 'inconsistent outline widths'],
  },
  {
    id: 'ink-wash',
    name: 'Ink & Wash Storybook',
    group: 'handmade',
    summary: 'Loose ink linework with wet watercolor-style washes on warm paper. Organic, human and editorial.',
    fps: 12,
    palette: ['#1c1917', '#292524', '#0f766e', '#0d9488', '#f59e0b', '#fde68a', '#e7e5e4'],
    paper: '#f5efe2',
    brushes: [
      { purpose: 'ink line', id: 'krita_cc0_g_water_edges_17', size: 6 },
      { purpose: 'textured pen', id: 'krita_cc0_c1_pencil_h_sketch_2', size: 4 },
      { purpose: 'broad wash', id: 'krita_cc0_d_glazing_round_12', size: 34 },
      { purpose: 'splatter texture', id: 'krita_cc0_y_splatters_large_33', size: 20 },
    ],
    stroke: { width: 5, color: '#1c1917', note: 'Vary line weight with pressure and taper; layer 2-3 loose passes with jitter 1.2-2.0.' },
    shapes: ['path', 'oval', 'rectangle', 'text'],
    timing: 'Animate on threes/fours (hold 3-4 frames), add gentle boil and slow breathing motion; exits should feel brushed, not mechanical.',
    workflow: [
      'Warm paper-toned project at 12 fps, 36-60 frames; draw a subtle paper border with a textured brush.',
      'Block washes with large low-opacity closed paths or ovals (opacity 0.25-0.55), slightly offset from the ink.',
      'Draw ink lines with animate_draw_stroke using pressure "pen", smoothing 0.25, jitter 1.5 and unique seeds.',
      'Add small splatter/dry-brush accents; keyframe gentle movement and use animate_boil amplitude 1.5-2.2 on the ink layer.',
      'Render a mid frame and final frame, then export gif or mp4.',
    ],
    avoid: ['perfect straight edges', 'hard vector outlines', 'flat single-pass fills with no texture'],
  },
  {
    id: 'pencil-sketch',
    name: 'Pencil Sketch / Animatic',
    group: 'handmade',
    summary: 'Graphite construction lines, rough animation and paper texture — like a flipbook or behind-the-scenes animatic.',
    fps: 12,
    palette: ['#1f2937', '#374151', '#6b7280', '#9ca3af', '#d1d5db', '#f3eee1'],
    paper: '#f3eee1',
    brushes: [
      { purpose: 'sketch line', id: 'krita_cc0_c1_pencil_h_sketch_2', size: 4 },
      { purpose: 'soft graphite', id: 'krita_cc0_c2_pencil_2b_4', size: 5 },
      { purpose: 'mechanical detail', id: 'krita_cc0_c2_mechanical_pencil_detail_3', size: 2.5 },
      { purpose: 'rough shading', id: 'krita_cc0_d_charcoal_rock_soft_24', size: 16 },
    ],
    stroke: { width: 4, color: '#374151', note: 'Use 2-3 overlapping rough passes with jitter 1.8-2.8; keep some construction lines lighter (opacity 0.35).' },
    shapes: ['path', 'oval', 'line', 'text'],
    timing: 'Redraw on twos or threes with line boil; strong pose-to-pose keyframes with quick in-betweens; hold final drawing 6-8 frames.',
    workflow: [
      'Paper-toned project at 12 fps with 24-48 frames.',
      'Draw rough construction ovals/lines with low opacity, then darker final sketch lines with pressure pen and deterministic jitter.',
      'Keyframe each major pose; duplicate with animate_boil amplitude 2.0-3.0 so every frame looks redrawn.',
      'Shade with charcoal brush closed paths at 0.2 opacity.',
      'Export gif for flipbook feel or mp4.',
    ],
    avoid: ['crisp digital fills', 'uniform clean vector strokes', 'fast 30fps smoothness without holds'],
  },
  {
    id: 'crayon-charcoal',
    name: 'Crayon & Charcoal',
    group: 'handmade',
    summary: 'Chunky textured marks, saturated wax crayon fills and fuzzy charcoal shadows on textured paper. Playful and tactile.',
    fps: 12,
    palette: ['#7c2d12', '#ea580c', '#facc15', '#16a34a', '#2563eb', '#7e22ce', '#fef3c7'],
    paper: '#fef3c7',
    brushes: [
      { purpose: 'crayon line', id: 'krita_cc0_d_shape_blocker_textured_25', size: 12 },
      { purpose: 'dry texture', id: 'krita_cc0_f_thick_dry_canvas_22', size: 14 },
      { purpose: 'charcoal shade', id: 'krita_cc0_d_charcoal_rock_soft_24', size: 28 },
      { purpose: 'thick bold strokes', id: 'krita_cc0_f_bristle_thick_textured_14', size: 18 },
    ],
    stroke: { width: 10, color: '#7c2d12', note: 'Thick wobbly strokes, slightly transparent with repeated scribble passes; overlap colors without blending perfectly.' },
    shapes: ['path', 'oval', 'rectangle', 'polyStar'],
    timing: 'Snappy 3-frame holds, big movements, wobble boil every frame; cheerful squash and stretch.',
    workflow: [
      'Warm yellow paper project at 12 fps, 30-48 frames.',
      'Build characters from thick crayon stroke outlines and layered scribble fills (closed paths, opacity 0.75).',
      'Add charcoal shadow strokes under characters.',
      'Keyframe broad poses with rotation and translation, use animate_boil amplitude 1.8-2.6 on the whole layer.',
      'Inspect frames and export.',
    ],
    avoid: ['thin 1-2px lines', 'pale washed-out colors', 'rigid geometric perfection'],
  },
  {
    id: 'paper-cutout',
    name: 'Paper Cutout / Collage',
    group: 'handmade',
    summary: 'Layered torn-paper shapes with soft drop-shadow offsets, muted craft palette and stop-motion style jumps.',
    fps: 12,
    palette: ['#e7d8c9', '#d4a373', '#ccd5ae', '#a3b18a', '#588157', '#3a5a40', '#bc4749', '#fefae0'],
    paper: '#e7d8c9',
    brushes: [
      { purpose: 'torn edge', id: 'krita_cc0_f_rough_rake_textured_27', size: 8 },
      { purpose: 'paper grain', id: 'krita_cc0_y_canvas_rub_texture_30', size: 30 },
    ],
    stroke: { width: 2, color: '#5c4b3b', note: 'Outlines optional and soft; rely on layered fills, slight rotations and offset shadow shapes.' },
    shapes: ['path', 'rectangle', 'oval', 'polyStar', 'text'],
    timing: 'Stop-motion cadence: jump poses every 2-3 frames with small rotation changes; hold layouts for readability.',
    workflow: [
      'Warm craft-paper background at 12 fps.',
      'Cut silhouettes as closed filled paths (no outlines) and duplicate them slightly offset in dark transparent color for paper shadows.',
      'Rotate each layer 1-4 degrees to feel hand-placed; layer foreground, midground and background trees/hills.',
      'Animate by shifting/rotating/swapping layers every 2-3 frames, plus animate_boil on edges.',
      'Export mp4 or gif.',
    ],
    avoid: ['glossy gradients', 'high-frequency detail', 'smooth 24fps motion'],
  },
  {
    id: 'rough-boil',
    name: 'Rough Frame-by-Frame Line Boil',
    group: 'handmade',
    summary: 'Hand-drawn animation look built from clean base shapes converted to organic redrawn lines with strong frame-to-frame boil. Works over any subject.',
    fps: 12,
    palette: ['#111827', '#f8fafc', '#ef4444', '#f59e0b', '#3b82f6', '#10b981'],
    paper: '#f8f4ea',
    brushes: [
      { purpose: 'boil line', id: 'krita_cc0_c2_pencil_2b_4', size: 5 },
      { purpose: 'ink boil', id: 'krita_cc0_c5_thin_brush_hard_edge_textured_8', size: 5 },
    ],
    stroke: { width: 4, color: '#111827', note: 'Draw closed paths with jitter 1.6-2.4; then boil the whole layer with amplitude 1.8-2.6.' },
    shapes: ['path', 'oval', 'rectangle', 'polyStar'],
    timing: 'Animate on twos/threes; add a new hold every 2-3 frames; use animate_boil to generate the redrawn wiggle across each hold.',
    workflow: [
      'Set project fps to 12 and totalFrames to a multiple of 2-3 (e.g. 36 or 48).',
      'Create base drawings for main poses using simple filled shapes and textured outline paths.',
      'Turn outlines into filled closed paths where helpful, keeping line weight consistent.',
      'For each pose span call animate_boil with frameCount 2-4, amplitude 1.8-2.6 and a fresh seed.',
      'Preview frames, tune, and export gif/mp4.',
    ],
    avoid: ['ultra-thin noisy strokes', 'boil amplitude above 4px on tiny faces', 'using boil on text'],
  },
]

export function styleGuide(style?: string, name?: string) {
  const group = style === 'studio' || style === 'handmade' ? style : 'all'
  let recipes = STYLE_RECIPES
  if (name) recipes = recipes.filter((r) => r.id.toLowerCase() === name.toLowerCase() || r.name.toLowerCase().includes(name.toLowerCase()))
  if (group !== 'all') recipes = recipes.filter((r) => r.group === group)
  return {
    style: group,
    recipeCount: recipes.length,
    recipes,
    generalRules: group === 'handmade' || group === 'all' ? [
      'Handmade work lives in imperfection: vary pressure, overlap passes, keep line weight consistent per drawing but not identical between frames.',
      'Use 12 fps (or 24 fps animated on twos/threes) for drawn cadence; use holds and animate_boil instead of smooth tweening for hand-redrawn feeling.',
      'Warm paper backgrounds (#f5efe2, #f3eee1, #fef3c7) and slightly muted palettes read as tactile; reserve the strongest saturation for focal accents.',
      'Use flat fills layered under textured outline strokes; avoid gradients and identical vector outlines.',
    ] : [],
  }
}

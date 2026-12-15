# Animate — Desktop App

A Windows desktop recreation of Adobe Animate's interface and animation workflow, built with React + Electron. It ships as a real app window — no browser chrome, no web server required.

## Run the app

- **Portable (no install):** `release\Animate-Portable.exe`
- **Installer:** `release\Animate Setup 1.0.0.exe`

The installer creates Start Menu and Desktop shortcuts.

## Development

```bash
npm install
node node_modules/electron/install.js   # needed if install scripts are blocked
npm run start        # launch the desktop app from source
npm run build        # typecheck + production bundle
npm run dist         # rebuild and repackage into release/
```

## What's included

### Workspace
- Native app window with custom dark title bar and window controls
- Animate-style menu bar, document tab, narrow tool rail, stage with rulers, properties panel, docked timeline
- Dark theme by default (toggle in the title bar); layout and theme are remembered
- **Home screen** with recent projects, six canvas presets, three project templates, a New Animation flow and a guides/tutorials library
- **Simple Mode** — a beginner-friendly workspace with large tool buttons, brush chips, color swatches and a live “How to…” hint for the active tool
- **Pro Mode** — the full Animate-like editing workspace
- **Preferences** (`Ctrl+U`) for theme, interface mode, stage display, onion skinning and playback defaults
- Window menu can show/hide the docked Timeline; workspace presets switch panels and mode

### Drawing & tools
- 20 tools: selection, subselection, lasso, pen, text, line, rectangle/oval, primitives, poly-star, pencil, brush, eraser, ink bottle, paint bucket, eyedropper, hand, zoom and **bone**
- **181 CC0 brush presets** — 37 Krita painting presets plus 144 GIMP tip brushes — with 166 unique grayscale tip masks, plus two code-generated Basic Pen presets. Krita-style picker with categories, global search, synonyms such as “pen” and “basic”, and live previews, plus adjustable size, opacity, flow, spacing, scatter and smoothing. Exact repeats are deduplicated; attribution is in `NOTICE.md`.
- Contextual tool options bar with full per-tool settings
- Font family, size, bold/italic controls for text
- Real eraser dragging, pen paths, lasso selection, eyedropper color picking

### iPad drawing pad
- **View → iPad Drawing Pad**, or the tablet button in Simple and Tablet Studio, starts a private pad server and shows a QR code
- Scan the code in Safari on the same Wi-Fi; the pad is a full-screen canvas with brush library, colour, size and light/dark controls
- **Light and dark modes** with a one-tap toggle (remembers your choice, follows the system setting on first open)
- **Full brush library** — tap the brush name to pick from the built-in pens, all 37 Krita brushes and the CC0 tips, with rendered previews, search and family filters
- **Apple Pencil pressure** changes line width while drawing, and **Pencil only** rejects fingers and palms so you can rest your hand on the screen
- Strokes stream live onto the current layer and frame as real vector paths; pad undo removes the last stroke, and your brush, colour and size are remembered between sessions
- The server binds to a private LAN address, rejects non-private peers and requires a fresh per-session token, so it is not reachable from the internet

### Animation
- Layers, frames, keyframes, blank keyframes, frame spans, labels, playback, FPS, looping
- Onion skinning with adjustable range and opacity, including **keyframes-only** ghosting
- Motion and shape tweens with easing, plus a Motion Presets panel with one-click easing styles
- Properties, Library, Color, Swatches, Align, Info, Transform, Document, Publish, Motion Presets, Debug and About panels
- Library search, real symbol creation/folders, double-click placement, shape search/filtering
- Transform panel with relative scaling, rotation and working horizontal/vertical flips
- Break Apart turns text, primitives and images into editable paths; Share copies project JSON to the clipboard
- New/Open/Save (JSON), real image import to Stage or Library, undo/redo, keyboard shortcuts

### Publish & export
- Animate-style **Publish Settings** dialog (`Ctrl+Shift+E` or the Export button)
- Real video output through the bundled FFmpeg encoder: **MP4 (H.264), WebM (VP9), MKV, QuickTime MOV, AVI**
- Animation image output: **Animated GIF, Animated PNG, PNG image sequence**, and **sprite sheet + JSON atlas**
- Document output: self-contained animated **HTML** and editable project **JSON**
- Quality, scale, frame rate, loop count and optional bone-overlay controls; live progress while encoding
- Browser preview falls back to `MediaRecorder` when running outside Electron

### Bone rigging (armature / IK)
- Draw bones on the stage; drag from a bone's **tail joint** to chain connected children, or hold **Alt** to create a free (unconnected) bone
- **Whole character** mode is on by default: drag any limb to move the entire rig, including legs and bound artwork
- Switch to **Single part** or use **Select part** to pose one leg/arm; connected children still follow
- Grab a bone's **head joint** to translate it, or its **body** to rotate it; connected children and bound artwork follow. **Shift** snaps rotation to 15° increments
- Bones can also be posed with the Selection tool, just like Animate
- **Speed** controls how far the playhead jumps when you add a pose; faster settings put fewer frames between poses
- Animate-style Bone properties panel: name, length, angle, connected/locked state, rotation limits, X/Y translation limits, per-bone easing
- Bind artwork to bones automatically (nearest-bone assignment) or attach the selected shape manually
- Add pose keyframes from the tool bar, Properties panel, timeline, Insert/Timeline menus or `F6`; the playhead jumps forward based on Speed, and pose keyframes/armature layers get distinct visuals in the timeline
- Rig poses interpolate between keyframes with per-bone easing

### Keyboard shortcuts
| Key | Action |
| --- | --- |
| `V` / `A` | Selection / Subselection |
| `Y` / `B` | Pencil / Brush |
| `R` / `O` | Rectangle / Oval |
| `M` | Bone tool |
| `E` | Eraser |
| `F5` / `F6` / `F7` | Insert frame / add pose keyframe (uses Speed) / blank keyframe |
| `F8` | Convert selected shape to a symbol |
| `Enter` | Play / stop |
| `Ctrl+N` | New project |
| `Ctrl+S` | Save project JSON |
| `Ctrl+O` | Open project JSON |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / cut / paste shape |
| `Ctrl+D` | Duplicate shape |
| `Ctrl+B` | Break apart selection |
| `Ctrl+U` | Preferences |
| `Ctrl+Shift+E` | Publish Settings / video export |
| `Ctrl+Shift+M` | Toggle Simple / Pro mode |
| `Ctrl+Shift+H` | Home screen |
| `Ctrl+Shift+G` | Tutorials & guides |

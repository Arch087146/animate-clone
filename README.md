# Animate — Desktop Animation Studio

An open-source, Animate-inspired 2D animation app for **Windows, macOS and Linux**, built with React + Electron. It ships as a real desktop app window — no browser chrome, no web server required — and includes an optional local **MCP server** so AI agents can build and export animations with the same tools as the GUI.

## Download & run

Grab the latest release from the [Releases page](https://github.com/Arch087146/animate-clone/releases):

- **Windows:** installer (`Animate Setup ….exe`) or portable `Animate-Portable.exe`
- **macOS:** `.dmg` or `.zip` for both Intel (`x64`) and Apple Silicon (`arm64`)
- **Linux:** `.AppImage`, `.deb` or `.rpm` (x64)

The Windows installer creates Start Menu and Desktop shortcuts. The portable build needs no installation.

## Development

```bash
npm install
node node_modules/electron/install.js   # needed if install scripts are blocked
npm run start        # launch the desktop app from source
npm run build        # typecheck + production bundle
npm run dist         # rebuild and package for Windows
npm run dist:all     # package all configured targets
```

## Workspaces & skins

- **Simple** — beginner-friendly studio with large tool buttons, brush chips, colour swatches and a live hint for the active tool. Has both **Paper** and **Normal** versions (`simpleNormal`).
- **Pro** — the full Animate-style editing workspace with every panel, tool options bar, bone rigging and the docked timeline. Available in **Paper** and **Normal** skins.
- **Tablet Studio** (formerly Flip) — a tablet-style layout with a stage, layer/frame rail and brush panel. Available in **Paper** and **Normal** skins.
- **Paper / Normal switch** in every editor; the chosen workspace and skin follow you when switching. Normal mode stays neutral and never jumps to the Paper skin.
- **Home screen** with recent projects, canvas presets, starter templates (`blank`, `bouncing`, `stickman`, `walkcycle`, `logo`, `sunrise`) and a guides library.
- Custom window chrome and window controls, light/dark themes, remembered preferences, and a responsive layout that stays usable from 960×600 laptop windows up to high-DPI displays; the artboard auto-fits the stage when a project opens, the window shrinks, or you press `Ctrl+0`.

## Drawing & tools

- 20 tools: selection, subselection, lasso, pen, text, line, rectangle/oval, primitives, poly-star, pencil, brush, eraser, ink bottle, paint bucket, eyedropper, hand, zoom and **bone**.
- **183 brush presets** — 181 CC0 brushes (37 Krita painting presets + 144 GIMP tip brushes, 166 unique grayscale tip masks) plus two code-generated Basic Pen presets. Krita-style picker with categories, search, synonyms, live previews and adjustable size, opacity, flow, spacing, scatter and smoothing. Attribution is in `NOTICE.md`.
- Contextual tool options bar, text font/size/bold/italic controls, real eraser dragging, pen paths, lasso selection and eyedropper colour picking.

## iPad drawing pad

- Open **View → iPad Drawing Pad…** (or the tablet button in Simple / Tablet Studio) to start a private pad server and show a QR code.
- Scan the code in Safari on the same Wi-Fi; the pad is a full-screen canvas with brush library, colour, size and theme controls.
- **Apple Pencil pressure** changes line width, and **Pencil only** rejects fingers and palms so you can rest your hand on the screen.
- Strokes stream live onto the current layer and frame as real vector paths; pad undo removes the last stroke, and brush, colour and size are remembered between sessions.
- Works on Linux, Windows and macOS. The server binds to a private LAN address, requires a fresh per-session token, and rejects non-private peers, so it is not reachable from the internet.

## Animation & rigging

- Layers, frames, keyframes, blank keyframes, frame spans, labels, playback, FPS and looping.
- Onion skinning with adjustable range/opacity, including **keyframes-only** ghosting.
- Motion and shape tweens with easing, a Motion Presets panel, and **motion paths**.
- **Bone rigging / IK:** draw and chain bones, whole-character or single-part posing, translate/rotate joints, Shift-snap rotation, rotation/translation limits, per-bone easing, automatic or manual shape binding, and `F6` pose keyframes with a configurable pose speed.
- Properties, Library, Color, Swatches, Align, Info, Transform, Document, Publish, Motion Presets, Audio, Rotoscope, Debug and About panels.
- Symbols and folders in the Library, Break Apart for text/primitives/images, image import to Stage or Library, stage backgrounds, audio tracks and rotoscope guides.

## Publish & export

- Animate-style **Publish Settings** dialog (`Ctrl+Shift+E` or the Export button).
- Real video output through the bundled FFmpeg encoder: **MP4 (H.264), WebM (VP9), MKV, QuickTime MOV and AVI**.
- Animation output: **Animated GIF, Animated APNG, PNG sequence**, and **sprite sheet + JSON atlas**.
- Document output: self-contained animated **HTML** and editable project **JSON**.
- Quality, scale, frame-rate, loop-count and optional bone-overlay controls, with live progress while encoding. Long MCP-driven exports keep rendering in the background (no rAF throttling) and the bridge/renderer timeouts allow up to 30 minutes.
- Video exports mix the project **audio track** (volume, mute and start frame respected) into MP4/MKV/MOV as 48 kHz AAC or WebM as Opus, with project-length padding; `quality >= 90` switches to slower film-quality presets.
- MCP/automation exports accept an explicit `outputPath` and run with no dialogs.

## MCP server for AI agents

Animate can be driven end-to-end by MCP clients such as Claude Desktop, Cursor or Codex. The stdio server forwards tool calls to the running desktop app over a token-authenticated loopback bridge.

### Enable

1. Open **Edit → Preferences… (`Ctrl+U`) → AI / MCP Server**. The server is **on by default**; the toggle can stop/restart it.
2. Status shows the loopback URL and port (`http://127.0.0.1:47630`, incrementing up to `47649` if busy).
3. Copy the ready-made **stdio config** with the **Copy config** button (or use **Copy discovery path** for debugging).

The generated config looks like:

```json
{
  "mcpServers": {
    "animate": {
      "command": "/path/to/Animate",
      "args": ["--mcp"]
    }
  }
}
```

On Windows `command` is the installed `Animate.exe`; on Linux AppImage builds it is the AppImage path. If a custom discovery path is in use, the config also includes `"env": { "ANIMATE_MCP_DISCOVERY_FILE": "…" }`. The same executable can be launched directly as the stdio server with `Animate --mcp` (or `ANIMATE_MCP_STDIO=1`).

**The Animate desktop app must be running with the MCP server enabled** for tools to reach the editor. The stdio process exits cleanly when its client disconnects.

### Discovery & environment

- The app writes `~/.animate/mcp.json` (mode `0600` where supported) containing `url`, `host`, `port`, `token`, `pid`, `version` and `startedAt`.
- `ANIMATE_MCP_DISCOVERY_FILE` overrides the discovery file location (both app and stdio server honour it).
- `ANIMATE_MCP_PORT` sets the preferred bridge port.
- The enable/disable setting is stored in `mcp-settings.json` inside the app's user-data folder.
- The HTTP bridge only accepts loopback hosts/origins and requires `Authorization: Bearer <token>` (or `x-animate-token`); `/invoke` takes `{ "name": "...", "args": { ... } }`. `/health` is public. Request bodies are capped at 64 MB and long exports may run up to 30 minutes.

### Tools (34)

| Area | Tools |
| --- | --- |
| Project & state | `animate_get_state`, `animate_new_project`, `animate_open_project`, `animate_save_project`, `animate_update_project`, `animate_history`, `animate_dispatch`, `animate_set_view` |
| Layers & keyframes | `animate_layer`, `animate_keyframe` |
| Shapes & drawing | `animate_add_shape`, `animate_update_shape`, `animate_delete_shape`, `animate_duplicate_shape`, `animate_arrange_shape`, `animate_shape_clipboard`, `animate_transform_shape`, `animate_align_shapes`, `animate_draw_stroke`, `animate_brush_library`, `animate_erase`, `animate_pick_color`, `animate_break_apart` |
| Motion, rigs, assets | `animate_motion_path`, `animate_bone`, `animate_library`, `animate_import_image`, `animate_set_background_image`, `animate_set_rotoscope`, `animate_set_audio_track` |
| Styles & output | `animate_style_guide`, `animate_boil`, `animate_render_frame`, `animate_export` |

- `animate_render_frame` returns an inline PNG/JPEG (plus metadata) and can save to `outputPath`; use it between steps to inspect your work.
- `animate_export` supports `mp4`, `webm`, `mkv`, `mov`, `avi`, `gif`, `apng`, `pngseq`, `sheet`, `html` and `json`, writing directly to `outputPath` (relative paths resolve under Documents). Video exports mix in the project audio track unless `audio: false`; `quality` values `>= 90` use slower film-quality x264/VP9 presets.
- **Paint & compositing:** fills and strokes accept CSS-like gradients — `linear-gradient(135deg, #0b1026 0%, #4cc9f0 100%)` and `radial-gradient(circle at 50% 45%, 70%, #ffffff 0%, rgba(255,255,255,0) 100%)`. Shapes also support `shadowColor/shadowBlur/shadowOffsetX/shadowOffsetY` (glows), `blendMode` (`screen`, `overlay`, `multiply`, `soft-light`, `color-dodge`, ...) and `filter` (`blur(12px) brightness(1.1)`). Motion tweens interpolate position, rotation, opacity, width/height, `fontSize`, `letterSpacing`, `shadowBlur` and `strokeWidth`.
- **Typography:** `animate_add_shape` text accepts `fontWeight` (100–900), `letterSpacing`, `lineHeight` and `textAlign` (`left`, `center`, `right`). Animate bundles the OFL fonts **Cormorant Garamond** (variable roman + italic) and **Montserrat** (variable) alongside the existing system/DejaVu fonts.
- **Audio:** `animate_set_audio_track` attaches a clip by `path`/`dataUrl` (with `volume`, `muted`, `startFrame`); the audio bed is saved inside the project JSON and restored on reopen. Video exports mix it into MP4/MKV/MOV (AAC 192 kbps) or WebM (Opus 160 kbps) at 48 kHz.
- Frame numbers are 0-based, matching project JSON on disk.
- File reads/writes for tools go through the app and are restricted to paths chosen by the caller; the bridge never exposes arbitrary shell execution.

### Studio & handmade animation styles

Call `animate_style_guide` before authoring to get palettes, brush ids, stroke widths, timing/easing advice, workflow steps and pitfalls. Two groups are available:

- **Studio:** `flat-vector` (Flat Vector Studio), `motion-graphics` (Polished Motion Graphics), `cel-shaded` (Cel-Shaded Cartoon).
- **Handmade:** `ink-wash` (Ink & Wash Storybook), `pencil-sketch` (Pencil Sketch / Animatic), `crayon-charcoal` (Crayon & Charcoal), `paper-cutout` (Paper Cutout / Collage), `rough-boil` (Rough Frame-by-Frame Line Boil).
- `animate_draw_stroke` supports deterministic jitter (`seed`) for rough/overlapping passes; `animate_boil` duplicates a keyframe across frames and adds seeded per-frame line boil.
- Two guided MCP prompts are included: `studio_animation` and `handmade_animation` (each takes a `brief` argument).

## Keyboard shortcuts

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
| `Ctrl+0` | Fit the artboard in the window |
| `Ctrl+U` | Preferences |
| `Ctrl+Shift+E` | Publish Settings / video export |
| `Ctrl+Shift+M` | Toggle Simple / Pro mode |
| `Ctrl+Shift+H` | Home screen |
| `Ctrl+Shift+G` | Tutorials & guides |

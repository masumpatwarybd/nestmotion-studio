# NestMotion Studio — Prompt 10 Summary (Phase 10: camera, colour look, transitions, export presets)

## Frontend — `index.html` (Create page, no Worker change)
- **Per-scene camera movement**: every scene card has a **Camera
  movement** select — **Auto** (previous alternating Ken Burns),
  **Zoom in**, **Zoom out**, **Pan left / right / up / down**
  (picture drifts in the named direction at a fixed 1.16× zoom so
  edges never show), and **Static** (no zoom/pan; placeholder art
  also freezes). Smoothstep easing over the scene's effective
  duration. Applied identically in preview playback and render
  (both go through `drawScene`/`cameraTransform`). Stored per scene
  as `cameraMove`, kept on duplicate and AI scene regeneration,
  saved/restored in drafts; invalid/missing values fall back to
  Auto. The AI `cameraDirection` text field is unchanged.
- **Project colour look**: **Natural / Warm / Cool / Dramatic /
  Soft / Vintage / Black & white** presets via canvas `ctx.filter`
  on the scene visual only (scene label, subtitles and shade are
  drawn unfiltered after restore). **Vignette** toggle adds a
  radial dark-edge gradient. Both apply live to the preview and
  are burned into the render. Note: browsers without canvas
  `filter` support (older Safari) ignore the colour preset;
  vignette still works.
- **Transitions**: existing **Cut** and **Fade (crossfade)** plus
  **Dip to black** and **Dip to white** — the picture dips out
  over the last 0.25s of a scene and back in over the first 0.25s
  of the next (no dip at the very start/end of the video).
  Preview playback and render share `drawFrame`.
- **Export presets** (under Resolution): **YouTube 16:9 · 1080p**,
  **Shorts 9:16 · 1080p**, **Square 1:1 · 1080p**,
  **Standard 16:9 · 720p**, plus **Custom**. Choosing a preset sets
  aspect + resolution and updates the segmented controls, preview
  size/meta and scene image frames; manually changing aspect or
  resolution switches the preset back to Custom.
- **Frame rate**: **24 fps / 30 fps** select, used for the render
  canvas `captureStream(fps)` and shown in the preview meta line.
- **Persistence**: colour preset, vignette, fps, export preset,
  aspect, resolution and transition are saved in drafts
  (`colorPreset`, `vignette`, `fps`, `exportPreset`, plus existing
  `aspect`/`res`/`transition`) and restored on draft load with all
  controls synced; loading an older draft without these fields
  resets to Natural / no vignette / 30 fps / Custom. The same
  settings also persist in `localStorage` (`nestmotion-look` +
  existing `nestmotion-transition`) between visits.
- i18n: all new strings in en + bn (**398 keys, parity verified**);
  default English, Bangla only in the `bn` dictionary + selector
  label.

## Verified locally
- `node --check`: both inline frontend scripts and
  `worker/worker.js` parse OK; no duplicate static element IDs;
  i18n parity (398/398), no duplicate keys, all static
  `data-i18n`/`t()` keys exist (dynamic `mood*`/`cam*`/`color*`
  keys included in both dictionaries); Bangla grep clean outside
  the `bn` dictionary + language selector labels.
- Extracted logic test (Node): `cameraTransform` — zoom-in grows
  1.06→1.24, zoom-out shrinks, pan-left/right/up/down move the
  picture in the named direction, static is exactly zoom 1 with
  no pan, unknown movement and missing scene fall back to Auto,
  and pan offsets stay inside the zoom overflow for every
  movement (no exposed edges). Export-preset dimensions, dip
  transition values, B&W filter and fps capture wiring checked
  present in source.
- Not deployed/live-tested in this phase: parent to deploy
  Firebase Hosting (no Worker change), then live test — set
  different camera movements per scene and preview/render, each
  colour look + vignette in preview and rendered MP4, dip to
  black/white across a cut, each export preset (aspect/resolution
  + preview meta), 24 fps render, and save + reload a draft
  checking camera moves and look settings restore.

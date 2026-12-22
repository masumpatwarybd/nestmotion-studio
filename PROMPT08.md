# NestMotion Studio — Prompt 08 Summary (Phase 08: timeline + real rendering)

## Frontend — `index.html` (Create page, no Worker change)
- **Video timeline card** (full width under the workspace): three real
  tracks built from the actual scenes —
  **Visual** (scene image thumbnail, number, title, effective duration),
  **Voice** (generated-voice block with its real duration, or a dashed
  "No voice" placeholder), **Subtitles** (one mini-block per real
  subtitle segment at its start/end, or "No subtitles").
  Block widths are proportional to duration; a **Zoom** slider
  (14–140 px/sec) rescales all tracks inside a horizontal scroller;
  total duration + scene count shown; a red **playhead** follows
  preview playback and rendering. Clicking any block selects that
  scene; **dragging visual blocks reorders scenes** (existing
  Move up/down buttons still work too).
- **Effective scene duration** = `max(scene duration, narration voice
  duration)` whenever the scene has generated voice, so narration is
  never cut. The timeline block notes "voice Xs extends scene" when
  this happens, and the timeline hint explains the rule. Preview
  timing, scene selection offsets, total duration and project
  SRT/VTT cumulative offsets all use the same effective durations,
  so exports line up with the rendered video.
- **Render** (real-time in-browser, as before, now complete):
  - Scene images are drawn with a **Ken Burns** slow zoom + pan
    (zoom-in/pan one way on even scenes, zoom-out/opposite pan on
    odd scenes, smoothstep easing) in both preview playback and the
    rendered file. Scenes without an image keep the animated
    gradient art.
  - **Transition select: Cut / Fade (crossfade)** — 0.5s crossfade
    into each scene after the first, applied in preview playback and
    rendering. Choice persists in localStorage and in saved drafts.
  - **Per-scene audio mixing:** every scene's generated MP3 is
    decoded with WebAudio before recording (real durations refresh
    `audioDuration`, so effective durations are exact), then each
    voice is scheduled at its scene's timeline offset into a
    `MediaStreamDestination` mixed with the canvas stream. Recorder,
    audio clock and frame clock start together (120ms lead-in).
    Scenes without voice are silent and counted in an honest warning;
    a voice that fails to decode is named by scene number. The
    **uploaded voice file is the fallback** only when no scene has
    generated voice (avoids double narration).
  - **Subtitles burned in:** the active subtitle segment at each
    frame (existing appearance settings), or full narration text only
    when the scene has no generated subtitles.
  - **MP4 first:** mime candidates
    `video/mp4;codecs=avc1.640028,mp4a.40.2` → `avc1,mp4a.40.2` →
    `video/mp4` → WebM vp9/vp8 → WebM. A note beside the transition
    select honestly says whether this browser renders MP4 or falls
    back to WebM; download button label, file extension and blob
    type follow the actual format. Aspect ratio / 720p / 1080p
    settings are the existing ones.
  - **Real progress:** percent + elapsed/total + current scene x/y
    from the actual render clock; timeline playhead moves with it.
  - **Rendered-video preview player** appears under the render
    message with the actual recorded file (controls, plays inline);
    previous object URL is revoked on re-render.
- i18n: all new strings in en + bn (**329 keys, parity verified**);
  default English, Bangla only in the `bn` dictionary + selector
  label. Overview/render copy updated from "WebM" to honest
  MP4-where-supported wording. Design/auth/Cloudflare/language
  selector preserved.

## Verified locally
- `node --check`: both inline frontend scripts and
  `worker/worker.js` parse OK; no duplicate static element IDs;
  i18n parity + all `data-i18n`/`t()` keys exist; Bangla grep clean
  outside `bn` dictionary + selector label.
- Extracted logic test (Node): scenes (4s + 6.25s voice), (8s + 3.1s
  voice), (5s, no voice) → effective durations 6.25 / 8 / 5,
  offsets 0 / 6.25 / 14.25, total 19.25; `sceneAtTime` correct at
  boundaries and past the end; mime picker returns MP4 when
  supported, WebM otherwise, empty when neither.
- Not deployed/live-tested in this phase: parent to deploy Firebase
  Hosting (no Worker change), then live test with the 4-scene
  project — timeline tracks/zoom/click-select/drag-reorder, Cut vs
  Fade, Render (check format note + actual file extension), play the
  rendered preview (all 4 voices audible in order, subtitles burned,
  Ken Burns motion), download, and a scene whose voice is longer
  than its set duration. Note: preview Play still plays only an
  uploaded voice file; per-scene voices are heard in the render and
  in each scene card's player.

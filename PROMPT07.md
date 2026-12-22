# NestMotion Studio — Prompt 07 Summary (Phase 07: scene subtitles)

## Frontend — `index.html` (Create page, no Worker change)
- Every scene card has a **Scene subtitles** section with a status
  badge (Not generated / Generated / **Outdated — narration
  changed**) and an explicit **Estimated timing** note. Timing is
  estimated from the scene's **actual audio duration** when scene
  audio exists (duration probed from the generated/fetched MP3 and
  from the player's `loadedmetadata`), otherwise from the scene
  duration; the note says which source and total was used. It is
  never presented as word-level forced alignment.
- **Generate subtitles / Regenerate subtitles** splits the scene
  narration into readable phrases (sentence/clause boundaries,
  then ~7-word/42-char chunks, short neighbours merged; Bangla
  narration including `।` supported) and distributes the total
  duration across phrases weighted by text length, ending exactly
  at the audio/scene duration. Very short scenes merge phrases so
  segments stay ≥ ~0.8s.
- **Generate all subtitles** button above the cards generates for
  scenes that are missing/outdated, skips scenes with no
  narration (counted), and reports a generated/skipped summary.
- Segment editor per scene: editable **text, start and end
  (seconds)** for every segment (invalid end is repaired to
  start + 0.5s on change), **Add segment**, **Delete segment**,
  **Move up / Move down** reorder (time slots are preserved and
  segments re-sort by start), and **Seek** per segment.
- **Outdated detection:** editing narration after generation
  flips the badge to Outdated live without losing editor focus;
  editing back restores Generated. If real audio arrives later
  with a duration differing from the timing snapshot by > 0.35s,
  the badge also flips to Outdated so the user can regenerate.
- **Sync:** scene audio `timeupdate` highlights the active
  segment row and shows that segment in the preview subtitle
  overlay (drawing that scene); main preview playback does the
  same from scene-local time; Seek jumps the scene audio (or the
  preview position when there is no scene audio) to the segment
  start. When subtitles exist but no segment is active, the
  overlay hides instead of showing the whole narration.
- **Appearance:** existing subtitle controls extended — on/off,
  font size, text colour, background opacity, **background
  colour**, and **position (bottom/middle/top)** — applied live
  to the preview overlay and to subtitles burned into the
  rendered WebM (render now draws the active segment, not the
  full narration). Settings persist in localStorage and inside
  saved drafts.
- **Export:** per-scene **SRT** and **VTT** download, plus
  **Export project SRT / VTT** above the cards with cumulative
  scene-duration offsets and sequential cue numbering (SRT
  `HH:MM:SS,mmm`, VTT `WEBVTT` + `HH:MM:SS.mmm`). Scenes without
  subtitles are counted in an honest partial-export message;
  exporting with no subtitles at all shows a warning instead of
  downloading an empty file.
- **Draft persistence:** drafts store each scene's segments
  (id/text/start/end), `subtitleNarration`, timing source and
  timing duration, `audioDuration`, and the subtitle appearance
  settings; loading a draft restores all of them. Duplicate
  scene copies its subtitles; regenerating a scene's text clears
  them with the stale image/audio.
- i18n: all new strings in en + bn (311 keys, parity verified);
  default English, Bangla only in the `bn` dictionary + selector
  label. Design/auth/Cloudflare/language selector preserved.

## Verified locally
- `node --check`: both inline frontend scripts and
  `worker/worker.js` parse OK; no duplicate static element IDs;
  i18n parity + all `data-i18n`/`t()` keys exist; Bangla grep
  clean outside `bn` dictionary + selector label.
- Extracted subtitle engine test (Node): English narration with
  9.6s actual audio duration produced 5 contiguous segments
  ending exactly at 9.600s with timing source `audio`; narration
  edit flipped status to `outdated`; project SRT/VTT cumulative
  offset put scene 2 at `00:00:12,000` / `00:00:12.000`; Bangla
  narration split into 2 segments over the 8s scene duration.
  All pass.
- Not deployed/live-tested in this phase: parent to deploy
  Firebase Hosting (no Worker change), then live test Generate /
  Generate all subtitles, segment edit/add/delete/reorder/seek,
  audio-play highlight + preview overlay, appearance controls,
  scene + project SRT/VTT downloads, and draft save → reload →
  subtitles/settings restored.

# NestMotion Studio — Prompt 09 Summary (Phase 09: background music + sound effects)

## Frontend — `index.html` (Create page, no Worker change)
- **Background music card** (under the Voice card):
  - **Upload** your own MP3/WAV (click or drag-drop, type-checked).
  - **Generate ambient music** in-browser: WebAudio chord-pad
    synthesis rendered with `OfflineAudioContext` to a mono WAV
    (22.05 kHz, 16-bit). Mood select **Calm / Cinematic / Tense /
    Upbeat**, each with its own chord progression, pad waveform/
    filter, bass root, sparse seeded arpeggio (tense adds a soft
    low pulse). Duration = current project length (30s if no
    scenes yet, capped at 180s of synthesis — the render loops it
    to fill longer videos). Clearly labelled **generated ambient,
    synthesized in your browser — not an AI provider**, no
    Cloudflare credit used.
  - Preview player, name/size/duration/source meta, **Download**
    (WAV for generated, original file for uploads), **Remove**.
  - **Music volume** slider, **fade in / fade out** seconds,
    **ducking toggle** (lower music during narration).
  - Music also plays (looped, at the set volume, seeked to the
    playhead) during preview playback.
- **Per-scene sound effect**: each scene card has a sound-effect
  section — upload/replace MP3/WAV, preview player, **effect
  volume** slider, remove. Copied on scene duplicate, kept on AI
  scene regeneration.
- **Timeline**: new **Music** track (one block spanning the whole
  video, name + volume, "loops to fill the video" when shorter)
  and **Sound FX** track (per-scene effect blocks at scene offsets
  with volume, dashed "No sound effect" placeholders).
- **Render mix**: music and sound effects are decoded with WebAudio
  alongside narration and mixed into the same
  `MediaStreamDestination`:
  - Music loops (`loop=true`) or trims to the exact video length,
    through a gain envelope = volume × fade-in × fade-out ×
    ducking. Ducking drops music to **35%** during narration
    ranges (scenes with generated voice, or the uploaded-voice
    span) with 0.25s ramps; adjacent ranges merge.
  - Each sound effect starts at its scene's timeline offset at its
    own volume and is cut at the video end.
  - Decode failures are reported honestly (music / scene number)
    and left out; narration behaviour is unchanged.
- **Draft persistence**: music settings (mood, volume, fades,
  ducking) always saved. The music data URL is saved only when
  **< 3MB**; a larger **generated** track is stored as its
  mood+duration recipe and re-synthesized identically on load
  (seeded), while a larger **upload** is session-only — the card
  warns before saving and the draft load explains it must be
  re-added. Scene sound effects persist in drafts when their data
  URL is < 1MB.
- i18n: all new strings in en + bn (**371 keys, parity verified**);
  default English, Bangla only in the `bn` dictionary + selector
  label.

## Verified locally
- `node --check`: both inline frontend scripts and
  `worker/worker.js` parse OK; no duplicate static element IDs;
  i18n parity (371/371) + all `data-i18n`/`t()` keys exist
  (dynamic `mood*` keys included); Bangla grep clean outside the
  `bn` dictionary + language selector labels.
- Extracted logic test (Node): music gain envelope — fade-in
  0→full, duck to 35% across merged narration ranges with 0.25s
  ramps, restore after, fade-out to 0, no ducking when toggled
  off; WAV encoder header/size correct; draft serialization —
  large upload = session-only, large generated = recipe kept,
  small music = data URL kept.
- Not deployed/live-tested in this phase: parent to deploy Firebase
  Hosting (no Worker change), then live test — generate each mood
  and listen, upload music, volume/fade/ducking in a rendered
  video with narration, per-scene sound effect at its scene,
  music/SFX timeline tracks, download generated WAV, save + reload
  a draft with small music, generated music, and a >3MB upload
  (session-only warning).

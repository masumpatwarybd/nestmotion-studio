# NestMotion Studio — Prompt 11 Summary (Phase 11: projects, render history, asset library)

## Frontend — `index.html` (Projects + Overview, no Worker change)
- **Projects page**: search now matches **title or script**; **sort** by
  recently updated / recently created / title A–Z; **filter** Active /
  Archived / All. Each row shows a **thumbnail** (first scene image,
  downscaled to ≤320px JPEG at draft save; letter placeholder for older
  drafts without one), scene count, total duration (scene duration, or
  narration length when longer), created + updated dates, aspect, and
  asset counts (images · voices · subtitle scenes).
- **Status from assets**: Script only (no scenes) → Scenes planned →
  In progress (some image/voice/subtitle/music/SFX) → **Ready to render**
  (every scene has image + voice + subtitles); Archived overrides; a
  separate **Rendered {date}** badge appears when render history has an
  entry for that project.
- **Actions per project**: Load (unchanged restore), **Rename**
  (prompt, non-empty, syncs the Create title if that draft is open),
  **Duplicate** (deep copy, new draft + project id, "(copy)" title,
  un-archived; scene image/voice references still point at the original
  backend assets until re-saved), **Archive / Restore**, **Delete with
  confirmation** naming the project.
- **Draft save** now updates the open draft in place (tracked via
  `state.draftId`, set on load) instead of always adding a new row,
  preserving `createdAt` and archived state and refreshing `updatedAt`
  and the thumbnail. Legacy drafts (`date` only) work everywhere via
  fallbacks.
- **Render history**: every finished render records date, title,
  project id, format (MP4/WebM), file size, duration, width×height,
  resolution, aspect, export preset and fps into `localStorage`
  (`nestmotion-renders`, newest first, capped at 50; metadata only —
  video files are not kept). Full list + **Clear render history**
  (with confirmation) on Projects; **Latest render** card on Overview.
- **Asset library** (Projects): totals across all drafts — projects,
  scene images, scene voices, subtitle scenes, music tracks, sound
  effects — plus a per-project breakdown row with status, and a
  **storage estimate** from draft JSON size in this browser (backend
  image/voice assets explicitly not counted).
- i18n: all new strings in en + bn (**446 keys, parity verified**);
  default English, Bangla only in the `bn` dictionary + selector label.

## Verified locally
- `node --check`: both inline frontend scripts and `worker/worker.js`
  parse OK; no duplicate static element IDs; i18n parity (446/446), no
  duplicate keys, all static `data-i18n`/`t()` keys exist (dynamic
  `mood*` keys included in both dictionaries); Bangla grep clean
  outside the `bn` dictionary + language selector labels.
- Extracted logic test (Node): `draftStats` — ready project (2 scenes,
  narration-extended duration 11s, 2 images/voices/subtitle scenes,
  3 segments, SFX + music) and script-only / scenes-planned /
  in-progress / archived statuses all correct; title sort and active
  filter behaviour checked.
- Not deployed/live-tested in this phase: parent to deploy Firebase
  Hosting (no Worker change), then live test — save a draft twice
  (updates in place, thumbnail appears), search/sort/filter, rename,
  duplicate, archive/restore, delete confirm, render a video and check
  it appears in Projects render history + Overview latest render with
  correct format/size/duration/resolution/preset, asset library counts
  and storage estimate, clear history, and Bangla labels throughout.

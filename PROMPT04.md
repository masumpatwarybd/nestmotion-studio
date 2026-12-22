# NestMotion Studio — Prompt 04 Summary (Phase 04: AI scene breakdown)

## Worker — `worker/worker.js`
- New config const `TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct"`
  (change model there only), `MAX_SCRIPT_CHARS = 20000`, `MAX_SCENES = 60`.
- `POST /scenes {script, language: "en"|"bn"}` — Firebase-authenticated,
  uses the signed-in user's own encrypted Cloudflare credentials
  (Phase 03 store). Validates language/script (empty → `invalid_script`,
  >20,000 chars → `script_too_long`, bad language → `invalid_language`,
  no credentials → `not_configured`).
  - System prompt: semantic scene breakdown (by meaning/visual change,
    not sentence-split), preserve narration wording/meaning/order, no
    invented facts, ~3–8s scenes, title/narration in script language,
    `imagePrompt` always English cinematic with no text/logos/watermarks,
    realistic `durationSeconds`, camera/mood/transition.
  - Required JSON schema: `projectTitle, language, totalScenes,
    estimatedDuration, scenes[{sceneId, sceneNumber, title, narration,
    visualDescription, imagePrompt, durationSeconds, cameraDirection,
    visualMood, transition}]`.
  - Robust parsing: accepts object or string responses, strips code
    fences/prose, extracts outermost JSON, fixes trailing commas.
    Normalizes/validates every scene (unique ids, sequential numbers,
    clamped durations 1–60s, estimated duration when invalid, field
    length caps, totals recomputed server-side).
  - On unusable output: ONE repair retry asking the model for corrected
    JSON only; still unusable → 502 `ai_invalid_response`. Empty model
    reply → 502 `ai_empty_response`. Cloudflare failures → 502
    `cloudflare_text_failed` with sanitized/truncated message. Token
    never returned or logged.
- `POST /regenerate {scene, language, scriptContext}` — same auth/creds;
  scene narration required (`invalid_scene`); context capped at 20,000
  chars. Returns `{scene, language}` with the original `sceneId`/
  `sceneNumber` preserved; same parse/repair-once/error handling.

## Frontend — `index.html` (Create page)
- "Make scenes" sentence-splitting removed. **Generate scenes** button
  calls `POST /scenes` with the script + current UI language (`en`/`bn`).
  Validation: empty, >20,000 chars, or <5 words shows a translated
  warning. Loading state disables the button ("AI is planning your
  scenes…"). On error the exact translated error is shown and **no fake
  fallback scenes are created** (existing scenes stay untouched).
- On success: project state kept in memory (`state.project` title/
  language/totalScenes/estimatedDuration; empty project-title field is
  filled from the AI title), script snapshot saved, scenes rendered,
  then AI images generate per scene using each scene's `imagePrompt`
  (existing Phase 03 flow; honest art fallback for images only).
  Voice upload still retimes scene durations to the voice length.
- Scene cards: click header to preview/select; expand/collapse; every
  field editable (title, duration, narration, visual description,
  image prompt, camera direction, visual mood, transition) with live
  state/preview/total updates without losing input focus.
  Actions: move up/down, duplicate, delete (with confirm), and
  per-scene **Regenerate with AI** (`POST /regenerate` with script
  context; stale image cleared; busy state; error shown, scene kept).
- **Add scene** button appends a blank user-editable scene.
- Total estimated duration + scene count shown above the cards.
- Script-changed warning appears when the script no longer matches the
  snapshot the scenes were generated from (including after Clear);
  Clear button retained (clears script + count, warning updates).
- Drafts: save now includes serialized scenes (all fields, no image
  data), project meta and script snapshot; load restores scenes,
  project and snapshot (warning state correct). Old drafts without
  scenes still load.
- i18n: all new/changed strings in en + bn (214 keys, parity verified);
  default English, no Bangla visible by default (Bangla only in the
  `bn` dictionary + selector label). Design/auth/settings/language
  selector preserved.

## Verified locally
- `node --check`: worker (ES module) + both inline frontend scripts OK;
  no duplicate element IDs; i18n parity + all `data-i18n`/`t()` keys
  exist; Bangla grep clean outside `bn` dictionary + selector.
- Worker mock end-to-end (self-signed RS256 Firebase-style token,
  mocked JWKS + Cloudflare, in-memory KV): unconfigured 404, config
  save, token absent from KV plaintext/responses, empty/too-long/bad-
  language validation, fenced/prose JSON extraction, duplicate-id and
  bad-duration normalization, totals recomputed, text-model URL + user
  token used server-side, repair retry success, invalid-after-repair
  502, Cloudflare error 502, regenerate preserves id/number, invalid
  scene 400, no-auth 401. All pass.
- Not deployed/live-tested in this phase: parent to redeploy Worker
  (`wrangler deploy`) + Firebase Hosting, then live test Generate
  scenes (en + bn), edit/move/duplicate/delete/regenerate, script-
  changed warning, draft save/load with scenes.

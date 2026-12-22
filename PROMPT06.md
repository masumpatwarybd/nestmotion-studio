# NestMotion Studio — Prompt 06 Summary (Phase 06: per-scene narration voice)

## Worker — `worker/worker.js`
- `POST /voice {text, voice?}` — English text-to-speech with the
  user's own encrypted Cloudflare credentials, model
  `@cf/deepgram/aura-1` (verified: returns MP3 binary for `{text}`).
  - Voices validated against `asteria, luna, orion, arcas, athena,
    zeus` (`invalid_voice`); sent as `speaker` only when given.
    If Cloudflare rejects the speaker, retries once with the model
    default voice and returns `voice:null, fallback:true` honestly.
  - Text required, max 2,000 chars (`invalid_text`/`text_too_long`).
  - **English only:** Bangla text (U+0980–U+09FF) is rejected with
    400 `bangla_voice_unsupported` — no fake Bangla speech; the
    upload-your-own-voice option remains for Bangla.
  - Handles MP3 binary (and JSON base64) responses, validates
    base64 + size cap, returns `{audio, contentType:"audio/mpeg",
    voice, fallback}`. Errors sanitized (`cloudflare_voice_failed`,
    `cloudflare_no_audio`, `audio_too_large`).
- Audio persistence in the existing KV namespace (`CREDS`), key
  `aud:{uid}:{projectId}:{sceneId}` — uid from the verified
  Firebase token, so users cannot read/delete each other's audio.
  - `POST /audio {projectId, sceneId, audioBase64, voice?,
    narration?}` — id/base64 validation (`invalid_audio_id`,
    `invalid_audio`), 3,500,000 base64-char cap ≈ 2.6 MB
    (`audio_too_large`, 413). Stores audio + voice + the narration
    text it was generated from (for outdated detection).
  - `GET /audio?projectId&sceneId` — `{audio, contentType, voice,
    narration, updatedAt}` or 404 `audio_not_found`.
  - `DELETE /audio?projectId&sceneId` (JSON body also accepted).
- Same auth, origin, and rate-limit rules as all other endpoints.

## Frontend — `index.html` (Create page)
- Every scene card has a **Narration voice** section: status badge
  (Not generated / Generating… / Generated / Failed /
  **Outdated — narration changed**), voice select (Asteria, Luna,
  Athena — female; Orion, Arcas, Zeus — male), **Generate voice /
  Regenerate voice** (old audio stays playable until the new one
  succeeds; failure keeps it with the exact error), native
  `<audio controls>` player, **Download voice** (real MP3,
  `nestmotion-scene-{n}-voice.mp3`), **Remove voice** (confirm;
  also deletes the saved backend copy).
- **Outdated detection:** editing narration (or changing the
  chosen voice) after generation flips the badge to Outdated live,
  without losing editor focus; editing back restores Generated.
- **Generate all voices** button above the cards: sequential for
  scenes that are missing/failed/outdated, per-scene progress,
  Bangla-narration scenes skipped and counted, ends with a
  generated/failed/skipped summary.
- **Bangla honesty:** a scene whose narration contains Bangla
  shows "AI voice supports English narration only. For Bangla,
  upload your own voice recording in the Voice section above",
  its Generate button is disabled, and the Voice upload card
  carries the same note. Upload-voice flow unchanged.
- Persistence: generated audio saved via `POST /audio` under
  `projectId` + `sceneId`; scene keeps `audioRef`, `voice`,
  `audioVoice`, `audioNarration`. Save-failure reported honestly
  (audio still usable locally).
- Drafts: save stores `audioRef`/`voice`/`audioNarration`/
  `audioVoice` (never audio data in localStorage); unstored audio
  is persisted first. Load restores refs and fetches saved audio
  via `GET /audio`, re-checking outdated against current
  narration; 404 leaves the honest empty state. Duplicate scene
  persists its own copy; delete scene / regenerate scene text /
  remove voice delete the stored backend copy.
- i18n: all new strings in en + bn (278 keys, parity verified);
  default English, Bangla only in the `bn` dictionary + selector
  label. Design/auth/settings/language selector preserved.

## Verified locally
- `node --check`: worker + both inline frontend scripts parse OK;
  no duplicate static element IDs; i18n parity + all
  `data-i18n`/`t()` keys exist; Bangla grep clean outside `bn`
  dictionary + selector label.
- Worker mock end-to-end (self-signed RS256 Firebase-style token,
  mocked JWKS + Cloudflare, in-memory KV): config save,
  `/voice` sends `{text, speaker:"luna"}` and returns base64 MP3,
  speaker-rejection falls back to default voice
  (`voice:null, fallback:true`), Bangla text 400
  `bangla_voice_unsupported`, bad voice/empty text 400,
  unconfigured user 404, `POST /audio` stores under
  `aud:user-A:proj-1:scene-1`, `GET /audio` round-trips exact
  base64 + voice + narration, another user 404, bad id/base64
  400, DELETE then GET 404, no-auth 401, token absent from KV
  plaintext. All pass.
- Not deployed/live-tested in this phase: parent to redeploy
  Worker (`wrangler deploy`) + Firebase Hosting, then live test
  Generate voice / Regenerate / Generate all voices / player /
  Download / Remove, narration edit → Outdated badge, Bangla
  scene note + disabled button, draft save → reload → audio
  restored.

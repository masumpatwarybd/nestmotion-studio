# NestMotion Studio — Prompt 05 Summary (Phase 05: per-scene AI images)

## Worker — `worker/worker.js`
- `POST /generate` unchanged model (`@cf/black-forest-labs/flux-1-schnell`,
  user's own encrypted Cloudflare credentials), now always appends a
  safe suffix server-side if missing: wholesome, family-friendly,
  fully clothed, modest clothing, no text/letters/logos/watermark.
- Image persistence in the existing KV namespace (`CREDS`), key
  `img:{uid}:{projectId}:{sceneId}` — uid always from the verified
  Firebase token, so users cannot read/delete each other's images.
  - `POST /image {projectId, sceneId, imageBase64, contentType?}` —
    validates ids (`[A-Za-z0-9_-]{1,80}` → `invalid_image_id`),
    base64 shape/length (`invalid_image`), size limit
    3,500,000 base64 chars ≈ 2.6 MB (`image_too_large`, HTTP 413),
    content type restricted to jpeg/png/webp (default jpeg).
    Stores `{image, contentType, updatedAt}`; returns ok + reference.
  - `GET /image?projectId&sceneId` — returns
    `{projectId, sceneId, image, contentType, updatedAt}` or
    404 `image_not_found`.
  - `DELETE /image?projectId&sceneId` (JSON body also accepted) —
    deletes the stored copy, returns ok.
- Same auth, origin, and rate-limit rules as all other endpoints.

## Frontend — `index.html` (Create page)
- Every scene card has an image section: aspect-ratio preview
  (follows the selected 16:9 / 9:16 / 1:1), honest empty state
  ("No image generated yet" — no fake placeholder shown as
  generated), and a status badge:
  Not generated / Generating… / Generated / Failed.
- Per-scene actions: **Generate image** / **Regenerate image**
  (old image stays visible until the new one succeeds; on failure
  status = Failed with the exact error, old image kept),
  **View full** (modal, backdrop/Esc/Close), **Download image**
  (actual generated file, `nestmotion-scene-{n}.jpg|png|webp`),
  **Remove image** (confirm; also deletes the saved backend copy).
- **Generate all missing images** button above the cards: generates
  sequentially for scenes without an image, with per-scene progress
  ("Generating image {done} of {total} (scene {n})…"), continues
  past individual failures, and ends with a generated/failed
  summary. Auto-generation after Generate scenes uses the same flow.
- Prompt safety: frontend appends the safe suffix (wholesome,
  fully clothed, no text…) to every image prompt; on an
  NSFW/safety-filter error it retries ONCE with a simplified safe
  prompt built from the scene's visual description/title.
- Persistence: after a successful generation the image is saved via
  `POST /image` under the current `projectId` (new id per Generate
  scenes run) + `sceneId`; the scene keeps an `imageRef`.
  Save-failure is reported honestly (image still usable locally).
- Drafts: save stores `projectId` and each scene's `imageRef`
  (never image data in localStorage); any not-yet-stored image is
  persisted first. Load restores `projectId`/refs and fetches saved
  images via `GET /image`; a 404 leaves the honest empty state.
  Duplicate scene persists its own copy under the new sceneId;
  delete scene / regenerate scene text / remove image delete the
  stored backend copy.
- i18n: all new strings in en + bn (241 keys, parity verified);
  default English, Bangla only in the `bn` dictionary + selector
  label. Design/auth/settings/language selector preserved.

## Verified locally
- `node --check`: worker (ES module) + both inline frontend
  scripts OK; no duplicate element IDs; i18n parity + all
  `data-i18n`/`t()` keys exist; Bangla grep clean outside `bn`
  dictionary + selector label.
- Worker mock end-to-end (self-signed RS256 Firebase-style token,
  mocked JWKS + Cloudflare, in-memory KV): config save, `/generate`
  sends safe-suffixed prompt, `POST /image` stores under
  `img:user-A:proj-1:scene-1`, `GET /image` round-trips the exact
  base64, another user gets 404, bad id 400 `invalid_image_id`,
  bad base64 400 `invalid_image`, oversize 413 `image_too_large`,
  missing 404 `image_not_found`, DELETE (query and body) then GET
  404, no-auth 401. All pass.
- Not deployed/live-tested in this phase: parent to redeploy Worker
  (`wrangler deploy`) + Firebase Hosting, then live test Generate
  image / Regenerate / Generate all missing / View full / Download /
  Remove, draft save → reload → images restored, NSFW-retry path.

# NestMotion Studio — Prompt 03 Summary (Phase 03: Cloudflare backend + language)

Source: ChatGPT Prompt 03 summary from parent agent, plus user requirement:
site default English, no Bangla visible by default, বাংলা/English selector.

## Backend — `worker/`
- `worker/worker.js` — Cloudflare Worker `nestmotion-api` (see `worker/wrangler.toml`).
- `worker/wrangler.toml` — KV binding `CREDS` with placeholder id
  `REPLACE_WITH_KV_NAMESPACE_ID` (fill after creating the namespace),
  vars `FIREBASE_PROJECT_ID=nestmotion-studio`,
  `ALLOWED_ORIGIN=https://nestmotion-studio.web.app`.
- CORS: only the allowed origin; other origins get 403, preflight 204.
- Auth: Firebase ID token verified against Google JWKS
  (`securetoken@system.gserviceaccount.com`), RS256 signature, `iss`,
  `aud`, `exp`, `iat`, `sub` checked; JWKS cached per Cache-Control,
  refetched once on unknown `kid`. Generic 401, no internals leaked.
- Endpoints (all authenticated):
  - `POST /config` — validates Account ID (32 hex) + token, encrypts
    `{accountId, token}` with AES-GCM (random 12-byte IV,
    `ENCRYPTION_KEY` secret = base64 32 bytes), stores in KV keyed by uid.
  - `GET /config/status` — `{configured, accountMasked (••••last4), tested, testedAt}`.
  - `DELETE /config` — removes the record.
  - `POST /test` — decrypts, calls Cloudflare
    `GET /accounts/{id}/ai/models/search?per_page=1` (verifies token +
    Workers AI permission without spending generation credit), records
    tested true/false + timestamp.
  - `POST /generate {prompt}` — calls
    `@cf/black-forest-labs/flux-1-schnell` with `steps: 4`, validates the
    returned base64 image, returns `{image, contentType}` JSON.
- Rate limit: simple KV counter, 60 requests/minute per uid
  (KV is eventually consistent, so this is a soft limit).
- Secrets: token never returned, logged, or stored in plaintext;
  error messages sanitized/truncated; body size limits on inputs.

## Frontend — `index.html`
- Settings: Cloudflare credentials are no longer stored in localStorage
  (legacy `nestmotion-cf-account`/`nestmotion-cf-token` keys are purged on
  load; users must re-enter them once to save to the backend).
- Backend URL constant, to replace after deploy:
  `API_BASE = "https://nestmotion-api.PLACEHOLDER.workers.dev"`.
  Until replaced, Settings honestly shows "Backend not connected yet…"
  and AI images stay off with scene-art fallback.
- Save securely / Test connection / Remove buttons with exact status
  wording: not configured / saved–not tested / connected / test failed /
  backend not connected. Requests carry the Firebase ID token
  (`user.getIdToken()`); backend error codes map to translated messages.
- Scene generation: checks `/config/status`; if configured, per-scene
  `POST /generate`; otherwise honest message + colourful canvas art.
  Any failure shows the exact error and stops further AI calls.
- `firebase.json`: CSP `connect-src` now allows the placeholder Worker
  origin instead of `api.cloudflare.com` (browser no longer calls
  Cloudflare directly); `worker/**` and `PROMPT*.md` excluded from hosting.
  **After deploy, update both `API_BASE` and the CSP entry to the real
  `https://nestmotion-api.<subdomain>.workers.dev` URL.**

## Language (user requirement)
- Default English everywhere; no Bangla visible by default.
- বাংলা/English selector in the topbar and on the auth page, stored in
  localStorage (`nestmotion-lang`), default `en`.
- Full i18n dictionary (177 keys, en/bn parity): all static labels,
  buttons, headings, placeholders, toasts, errors, auth errors, backend
  status/error messages, document title and `html lang` switch live.
- Verified: Bangla text exists only inside the `bn` dictionary and the
  selector's বাংলা option label.

## Deploy steps still needed (not done in this phase)
1. `cd worker && npx wrangler login`
2. `npx wrangler kv namespace create CREDS` → paste id into `wrangler.toml`.
3. `openssl rand -base64 32` → `npx wrangler secret put ENCRYPTION_KEY`.
4. `npx wrangler deploy` → note the workers.dev URL.
5. Set `API_BASE` in `index.html` + CSP `connect-src` in `firebase.json`
   to that URL; redeploy Firebase Hosting.
6. Live test: sign in → Settings save real Cloudflare credentials →
   Test connection = Connected → Make scenes produces AI images;
   Remove → status Not configured; language toggle both ways.

## Verified locally
- `node --check` passes for `worker.js` (as ES module) and both inline
  frontend scripts; no duplicate element IDs; `firebase.json` valid.
- Worker end-to-end mock test (self-signed RS256 Firebase-style token,
  mocked JWKS + Cloudflare API, in-memory KV): status/save/status/test/
  generate/delete all correct; token absent from KV plaintext and from
  every response; bad origin 403; no auth 401; OPTIONS 204 with CORS;
  generate while unconfigured 404.
- i18n: en/bn key parity, every `data-i18n`/`t()` key exists, Bangla
  grep clean outside `bn` dictionary + selector label.
- Not deployed, not live-tested against real Cloudflare/Firebase yet.

# Prompt 14 — Security Audit (actual checks, 2026-12-22)

Scope audited: `worker/worker.js` (auth, rate limit, validation, credential
storage), `firebase.json` hosting headers/ignore list, `index.html` secret
scan + XSS sinks, legal pages. No live deploy in this phase — parent to
deploy Worker + Firebase Hosting and live-test.

## Worker auth — verified in code

- Every known route requires a Firebase ID token; unknown routes 404 before
  auth. RS256 only, `kid` required, signature verified against Google JWKS
  (cached per Cache-Control), `iss`/`aud` pinned to the Firebase project,
  `exp`/`iat` checked, `sub` length-capped. uid always comes from the
  verified token — image/audio/credential KV keys are uid-scoped, so one
  user cannot read/delete another's assets by guessing IDs.
- CORS/origin: only `https://nestmotion-studio.web.app` gets
  `Access-Control-Allow-Origin`; a foreign `Origin` is 403 (preflight too).
  Requests with no Origin (non-browser) still need a valid bearer token.
- Credentials: AES-GCM encrypted with a Worker secret, random 12-byte IV,
  never returned (status shows last-4 masked only), never logged; error
  responses are structured and never include internals.

## Rate limit / validation — verified in code

- 60 requests/minute per uid (KV counter, 120s TTL) on all authed routes,
  429 with a clear message. Known limit: KV counters are eventually
  consistent, so the cap is approximate under parallel bursts — acceptable
  for this app, noted honestly.
- Body size caps per endpoint (config 4 KB … image/audio ~3.5 MB base64),
  account ID must be 32 hex, token 20–512 chars no spaces, prompt ≤1500,
  script ≤20000, scenes ≤60, TTS ≤2000 chars + voice whitelist + Bangla
  rejected honestly, image/audio IDs `^[A-Za-z0-9_-]{1,80}$`, base64 shape
  and size checked, image content-type whitelist (jpeg/png/webp, else
  coerced — no SVG), audio stored as audio/mpeg only.

## Real issues found and fixed in this phase

1. **Body cap was checked after full buffering** (`request.text()` then
   length in chars, not bytes) — an oversized/chunked body was fully read
   into memory first. `readJsonBody` now rejects on declared
   Content-Length and enforces the cap while streaming, cancelling the
   reader when exceeded.
2. **JWKS fetch amplification**: a forged token with a random `kid` forced
   a fresh JWKS fetch on every request. Forced refresh is now at most
   once per minute; cached keys still verify real tokens.
3. **Unescaped media URLs in scene HTML**: `s.image`/`s.audio`/SFX
   `dataUrl` were interpolated into `src=`/`href=` attributes without
   `esc()` (all other user text already escaped). Now escaped — closes an
   attribute-injection path via tampered draft data.
4. **Privacy page was wrong about tokens**: it claimed the Cloudflare
   token is stored only in browser localStorage and never sent to us.
   Reality (since Phase 03): sent over HTTPS to the Worker, stored
   AES-GCM-encrypted server-side, never in the browser. `privacy.html`
   corrected to match.
5. **`package.json`/`package-lock.json` were publicly served** by Firebase
   Hosting (`public: "."`). Added to the ignore list (worker/** and
   PROMPT*.md were already ignored).

## Firebase headers — verified, no change needed

CSP (default-src 'self'; connect-src pinned to the Worker + Firebase/Google
auth endpoints; object-src 'none'; frame-ancestors 'none'), HSTS 1 year,
X-Frame-Options DENY, nosniff, Referrer-Policy strict-origin-when-cross-origin,
Permissions-Policy camera/geolocation/payment/usb off, microphone self only.
Honest note: `script-src 'unsafe-inline'` remains because the app is one
inline-script HTML file; removing it needs a build step (future work).
`img-src https:` is broad (Google profile photos + generated images).

## Secret scan — clean

Grepped the tree (excluding package-lock) for api-key/secret/token/password/
Bearer/AIza/sk-/ghp_/private-key patterns. Only hits: UI copy, variable
names, and the Firebase web `apiKey` in `firebaseConfig` — that is a public
project identifier by design, not a secret (access is governed by Firebase
rules + the Worker's token verification). `ENCRYPTION_KEY` exists only as a
Worker secret; wrangler.toml contains only the KV namespace id and public
vars. Legacy localStorage token keys are actively purged on load.

## Checks actually run

- `node --check worker/worker.js` OK; all 3 inline scripts extracted from
  index.html and `node --check` OK; `firebase.json` parses as JSON.
- Mock Worker test (Node, fake KV/env): unauthenticated POST /config →
  401 `unauthorized`; malformed bearer → 401; foreign Origin → 403;
  unknown route → 404. All as expected.
- Not run: live deploy, real Firebase token end-to-end, rate-limit burst
  against production KV. Parent to deploy and live-test sign-in, Settings
  save/test, scene/image/voice generation after this change (body streaming
  + JWKS cooldown touch every authed request).

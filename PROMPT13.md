# Prompt 13 — Billing & Usage

Frontend only (`index.html`), no Worker change. Not deployed — parent to deploy Firebase Hosting and live-test.

## Implemented

- **New Billing & Usage page** (`#/billing`, sidebar item between My Projects and Settings,
  protected route like the others, topbar title + language switching wired).
- **Current plan: Free (Active)** — honest note that NestMotion itself is free, AI scenes/
  images/voices run on the user's own Cloudflare account and credit (credentials managed in
  Settings), and rendering happens in the browser.
- **Usage counters** tracked locally (`localStorage` key `nestmotion-usage`): scenes,
  images, voices and renders. Incremented only on success — scene generation adds the scene
  count, each generated scene image/voice adds 1, each finished render adds 1. Failures and
  regenerating a single scene's text are not counted as new scenes. Labelled as a local
  record; the Cloudflare dashboard remains the real credit source.
- **Usage history**: newest-first list of counted events (type × count, date/time in the
  selected language), capped at 100 entries, honest empty state, **Clear usage history**
  with confirmation (resets counters too). Corrupt/foreign stored data is sanitized on load.
- **Plans**: Free shown active with a disabled "Current plan" button; **Pro shown with
  "Payment is not configured yet"** and a disabled "Not available yet" button — no price,
  no checkout, nothing charged, nothing faked.
- **Transaction history**: honest empty state — no transactions, never charged, no payment
  method on file.
- Usage data is included in Settings → Export my data (JSON); no secrets involved.
- i18n en/bn for all new strings, default English, Bangla only in the `bn` dict + selector.

## Verified

- `node --check` all 3 inline scripts + `worker/worker.js` (as .mjs): OK.
- i18n parity: **499 en / 499 bn keys**, no en-only/bn-only; every `data-i18n*` key exists
  in both dictionaries; Bangla outside the `bn` dict only in the language selector labels.
- No duplicate element IDs.
- Extracted usage-logic test: scenes 4 / images 2 / voices 2 / renders 1 counted, unknown
  type ignored, history newest-first; corrupt stored data sanitized to zeros with only
  valid history entries kept. All pass.

## Live test needed after deploy

- Sidebar shows Billing & Usage; page opens signed-in, Free plan Active, Pro disabled.
- Generate scenes/images/voices and render a video, then check counters and history rows
  increase by the right amounts; reload and confirm they persist.
- Clear usage history (confirm dialog) resets counters/history.
- Switch language to বাংলা on the Billing page — all labels translate, dates localize.
- Export my data JSON includes the `usage` field.

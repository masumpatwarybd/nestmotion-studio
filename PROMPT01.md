# NestMotion Studio — Phase 01 Prompt Summary

Build NestMotion Studio Phase 01 as a single-file SPA (`index.html`), hash routing,
exact dark palette (bg `#090B10`, sidebar `#0B0E14`, card `#121722`, elevated
`#171E2B`, accent `#8B7CFF`, secondary accent `#5CC8FF`, text `#F5F6FA`, muted
`#969EAE`, border `rgba(255,255,255,.07)`, success `#36C98F`, warning `#F4B860`,
error `#F16B75`), Inter-first font stack, custom inline-SVG nest/motion logo
(concentric arcs + play triangle), Lucide-style stroke icons, clean English UI
with small Bangla hints, responsive (collapsible sidebar, mobile drawer +
hamburger + overlay, stacking workspace), accessible (aria-labels, focus-visible,
labelled inputs, real buttons).

## Pages
1. **Auth** — two-column (brand/value left, card right). Real Firebase Google
   sign-in via compat CDN 10.14.1 (`signInWithRedirect`, `getRedirectResult`,
   `onAuthStateChanged`), project `nestmotion-studio`,
   authDomain `nestmotion-studio.web.app`. Signed-in → Dashboard.
   "Continue without account" also opens the studio, with an honest note that
   drafts live only in this browser.
2. **Dashboard shell** — 250px sidebar, 72px topbar, nav Overview / Create
   Video / My Projects / Settings. Real user section (photo/name/email/sign
   out) only when signed in, otherwise a sign-in button. Overview: welcome +
   empty state + real quick action to Create Video. No invented numbers.
3. **Create Video** — project title; aspect 16:9 / 9:16 / 1:1; resolution
   720p / 1080p; empty script editor (example only as placeholder) with
   character + word count and Clear; voice upload drag-drop + click
   (MP3/WAV, real name/size/duration, remove); Scenes empty state, then
   "Scene বানাও" splits the script by sentences into real scene cards
   (number, text, duration weighted by voice length or 4s each), click to
   select/preview; subtitle on/off, size, colour, background opacity that
   actually apply to the preview subtitle; aspect-aware preview canvas with
   empty state, play/pause when scenes exist, subtitle overlay, gradient
   canvas art per scene; Render disabled without scenes, otherwise a real
   WebM render via `canvas.captureStream` + `MediaRecorder`, voice mixed in
   when uploaded, progress %, download link.
4. **My Projects** — search filter, empty state, real localStorage drafts
   only (Save Draft from Create saves title/script/aspect/date; list, load,
   delete).
5. **Settings** — real account info + sign out when signed in, else sign-in
   prompt; Cloudflare Account ID + API token (password input), Save/Remove,
   localStorage only (`nestmotion-cf-account` / `nestmotion-cf-token`),
   masked last-4, only ever "Saved in this browser". If a token is saved,
   Scene বানাও tries Cloudflare `flux-1-schnell` per scene, shows the exact
   error on failure, and falls back to canvas art.

## Rules
- Zero invented content: no demo data, balances, plans, usage figures,
  notifications, or decorative waveforms.
- Footer links Privacy / Terms / About / Contact (existing `.html` pages);
  cookie consent banner (Accept/Decline, localStorage, reopenable from footer).
- `firebase.json`: keep security headers; CSP allows Firebase Auth, the
  Cloudflare API, and Google user photos.

## Verify
- Extract inline JS and `node --check` it.
- `firebase.json` is valid JSON.
- Grep the page for banned invented-content words — must be zero.

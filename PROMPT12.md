# Prompt 12 — Settings: Profile, Workspace, Defaults, Security

Frontend only (`index.html`), no Worker change. Not deployed — parent to deploy Firebase Hosting and live-test.

## Implemented

- **Profile** (existing account card upgraded): real Firebase user photo, display name, email,
  sign-in provider(s) from `providerData`, email-verified yes/no, user ID. Edit display name
  (max 80 chars) saved with Firebase `updateProfile`, then sidebar/welcome refresh via
  `renderUser()`; empty name and save failures show honest messages. Sign out kept.
- **Workspace**: language selector (English/বাংলা, same `data-lang-select` wiring as topbar/auth,
  persisted `nestmotion-lang`, default English) and **theme Dark / Light / System**.
  Light theme is real CSS-variable overrides (`html[data-theme=light]`) plus fixes for topbar,
  buttons, scene text, message colours and timeline tracks. Choice persisted
  (`nestmotion-theme`), applied before first paint by a small head script, and System follows
  `prefers-color-scheme` live.
- **Editor defaults**: timeline zoom slider (14–140 px/s) synced both ways with the editor
  timeline zoom and persisted (`nestmotion-tl-zoom`, restored on load); subtitles on/off
  switch synced with the editor subtitle settings and persisted with them.
- **Export defaults**: export preset (Custom/YouTube/Shorts/Square/Standard) and frame rate
  (24/30 fps) wired to the same state, `syncLookControls()` and `saveLook()` persistence as
  the editor controls, so they apply to new renders immediately.
- **API config**: existing Cloudflare card unchanged (save/test/remove, encrypted backend).
- **Security & your data**: honest note that sign-in is Google/Firebase and there is no
  separate password, 2FA or session list (none faked); sign-out button; **Export my data
  (JSON)** downloads `nestmotion-my-data.json` with profile basics, settings, drafts and
  render history from this browser — Cloudflare tokens/secrets are never included (they are
  not stored in the browser).

## Verified

- `node --check` all 3 inline scripts + `worker/worker.js`: OK.
- i18n parity: **474 en / 474 bn keys**, no en-only/bn-only; every `data-i18n*` key exists in
  both dictionaries; Bangla outside the `bn` dict only in the language selector labels.
- No duplicate element IDs.

## Live test needed after deploy

- Settings page: profile shows real name/email/provider; change display name, save, check
  sidebar + reload persistence.
- Theme Light/Dark/System switching incl. reload (no flash of wrong theme) and System
  following the OS setting; check auth page and editor in light theme.
- Language selector in Settings switches whole UI en↔bn.
- Editor defaults: zoom + subtitle switch reflect in Create view and survive reload.
- Export defaults: preset/fps reflect in Create view and in a rendered video.
- Export my data downloads valid JSON with drafts/settings and no token; sign out from
  Security card works.

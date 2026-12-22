# NestMotion Studio — Prompt 02 Summary (Phase 02: Real Firebase Google Auth)

Source: ChatGPT Prompt 02, implemented exactly; Phase 01 design preserved.

## Implemented
- Real Firebase Authentication (compat SDK 10.14.1) with Google provider, existing project config, authDomain `nestmotion-studio.web.app`.
- Sign-in: popup first (`signInWithPopup`, `prompt: select_account`); automatic redirect fallback (`signInWithRedirect`) only on `auth/popup-blocked` or `auth/operation-not-supported-in-this-environment`.
- `getRedirectResult()` handled on load; `onAuthStateChanged` is the source of truth for signed-in state.
- Persistence: `Auth.Persistence.LOCAL` set before redirect-result handling and before sign-in.
- Loading state: full-screen "Checking your sign-in…" shown first; auth page and protected app stay hidden until auth state is known (no protected-content flash).
- Protected routes: Overview, Create Video, My Projects, Settings. Signed-out visit to any of them redirects to the auth page and remembers the requested page (in-memory + `sessionStorage`, so it survives the redirect sign-in round trip); after login the user returns to that page.
- Auth page: signed-in users are redirected away from `#/auth` to the pending page or Overview.
- Real user only: sidebar and Settings show the actual Google photo, name and email; no fake avatar/account (generic initial-style placeholder image only if Google returns no photo).
- Real sign-out (`auth.signOut()`) from sidebar and Settings; returns to auth page.
- "Continue without account" removed — the studio requires sign-in.
- Button disabled with "Signing in…" / "Redirecting to Google…" label while processing; double-clicks ignored.
- Clear Bangla/English error messages for: popup closed, cancelled popup, popup blocked, unsupported environment, network failure, unauthorized domain, too many requests, internal error, disabled account, credential conflict, and a generic fallback with error code.
- No fake/demo content added; Phase 01 design, colours, layout and features unchanged.

## Verified locally
- Inline JS extracted and `node --check` passes.
- No duplicate element IDs; `firebase.json` valid JSON; CSP already allows Firebase Auth endpoints and Google account frames.
- Grep: zero "Continue without", demo, fake, credits, Pro Plan.

## Live tests still needed (after deploy)
1. Signed-out: open `#/create` (and each protected route) → auth page appears, no app flash; after Google login, lands back on Create Video.
2. Popup sign-in succeeds; header/sidebar/Settings show real photo, name, email.
3. Reload while signed in → brief loading, then straight into the app (LOCAL persistence).
4. Visit `#/auth` while signed in → redirected to Overview.
5. Sign out from sidebar and from Settings → auth page; protected routes blocked again.
6. Close the Google popup midway → clear Bangla/English message, button re-enabled.
7. Block popups in browser → redirect fallback completes sign-in and returns to requested page.
8. Offline/network-off sign-in attempt → network error message.

// NestMotion Studio API — Cloudflare Worker backend (Phases 03-06)
//
// Stores each signed-in user's own Cloudflare credentials ENCRYPTED
// (AES-GCM) in KV, keyed by their Firebase uid, and calls Cloudflare
// Workers AI on their behalf. The API token is never returned to the
// browser, never logged, and never stored in plaintext.
//
// Required bindings / secrets (see wrangler.toml and PROMPT03.md):
//   KV namespace binding: CREDS
//   Secret: ENCRYPTION_KEY  (base64-encoded 32 random bytes)
//   Secret: PIXABAY_KEY     (site Pixabay key for /pixabay/* proxy;
//                            set with: npx wrangler secret put PIXABAY_KEY)
//   Vars:   FIREBASE_PROJECT_ID, ALLOWED_ORIGIN

const JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const CF_API = "https://api.cloudflare.com/client/v4";
const AI_MODEL = "@cf/black-forest-labs/flux-1-schnell";
// Phase 04: text model for semantic script -> scene breakdown.
// Change the model here only; prompts/schemas below stay the same.
const TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const MAX_SCRIPT_CHARS = 20000;
const MAX_SCENES = 60;
const RATE_LIMIT_PER_MINUTE = 60;
// Phase 05: per-scene generated-image persistence in KV.
// ~3.5M base64 chars ≈ 2.6 MB binary, well under KV value limits.
const MAX_IMAGE_B64_CHARS = 3500000;
// Phase 06: English text-to-speech. Verified: returns MP3 binary
// for {text}; optional speaker selects a voice. English only —
// Bangla narration is rejected honestly (upload-voice stays).
const TTS_MODEL = "@cf/deepgram/aura-1";
const TTS_VOICES = ["asteria", "luna", "orion", "arcas", "athena", "zeus"];
const MAX_TTS_CHARS = 2000;
// ~3.5M base64 chars ≈ 2.6 MB binary, same cap as scene images.
const MAX_AUDIO_B64_CHARS = 3500000;
const SAFE_IMAGE_SUFFIX =
  ", wholesome, family-friendly, fully clothed, modest clothing, " +
  "no text, no letters, no logos, no watermark";

let jwksCache = { keys: null, expiresAt: 0 };
let jwksLastForceRefresh = 0;

/* ---------------- helpers ---------------- */

function corsHeaders(env, request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    // Let browser JS read Pixabay rate-limit headers on proxy replies.
    "Access-Control-Expose-Headers":
      "X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset",
    "Access-Control-Max-Age": "86400",
  };
  if (origin && origin === env.ALLOWED_ORIGIN) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function json(env, request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(env, request),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function fail(env, request, status, error, message, extra) {
  return json(env, request, status, { error, message, ...(extra || {}) });
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToB64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function b64UrlToBytes(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (s.length % 4)) % 4);
  return b64ToBytes(b64);
}

function decodeJsonSegment(seg) {
  return JSON.parse(new TextDecoder().decode(b64UrlToBytes(seg)));
}

async function readJsonBody(request, maxBytes) {
  // Enforce the cap while streaming so an oversized/chunked body is
  // rejected without first buffering it all in memory. (Phase 14)
  const declared = parseInt(request.headers.get("Content-Length") || "", 10);
  if (isFinite(declared) && declared > maxBytes) throw new Error("body_too_large");
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch (e) { /* already closed */ }
      throw new Error("body_too_large");
    }
    chunks.push(value);
  }
  if (!total) return {};
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { buf.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(buf));
}

/* ---------------- Firebase ID token verification ---------------- */

async function getJwks(forceRefresh) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error("jwks_fetch_failed");
  const data = await res.json();
  let maxAge = 3600;
  const cc = res.headers.get("Cache-Control") || "";
  const m = cc.match(/max-age=(\d+)/);
  if (m) maxAge = parseInt(m[1], 10);
  jwksCache = { keys: data.keys || [], expiresAt: now + maxAge * 1000 };
  return jwksCache.keys;
}

async function verifyFirebaseToken(env, request) {
  const auth = request.headers.get("Authorization") || "";
  const match = auth.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const parts = match[1].trim().split(".");
  if (parts.length !== 3) return null;

  let header, payload;
  try {
    header = decodeJsonSegment(parts[0]);
    payload = decodeJsonSegment(parts[1]);
  } catch (e) {
    return null;
  }
  if (header.alg !== "RS256" || !header.kid) return null;

  const projectId = env.FIREBASE_PROJECT_ID;
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== "https://securetoken.google.com/" + projectId) return null;
  if (payload.aud !== projectId) return null;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 300) return null;
  if (!payload.sub || typeof payload.sub !== "string" || payload.sub.length > 128) {
    return null;
  }

  let keys = await getJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Unknown kid: refresh at most once a minute so forged tokens with
    // random kids cannot force a JWKS fetch on every request. (Phase 14)
    const nowMs = Date.now();
    if (nowMs - jwksLastForceRefresh > 60000) {
      jwksLastForceRefresh = nowMs;
      keys = await getJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
  }
  if (!jwk) return null;

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const signature = b64UrlToBytes(parts[2]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, signature, signed
  );
  if (!valid) return null;
  return { uid: payload.sub };
}

/* ---------------- rate limiting (simple KV counter) ---------------- */

async function rateLimited(env, uid) {
  const minute = Math.floor(Date.now() / 60000);
  const key = "rl:" + uid + ":" + minute;
  const current = parseInt((await env.CREDS.get(key)) || "0", 10);
  if (current >= RATE_LIMIT_PER_MINUTE) return true;
  await env.CREDS.put(key, String(current + 1), { expirationTtl: 120 });
  return false;
}

/* ---------------- credential encryption ---------------- */

async function encryptionKey(env) {
  if (!env.ENCRYPTION_KEY) throw new Error("missing_encryption_key");
  const raw = b64ToBytes(env.ENCRYPTION_KEY.trim());
  if (raw.length !== 32) throw new Error("bad_encryption_key");
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false,
    ["encrypt", "decrypt"]);
}

async function encryptCreds(env, accountId, token) {
  const key = await encryptionKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(
    JSON.stringify({ accountId, token })
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext)
  );
  return {
    v: 1,
    iv: bytesToB64(iv),
    ciphertext: bytesToB64(cipher),
    accountLast4: accountId.slice(-4),
    tested: null,
    testedAt: null,
    updatedAt: new Date().toISOString(),
  };
}

async function decryptCreds(env, record) {
  const key = await encryptionKey(env);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(record.iv) },
    key,
    b64ToBytes(record.ciphertext)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

async function loadRecord(env, uid) {
  const raw = await env.CREDS.get(uid);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function statusBody(record) {
  if (!record) {
    return { configured: false, accountMasked: null, tested: null, testedAt: null };
  }
  return {
    configured: true,
    accountMasked: "••••" + (record.accountLast4 || ""),
    tested: record.tested === undefined ? null : record.tested,
    testedAt: record.testedAt || null,
  };
}

/* ---------------- Cloudflare API calls ---------------- */

function cfErrorMessage(data, status) {
  let msg = "";
  if (data && Array.isArray(data.errors) && data.errors.length) {
    msg = String(data.errors[0].message || "");
  }
  msg = msg.replace(/\s+/g, " ").slice(0, 300);
  return "Cloudflare returned HTTP " + status + (msg ? ": " + msg : ".");
}

async function cfFetch(creds, path, init) {
  const res = await fetch(
    CF_API + "/accounts/" + encodeURIComponent(creds.accountId) + path,
    {
      ...(init || {}),
      headers: {
        "Authorization": "Bearer " + creds.token,
        "Content-Type": "application/json",
        ...((init && init.headers) || {}),
      },
    }
  );
  return res;
}

/* ---------------- endpoints ---------------- */

async function handleSaveConfig(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, 4096);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const accountId = String(body.accountId || "").trim();
  const token = String(body.token || "").trim();
  if (!/^[a-f0-9]{32}$/i.test(accountId)) {
    return fail(env, request, 400, "invalid_account_id",
      "Cloudflare Account ID must be 32 hexadecimal characters.");
  }
  if (token.length < 20 || token.length > 512 || /\s/.test(token)) {
    return fail(env, request, 400, "invalid_token",
      "That does not look like a Cloudflare API token. Paste the full token with no spaces.");
  }
  const record = await encryptCreds(env, accountId, token);
  await env.CREDS.put(uid, JSON.stringify(record));
  return json(env, request, 200, statusBody(record));
}

async function handleStatus(env, request, uid) {
  const record = await loadRecord(env, uid);
  return json(env, request, 200, statusBody(record));
}

async function handleDeleteConfig(env, request, uid) {
  await env.CREDS.delete(uid);
  return json(env, request, 200, statusBody(null));
}

async function handleTest(env, request, uid) {
  const record = await loadRecord(env, uid);
  if (!record) {
    return fail(env, request, 404, "not_configured",
      "No Cloudflare credentials saved yet. Save them first, then test.");
  }
  let creds;
  try {
    creds = await decryptCreds(env, record);
  } catch (e) {
    return fail(env, request, 500, "decrypt_failed",
      "Saved credentials could not be read. Remove them and save again.");
  }
  // Listing AI models verifies the token + Workers AI permission
  // without spending any AI generation credit.
  const res = await cfFetch(creds, "/ai/models/search?per_page=1");
  let data = null;
  try { data = await res.json(); } catch (e) { /* handled below */ }
  const ok = res.ok && data && data.success === true;
  record.tested = ok;
  record.testedAt = new Date().toISOString();
  await env.CREDS.put(uid, JSON.stringify(record));
  if (!ok) {
    return fail(env, request, 502, "cloudflare_test_failed",
      "Test failed. " + cfErrorMessage(data, res.status),
      { configured: true, tested: false, testedAt: record.testedAt });
  }
  return json(env, request, 200,
    { ok: true, ...statusBody(record) });
}

async function handleGenerate(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, 8192);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  let prompt = String(body.prompt || "").trim();
  if (!prompt || prompt.length > 1500) {
    return fail(env, request, 400, "invalid_prompt",
      "A scene prompt of 1–1500 characters is required.");
  }
  const record = await loadRecord(env, uid);
  if (!record) {
    return fail(env, request, 404, "not_configured",
      "No Cloudflare credentials saved yet. Add them in Settings to use AI scene images.");
  }
  let creds;
  try {
    creds = await decryptCreds(env, record);
  } catch (e) {
    return fail(env, request, 500, "decrypt_failed",
      "Saved credentials could not be read. Remove them and save again.");
  }
  // Phase 05: always steer image generation to safe, wholesome output.
  if (prompt.toLowerCase().indexOf("fully clothed") === -1) {
    prompt = prompt.replace(/[\s,]+$/, "") + SAFE_IMAGE_SUFFIX;
  }
  const res = await cfFetch(creds, "/ai/run/" + AI_MODEL, {
    method: "POST",
    body: JSON.stringify({ prompt, steps: 4 }),
  });
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch (e) { /* handled below */ }
    return fail(env, request, 502, "cloudflare_generate_failed",
      cfErrorMessage(data, res.status));
  }
  const contentType = res.headers.get("Content-Type") || "";
  let imageB64 = null;
  let imageType = "image/jpeg";
  if (contentType.indexOf("application/json") > -1) {
    const data = await res.json();
    imageB64 = data && data.result && data.result.image;
  } else if (contentType.indexOf("image/") === 0) {
    imageType = contentType.split(";")[0];
    imageB64 = bytesToB64(new Uint8Array(await res.arrayBuffer()));
  }
  const validB64 = typeof imageB64 === "string" &&
    imageB64.length > 100 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(imageB64);
  if (!validB64) {
    return fail(env, request, 502, "cloudflare_no_image",
      "Cloudflare replied without a usable image.");
  }
  return json(env, request, 200, { image: imageB64, contentType: imageType });
}



/* ---------------- Phase 05: scene image persistence ----------------
   Generated scene images are stored in KV under
   img:{uid}:{projectId}:{sceneId} so drafts can reload them.
   The uid always comes from the verified Firebase token, so one
   user can never read or delete another user's images. */

function validImageId(v) {
  return typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);
}

function imageKey(uid, projectId, sceneId) {
  return "img:" + uid + ":" + projectId + ":" + sceneId;
}

function imageIdsFromQuery(url) {
  return {
    projectId: url.searchParams.get("projectId") || "",
    sceneId: url.searchParams.get("sceneId") || "",
  };
}

async function handleSaveImage(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, MAX_IMAGE_B64_CHARS + 16384);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const projectId = String(body.projectId || "");
  const sceneId = String(body.sceneId || "");
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_image_id",
      "A valid projectId and sceneId are required.");
  }
  const imageBase64 = String(body.imageBase64 || "");
  if (!imageBase64 || imageBase64.length <= 100 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
    return fail(env, request, 400, "invalid_image",
      "A valid base64 image is required.");
  }
  if (imageBase64.length > MAX_IMAGE_B64_CHARS) {
    return fail(env, request, 413, "image_too_large",
      "That image is too large to save. Generate it again.");
  }
  let contentType = String(body.contentType || "image/jpeg").toLowerCase();
  if (["image/jpeg", "image/png", "image/webp"].indexOf(contentType) === -1) {
    contentType = "image/jpeg";
  }
  const record = {
    image: imageBase64,
    contentType,
    updatedAt: new Date().toISOString(),
  };
  await env.CREDS.put(imageKey(uid, projectId, sceneId),
    JSON.stringify(record));
  return json(env, request, 200,
    { ok: true, projectId, sceneId, contentType, updatedAt: record.updatedAt });
}

async function handleGetImage(env, request, uid, url) {
  const { projectId, sceneId } = imageIdsFromQuery(url);
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_image_id",
      "A valid projectId and sceneId are required.");
  }
  const raw = await env.CREDS.get(imageKey(uid, projectId, sceneId));
  if (!raw) {
    return fail(env, request, 404, "image_not_found",
      "No saved image for this scene.");
  }
  let record;
  try { record = JSON.parse(raw); } catch (e) { record = null; }
  if (!record || typeof record.image !== "string") {
    return fail(env, request, 404, "image_not_found",
      "No saved image for this scene.");
  }
  return json(env, request, 200, {
    projectId, sceneId,
    image: record.image,
    contentType: record.contentType || "image/jpeg",
    updatedAt: record.updatedAt || null,
  });
}

async function handleDeleteImage(env, request, uid, url) {
  let { projectId, sceneId } = imageIdsFromQuery(url);
  if (!projectId || !sceneId) {
    // Also accept a JSON body {projectId, sceneId}.
    try {
      const body = await readJsonBody(request, 4096);
      projectId = String(body.projectId || "");
      sceneId = String(body.sceneId || "");
    } catch (e) { /* fall through to validation */ }
  }
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_image_id",
      "A valid projectId and sceneId are required.");
  }
  await env.CREDS.delete(imageKey(uid, projectId, sceneId));
  return json(env, request, 200, { ok: true, projectId, sceneId });
}


/* ---------------- Phase 06: narration voice (TTS) ----------------
   POST /voice {text, voice?} generates English speech with the
   user's own Cloudflare credentials (@cf/deepgram/aura-1, MP3).
   Generated audio persists in KV under
   aud:{uid}:{projectId}:{sceneId} (uid from the verified token),
   with the narration text + voice it was made from, so drafts can
   restore it and detect "outdated" audio after narration edits. */

function audioKey(uid, projectId, sceneId) {
  return "aud:" + uid + ":" + projectId + ":" + sceneId;
}

async function callTts(creds, text, voice) {
  const payload = { text };
  if (voice) payload.speaker = voice;
  return cfFetch(creds, "/ai/run/" + TTS_MODEL, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

async function handleVoice(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, 16384);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const text = String(body.text || "").trim();
  if (!text) {
    return fail(env, request, 400, "invalid_text",
      "Narration text is required to generate voice.");
  }
  if (text.length > MAX_TTS_CHARS) {
    return fail(env, request, 400, "text_too_long",
      "Narration is too long for one voice clip. Keep it under " +
      MAX_TTS_CHARS + " characters.");
  }
  // Aura-1 is English-only; never fake Bangla speech.
  if (/[\u0980-\u09FF]/.test(text)) {
    return fail(env, request, 400, "bangla_voice_unsupported",
      "AI voice supports English narration only. For Bangla, " +
      "upload your own voice recording instead.");
  }
  let voice = String(body.voice || "").trim().toLowerCase();
  if (voice && TTS_VOICES.indexOf(voice) === -1) {
    return fail(env, request, 400, "invalid_voice",
      "Choose one of these voices: " + TTS_VOICES.join(", ") + ".");
  }
  const { creds, error } = await loadCredsOrError(env, request, uid);
  if (error) return error;

  let res;
  try {
    res = await callTts(creds, text, voice);
    if (!res.ok && voice) {
      // Speaker rejected: retry once with the model default voice
      // and say so honestly via voice:null + fallback:true.
      const retry = await callTts(creds, text, "");
      if (retry.ok) { res = retry; voice = ""; }
    }
  } catch (e) {
    return fail(env, request, 502, "cloudflare_voice_failed",
      "Could not reach Cloudflare Workers AI. Try again shortly.");
  }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch (e) { /* handled below */ }
    return fail(env, request, 502, "cloudflare_voice_failed",
      cfErrorMessage(data, res.status));
  }
  const contentType = res.headers.get("Content-Type") || "";
  let audioB64 = null;
  if (contentType.indexOf("application/json") > -1) {
    const data = await res.json();
    audioB64 = data && data.result && (data.result.audio || data.result.data);
  } else {
    audioB64 = bytesToB64(new Uint8Array(await res.arrayBuffer()));
  }
  const validB64 = typeof audioB64 === "string" &&
    audioB64.length > 100 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(audioB64);
  if (!validB64) {
    return fail(env, request, 502, "cloudflare_no_audio",
      "Cloudflare replied without usable audio.");
  }
  if (audioB64.length > MAX_AUDIO_B64_CHARS) {
    return fail(env, request, 502, "audio_too_large",
      "The generated voice clip is too large to save. Shorten the narration.");
  }
  return json(env, request, 200, {
    audio: audioB64,
    contentType: "audio/mpeg",
    voice: voice || null,
    fallback: !voice && !!body.voice,
  });
}

async function handleSaveAudio(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, MAX_AUDIO_B64_CHARS + 32768);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const projectId = String(body.projectId || "");
  const sceneId = String(body.sceneId || "");
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_audio_id",
      "A valid projectId and sceneId are required.");
  }
  const audioBase64 = String(body.audioBase64 || "");
  if (!audioBase64 || audioBase64.length <= 100 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(audioBase64)) {
    return fail(env, request, 400, "invalid_audio",
      "Valid base64 audio is required.");
  }
  if (audioBase64.length > MAX_AUDIO_B64_CHARS) {
    return fail(env, request, 413, "audio_too_large",
      "That voice clip is too large to save. Generate it again.");
  }
  const voice = String(body.voice || "").trim().toLowerCase();
  const record = {
    audio: audioBase64,
    contentType: "audio/mpeg",
    voice: TTS_VOICES.indexOf(voice) > -1 ? voice : null,
    narration: String(body.narration || "").slice(0, MAX_TTS_CHARS),
    updatedAt: new Date().toISOString(),
  };
  await env.CREDS.put(audioKey(uid, projectId, sceneId),
    JSON.stringify(record));
  return json(env, request, 200, {
    ok: true, projectId, sceneId,
    contentType: record.contentType, voice: record.voice,
    updatedAt: record.updatedAt,
  });
}

async function handleGetAudio(env, request, uid, url) {
  const { projectId, sceneId } = imageIdsFromQuery(url);
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_audio_id",
      "A valid projectId and sceneId are required.");
  }
  const raw = await env.CREDS.get(audioKey(uid, projectId, sceneId));
  let record = null;
  if (raw) { try { record = JSON.parse(raw); } catch (e) { record = null; } }
  if (!record || typeof record.audio !== "string") {
    return fail(env, request, 404, "audio_not_found",
      "No saved voice for this scene.");
  }
  return json(env, request, 200, {
    projectId, sceneId,
    audio: record.audio,
    contentType: record.contentType || "audio/mpeg",
    voice: record.voice || null,
    narration: record.narration || "",
    updatedAt: record.updatedAt || null,
  });
}

async function handleDeleteAudio(env, request, uid, url) {
  let { projectId, sceneId } = imageIdsFromQuery(url);
  if (!projectId || !sceneId) {
    try {
      const body = await readJsonBody(request, 4096);
      projectId = String(body.projectId || "");
      sceneId = String(body.sceneId || "");
    } catch (e) { /* fall through to validation */ }
  }
  if (!validImageId(projectId) || !validImageId(sceneId)) {
    return fail(env, request, 400, "invalid_audio_id",
      "A valid projectId and sceneId are required.");
  }
  await env.CREDS.delete(audioKey(uid, projectId, sceneId));
  return json(env, request, 200, { ok: true, projectId, sceneId });
}

/* ---------------- Phase 04: AI scene breakdown ---------------- */

const SCENE_FIELDS = [
  "title", "narration", "visualDescription", "imagePrompt",
  "cameraDirection", "visualMood", "transition",
];

function cleanStr(v, max) {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
}

function estimateDuration(narration) {
  const words = narration.trim() ? narration.trim().split(/\s+/).length : 0;
  // ~2.4 spoken words/second, minimum 2s per scene.
  return Math.max(2, Math.round((words / 2.4) * 10) / 10);
}

function normalizeScene(raw, index, usedIds) {
  if (!raw || typeof raw !== "object") return null;
  const narration = cleanStr(raw.narration || raw.text, 2000);
  if (!narration) return null;
  let id = cleanStr(raw.sceneId, 64).replace(/[^A-Za-z0-9_-]/g, "");
  if (!id || usedIds.has(id)) id = "scene-" + (index + 1);
  let suffix = 2;
  const baseId = id;
  while (usedIds.has(id)) id = baseId + "-" + suffix++;
  usedIds.add(id);
  let duration = Number(raw.durationSeconds != null ? raw.durationSeconds : raw.duration);
  if (!isFinite(duration) || duration <= 0) duration = estimateDuration(narration);
  duration = Math.min(60, Math.max(1, Math.round(duration * 10) / 10));
  return {
    sceneId: id,
    sceneNumber: index + 1,
    title: cleanStr(raw.title, 160) || ("Scene " + (index + 1)),
    narration,
    visualDescription: cleanStr(raw.visualDescription, 1000),
    imagePrompt: cleanStr(raw.imagePrompt, 1000),
    durationSeconds: duration,
    cameraDirection: cleanStr(raw.cameraDirection, 200),
    visualMood: cleanStr(raw.visualMood, 200),
    transition: cleanStr(raw.transition, 200),
  };
}

function normalizeBreakdown(raw, language) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.scenes)) return null;
  const usedIds = new Set();
  const scenes = [];
  for (const item of raw.scenes.slice(0, MAX_SCENES)) {
    const scene = normalizeScene(item, scenes.length, usedIds);
    if (scene) scenes.push(scene);
  }
  if (!scenes.length) return null;
  const total = Math.round(
    scenes.reduce((n, sc) => n + sc.durationSeconds, 0) * 10) / 10;
  return {
    projectTitle: cleanStr(raw.projectTitle, 160),
    language,
    totalScenes: scenes.length,
    estimatedDuration: total,
    scenes,
  };
}

// Extract a JSON object from model text: strips code fences and any
// prose before/after the outermost { ... }.
function extractJson(text) {
  if (text && typeof text === "object") return text;
  if (typeof text !== "string" || !text.trim()) return null;
  let t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  t = t.slice(start, end + 1);
  try { return JSON.parse(t); } catch (e) { /* try light repairs */ }
  // Common model slips: trailing commas.
  try { return JSON.parse(t.replace(/,\s*([}\]])/g, "$1")); }
  catch (e) { return null; }
}

const SCENE_OBJECT_TEXT =
  '{"sceneId":"scene-1","sceneNumber":1,"title":"string",' +
  '"narration":"string","visualDescription":"string","imagePrompt":"string",' +
  '"durationSeconds":4,"cameraDirection":"string","visualMood":"string",' +
  '"transition":"string"}';
const SCENE_SCHEMA_TEXT =
  '{"projectTitle":"string","language":"en|bn","totalScenes":0,' +
  '"estimatedDuration":0,"scenes":[' + SCENE_OBJECT_TEXT + "]}";

function breakdownMessages(script, language) {
  const langName = language === "bn" ? "Bangla (Bengali)" : "English";
  return [
    {
      role: "system",
      content:
        "You are a professional video scene planner. Break the user's script " +
        "into semantic scenes for a narrated video. Rules:\n" +
        "- Reply with ONE valid JSON object only. No markdown, no code fences, no explanation.\n" +
        "- JSON schema: " + SCENE_SCHEMA_TEXT + "\n" +
        "- Split by meaning and visual change, NOT mechanically by sentence. " +
        "Merge short related sentences; split long passages where the visual should change.\n" +
        "- Keep scenes in script order. Narration must preserve the script's wording " +
        "and meaning; do not invent facts, names or events not in the script.\n" +
        "- Aim for one scene per roughly 3-8 seconds of narration; never more than " +
        MAX_SCENES + " scenes.\n" +
        "- projectTitle, title and narration in " + langName + " (the script language). " +
        "visualDescription, cameraDirection, visualMood and transition may be in " + langName + " or English.\n" +
        "- imagePrompt MUST be in English: a detailed, cinematic image-generation prompt " +
        "describing exactly what is seen in that scene. No text, letters, logos or watermarks in the image.\n" +
        "- durationSeconds: realistic speaking time for the narration (about 2.4 words/second).\n" +
        "- cameraDirection: e.g. slow zoom in, pan left, static wide shot, close-up, aerial drift.\n" +
        "- transition: how this scene moves to the next, e.g. cut, fade, dissolve, match cut.\n" +
        "- sceneId: scene-1, scene-2, ... sceneNumber starts at 1. " +
        "totalScenes = scenes length. estimatedDuration = sum of durationSeconds.",
    },
    {
      role: "user",
      content: "Script language: " + language + "\n\nScript:\n" + script,
    },
  ];
}

function repairMessages(badOutput, language, singleScene) {
  const schema = singleScene
    ? '{"scene":' + SCENE_OBJECT_TEXT + "}"
    : SCENE_SCHEMA_TEXT;
  return [
    {
      role: "system",
      content:
        "You fix malformed JSON. Reply with ONE valid JSON object only, " +
        "no markdown, no explanation, matching this schema exactly: " + schema +
        " Keep all usable content from the input; fill missing string fields " +
        "sensibly from context; language is " + language + "; imagePrompt in English.",
    },
    { role: "user", content: String(badOutput).slice(0, 14000) },
  ];
}

async function loadCredsOrError(env, request, uid) {
  const record = await loadRecord(env, uid);
  if (!record) {
    return { error: fail(env, request, 404, "not_configured",
      "No Cloudflare credentials saved yet. Add them in Settings to use AI scenes.") };
  }
  try {
    return { creds: await decryptCreds(env, record) };
  } catch (e) {
    return { error: fail(env, request, 500, "decrypt_failed",
      "Saved credentials could not be read. Remove them and save again.") };
  }
}

// Calls the text model; returns {text} or {error: Response}.
async function callTextModel(env, request, creds, messages) {
  let res;
  try {
    res = await cfFetch(creds, "/ai/run/" + TEXT_MODEL, {
      method: "POST",
      body: JSON.stringify({ messages, max_tokens: 4096, temperature: 0.3 }),
    });
  } catch (e) {
    return { error: fail(env, request, 502, "cloudflare_text_failed",
      "Could not reach Cloudflare Workers AI. Try again shortly.") };
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* handled below */ }
  if (!res.ok || !data || data.success === false) {
    return { error: fail(env, request, 502, "cloudflare_text_failed",
      cfErrorMessage(data, res.status)) };
  }
  const result = data.result || {};
  const text = typeof result.response === "string"
    ? result.response
    : (result.response && typeof result.response === "object"
        ? result.response : "");
  if (!text || (typeof text === "string" && !text.trim())) {
    return { error: fail(env, request, 502, "ai_empty_response",
      "The AI model returned an empty response. Try again.") };
  }
  return { text };
}

function validLanguage(v) {
  return v === "bn" ? "bn" : (v === "en" || v == null || v === "" ? "en" : null);
}

async function handleScenes(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, 90000);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const language = validLanguage(body.language);
  if (!language) {
    return fail(env, request, 400, "invalid_language",
      "Language must be \"en\" or \"bn\".");
  }
  const script = String(body.script || "").trim();
  if (!script) {
    return fail(env, request, 400, "invalid_script",
      "Write a script first, then generate scenes.");
  }
  if (script.length > MAX_SCRIPT_CHARS) {
    return fail(env, request, 400, "script_too_long",
      "Script is too long. Keep it under " + MAX_SCRIPT_CHARS + " characters.");
  }
  const { creds, error } = await loadCredsOrError(env, request, uid);
  if (error) return error;

  const first = await callTextModel(env, request, creds,
    breakdownMessages(script, language));
  if (first.error) return first.error;
  let breakdown = normalizeBreakdown(extractJson(first.text), language);
  if (!breakdown) {
    // One repair retry: ask the model to return corrected JSON only.
    const repaired = await callTextModel(env, request, creds,
      repairMessages(typeof first.text === "string"
        ? first.text : JSON.stringify(first.text), language, false));
    if (repaired.error) return repaired.error;
    breakdown = normalizeBreakdown(extractJson(repaired.text), language);
  }
  if (!breakdown) {
    return fail(env, request, 502, "ai_invalid_response",
      "The AI model did not return usable scenes. Try again, or shorten the script.");
  }
  return json(env, request, 200, breakdown);
}

async function handleRegenerate(env, request, uid) {
  let body;
  try {
    body = await readJsonBody(request, 90000);
  } catch (e) {
    return fail(env, request, 400, "invalid_body",
      "The request was not valid JSON or was too large.");
  }
  const language = validLanguage(body.language);
  if (!language) {
    return fail(env, request, 400, "invalid_language",
      "Language must be \"en\" or \"bn\".");
  }
  const sceneIn = body.scene && typeof body.scene === "object" ? body.scene : null;
  const narration = sceneIn ? cleanStr(sceneIn.narration || sceneIn.text, 2000) : "";
  if (!sceneIn || !narration) {
    return fail(env, request, 400, "invalid_scene",
      "A scene with narration is required to regenerate it.");
  }
  const context = String(body.scriptContext || "").slice(0, MAX_SCRIPT_CHARS);
  const { creds, error } = await loadCredsOrError(env, request, uid);
  if (error) return error;

  const current = {};
  for (const f of SCENE_FIELDS) current[f] = cleanStr(sceneIn[f], 1000);
  current.narration = narration;
  const langName = language === "bn" ? "Bangla (Bengali)" : "English";
  const messages = [
    {
      role: "system",
      content:
        "You are a professional video scene planner improving ONE scene. " +
        "Reply with ONE valid JSON object only, no markdown, no explanation, " +
        'in the form {"scene":{...}} where the scene matches: ' +
        SCENE_OBJECT_TEXT +
        ". Keep the narration's meaning and language (" + langName + "); you may " +
        "polish its wording slightly but do not invent facts. Give a fresh, " +
        "stronger title, visualDescription and English imagePrompt (cinematic, " +
        "no text/logos/watermarks in the image), realistic durationSeconds " +
        "(about 2.4 spoken words/second), cameraDirection, visualMood, transition.",
    },
    {
      role: "user",
      content: "Current scene JSON:\n" + JSON.stringify(current) +
        (context ? "\n\nFull script for context:\n" + context : ""),
    },
  ];
  const first = await callTextModel(env, request, creds, messages);
  if (first.error) return first.error;
  const pickScene = (parsed) => {
    if (!parsed || typeof parsed !== "object") return null;
    const raw = parsed.scene && typeof parsed.scene === "object"
      ? parsed.scene
      : (Array.isArray(parsed.scenes) ? parsed.scenes[0] : parsed);
    return normalizeScene(raw, 0, new Set());
  };
  let scene = pickScene(extractJson(first.text));
  if (!scene) {
    const repaired = await callTextModel(env, request, creds,
      repairMessages(typeof first.text === "string"
        ? first.text : JSON.stringify(first.text), language, true));
    if (repaired.error) return repaired.error;
    scene = pickScene(extractJson(repaired.text));
  }
  if (!scene) {
    return fail(env, request, 502, "ai_invalid_response",
      "The AI model did not return a usable scene. Try again.");
  }
  // Preserve identity/position of the scene being regenerated.
  const keepId = cleanStr(sceneIn.sceneId, 64).replace(/[^A-Za-z0-9_-]/g, "");
  if (keepId) scene.sceneId = keepId;
  const keepNum = parseInt(sceneIn.sceneNumber, 10);
  if (isFinite(keepNum) && keepNum > 0) scene.sceneNumber = keepNum;
  return json(env, request, 200, { scene, language });
}


/* ---------------- Pixabay proxy (site key, public) ----------------
   GET /pixabay/videos?q=&page=&per_page=
   GET /pixabay/images?q=&page=&per_page=&image_type=
   Uses the site's own PIXABAY_KEY secret so visitors never need a
   Pixabay key. Auth is OPTIONAL: a valid Firebase token keys the
   rate limit by uid, otherwise by client IP. Only whitelisted
   search params are forwarded (safesearch always on); the key is
   never returned, logged, or accepted from the client. */

const PIXABAY_API = "https://pixabay.com/api/";
const PIXABAY_RATE_LIMIT_PER_MINUTE = 60;

function pixabayParams(url, kind) {
  const q = String(url.searchParams.get("q") || "").trim().slice(0, 100);
  let page = parseInt(url.searchParams.get("page") || "1", 10);
  if (!isFinite(page) || page < 1) page = 1;
  if (page > 100) page = 100;
  let perPage = parseInt(url.searchParams.get("per_page") || "24", 10);
  if (!isFinite(perPage)) perPage = 24;
  perPage = Math.min(200, Math.max(3, perPage));
  const params = new URLSearchParams({
    q, page: String(page), per_page: String(perPage), safesearch: "true",
  });
  if (kind === "images") {
    const imageType = String(url.searchParams.get("image_type") || "photo");
    if (["photo", "illustration", "vector", "all"].indexOf(imageType) > -1) {
      params.set("image_type", imageType);
    }
    const orientation = String(url.searchParams.get("orientation") || "");
    if (["horizontal", "vertical", "all"].indexOf(orientation) > -1) {
      params.set("orientation", orientation);
    }
  } else {
    const videoType = String(url.searchParams.get("video_type") || "");
    if (["film", "animation", "all"].indexOf(videoType) > -1) {
      params.set("video_type", videoType);
    }
  }
  const order = String(url.searchParams.get("order") || "");
  if (["popular", "latest"].indexOf(order) > -1) params.set("order", order);
  return params;
}

async function handlePixabay(env, request, url, kind) {
  if (!env.PIXABAY_KEY) {
    return fail(env, request, 503, "pixabay_not_configured",
      "Pixabay is not set up on the NestMotion server yet.");
  }
  // Optional auth: signed-in users are rate-limited by uid,
  // everyone else by IP. An invalid/absent token is not an error.
  let identity = "ip:" + (request.headers.get("CF-Connecting-IP") || "unknown");
  try {
    const user = await verifyFirebaseToken(env, request);
    if (user) identity = "uid:" + user.uid;
  } catch (e) { /* public route: fall through to IP identity */ }
  const minute = Math.floor(Date.now() / 60000);
  const rlKey = "rl:pixabay:" + identity + ":" + minute;
  const current = parseInt((await env.CREDS.get(rlKey)) || "0", 10);
  if (current >= PIXABAY_RATE_LIMIT_PER_MINUTE) {
    return fail(env, request, 429, "rate_limited",
      "Too many Pixabay searches. Wait a minute and try again.");
  }
  await env.CREDS.put(rlKey, String(current + 1), { expirationTtl: 120 });

  const params = pixabayParams(url, kind);
  params.set("key", String(env.PIXABAY_KEY).trim());
  const upstream = PIXABAY_API + (kind === "videos" ? "videos/" : "") +
    "?" + params.toString();
  let res;
  try {
    res = await fetch(upstream, { headers: { "Accept": "application/json" } });
  } catch (e) {
    return fail(env, request, 502, "pixabay_unreachable",
      "Could not reach Pixabay. Try again shortly.");
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* handled below */ }
  if (!data || typeof data !== "object") {
    return fail(env, request, 502, "pixabay_bad_response",
      "Pixabay replied without usable data (HTTP " + res.status + ").");
  }
  const headers = {
    ...corsHeaders(env, request),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  // Forward Pixabay's real rate-limit headers unchanged.
  for (const name of ["X-RateLimit-Limit", "X-RateLimit-Remaining",
                      "X-RateLimit-Reset"]) {
    const value = res.headers.get(name);
    if (value) headers[name] = value;
  }
  return new Response(JSON.stringify(data), { status: res.status, headers });
}

/* GET /pixabay/media?u=<cdn.pixabay.com/video/...mp4>
   Streams a Pixabay stock-video file with guaranteed CORS +
   Range support. Pixabay's CDN omits Access-Control-Allow-Origin
   on some (cache-miss) responses, which made crossOrigin <video>
   fail in the browser and the render fell back to a still
   thumbnail/photo instead of moving frames. Only Pixabay video
   MP4s are proxied — this is not an open proxy. */
async function handlePixabayMedia(env, request, url) {
  const target = String(url.searchParams.get("u") || "");
  let parsed;
  try { parsed = new URL(target); } catch (e) {
    return fail(env, request, 400, "bad_media_url", "Bad media URL.");
  }
  if (parsed.protocol !== "https:" ||
      parsed.hostname !== "cdn.pixabay.com" ||
      !/^\/video\/[\w\-./]+\.mp4$/i.test(parsed.pathname) ||
      parsed.username || parsed.password) {
    return fail(env, request, 400, "bad_media_url",
      "Only Pixabay stock video files can be loaded this way.");
  }
  const headers = {};
  const range = request.headers.get("Range");
  if (range) headers["Range"] = range;
  let res;
  try {
    res = await fetch(parsed.toString(), { headers });
  } catch (e) {
    return fail(env, request, 502, "pixabay_unreachable",
      "Could not reach Pixabay. Try again shortly.");
  }
  if (!res.ok && res.status !== 206) {
    return fail(env, request, 502, "pixabay_bad_response",
      "Pixabay replied without usable data (HTTP " + res.status + ").");
  }
  const out = {
    // Public stock file, no credentials: "*" keeps the canvas
    // clean for crossOrigin video from the site origin.
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers":
      "Content-Length, Content-Range, Accept-Ranges",
    "Content-Type": res.headers.get("Content-Type") || "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
    "X-Content-Type-Options": "nosniff",
  };
  for (const name of ["Content-Length", "Content-Range"]) {
    const value = res.headers.get(name);
    if (value) out[name] = value;
  }
  return new Response(res.body, { status: res.status, headers: out });
}

/* ---------------- router ---------------- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      if (origin && origin !== env.ALLOWED_ORIGIN) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(env, request) });
    }
    if (origin && origin !== env.ALLOWED_ORIGIN) {
      return fail(env, request, 403, "origin_not_allowed",
        "This API only accepts requests from the NestMotion Studio website.");
    }
    if (!env.CREDS || !env.FIREBASE_PROJECT_ID || !env.ALLOWED_ORIGIN) {
      return fail(env, request, 500, "server_not_configured",
        "The NestMotion API is not fully configured yet.");
    }

    const route = request.method + " " + url.pathname;
    // Public Pixabay proxy (optional auth, own rate limit inside).
    if (route === "GET /pixabay/media") {
      try {
        return await handlePixabayMedia(env, request, url);
      } catch (e) {
        return fail(env, request, 500, "server_error",
          "Something went wrong on the NestMotion API. Try again shortly.");
      }
    }
    if (route === "GET /pixabay/videos" || route === "GET /pixabay/images") {
      try {
        return await handlePixabay(env, request, url,
          route === "GET /pixabay/videos" ? "videos" : "images");
      } catch (e) {
        return fail(env, request, 500, "server_error",
          "Something went wrong on the NestMotion API. Try again shortly.");
      }
    }
    const known = [
      "POST /config", "GET /config/status",
      "DELETE /config", "POST /test", "POST /generate",
      "POST /scenes", "POST /regenerate",
      "POST /image", "GET /image", "DELETE /image",
      "POST /voice", "POST /audio", "GET /audio", "DELETE /audio",
    ];
    if (known.indexOf(route) === -1) {
      return fail(env, request, 404, "not_found", "Unknown endpoint.");
    }

    let user;
    try {
      user = await verifyFirebaseToken(env, request);
    } catch (e) {
      return fail(env, request, 503, "auth_unavailable",
        "Sign-in verification is temporarily unavailable. Try again shortly.");
    }
    if (!user) {
      return fail(env, request, 401, "unauthorized",
        "Sign in with Google again, then retry.");
    }
    if (await rateLimited(env, user.uid)) {
      return fail(env, request, 429, "rate_limited",
        "Too many requests. Wait a minute and try again.");
    }

    try {
      if (route === "POST /config") return await handleSaveConfig(env, request, user.uid);
      if (route === "GET /config/status") return await handleStatus(env, request, user.uid);
      if (route === "DELETE /config") return await handleDeleteConfig(env, request, user.uid);
      if (route === "POST /test") return await handleTest(env, request, user.uid);
      if (route === "POST /generate") return await handleGenerate(env, request, user.uid);
      if (route === "POST /scenes") return await handleScenes(env, request, user.uid);
      if (route === "POST /regenerate") return await handleRegenerate(env, request, user.uid);
      if (route === "POST /image") return await handleSaveImage(env, request, user.uid);
      if (route === "GET /image") return await handleGetImage(env, request, user.uid, url);
      if (route === "DELETE /image") return await handleDeleteImage(env, request, user.uid, url);
      if (route === "POST /voice") return await handleVoice(env, request, user.uid);
      if (route === "POST /audio") return await handleSaveAudio(env, request, user.uid);
      if (route === "GET /audio") return await handleGetAudio(env, request, user.uid, url);
      if (route === "DELETE /audio") return await handleDeleteAudio(env, request, user.uid, url);
    } catch (e) {
      // Never log or return internals (they could contain secrets).
      return fail(env, request, 500, "server_error",
        "Something went wrong on the NestMotion API. Try again shortly.");
    }
    return fail(env, request, 404, "not_found", "Unknown endpoint.");
  },
};

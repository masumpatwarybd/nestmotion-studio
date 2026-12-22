// NestMotion Studio API — Cloudflare Worker backend (Phase 03)
//
// Stores each signed-in user's own Cloudflare credentials ENCRYPTED
// (AES-GCM) in KV, keyed by their Firebase uid, and calls Cloudflare
// Workers AI on their behalf. The API token is never returned to the
// browser, never logged, and never stored in plaintext.
//
// Required bindings / secrets (see wrangler.toml and PROMPT03.md):
//   KV namespace binding: CREDS
//   Secret: ENCRYPTION_KEY  (base64-encoded 32 random bytes)
//   Vars:   FIREBASE_PROJECT_ID, ALLOWED_ORIGIN

const JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const CF_API = "https://api.cloudflare.com/client/v4";
const AI_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const RATE_LIMIT_PER_MINUTE = 60;

let jwksCache = { keys: null, expiresAt: 0 };

/* ---------------- helpers ---------------- */

function corsHeaders(env, request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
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
  const text = await request.text();
  if (text.length > maxBytes) throw new Error("body_too_large");
  if (!text) return {};
  return JSON.parse(text);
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
    keys = await getJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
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
  const prompt = String(body.prompt || "").trim();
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
    const known = [
      "POST /config", "GET /config/status",
      "DELETE /config", "POST /test", "POST /generate",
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
    } catch (e) {
      // Never log or return internals (they could contain secrets).
      return fail(env, request, 500, "server_error",
        "Something went wrong on the NestMotion API. Try again shortly.");
    }
    return fail(env, request, 404, "not_found", "Unknown endpoint.");
  },
};

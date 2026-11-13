import { passphraseConfigured, readSession, OWNER } from "./session.js";
// Authentication (APP-05). Production: Cloudflare Access in front of the app, AND the Worker verifies
// the Access JWT itself (signature, audience, expiry, allowed email). Anything missing → request refused.
let jwksCache = { at: 0, keys: null, domain: null };

const b64urlToBytes = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKeys(domain, fetchImpl) {
  if (jwksCache.keys && jwksCache.domain === domain && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const res = await fetchImpl(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("certs fetch failed");
  const { keys } = await res.json();
  jwksCache = { at: Date.now(), keys, domain };
  return keys;
}

export async function verifyAccessJwt(token, env, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return { ok: false, why: "malformed" };
  let header, payload;
  try { header = b64urlJson(parts[0]); payload = b64urlJson(parts[1]); } catch { return { ok: false, why: "malformed" }; }
  // Signed JSON must still have an object-shaped header and payload. Reject
  // arrays/null/scalars as an invalid assertion, not a transient auth outage.
  if (!header || typeof header !== "object" || Array.isArray(header) ||
      !payload || typeof payload !== "object" || Array.isArray(payload))
    return { ok: false, why: "malformed" };
  if (header.alg !== "RS256") return { ok: false, why: "alg" };
  const keys = await getKeys(env.ACCESS_TEAM_DOMAIN, fetchImpl);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return { ok: false, why: "kid" };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return { ok: false, why: "signature" };
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) return { ok: false, why: "audience" };
  // JWT NumericDate values are seconds; expiration is exclusive (RFC 7519).
  // Reject malformed timestamps rather than relying on JavaScript coercion.
  if (!Number.isSafeInteger(payload.exp) || payload.exp <= nowSec) return { ok: false, why: "expired" };
  if (payload.nbf !== undefined && (!Number.isSafeInteger(payload.nbf) || payload.nbf > nowSec))
    return { ok: false, why: "not_yet_valid" };
  if (typeof payload.email !== "string" || !payload.email ||
      payload.email.toLowerCase() !== String(env.ALLOWED_EMAIL || "").toLowerCase())
    return { ok: false, why: "email" };
  return { ok: true, email: payload.email.toLowerCase() };
}

export async function authenticate(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (env.AUTH_MODE === "dev") {
    // Dev mode only works on localhost, so a mis-set variable in production cannot open the app.
    if (["localhost", "127.0.0.1"].includes(url.hostname) && env.DEV_EMAIL) return { ok: true, email: env.DEV_EMAIL };
    return { ok: false, status: 403, why: "dev_mode_not_local" };
  }
  const accessConfigured = env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD && env.ALLOWED_EMAIL;
  if (!accessConfigured) {
    // No Cloudflare Access: fall back to the app's own passphrase login (signed session cookie).
    if (!passphraseConfigured(env)) return { ok: false, status: 503, why: "auth_not_configured" };
    const s = await readSession(request, env);
    if (!s) return { ok: false, status: 401, why: "login_required" };
    try {
      const row = await env.DB.prepare(`SELECT sid FROM app_sessions WHERE sid=? AND user_email=?
        AND revoked_at IS NULL AND expires_at > ?`)
        .bind(s.sid, OWNER, new Date().toISOString()).first();
      return row ? { ok: true, email: OWNER, sessionId: s.sid, sessionMode: s.mode } :
        { ok: false, status: 401, why: "login_required" };
    } catch { return { ok: false, status: 503, why: "auth_store_unavailable" }; }
  }
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return { ok: false, status: 401, why: "no_token" };
  try {
    const r = await verifyAccessJwt(token, env, fetchImpl);
    return r.ok ? r : { ok: false, status: 403, why: r.why };
  } catch {
    return { ok: false, status: 503, why: "auth_check_failed" };
  }
}
export const _resetJwksCache = () => { jwksCache = { at: 0, keys: null, domain: null }; };

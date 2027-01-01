// Passphrase login + signed session cookie (used when Cloudflare Access is not configured).
// The session key is derived from the passphrase, so changing the passphrase logs out every device.
export const COOKIE = "plos_session";
export const OWNER = "owner";
const MIN_LEN = 12;
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64u = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };

export const passphraseConfigured = (env) => typeof env.APP_PASSPHRASE === "string" && env.APP_PASSPHRASE.length >= MIN_LEN;

async function hmacKey(env) {
  const base = await crypto.subtle.importKey("raw", enc.encode(env.APP_PASSPHRASE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const derived = await crypto.subtle.sign("HMAC", base, enc.encode("plos-session-v1"));
  return crypto.subtle.importKey("raw", derived, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** Constant-time comparison: compare HMACs of both values under a fixed key. */
export async function passphraseMatches(env, attempt) {
  const k = await crypto.subtle.importKey("raw", enc.encode("plos-compare"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const [a, b] = await Promise.all([crypto.subtle.sign("HMAC", k, enc.encode(String(attempt || ""))), crypto.subtle.sign("HMAC", k, enc.encode(env.APP_PASSPHRASE))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function makeSession(env, nowSec = Math.floor(Date.now() / 1000), days = 30, options = {}) {
  const publicDevice = options.publicDevice === true;
  const ttl = publicDevice ? 2 * 3600 : days * 86400;
  const sid = crypto.randomUUID();
  const exp = nowSec + ttl;
  const mode = publicDevice ? "public" : "personal";
  const payload = b64u(enc.encode(JSON.stringify({ sub: OWNER, sid, mode, iat: nowSec, exp })));
  const sig = b64u(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(payload)));
  return { value: `${payload}.${sig}`, sid, mode, issuedAt: new Date(nowSec * 1000).toISOString(),
    expiresAt: new Date(exp * 1000).toISOString(), maxAge: publicDevice ? null : ttl };
}

export async function readSession(request, env, nowSec = Math.floor(Date.now() / 1000)) {
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await hmacKey(env), fromB64u(sig), enc.encode(payload)); } catch { return null; }
  if (!ok) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64u(payload)));
    return p.exp > nowSec && p.sub === OWNER && typeof p.sid === "string" &&
      /^[0-9a-f-]{36}$/i.test(p.sid) && ["public", "personal"].includes(p.mode) ? p : null;
  } catch { return null; }
}

export const setCookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict` +
  (Number.isFinite(maxAge) && maxAge > 0 ? `; Max-Age=${Math.trunc(maxAge)}` : "");
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/**
 * Rate limit: ≤5 failures per IP in 15 minutes, plus a high overall ceiling (≤200) against attacks from many IPs.
 * The overall ceiling used to be 20, which let anyone who knew the URL lock the owner out by typing wrong
 * passphrases from a few networks. The passphrase is 12+ characters, so 200 guesses per 15 minutes is harmless.
 */
export const LOGIN_MAX_PER_IP = 5, LOGIN_MAX_TOTAL = 200;
export async function loginIpBlocked(db, ip) {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const r = await db.prepare("SELECT COUNT(*) AS mine FROM login_attempts WHERE ip=? AND ok=0 AND at >= ?").bind(ip, since).first();
  return (r?.mine || 0) >= LOGIN_MAX_PER_IP;
}
export async function loginBlocked(db, ip) {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const r = await db.prepare("SELECT SUM(CASE WHEN ip=? THEN 1 ELSE 0 END) AS mine, COUNT(*) AS total FROM login_attempts WHERE ok=0 AND at >= ?").bind(ip, since).first();
  return (r?.mine || 0) >= LOGIN_MAX_PER_IP || (r?.total || 0) >= LOGIN_MAX_TOTAL;
}
export async function recordAttempt(db, ip, ok) {
  await db.prepare("INSERT INTO login_attempts (id, ip, at, ok) VALUES (?,?,?,?)").bind(crypto.randomUUID(), ip, new Date().toISOString(), ok ? 1 : 0).run();
}

/** Server-side session registry: the authoritative revocation control. */
export async function registerSession(db, session) {
  await db.prepare(`INSERT INTO app_sessions (sid,user_email,mode,issued_at,expires_at,revoked_at)
    VALUES (?,?,?,?,?,NULL)`).bind(session.sid, OWNER, session.mode, session.issuedAt, session.expiresAt).run();
}
export async function revokeSession(db, sid) {
  return db.prepare("UPDATE app_sessions SET revoked_at=? WHERE sid=? AND user_email=? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), sid, OWNER).run();
}
export async function revokeAllSessions(db) {
  return db.prepare("UPDATE app_sessions SET revoked_at=? WHERE user_email=? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), OWNER).run();
}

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

export async function makeSession(env, nowSec = Math.floor(Date.now() / 1000), days = 30) {
  const payload = b64u(enc.encode(JSON.stringify({ sub: OWNER, iat: nowSec, exp: nowSec + days * 86400 })));
  const sig = b64u(await crypto.subtle.sign("HMAC", await hmacKey(env), enc.encode(payload)));
  return { value: `${payload}.${sig}`, maxAge: days * 86400 };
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
    return p.exp > nowSec && p.sub === OWNER ? p : null;
  } catch { return null; }
}

export const setCookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

/** Rate limit: ≤5 failures per IP and ≤20 overall in 15 minutes. */
export async function loginBlocked(db, ip) {
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const r = await db.prepare("SELECT SUM(CASE WHEN ip=? THEN 1 ELSE 0 END) AS mine, COUNT(*) AS total FROM login_attempts WHERE ok=0 AND at >= ?").bind(ip, since).first();
  return (r?.mine || 0) >= 5 || (r?.total || 0) >= 20;
}
export async function recordAttempt(db, ip, ok) {
  await db.prepare("INSERT INTO login_attempts (id, ip, at, ok) VALUES (?,?,?,?)").bind(crypto.randomUUID(), ip, new Date().toISOString(), ok ? 1 : 0).run();
}

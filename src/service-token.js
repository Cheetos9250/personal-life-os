import { loginIpBlocked, recordAttempt } from "./session.js";

const enc = new TextEncoder();

export async function serviceTokenMatches(given, expected) {
  const key = await crypto.subtle.importKey("raw", enc.encode("plos-service-token-compare"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const [a, b] = await Promise.all([
    crypto.subtle.sign("HMAC", key, enc.encode(String(given ?? ""))),
    crypto.subtle.sign("HMAC", key, enc.encode(String(expected ?? ""))),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function checkServiceToken(request, db, given, expected) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (await loginIpBlocked(db, ip)) return "limited";
  const ok = await serviceTokenMatches(given, expected);
  if (!ok) await recordAttempt(db, ip, false);
  return ok ? "ok" : "invalid";
}

// Sign in with Google (copied from Study OS). The ID token must be signed by Google, made for our client id and
// belong to the one allowed address (GOOGLE_ALLOWED_EMAIL, a secret). A good token gets the same session as the
// passphrase, so the owner stays the same user and sees the same data.
const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
let cache = { at: 0, keys: [] };

const bytes = (s) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const part = (s) => JSON.parse(new TextDecoder().decode(bytes(s)));

/** Empty string = Google sign-in is off. */
export const googleClientId = (env) => (env.GOOGLE_CLIENT_ID && String(env.GOOGLE_ALLOWED_EMAIL || "").includes("@") ? env.GOOGLE_CLIENT_ID : "");

export async function googleAllowed(env, token, fetchImpl = fetch, now = Date.now()) {
  if (!googleClientId(env) || typeof token !== "string" || token.length > 4096) return false;
  try {
    const [h, p, sig] = token.split(".");
    const header = part(h), claims = part(p);
    if (header.alg !== "RS256") return false;
    if (now - cache.at > 3600_000 || !cache.keys.some((k) => k.kid === header.kid)) {
      const keys = (await (await fetchImpl(CERTS)).json()).keys;
      if (Array.isArray(keys)) cache = { at: now, keys };
    }
    const jwk = cache.keys.find((k) => k.kid === header.kid && k.kty === "RSA");
    if (!jwk) return false;
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytes(sig), new TextEncoder().encode(`${h}.${p}`)))) return false;
    return ["accounts.google.com", "https://accounts.google.com"].includes(claims.iss) &&
      claims.aud === env.GOOGLE_CLIENT_ID && Number(claims.exp) * 1000 > now &&
      (claims.email_verified === true || claims.email_verified === "true") &&
      String(claims.email || "").toLowerCase() === env.GOOGLE_ALLOWED_EMAIL.trim().toLowerCase();
  } catch { return false; }
}

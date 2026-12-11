// Sign in with Google: only a genuine Google token for the one allowed address gets in, and it is the same user
// as the passphrase. Keys are generated here; no real account or address.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const good = { iss: "https://accounts.google.com", aud: "test.apps.googleusercontent.com", email: "me@example.com", email_verified: true };
const token = (claims = {}, key = privateKey, alg = "RS256") => {
  const body = b64({ alg, kid: "k1" }) + "." + b64({ ...good, exp: Math.floor(Date.now() / 1000) + 600, ...claims });
  return body + "." + createSign("RSA-SHA256").update(body).sign(key).toString("base64url");
};
const google = async () => new Response(JSON.stringify({ keys: [jwk] }));
const env = (extra = {}) => ({ DB: makeD1(), APP_PASSPHRASE: "correct horse battery", GOOGLE_CLIENT_ID: good.aud, GOOGLE_ALLOWED_EMAIL: "me@example.com", ...extra });
const call = (e, path, body, cookie) => handleApi(new Request("https://life.example" + path, {
  method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined,
  headers: { "x-requested-with": "plos", "cf-connecting-ip": "1.2.3.4", ...(cookie ? { cookie } : {}) } }), e, new URL("https://life.example" + path), { fetch: google });

test("the allowed Google account gets in as the same user as the passphrase", async () => {
  const e = env();
  const r = await call(e, "/api/login", { credential: token() });
  assert.equal(r.status, 200);
  assert.equal((await call(e, "/api/settings", null, r.headers.get("set-cookie").split(";")[0])).status, 200);
  const row = await e.DB.prepare("SELECT user_email FROM app_sessions").first();
  assert.equal(row.user_email, "owner"); // never the Google address: all saved data belongs to "owner"
});

test("anyone else is refused", async () => {
  const bad = [token({ email: "someone@example.com" }), token({ aud: "other.apps.googleusercontent.com" }), token({ iss: "https://evil.example" }),
    token({ exp: 1 }), token({ email_verified: false }), token({}, other), token({}, privateKey, "none"), "not.a.token", "x".repeat(5000)];
  for (const [i, credential] of bad.entries()) {
    const r = await call(env(), "/api/login", { credential });
    assert.equal(r.status, 401, "case " + i);
    assert.equal(r.headers.get("set-cookie"), null);
  }
});

test("off until the allowed address is set", async () => {
  const e = env({ GOOGLE_ALLOWED_EMAIL: undefined });
  assert.equal((await (await call(e, "/api/google-client")).json()).clientId, "");
  assert.equal((await call(e, "/api/login", { credential: token() })).status, 401);
  assert.equal((await (await call(env(), "/api/google-client")).json()).clientId, good.aud);
});

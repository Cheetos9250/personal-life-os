// iPhone Shortcut quick note: token-only, adds an Inbox line, nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com", TOKEN = "q".repeat(40);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", QUICK_NOTE_TOKEN: TOKEN, ...extra });
const call = async (env, { method = "POST", auth = `Bearer ${TOKEN}`, type = "application/json", body } = {}) => {
  const headers = { "content-type": type, ...(auth ? { authorization: auth } : {}) };
  const res = await worker.fetch(new Request("http://localhost/api/quick-note", { method, headers, body: method === "GET" ? undefined : body }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const notes = async (db) => (await db.prepare("SELECT text,user_email FROM inbox_notes WHERE deleted_at IS NULL").all()).results;

test("no token configured → 503, nothing written", async () => {
  const db = makeD1(); const r = await call(mk(db, { QUICK_NOTE_TOKEN: undefined }), { body: '{"text":"x"}' });
  assert.equal(r.status, 503); assert.equal((await notes(db)).length, 0);
});

test("wrong, missing or short token → 401/503, nothing written", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await call(env, { auth: "Bearer nope", body: '{"text":"x"}' })).status, 401);
  assert.equal((await call(env, { auth: null, body: '{"text":"x"}' })).status, 401);
  assert.equal((await call(env, { auth: `Bearer ${"q".repeat(39)}`, body: '{"text":"x"}' })).status, 401);
  assert.equal((await call(mk(db, { QUICK_NOTE_TOKEN: "short" }), { body: '{"text":"x"}' })).status, 503);
  assert.equal((await notes(db)).length, 0);
});

test("JSON, plain text and form bodies all add one Inbox line for the owner", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await call(env, { body: '{"text":"  buy milk  "}' })).status, 201);
  assert.equal((await call(env, { type: "text/plain", body: "call mom" })).status, 201);
  assert.equal((await call(env, { type: "application/x-www-form-urlencoded", body: "text=idea%20one" })).status, 201);
  assert.deepEqual((await notes(db)).map((n) => n.text).sort(), ["buy milk", "call mom", "idea one"]);
  assert.ok((await notes(db)).every((n) => n.user_email === ME));
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action='inbox_add'").first()).n, 3);
});

test("empty text → 400, GET → 405, long text is cut to 1000, full inbox → 409", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await call(env, { body: '{"text":"   "}' })).status, 400);
  assert.equal((await call(env, { method: "GET" })).status, 405);
  await call(env, { body: JSON.stringify({ text: "a".repeat(5000) }) });
  assert.equal((await notes(db))[0].text.length, 1000);
  for (let i = 0; i < 499; i++) await db.prepare("INSERT INTO inbox_notes (id,user_email,text,created_at) VALUES (?,?,?,?)").bind(`ibx_f${i}`, ME, "x", "x").run();
  assert.equal((await call(env, { body: '{"text":"one more"}' })).status, 409);
});

test("the token does not open other endpoints", async () => {
  const env = mk(makeD1(), { AUTH_MODE: undefined, DEV_EMAIL: undefined });
  const res = await worker.fetch(new Request("http://localhost/api/summary", { headers: { authorization: `Bearer ${TOKEN}` } }), env, { waitUntil() {} });
  assert.notEqual(res.status, 200);
});

// Shortcut money entry: token-only, same capture pipeline as Telegram, undo, no duplicates on retry.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com", TOKEN = "a".repeat(40);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", QUICK_ADD_TOKEN: TOKEN, ...extra });
const call = async (env, { method = "POST", auth = `Bearer ${TOKEN}`, type = "application/json", body } = {}) => {
  const headers = { "content-type": type, ...(auth ? { authorization: auth } : {}) };
  const res = await worker.fetch(new Request("http://localhost/api/quick-add", { method, headers, body: method === "GET" ? undefined : body }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const txns = async (db) => (await db.prepare("SELECT amount_satang AS amount,direction,deleted_at FROM transactions").all()).results;

test("no token configured → 503; wrong/missing/short token → 401; nothing written", async () => {
  const db = makeD1();
  assert.equal((await call(mk(db, { QUICK_ADD_TOKEN: undefined }), { body: '{"text":"coffee 65"}' })).status, 503);
  assert.equal((await call(mk(db, { QUICK_ADD_TOKEN: "short" }), { body: '{"text":"coffee 65"}' })).status, 503);
  assert.equal((await call(mk(db), { auth: "Bearer nope", body: '{"text":"coffee 65"}' })).status, 401);
  assert.equal((await call(mk(db), { auth: null, body: '{"text":"coffee 65"}' })).status, 401);
  assert.equal((await call(mk(db), { method: "GET" })).status, 405);
  assert.equal((await txns(db)).length, 0);
});

test("a quick-note token does not open quick-add", async () => {
  const db = makeD1();
  assert.equal((await call(mk(db, { QUICK_NOTE_TOKEN: "n".repeat(40) }), { auth: `Bearer ${"n".repeat(40)}`, body: '{"text":"coffee 65"}' })).status, 401);
});

test("'coffee 65' is saved as an expense; JSON, plain text and form bodies all work", async () => {
  const db = makeD1(), env = mk(db);
  const a = await call(env, { body: '{"text":"coffee 65"}' });
  assert.equal(a.status, 201); assert.match(a.body.message, /Saved: Expense ฿65/); assert.ok(a.body.undo_id);
  assert.equal((await call(env, { type: "text/plain", body: "lunch 80" })).status, 201);
  assert.equal((await call(env, { type: "application/x-www-form-urlencoded", body: "text=taxi%2090" })).status, 201);
  assert.deepEqual((await txns(db)).map((t) => t.amount).sort((x, y) => x - y), [6500, 8000, 9000]);
});

test("empty text → 400, nothing saved", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await call(env, { body: '{"text":"   "}' })).status, 400);
  assert.equal((await txns(db)).length, 0);
});

test("undo removes the entry it just made; bad id → 400", async () => {
  const db = makeD1(), env = mk(db);
  const a = await call(env, { body: '{"text":"coffee 65"}' });
  assert.equal((await call(env, { body: JSON.stringify({ undo: a.body.undo_id }) })).status, 200);
  assert.ok((await txns(db)).every((t) => t.deleted_at));
  assert.equal((await call(env, { body: '{"undo":"../x"}' })).status, 400);
});

test("retrying with the same key does not save twice", async () => {
  const db = makeD1(), env = mk(db);
  await call(env, { body: '{"text":"coffee 65","key":"tap-0001-abcd"}' });
  await call(env, { body: '{"text":"coffee 65","key":"tap-0001-abcd"}' });
  assert.equal((await txns(db)).length, 1);
});

test("amounts and text are not written to the console", async () => {
  const db = makeD1(), env = mk(db), logs = [];
  const orig = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a) => logs.push(a.join(" "));
  try { await call(env, { body: '{"text":"secretitem 4321"}' }); } finally { [console.log, console.error, console.warn] = orig; }
  assert.ok(!logs.join("\n").match(/secretitem|4321/));
});

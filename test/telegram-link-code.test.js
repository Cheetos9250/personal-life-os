// Linking Telegram needs the one-time code: a stranger who messages the bot is never linked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { linkCode } from "../src/telegram.js";

const ME = "me@example.com", TOKEN = "123456789:" + "B".repeat(35);
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
const tg = (updates) => async (url) => {
  const method = String(url).split("/").pop();
  return new Response(JSON.stringify({ ok: true, result: method === "getUpdates" ? updates : {} }));
};
async function link(db, f) {
  const url = new URL("http://localhost/api/telegram/link");
  const res = await handleApi(new Request(url, { method: "POST", headers: { "x-requested-with": "plos" } }), env(db), url, { fetch: f });
  return { status: res.status, body: await res.json() };
}
const msg = (id, text) => ({ message: { chat: { id, type: "private" }, text } });

test("a stranger's message without the code is ignored", async () => {
  const db = makeD1();
  const r = await link(db, tg([msg(666, "hi bot")]));
  assert.equal(r.body.error, "send_code");
  assert.equal(await db.prepare("SELECT 1 FROM telegram_link").first(), null);
  const r2 = await link(db, tg([msg(666, "hi bot"), msg(666, "123")]));
  assert.equal(r2.body.code, r.body.code, "same code while it is fresh");
  assert.equal(await db.prepare("SELECT 1 FROM telegram_link").first(), null);
});

test("the code links only the chat that sent it, and is used up", async () => {
  const db = makeD1();
  const code = (await link(db, tg([]))).body.code;
  const r = await link(db, tg([msg(666, "hello"), msg(4242, code)]));
  assert.equal(r.body.linked, true);
  assert.equal((await db.prepare("SELECT chat_id FROM telegram_link").first()).chat_id, "4242");
  assert.equal(await db.prepare("SELECT 1 FROM notify_log WHERE key LIKE 'tglink:%'").first(), null);
});

test("a message stuffed with many codes does not link", async () => {
  const db = makeD1();
  const code = (await link(db, tg([]))).body.code;
  const r = await link(db, tg([msg(666, `000000 ${code} 999999`)]));
  assert.equal(r.body.error, "send_code");
  assert.equal(await db.prepare("SELECT 1 FROM telegram_link").first(), null);
});

test("codes expire after 10 minutes", async () => {
  const db = makeD1(), t0 = Date.now();
  const a = await linkCode(db, ME, t0);
  assert.equal(await linkCode(db, ME, t0 + 9 * 60000), a);
  const b = await linkCode(db, ME, t0 + 11 * 60000);
  assert.match(b, /^\d{6}$/);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM notify_log WHERE key LIKE 'tglink:%'").first()).n, 1);
});

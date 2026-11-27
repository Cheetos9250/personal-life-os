// /points in Telegram: list, earn, use, set balance, unknown program, and expiry reminders in the batched message.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNotifications } from "../src/telegram.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { bkkDay, addDays } from "../src/life.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4343;
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
function fakeTg() {
  const sent = [];
  const f = async (url, init = {}) => { const m = String(url).split("/").pop(); if (m === "sendMessage") sent.push(JSON.parse(init.body).text); return new Response(JSON.stringify({ ok: true, result: {} })); };
  f.sent = sent; return f;
}
let uid = 9000;
async function say(e, text, f) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(e), "content-type": "application/json" },
    body: JSON.stringify({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text } }) });
  const real = globalThis.fetch; globalThis.fetch = f;
  try { return await worker.fetch(req, e, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
async function api(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await worker.fetch(new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined }), e, { waitUntil() {} });
  return res.json();
}

test("/points lists, adds, uses and sets points; unknown program is explained", async () => {
  const db = makeD1(); await link(db); const e = env(db), f = fakeTg();
  await say(e, "/points", f);
  assert.match(f.sent.at(-1), /No programs yet/);
  const ais = (await api(e, "POST", "/api/loyalty/programs", { name: "AIS Points", balance: 1000 })).programs[0];
  await api(e, "POST", `/api/loyalty/programs/${ais.id}/rewards`, { title: "Free coffee", cost_points: 1200 });
  await api(e, "POST", "/api/loyalty/programs", { name: "True Points" });
  await say(e, "/points", f);
  assert.match(f.sent.at(-1), /AIS Points: 1,000 points/);
  await say(e, "/points ais +300", f);
  assert.match(f.sent.at(-1), /AIS Points: 1,300 points[\s\S]*You can redeem now: Free coffee/);
  await say(e, "/points ais -1200", f);
  assert.match(f.sent.at(-1), /AIS Points: 100 points[\s\S]*Next: Free coffee, 1,100 more/);
  await say(e, "/points ais 5000", f);
  assert.match(f.sent.at(-1), /AIS Points: 5,000 points/);
  await say(e, "/points ais -999999", f);
  assert.match(f.sent.at(-1), /don't have that many/);
  await say(e, "/points points +5", f);
  assert.match(f.sent.at(-1), /Which one\?/);
  await say(e, "/points shell +5", f);
  assert.match(f.sent.at(-1), /I don't know "shell"/);
  await say(e, "/points ais lots", f);
  assert.match(f.sent.at(-1), /Try: \/points ais/);
});

test("expiring points and an affordable reward arrive in one reminder, only once", async () => {
  const db = makeD1(); await link(db); const e = env(db), f = fakeTg();
  const p = (await api(e, "POST", "/api/loyalty/programs", { name: "PTT Blue Card", balance: 800, expires_on: addDays(bkkDay(), 2) })).programs[0];
  await api(e, "POST", `/api/loyalty/programs/${p.id}/rewards`, { title: "฿50 coupon", cost_points: 500 });
  const now = Date.parse(`${bkkDay()}T12:00:00+07:00`);
  await runNotifications(e, ME, { now, fetchImpl: f });
  const msg = f.sent.find((t) => t.startsWith("⏰ Reminder"));
  assert.match(msg, /⭐ PTT Blue Card: 800 points[\s\S]*expire in 2 days[\s\S]*฿50 coupon/);
  assert.match(msg, /🎁 PTT Blue Card: you have enough for "฿50 coupon"/);
  const n = f.sent.length;
  await runNotifications(e, ME, { now: now + 15 * 60000, fetchImpl: f });
  assert.equal(f.sent.filter((t) => t.startsWith("⏰ Reminder") && t.includes("PTT Blue")).length, 1);
  assert.ok(f.sent.length >= n);
});

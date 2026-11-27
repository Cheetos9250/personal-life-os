// Auto-collection of discount codes: text parser, mail ingest endpoint, Telegram paste/forward, dedupe, no code values leaked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { findCodes, findExpiry, ingestCodes, ingestFromItems } from "../src/couponfind.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242, SYNC = "s".repeat(40), TODAY = "2026-11-27";
const mkEnv = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, GOOGLE_SYNC_TOKEN: SYNC });
const rows = (db) => db.prepare("SELECT * FROM coupons WHERE deleted_at IS NULL").all().then((r) => r.results);

test("findCodes: English promo mail → store, code, discount, expiry, link", () => {
  const [c, ...rest] = findCodes("Shopee 11.11: Get 15% off your order! Use code SAVE15NOW at checkout. Valid until 30 Nov 2026. https://shopee.co.th/promo/abc.", { from: "Shopee Thailand", today: TODAY });
  assert.equal(rest.length, 0);
  assert.deepEqual([c.store, c.code, c.description, c.expires_on, c.link], ["Shopee", "SAVE15NOW", "15% off", "2026-11-30", "https://shopee.co.th/promo/abc"]);
});
test("findCodes: Thai text, Buddhist year, baht discount", () => {
  const [c] = findCodes("TikTok Shop แจกโค้ดส่วนลด ลด 50 บาท ใช้โค้ด TT50BAHT ใช้ได้ถึง 5 ธ.ค. 2569", { today: TODAY });
  assert.equal(c.store, "TikTok"); assert.equal(c.code, "TT50BAHT"); assert.equal(c.expires_on, "2026-12-05"); assert.match(c.description, /50/);
});
test("findCodes: ignores plain words, years, stop words; skips expired; max one per code", () => {
  assert.deepEqual(findCodes("Enter code below at the code page. Promo code here. voucher 2026", { today: TODAY }), []);
  assert.deepEqual(findCodes("Use code OLD100. Expires 01/11/2026", { today: TODAY }), []);
  assert.deepEqual(findCodes("no codes in this ordinary note, lunch 65", { today: TODAY }), []);
  assert.equal(findCodes("code: AB12CD and coupon AB12CD again", { today: TODAY }).length, 1);
  assert.equal(findCodes("code: AB12CD", { today: TODAY })[0].store, "Other");
});
test("findExpiry: ISO, d/m/y, month-first, year-less rolls forward", () => {
  assert.equal(findExpiry("expires 2026-12-31", TODAY), "2026-12-31");
  assert.equal(findExpiry("valid until 31/12/2026", TODAY), "2026-12-31");
  assert.equal(findExpiry("ends Dec 3, 2026", TODAY), "2026-12-03");
  assert.equal(findExpiry("expires 3 Jan", TODAY), "2027-01-03");
  assert.equal(findExpiry("nothing here", TODAY), null);
});
test("ingestCodes dedupes by code (any case), also against deleted rows", async () => {
  const db = makeD1();
  const c = { store: "Shopee", code: "SAVE15NOW", description: "15% off", expires_on: "2026-12-30", link: null };
  assert.equal((await ingestCodes(db, ME, [c])).added.length, 1);
  assert.equal((await ingestCodes(db, ME, [{ ...c, code: "save15now" }])).skipped, 1);
  await db.prepare("UPDATE coupons SET deleted_at='x'").run();
  assert.equal((await ingestCodes(db, ME, [c])).added.length, 0);
  assert.equal((await ingestFromItems(db, ME, [{ title: "Lazada deal", summary: "Use code LZD99 until 2026-12-20", url: "https://lazada.co.th/x" }], TODAY)).added.length, 1);
  assert.equal((await ingestFromItems(db, ME, [{ title: "Lazada deal", summary: "Use code LZD99 until 2026-12-20" }], TODAY)).added.length, 0);
});

async function ingest(env, body, token = SYNC) {
  const req = new Request("http://localhost/api/coupon-ingest", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
test("mail endpoint: token required, reads each mail once, answers counts only", async () => {
  const db = makeD1(), env = mkEnv(db);
  const m = { id: "m1", from: "Lazada Thailand <no-reply@lazada.co.th>", subject: "Your voucher", body: "Voucher code LAZ200OFF gives 200 baht off. Expires 15/12/2026" };
  assert.equal((await ingest(env, { messages: [m] }, "wrong".repeat(10))).status, 401);
  assert.equal((await ingest({ ...env, GOOGLE_SYNC_TOKEN: undefined }, { messages: [m] })).status, 503);
  const r = await ingest(env, { messages: [m, { id: "m2", from: "Friend", subject: "lunch?", body: "see you at noon" }] });
  assert.deepEqual(r.body, { ok: true, scanned: 2, added: 1, skipped: 0 });
  assert.ok(!JSON.stringify(r.body).includes("LAZ200OFF"));
  assert.deepEqual((await ingest(env, { messages: [m] })).body, { ok: true, scanned: 0, added: 0, skipped: 0 });
  const [row] = await rows(db);
  assert.deepEqual([row.store, row.code, row.expires_on], ["Lazada", "LAZ200OFF", "2026-12-15"]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE detail_json LIKE '%LAZ200OFF%'").first()).n, 0);
});

const tgApi = () => { const calls = []; const f = async (url, init) => { const u = String(url); const method = u.split("/").pop(); calls.push({ method, body: init?.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: {} })); }; f.calls = calls; f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); return f; };
let uid = 5000;
async function post(env, update, fetchImpl) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env), "content-type": "application/json" }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
const msg = (text, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text, ...extra } });

test("Telegram: pasted promo is saved, reply has no code, Undo removes it, forwarding again works", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi();
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
  await post(env, msg("Starbucks: 30% off, use code STAR30 until 2026-12-24"), f);
  const out = f.sent().at(-1);
  assert.match(out.text, /Saved 1 code/); assert.match(out.text, /Starbucks/); assert.ok(!out.text.includes("STAR30"));
  assert.equal((await rows(db)).length, 1);
  await post(env, msg("Starbucks: 30% off, use code STAR30 until 2026-12-24"), f);
  assert.match(f.sent().at(-1).text, /already in your wallet/);
  const undo = out.reply_markup.inline_keyboard[0][0].callback_data;
  await post(env, { update_id: ++uid, callback_query: { id: "cb1", data: undo, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } }, f);
  assert.equal((await rows(db)).length, 0);
  await post(env, msg("Starbucks: 30% off, use code STAR30 until 2026-12-24"), f);
  assert.equal((await rows(db)).length, 1);
});
test("Telegram: /code without a code explains; ordinary notes still go to capture", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi();
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
  await post(env, msg("/code hello there"), f);
  assert.match(f.sent().at(-1).text, /couldn't find a code/);
  await post(env, msg("lunch 65"), f);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 1);
  assert.equal((await rows(db)).length, 0);
});
test("Apps Script keeps coupons off by default and never logs codes", () => {
  const gs = readFileSync(new URL("../tools/google/life-os-google-sync.gs", import.meta.url), "utf8");
  assert.match(gs, /const COUPONS_FROM_MAIL = false;/);
  assert.ok(!/getAttachments|sendEmail|moveToTrash|markRead|addLabel/.test(gs), "script must stay read-only");
});

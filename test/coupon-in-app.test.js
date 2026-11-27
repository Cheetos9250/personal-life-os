// In-app vouchers (no code): wallet API, text parser, Telegram entry, reminders, dedupe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { couponReminders } from "../src/coupons.js";
import { findVoucher, findExpiry, ingestVouchers } from "../src/couponfind.js";
import { webhookSecret } from "../src/telegram-bot.js";

const ME = "me@example.com", TODAY = "2026-11-27", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242;
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

test("findVoucher reads platform, discount, min spend and expiry", () => {
  const v = findVoucher("shopee ส่งฟรี ลด 40 หมด 30/11", { today: TODAY });
  assert.deepEqual([v.platform, v.store, v.code, v.discount, v.min_spend, v.expires_on], ["shopee", "Shopee", "", "ส่งฟรี + ลด 40", null, "2026-11-30"]);
  const t = findVoucher("TikTok คูปอง ลด 10% ขั้นต่ำ 300 ใช้ได้ถึง 5 ธ.ค. 2569", { today: TODAY });
  assert.deepEqual([t.platform, t.discount, t.min_spend, t.expires_on], ["tiktok", "ลด 10%", 300, "2026-12-05"]);
  assert.equal(findVoucher("Lazada voucher 50 baht off min spend 1,000", { today: TODAY }).min_spend, 1000);
});
test("findVoucher stays quiet on ordinary notes and expired vouchers", () => {
  assert.equal(findVoucher("shopee 250", { today: TODAY }), null); // an expense, not a voucher
  assert.equal(findVoucher("ซื้อของ shopee ลด 40", { today: TODAY }), null); // no expiry, no voucher word
  assert.equal(findVoucher("ลด 40 หมด 30/11", { today: TODAY }), null); // no platform
  assert.equal(findVoucher("shopee ลด 40 หมด 01/11/2026", { today: TODAY }), null); // expired
  assert.equal(findVoucher("ซื้อของ shopee ลด 40", { today: TODAY, explicit: true }).discount, "ลด 40"); // /voucher command
});
test("findExpiry: day/month without a year rolls to the next time it comes round", () => {
  assert.equal(findExpiry("หมด 30/11", TODAY), "2026-11-30");
  assert.equal(findExpiry("expires 5/1", TODAY), "2027-01-05");
  assert.equal(findExpiry("expires 31/12/2026", TODAY), "2026-12-31");
});

test("API: in-app voucher needs a platform, not a code; code-only rules stay", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/coupons", { store: "Shop" })).status, 400); // no code, no platform
  assert.equal((await call(e, "POST", "/api/coupons", { platform: "temu", discount: "x" })).status, 400);
  assert.equal((await call(e, "POST", "/api/coupons", { platform: "shopee", min_spend: -5 })).status, 400);
  assert.equal((await call(e, "POST", "/api/coupons", { platform: "shopee", code: "has space" })).status, 400);
  const r = await call(e, "POST", "/api/coupons", { platform: "shopee", description: "Free shipping", discount: "ลด 40", min_spend: 300, expires_on: addDays(bkkDay(), 2) });
  assert.equal(r.status, 201);
  const c = r.body.coupons[0];
  assert.deepEqual([c.in_app, c.store, c.code, c.platform, c.min_spend, c.state, c.link], [true, "Shopee", "", "shopee", 300, "expiring", "https://shopee.co.th/"]);
  assert.equal(r.body.usable, 1);
  const id = c.id;
  const p = await call(e, "PATCH", `/api/coupons/${id}`, { status: "used" });
  assert.equal(p.body.coupons[0].state, "used");
  const q = await call(e, "PATCH", `/api/coupons/${id}`, { link: "https://example.com/app" });
  assert.equal(q.body.coupons[0].link, "https://example.com/app");
  assert.equal(q.body.coupons[0].in_app, true);
});

test("reminders: in-app voucher says open the app and never shows a code", async () => {
  const db = makeD1(), e = env(db);
  await call(e, "POST", "/api/coupons", { platform: "tiktok", discount: "ส่งฟรี", expires_on: addDays(bkkDay(), 3) });
  await call(e, "POST", "/api/coupons", { store: "Shop", code: "SECRET99", expires_on: addDays(bkkDay(), 3) });
  const r = await couponReminders(db, ME, bkkDay());
  assert.equal(r.length, 2);
  const v = r.find((x) => /TikTok/.test(x.text));
  assert.match(v.text, /TikTok voucher \(ส่งฟรี\) expires in 3 days\. Open the TikTok app/);
  assert.ok(!r.some((x) => /SECRET99/.test(x.text)));
});

test("ingestVouchers dedupes, also against deleted rows", async () => {
  const db = makeD1();
  const v = findVoucher("shopee ส่งฟรี ลด 40 หมด 30/11", { today: TODAY });
  assert.equal((await ingestVouchers(db, ME, [v])).added.length, 1);
  assert.equal((await ingestVouchers(db, ME, [v])).skipped, 1);
  await db.prepare("UPDATE coupons SET deleted_at=?").bind(new Date().toISOString()).run();
  assert.equal((await ingestVouchers(db, ME, [v])).added.length, 0);
  assert.equal((await ingestVouchers(db, ME, [{ platform: "shopee", store: "Shopee", code: "" }])).skipped, 1); // nothing to track
});

const tgApi = () => { const calls = []; const f = async (url, init) => { calls.push({ method: String(url).split("/").pop(), body: init?.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: {} })); }; f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); return f; };
let uid = 9000;
async function post(e, update, fetchImpl) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(e), "content-type": "application/json" }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, e, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
const msg = (text) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text } });
const dm = (iso) => `${+iso.slice(8)}/${+iso.slice(5, 7)}`;

test("Telegram: typed voucher is saved with Undo; a plain expense and a code still behave", async () => {
  const db = makeD1(), e = { ...env(db), TELEGRAM_BOT_TOKEN: TOKEN }, f = tgApi();
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
  const exp = addDays(bkkDay(), 4);
  await post(e, msg(`shopee ส่งฟรี ลด 40 หมด ${dm(exp)}`), f);
  const out = f.sent().at(-1);
  assert.match(out.text, /Saved Shopee voucher \(no code, open the app\)/);
  assert.match(out.text, new RegExp(`expires ${exp}`));
  const rows = (await db.prepare("SELECT * FROM coupons WHERE deleted_at IS NULL").all()).results;
  assert.deepEqual([rows.length, rows[0].code, rows[0].platform, rows[0].discount, rows[0].expires_on], [1, "", "shopee", "ส่งฟรี + ลด 40", exp]);
  await post(e, msg(`shopee ส่งฟรี ลด 40 หมด ${dm(exp)}`), f);
  assert.match(f.sent().at(-1).text, /already in your wallet/);
  await post(e, { update_id: ++uid, callback_query: { id: "cb", data: out.reply_markup.inline_keyboard[0][0].callback_data, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } }, f);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM coupons").first()).n, 0);
  await post(e, msg("shopee 250"), f); // an expense, not a voucher
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM coupons").first()).n, 0);
  await post(e, msg("/voucher lazada ขั้นต่ำ 500 ลด 50"), f);
  assert.match(f.sent().at(-1).text, /Lazada voucher/);
  await post(e, msg("/voucher hello"), f);
  assert.match(f.sent().at(-1).text, /couldn't find a code/);
});

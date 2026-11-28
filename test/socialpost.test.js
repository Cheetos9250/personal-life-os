// Social post capture (Telegram): keyword sorting, optional AI with "AI estimate" labels, confirm-before-save, date fix, undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { classifyRules, propose, classifyAI, ruleFields, card } from "../src/socialpost.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242, TODAY = "2026-11-28";
const mkEnv = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN, ...extra });
const aiEnv = (db, reply) => mkEnv(db, { AI: { run: async () => ({ response: typeof reply === "string" ? reply : JSON.stringify(reply) }) } });

const SCHOLAR = "📢 เปิดรับสมัครทุนการศึกษา ABC ปริญญาตรี ทุนเต็มจำนวน สมัครภายใน 15 ธ.ค. 2569 https://www.facebook.com/abc/posts/123";
const PROMO = "🔥 โปรโมชั่น ลด 50% ส่วนลดสูงสุด 100 บาท ใช้โค้ด SAVE50 ที่ Shopee ถึง 30 พ.ย. 2569";
const EVENT = "เชิญร่วมงาน workshop Excel for accountants วันเสาร์นี้ 14.00 น. ลงทะเบียนที่ลิงก์ https://www.instagram.com/p/xyz";

test("keywords: scholarship, promo, event are sorted; vague text is not guessed", () => {
  assert.equal(classifyRules(SCHOLAR).category, "chance");
  assert.equal(classifyRules(PROMO).category, "coupon");
  assert.equal(classifyRules(EVENT).category, "event");
  assert.equal(classifyRules(SCHOLAR).confidence, "high");
  assert.equal(classifyRules("วันนี้อากาศดีมากเลย ไปเดินเล่นกันไหม").confidence, "none");
  assert.notEqual(classifyRules("กู้ยืม กยศ. ปีการศึกษา 2569 เปิดรับสมัคร").category, "chance");
});

test("fields: deadline (Buddhist year), amount and link come from the text; no AI label", () => {
  const f = ruleFields(SCHOLAR, TODAY);
  assert.equal(f.deadline, "2026-12-15");
  assert.equal(f.link, "https://www.facebook.com/abc/posts/123");
  assert.deepEqual(f.ai, []);
  assert.match(ruleFields(PROMO, TODAY).amount, /50%|100/);
});

test("propose: clear keywords never call the AI; unclear text asks the AI and labels its fields", async () => {
  let calls = 0;
  const env = { AI: { run: async () => { calls++; return { response: JSON.stringify({ category: "event", title: "Meetup บัญชี", deadline: "2026-12-05", amount: null, link: null }) }; } } };
  const clear = await propose(env, SCHOLAR, { today: TODAY });
  assert.equal(calls, 0); assert.equal(clear.category, "chance"); assert.equal(clear.by, "keywords");
  const vague = await propose(env, "มีนัดคุยกับรุ่นพี่เรื่องบัญชีสัปดาห์หน้า สนใจมาเจอกันนะ", { today: TODAY });
  assert.equal(calls, 1); assert.equal(vague.category, "event"); assert.equal(vague.by, "ai");
  assert.ok(vague.fields.ai.includes("deadline"));
});

test("propose: no AI and unclear → category null (we ask), never a silent guess", async () => {
  const p = await propose({}, "สวัสดีครับ ฝากด้วยนะ ขอบคุณมากครับผม ไว้คุยกัน", { today: TODAY });
  assert.equal(p.category, null); assert.equal(p.by, "none");
  const c = card({ id: "sp_x", category: null, fields: JSON.stringify({ title: "x", by: "none" }) }, TODAY);
  assert.equal(c.buttons.filter((b) => /^s:sp_x:[cpen]$/.test(b.callback_data)).length, 4);
  assert.match(c.text, /not sure/i);
});

test("AI output is validated: bad date, unknown category and a link you did not send are dropped", async () => {
  const env = { AI: { run: async () => ({ response: JSON.stringify({ category: "hacker", title: "T", deadline: "2026-02-31", link: "https://evil.example/x", amount: "฿100" }) }) } };
  const r = await classifyAI(env, "text without link", TODAY);
  assert.equal(r.category, null); assert.equal(r.fields.deadline, undefined); assert.equal(r.fields.link, undefined); assert.equal(r.fields.amount, "฿100");
  assert.equal(await classifyAI({}, "x", TODAY), null);
  assert.equal(await classifyAI({ AI: { run: async () => { throw new Error("down"); } } }, "x", TODAY), null);
});

// ---- Telegram flow ----
const tgApi = () => { const calls = []; const f = async (url, init) => { const u = String(url); if (u.includes("api.telegram.org")) { const method = u.split("/").pop(); calls.push({ method, body: init?.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: {} })); } return new Response("no", { status: 404 }); }; f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); f.edits = () => calls.filter((c) => c.method === "editMessageText").map((c) => c.body); return f; };
let uid = 30000;
async function post(env, update, fetchImpl) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env), "content-type": "application/json" }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
const msg = (text, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text, ...extra } });
const press = (data) => ({ update_id: ++uid, callback_query: { id: `cb${uid}`, data, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } });
const linked = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
const count = async (db, t) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n;
const btn = (f, re) => f.sent().at(-1).reply_markup.inline_keyboard.flat().find((b) => re.test(b.text));

test("/post with an event: card first, NOTHING saved, then tap saves to Chances as Event; Undo removes it", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, msg(`/post ${EVENT}`), f);
  const s = f.sent().at(-1);
  assert.match(s.text, /Event/); assert.match(s.text, /Nothing is saved yet/);
  assert.equal(await count(db, "opportunities"), 0);
  await post(env, press(btn(f, /Save as/).callback_data), f);
  const row = await db.prepare("SELECT * FROM opportunities").first();
  assert.equal(row.kind, "other"); assert.match(row.note, /\[Event\]/); assert.equal(row.status, "new");
  assert.equal(await count(db, "social_pending"), 0);
  const undo = f.edits().at(-1).reply_markup.inline_keyboard.flat().find((b) => /Undo/.test(b.text));
  await post(env, press(undo.callback_data), f);
  assert.equal(await count(db, "opportunities"), 0);
});

test("a forwarded promo without a code gets a card, then is saved as a deal", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, msg("ลด 30% ทุกเมนู วันนี้ถึงสิ้นเดือน ที่ร้านกาแฟหน้ามหาวิทยาลัย แค่แสดงบัตรนักศึกษา", { forward_origin: { type: "channel", chat: { title: "Cafe page" } } }), f);
  assert.match(f.sent().at(-1).text, /Promo/);
  assert.equal((await count(db, "opportunities")) + (await count(db, "coupons")), 0);
  await post(env, press(btn(f, /Save as/).callback_data), f);
  const r = await db.prepare("SELECT kind,note FROM opportunities").first();
  assert.equal(r.kind, "deal"); assert.match(r.note, /Promo, no code found/);
});

test("promo with a code goes to the coupon wallet after the tap", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, msg("/post ร้านนี้แจกคูปอง ลด 20% ส่วนลดพิเศษสำหรับนักศึกษา ใช้ code STUDENT20 ได้ถึง 30 ธ.ค. 2569 ที่ Lazada"), f);
  assert.equal(await count(db, "coupons"), 0);
  const kb = f.sent().at(-1).reply_markup.inline_keyboard.flat();
  await post(env, press(kb.find((b) => /:p$/.test(b.callback_data)).callback_data), f);
  assert.equal((await db.prepare("SELECT code FROM coupons").first()).code, "STUDENT20");
});

test("unsure post (no AI): card has all 4 categories; a note goes to Quick Inbox; Cancel saves nothing", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, msg("/post รุ่นพี่แนะนำหนังสือเล่มนี้ดีมากเลย อ่านแล้วเข้าใจบัญชีขึ้นเยอะ https://www.facebook.com/x/posts/9"), f);
  const kb = f.sent().at(-1).reply_markup.inline_keyboard.flat();
  assert.match(f.sent().at(-1).text, /not sure/i);
  assert.equal(kb.filter((b) => /^s:\w+:[cpen]$/.test(b.callback_data)).length, 4);
  await post(env, press(kb.find((b) => /Note/.test(b.text)).callback_data), f);
  assert.match((await db.prepare("SELECT text FROM inbox_notes").first()).text, /หนังสือ/);
  await post(env, msg("/post อีกโพสต์ที่ไม่ชัดเจนเลยว่าเกี่ยวกับอะไร ดูแล้วน่าสนใจดี https://www.instagram.com/p/zz"), f);
  await post(env, press(btn(f, /Cancel/).callback_data), f);
  assert.equal(await count(db, "inbox_notes"), 1); assert.equal(await count(db, "social_pending"), 0);
});

test("AI estimate is labelled on the card; replying with a date replaces it and removes the label", async () => {
  const db = makeD1(), f = tgApi(); await linked(db);
  const env = aiEnv(db, { category: "chance", title: "โครงการฝึกงาน XYZ", deadline: "2026-12-20", amount: null, link: null });
  await post(env, msg("/post พี่ๆ มีโครงการดีๆ ที่รุ่นน้องน่าจะสนใจ รายละเอียดตามนี้ครับ ใครสนใจติดต่อมาได้เลย สิ้นปีนี้นะ"), f);
  const text = f.sent().at(-1).text;
  assert.match(text, /AI estimate/); assert.match(text, /2026-12-20/);
  await post(env, msg("25 ธ.ค. 2569", { reply_to_message: { from: { is_bot: true }, text } }), f);
  const t2 = f.sent().at(-1).text;
  assert.match(t2, /2026-12-25/); assert.doesNotMatch(t2, /2026-12-25 \(AI/);
  await post(env, press(btn(f, /Save as/).callback_data), f);
  const r = await db.prepare("SELECT deadline,note FROM opportunities").first();
  assert.equal(r.deadline, "2026-12-25"); assert.doesNotMatch(r.note || "", /AI estimate/);
});

test("a deadline guessed by the AI is tagged in the saved note", async () => {
  const db = makeD1(), f = tgApi(); await linked(db);
  const env = aiEnv(db, { category: "chance", title: "โครงการฝึกงาน XYZ", deadline: "2026-12-20", amount: null, link: null });
  await post(env, msg("/post พี่ๆ มีโครงการดีๆ ที่รุ่นน้องน่าจะสนใจ รายละเอียดตามนี้ครับ ใครสนใจติดต่อมาได้เลย สิ้นปีนี้นะ"), f);
  await post(env, press(btn(f, /Save as/).callback_data), f);
  const r = await db.prepare("SELECT deadline,note FROM opportunities").first();
  assert.equal(r.deadline, "2026-12-20"); assert.match(r.note, /AI estimate/);
});

test("screenshot with /post caption: no vision AI → asks for text; caption text still makes a card", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  const ph = (caption) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, photo: [{ file_id: "f1" }], caption } });
  const f2 = async (url, init) => {
    const u = String(url);
    if (u.includes("/file/bot")) return new Response(new Uint8Array([255, 216, 255, 0]));
    if (u.endsWith("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "p/x.jpg", file_size: 4 } }));
    return f(url, init);
  };
  await post(env, ph("/post"), f2);
  assert.match(f.sent().at(-1).text, /no AI is set up/);
  await post(env, ph(`/post ${SCHOLAR}`), f2);
  assert.match(f.sent().at(-1).text, /Chance/);
  assert.equal(await count(db, "opportunities"), 0);
});

test("a stale or unknown button does nothing harmful", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, press("s:sp_missing:c"), f);
  assert.match(f.edits().at(-1).text, /Already handled|expired/);
  assert.equal(await count(db, "opportunities"), 0);
});

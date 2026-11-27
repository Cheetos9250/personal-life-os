// Chances captured from a forwarded announcement: parsing, safe page fetch, dedupe, Telegram flow, Undo / Interested, reminders.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { findDeadline, titleFrom, organizerFrom, looksLikeChance, isPublicPage, fetchPage, buildChance, saveChance, undoChance } from "../src/oppcapture.js";
import { reminderRows } from "../src/opps.js";

const ME = "me@example.com", TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242, TODAY = "2026-11-27";
const mkEnv = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TOKEN });

test("deadline: Thai Buddhist year, ranges, English, numeric, 2-digit BE", () => {
  assert.equal(findDeadline("เปิดรับสมัครถึง 15 ธันวาคม 2569", TODAY), "2026-12-15");
  assert.equal(findDeadline("ปิดรับสมัคร 1-20 ธ.ค. 69", TODAY), "2026-12-20");
  assert.equal(findDeadline("Apply from 20 Nov – 15 Dec 2026", TODAY), "2026-12-15");
  assert.equal(findDeadline("Application deadline: January 5, 2027", TODAY), "2027-01-05");
  assert.equal(findDeadline("สมัครภายใน 31/12/2569", TODAY), "2026-12-31");
  assert.equal(findDeadline("deadline 3 Jan", TODAY), "2027-01-03"); // no year: next time that date comes round
  assert.equal(findDeadline("ทุนใหม่ เปิดแล้ว ไม่มีวันที่", TODAY), null);
  assert.equal(findDeadline("deadline 31 Feb 2026", TODAY), null);
});

test("title and organizer from a pasted post", () => {
  const post = "📢 ประกาศ ทุนการศึกษา ABC Foundation ปริญญาตรี ทุนเต็มจำนวน\nจัดโดย มูลนิธิ ABC\nสมัครภายใน 15 ธ.ค. 2569\nhttps://abc.example.org/apply #scholarship";
  assert.equal(titleFrom(post), "ทุนการศึกษา ABC Foundation ปริญญาตรี ทุนเต็มจำนวน");
  assert.equal(organizerFrom(post), "มูลนิธิ ABC");
  assert.equal(organizerFrom("Free scholarship for students, organized by Global Aid Fund, closes 5 Dec", {}), "Global Aid Fund");
  assert.equal(organizerFrom("ทุนใหม่ 100%", { forwardedFrom: "Scholarship TH" }), "Scholarship TH");
  assert.equal(organizerFrom("ทุนใหม่", { url: "https://www.foo.edu/x" }), "foo.edu");
});

test("looksLikeChance is strict: short notes, plain links and loans are not chances", () => {
  assert.ok(looksLikeChance("เปิดรับสมัครทุนการศึกษา ปริญญาตรี ปิดรับสมัคร 15 ธ.ค. 2569"));
  assert.ok(looksLikeChance("Scholarship for undergraduate accounting students, deadline 20 December 2026"));
  assert.ok(!looksLikeChance("lunch 65"));
  assert.ok(!looksLikeChance("ทุน 100"));
  assert.ok(!looksLikeChance("https://example.com/some/long/link/that/is/more/than/forty/characters"));
  assert.ok(!looksLikeChance("กู้ยืม กยศ. ปีการศึกษา 2569 เปิดให้ยื่นกู้ยืมแล้ววันนี้ ดูรายละเอียดที่เว็บไซต์"));
});

test("isPublicPage refuses social, login, IP, internal and odd-port links", () => {
  for (const u of ["https://www.facebook.com/x/posts/1", "https://instagram.com/p/abc", "https://x.com/a/status/1", "https://twitter.com/a", "https://t.co/abc", "http://127.0.0.1/a", "http://10.0.0.5/a", "https://localhost/a", "https://intranet.internal/a", "https://site.com:8443/a", "https://user:pw@site.com/a", "file:///etc/passwd", "ftp://a.com/x", "https://bit.ly/abc"])
    assert.equal(isPublicPage(u), false, u);
  for (const u of ["https://www.example-foundation.org/apply", "http://scholar.ac.th/news?id=2"]) assert.equal(isPublicPage(u.replace("example-foundation", "found-ation")), true, u);
});

const HTML = `<html><head><title>ABC Scholarship 2027</title><meta property="og:site_name" content="ABC Foundation"><meta property="og:description" content="Full tuition for bachelor students"></head><body><script>x=1</script><p>Apply by 10 January 2027 via the portal.</p></body></html>`;
const web = (map, calls = []) => async (url, init) => {
  const u = String(url); calls.push(u);
  if (u.endsWith("/robots.txt")) { const r = map.robots; return r == null ? new Response("", { status: 404 }) : new Response(r); }
  const v = map[u];
  if (v === undefined) return new Response("no", { status: 404 });
  if (v instanceof Response) return v;
  return new Response(v, { headers: { "content-type": "text/html" } });
};

test("fetchPage: reads a public page once, respects robots.txt, never touches social or redirects into it", async () => {
  const calls = [];
  const p = await fetchPage("https://abc.org/apply", web({ "https://abc.org/apply": HTML }, calls));
  assert.equal(p.title, "ABC Scholarship 2027"); assert.equal(p.site, "ABC Foundation"); assert.match(p.text, /Apply by 10 January 2027/); assert.ok(!p.text.includes("x=1"));
  assert.deepEqual(calls, ["https://abc.org/robots.txt", "https://abc.org/apply"]);
  assert.equal(await fetchPage("https://abc.org/apply", web({ robots: "User-agent: *\nDisallow: /apply", "https://abc.org/apply": HTML })), null);
  const c2 = []; assert.equal(await fetchPage("https://www.facebook.com/p/1", web({}, c2)), null); assert.deepEqual(c2, []);
  const redirect = new Response(null, { status: 302, headers: { location: "https://www.instagram.com/accounts/login" } });
  assert.equal(await fetchPage("https://abc.org/r", web({ "https://abc.org/r": redirect })), null);
  assert.equal(await fetchPage("https://abc.org/err", async () => { throw new Error("boom"); }), null);
  assert.equal(await fetchPage("https://abc.org/bin", web({ "https://abc.org/bin": new Response("x", { headers: { "content-type": "application/pdf" } }) })), null);
});

test("buildChance: pasted text wins, page fills the gaps", () => {
  const page = { title: "ABC Scholarship 2027", site: "ABC Foundation", description: "Full tuition", text: "Apply by 10 January 2027" };
  const a = buildChance("ทุน ABC สำหรับนักศึกษาปริญญาตรี สมัครภายใน 15 ธ.ค. 2569 https://abc.org/apply?utm_source=fb", { today: TODAY, page });
  assert.equal(a.deadline, "2026-12-15"); assert.equal(a.url, "https://abc.org/apply"); assert.equal(a.kind, "scholarship"); assert.equal(a.organizer, "ABC Foundation");
  const b = buildChance("Scholarship for undergrads, see link https://abc.org/apply", { today: TODAY, page });
  assert.equal(b.deadline, "2027-01-10");
  const c = buildChance("Hackathon prize announcement for students! https://abc.org/h", { today: TODAY });
  assert.equal(c.kind, "other"); assert.equal(c.deadline, null);
});

test("saveChance: New status, deduped by link and by title, undo only while untouched", async () => {
  const db = makeD1(), f = web({ "https://abc.org/apply": HTML });
  const text = "ทุนการศึกษา ABC ปริญญาตรี เต็มจำนวน\nปิดรับสมัคร 15 ธ.ค. 2569\nhttps://abc.org/apply";
  const r = await saveChance(db, ME, text, { today: TODAY, fetchImpl: f });
  assert.ok(r.added);
  const row = await db.prepare("SELECT * FROM opportunities").first();
  assert.deepEqual([row.status, row.deadline, row.source, row.organizer, row.kind], ["new", "2026-12-15", "Telegram", "ABC Foundation", "scholarship"]);
  assert.ok(row.notified_at, "not re-announced by the daily digest");
  const again = await saveChance(db, ME, text, { today: TODAY, fetchImpl: f });
  assert.equal(again.added, false); assert.equal(again.existing.status, "new");
  const sameTitle = await saveChance(db, ME, "ทุนการศึกษา ABC ปริญญาตรี เต็มจำนวน\nhttps://other.org/z", { today: TODAY, fetchImpl: f });
  assert.equal(sameTitle.added, false);
  await db.prepare("UPDATE opportunities SET status='interested'").run();
  assert.equal(await undoChance(db, ME, row.id), false);
  await db.prepare("UPDATE opportunities SET status='new'").run();
  assert.equal(await undoChance(db, ME, row.id), true);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM opportunities").first()).n, 0);
});

const tgApi = () => { const calls = []; const f = async (url, init) => { const u = String(url); if (u.includes("api.telegram.org")) { const method = u.split("/").pop(); calls.push({ method, body: init?.body ? JSON.parse(init.body) : {} }); return new Response(JSON.stringify({ ok: true, result: {} })); } return f.web(u, init); }; f.web = async () => new Response("no", { status: 404 }); f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); f.edits = () => calls.filter((c) => c.method === "editMessageText").map((c) => c.body); return f; };
let uid = 9000;
async function post(env, update, fetchImpl) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env), "content-type": "application/json" }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = fetchImpl;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
const msg = (text, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text, ...extra } });
const press = (data) => ({ update_id: ++uid, callback_query: { id: `cb${uid}`, data, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } });
const linked = async (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();

test("Telegram: forwarded scholarship post is saved, reply has title + deadline, Interested then reminders, Undo", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  f.web = web({ "https://abc.org/apply": HTML });
  const text = "📢 ทุนการศึกษา ABC ปริญญาตรี ทุนเต็มจำนวน\nจัดโดย มูลนิธิ ABC\nสมัครภายใน 15 ธ.ค. 2569\nhttps://abc.org/apply";
  await post(env, msg(text, { forward_origin: { type: "channel", chat: { title: "Scholarship TH" } } }), f);
  const out = f.sent().at(-1);
  assert.match(out.text, /Saved to Chances \(New\)/); assert.match(out.text, /ทุนการศึกษา ABC/); assert.match(out.text, /Deadline 2026-12-15/); assert.match(out.text, /มูลนิธิ ABC/);
  const btns = out.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.equal(btns.length, 2);
  const row = await db.prepare("SELECT * FROM opportunities").first();
  assert.equal(row.status, "new");
  assert.equal((await reminderRows(db, ME, "2026-12-14")).length, 0, "no reminders until Interested");
  await post(env, msg(text), f);
  assert.match(f.sent().at(-1).text, /Already in Chances/);
  await post(env, press(btns.find((b) => b.startsWith("w:"))), f);
  assert.equal((await db.prepare("SELECT status FROM opportunities").first()).status, "interested");
  assert.equal((await reminderRows(db, ME, "2026-12-14")).length, 1);
  await post(env, press(btns.find((b) => b.startsWith("q:"))), f);
  assert.match(f.edits().at(-1).text, /Already handled/); // Interested now, so Undo no longer deletes it
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM opportunities").first()).n, 1);
});

test("Telegram: Facebook link only is saved as link, page never fetched; Undo removes it", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  const fetched = []; f.web = async (u) => { fetched.push(u); return new Response("no", { status: 404 }); };
  await post(env, msg("/chance ทุนเรียนต่อต่างประเทศ ปิดรับสมัคร 20 ธ.ค. 2569 https://www.facebook.com/somepage/posts/123?fbclid=zzz"), f);
  const out = f.sent().at(-1);
  assert.match(out.text, /Saved to Chances/); assert.match(out.text, /page not read/); assert.deepEqual(fetched, []);
  const row = await db.prepare("SELECT * FROM opportunities").first();
  assert.equal(row.url, "https://www.facebook.com/somepage/posts/123"); assert.equal(row.deadline, "2026-12-20");
  await post(env, press(out.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith("q:")).callback_data), f);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM opportunities").first()).n, 0);
});

test("Telegram: normal notes and plain links still go to capture; /chance without text explains; failed page fetch still saves", async () => {
  const db = makeD1(), env = mkEnv(db), f = tgApi(); await linked(db);
  await post(env, msg("lunch 65"), f);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM transactions").first()).n, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM opportunities").first()).n, 0);
  await post(env, msg("/chance"), f);
  assert.match(f.sent().at(-1).text, /Paste or forward/);
  f.web = async () => { throw new Error("down"); };
  await post(env, msg("Scholarship for undergraduate students at Example College, apply by 5 January 2027 https://college.example.edu/s"), f);
  assert.match(f.sent().at(-1).text, /Saved to Chances/);
  assert.equal((await db.prepare("SELECT deadline FROM opportunities").first()).deadline, "2027-01-05");
});

test("Chances API returns organizer", async () => {
  const db = makeD1(), env = mkEnv(db);
  await saveChance(db, ME, "Scholarship for students organized by Example Fund, deadline 5 January 2027", { today: TODAY, fetchImpl: web({}) });
  const res = await worker.fetch(new Request("http://localhost/api/opps"), env, { waitUntil() {} });
  assert.equal((await res.json()).items[0].organizer, "Example Fund");
});

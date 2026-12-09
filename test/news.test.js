// Daily news bot: reads today's Notion page (query only), sends once per day with the NEWS bot, retries on failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { runNews, newsConfigured, newsText } from "../src/news.js";

const ME = "me@example.com", CHAT = "4242";
const NEWS = "987654321:" + "N".repeat(35), MAIN = "123456789:" + "M".repeat(35);
const env = (db, extra = {}) => ({ DB: db, TELEGRAM_BOT_TOKEN: MAIN, TELEGRAM_NEWS_BOT_TOKEN: NEWS, NOTION_TOKEN: "secret_x", NEWS_DATA_SOURCE: "ds-1", ...extra });
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, CHAT, "x").run();
const rt = (s) => ({ type: "rich_text", rich_text: [{ plain_text: s }] });
const page = { id: "abc-def", url: "https://www.notion.so/abcdef", properties: {
  Name: { type: "title", title: [{ plain_text: "ข่าววันที่ 1 Jan 2030" }] }, Headlines: rt("• [AI] หัวข่าว — สรุป"), "Article count": { type: "number", number: 9 } } };

function fake({ pages = [page], failSend = false, notionStatus = 200 } = {}) {
  const calls = [];
  const f = async (url, init) => {
    const body = JSON.parse(init.body); calls.push({ url: String(url), method: init.method, body, auth: init.headers.authorization });
    if (String(url).includes("api.notion.com")) return new Response(JSON.stringify({ results: pages, has_more: false }), { status: notionStatus });
    if (failSend) return new Response(JSON.stringify({ ok: false, description: "boom" }), { status: 500 });
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.calls = calls; return f;
}

test("configuration check", () => {
  assert.ok(newsConfigured(env(null)));
  assert.ok(!newsConfigured(env(null, { TELEGRAM_NEWS_BOT_TOKEN: "nope" })));
  assert.ok(!newsConfigured(env(null, { NOTION_TOKEN: undefined })));
  assert.ok(newsConfigured(env(null, { NOTION_TOKEN: undefined, NOTION_READ_TOKEN: "r" })));
  assert.ok(!newsConfigured(env(null, { NEWS_DATA_SOURCE: "" })));
});

test("sends today's headlines once with the news bot, read-only Notion query", async () => {
  const db = makeD1(); await link(db); const f = fake();
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 7, 0), fetchImpl: f }), { sent: 1 });
  const q = f.calls[0], send = f.calls[1];
  assert.match(q.url, /\/v1\/data_sources\/ds-1\/query$/); assert.equal(q.method, "POST");
  assert.deepEqual(q.body.filter, { property: "Date", date: { equals: "2030-01-01" } });
  assert.ok(f.calls.every((c) => !/\/v1\/pages/.test(c.url)), "never writes to Notion");
  assert.match(send.url, new RegExp(`bot${NEWS}/sendMessage$`)); assert.ok(!send.url.includes(MAIN));
  assert.equal(send.body.chat_id, CHAT); assert.match(send.body.text, /หัวข่าว/); assert.match(send.body.text, /notion\.so\/abcdef/);
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 7, 15), fetchImpl: f }), { skipped: "already_sent" });
  assert.equal(f.calls.length, 2);
});

test("waits for the page, hours window, not linked", async () => {
  const db = makeD1(); const f = fake({ pages: [] });
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 8), fetchImpl: f }), { skipped: "not_linked" });
  await link(db);
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 6, 45), fetchImpl: f }), { skipped: "outside_hours" });
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 12), fetchImpl: f }), { skipped: "outside_hours" });
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 8), fetchImpl: f }), { skipped: "no_page_yet" });
  assert.deepEqual(await runNews({ DB: db }, ME, { fetchImpl: f }), { skipped: "not_configured" });
});

test("a failed send is retried on the next tick", async () => {
  const db = makeD1(); await link(db);
  await assert.rejects(runNews(env(db), ME, { now: at("2030-01-01", 7), fetchImpl: fake({ failSend: true }) }));
  assert.deepEqual(await runNews(env(db), ME, { now: at("2030-01-01", 7, 15), fetchImpl: fake() }), { sent: 1 });
});

test("message text is plain and capped", () => {
  const t = newsText({ title: "T", headlines: "x".repeat(5000), count: 3, url: "https://n" });
  assert.ok(t.length <= 3900); assert.match(newsText({ title: "T", headlines: "", count: null, url: "https://u" }), /ยังไม่มีหัวข้อข่าว/);
});

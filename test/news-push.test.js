// News without Notion (owner, 30 Nov 2026): the Apps Script pushes today's digest; the bot sends it once from 07:00.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { runNews, newsConfigured } from "../src/news.js";

const ME = "me@example.com", TOKEN = "p".repeat(40), NEWS = "987654321:" + "N".repeat(35);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, NEWS_PUSH_TOKEN: TOKEN, TELEGRAM_NEWS_BOT_TOKEN: NEWS, NOTION_RETIRED: "true", ...extra });
const push = async (env, body, auth = `Bearer ${TOKEN}`) => {
  const r = await worker.fetch(new Request("http://localhost/api/news-push", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: r.status, body: await r.json() };
};
const at = (day, h) => Date.parse(`${day}T00:00:00+07:00`) + h * 3600000;

test("configured by the push token even with Notion retired", () => {
  assert.ok(newsConfigured({ TELEGRAM_NEWS_BOT_TOKEN: NEWS, NEWS_PUSH_TOKEN: TOKEN, NOTION_RETIRED: "true" }));
  assert.ok(!newsConfigured({ TELEGRAM_NEWS_BOT_TOKEN: NEWS, NOTION_RETIRED: "true", NOTION_TOKEN: "secret_x", NEWS_DATA_SOURCE: "ds" }));
});

test("push: token required, bad input refused, same day overwritten", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await push(mk(db, { NEWS_PUSH_TOKEN: undefined }), { date: "2030-01-01", headlines: "x" })).status, 503);
  assert.equal((await push(env, { date: "2030-01-01", headlines: "x" }, "Bearer nope")).status, 401);
  assert.equal((await push(env, "not json")).status, 400);
  assert.equal((await push(env, { date: "tomorrow", headlines: "x" })).status, 400);
  assert.equal((await push(env, { date: "2030-01-01", headlines: "" })).status, 400);
  assert.equal((await push(env, { date: "2030-01-01", title: "A", headlines: "• one", url: "javascript:x" })).status, 200);
  assert.equal((await push(env, { date: "2030-01-01", title: "B", headlines: "• two", url: "https://docs.google.com/document/d/x" })).status, 200);
  const row = JSON.parse((await db.prepare("SELECT text FROM digest_cache WHERE kind='news' AND day='2030-01-01'").first()).text);
  assert.equal(row.title, "B"); assert.equal(row.url, "https://docs.google.com/document/d/x");
});

test("bot sends the pushed digest once, from 07:00, without calling Notion", async () => {
  const db = makeD1(), env = mk(db), calls = [];
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "4242", "x").run();
  const f = async (url, init) => { calls.push(String(url)); return new Response(JSON.stringify({ ok: true, result: {} })); };
  assert.equal((await runNews(env, ME, { now: at("2030-01-01", 7), fetchImpl: f })).skipped, "no_page_yet");
  await push(env, { date: "2030-01-01", title: "News 1 Jan", headlines: "• [AI] headline", count: 5, url: "https://docs.google.com/document/d/x" });
  assert.equal((await runNews(env, ME, { now: at("2030-01-01", 6), fetchImpl: f })).skipped, "outside_hours");
  assert.equal((await runNews(env, ME, { now: at("2030-01-01", 7), fetchImpl: f })).sent, 1);
  assert.equal((await runNews(env, ME, { now: at("2030-01-01", 8), fetchImpl: f })).skipped, "already_sent");
  assert.ok(calls.every((u) => !u.includes("notion")), "Notion never called");
  assert.equal(calls.filter((u) => u.includes("api.telegram.org")).length, 1);
});

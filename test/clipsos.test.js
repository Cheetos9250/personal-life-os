// Clips OS switch (src/clipsos.js, clips-os docs/plan.md steps 6–7). Fake data and a fake Clips OS service only.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { clipsOn, clipFromMessage } from "../src/clipsos.js";

const ME = "me@example.com", SVC = "c".repeat(40), TG = "123456789:" + "A".repeat(35), CHAT = 4343;
const J = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const URL_OS = "https://clips.example.workers.dev";

/** A small stand-in for the Clips OS Worker behind the service binding. Rows have the Life OS clips columns. */
function fakeClips({ down = false } = {}) {
  const rows = [
    { id: "clp_1", user_email: ME, url: "https://youtu.be/old", platform: "youtube", title: "Old talk", author: null, thumbnail_url: null, caption: null, note: null,
      summary: "Watched already", key_points: "[]", tags: "[\"talk\"]", topic: "Knowledge", ai_status: "ok", status: "done", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", deleted_at: null },
    { id: "clp_2", user_email: ME, url: "https://www.tiktok.com/@demo/video/2", platform: "tiktok", title: "Serum tips", author: "demo", thumbnail_url: null, caption: null, note: "try",
      summary: "Three steps", key_points: "[\"wash\"]", tags: "[\"skincare\"]", topic: "Skincare", ai_status: "ok", status: "new", created_at: "2026-11-20T00:00:00Z", updated_at: "2026-11-20T00:00:00Z", deleted_at: null },
    { id: "clp_3", user_email: ME, url: "https://youtu.be/gone", platform: "youtube", title: "Deleted one", author: null, thumbnail_url: null, caption: null, note: null,
      summary: null, key_points: "[]", tags: "[]", topic: null, ai_status: "ok", status: "new", created_at: "2026-11-21T00:00:00Z", updated_at: "2026-11-21T00:00:00Z", deleted_at: "2026-11-22T00:00:00Z" },
  ];
  const calls = [];
  const fetch = async (req) => {
    const u = new URL(req.url), m = req.method, p = u.pathname;
    calls.push(`${m} ${p}`);
    if (down) throw new TypeError("network down");
    if (req.headers.get("x-clips-service") !== `Bearer ${SVC}`) return J({ error: "unauthorized" }, 401);
    if (p === "/api/summary") return J({ date: "2026-12-01", clips_unwatched: 7, clips_saved_week: 3, clips_watched_week: 2 });
    if (p === "/api/export") return J({ format: "clips-os-export-v1", clips: rows });
    if (p === "/api/clips" && m === "GET") return J({ clips: [], counts: {} });
    if (p === "/api/clips" && m === "POST") {
      const body = await req.json();
      if (rows.some((r) => r.url === body.url)) return J({ duplicate: true }, 409);
      rows.push({ id: `clp_${rows.length + 1}`, url: body.url, note: body.note, status: "new", deleted_at: null, created_at: new Date().toISOString() });
      return J({ clip: { id: `clp_${rows.length}`, url: body.url, title: "A new video", summary: "Short summary" } }, 201);
    }
    return J({ error: "not_found" }, 404);
  };
  return { fetch, calls, rows };
}
const envOn = (db, clips = fakeClips(), extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules",
  CLIPS_OS: "on", CLIPS: clips, CLIPS_SERVICE_TOKEN: SVC, CLIPS_OS_URL: URL_OS, ...extra });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) },
    body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: await res.json() };
}
const lifeClips = (db) => db.raw.prepare("SELECT COUNT(*) AS n FROM clips").get().n;

test("switch: off unless CLIPS_OS=on, the binding and a valid token are all there", () => {
  const c = fakeClips();
  assert.equal(clipsOn({}), false);
  assert.equal(clipsOn({ CLIPS_OS: "on", CLIPS: c }), false);
  assert.equal(clipsOn({ CLIPS_OS: "on", CLIPS: c, CLIPS_SERVICE_TOKEN: "short" }), false);
  assert.equal(clipsOn({ CLIPS_OS: "off", CLIPS: c, CLIPS_SERVICE_TOKEN: SVC }), false);
  assert.equal(clipsOn({ CLIPS_OS: "on", CLIPS: c, CLIPS_SERVICE_TOKEN: SVC }), true);
});

test("video links in a message: only YouTube/TikTok/Instagram/Facebook, tracking stripped, the rest is the note", () => {
  assert.deepEqual(clipFromMessage("https://youtu.be/abc?si=XYZ"), { url: "https://youtu.be/abc", note: null });
  assert.deepEqual(clipFromMessage("watch later https://www.tiktok.com/@demo/video/9 serum"), { url: "https://www.tiktok.com/@demo/video/9", note: "watch later serum" });
  assert.equal(clipFromMessage("read https://example.com/article"), null);
  assert.equal(clipFromMessage("lunch 65"), null);
});

test("off: nothing changes (clips API still saves in Life OS, no calls to Clips OS)", async () => {
  const db = makeD1(), clips = fakeClips();
  const e = { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", CLIPS: clips, CLIPS_SERVICE_TOKEN: SVC, AI: { run: async () => ({ response: "{}" }) } };
  const r = await call(e, "GET", "/api/clips");
  assert.equal(r.status, 200);
  assert.equal((await call(e, "GET", "/api/today")).body.clips_os, null);
  assert.deepEqual(clips.calls, []);
});

test("on: browser clips API answers 410 with the Clips OS link; Life OS clips table untouched", async () => {
  const db = makeD1(), e = envOn(db);
  for (const [m, path, body] of [["GET", "/api/clips"], ["POST", "/api/clips", { url: "https://youtu.be/x" }], ["PATCH", "/api/clips/clp_1", { status: "done" }], ["DELETE", "/api/clips/clp_1", { confirm: true }]]) {
    const r = await call(e, m, path, body);
    assert.equal(r.status, 410, `${m} ${path}`);
    assert.equal(r.body.url, URL_OS);
  }
  assert.equal(lifeClips(db), 0);
  assert.equal((await call(e, "POST", "/api/tasks", { title: "Read" })).status, 201);
});

test("on: Today, summary and digest read clips from Clips OS; down → unavailable, not broken", async () => {
  const db = makeD1(), e = envOn(db);
  assert.deepEqual((await call(e, "GET", "/api/today")).body.clips_os, { url: URL_OS });
  const s = (await call(e, "GET", "/api/summary")).body;
  assert.equal(s.today.clips_unwatched, 7); assert.equal(s.week.clips_saved, 3); assert.equal(s.week.clips_watched, 2);
  assert.deepEqual(s.today.clips_os, { url: URL_OS });
  assert.equal(s.today.money_os, undefined, "money stays in Life OS while only the clips switch is on");
  assert.equal((await call(e, "GET", "/api/digest?kind=morning")).status, 200);

  const down = envOn(db, fakeClips({ down: true }));
  const s2 = (await call(down, "GET", "/api/summary")).body;
  assert.equal(s2.today.clips_unavailable, true); assert.equal(s2.today.clips_unwatched, null); assert.equal(s2.week.clips_saved, null);
  assert.equal(typeof s2.today.habits_total, "number", "the rest of the summary still works");
  assert.equal((await call(down, "GET", "/api/digest?kind=evening")).status, 200);
});

test("on: Gemini summary and MCP list clips from Clips OS (deleted rows hidden, unwatched first)", async () => {
  const db = makeD1(), TOK = "g".repeat(40);
  const e = envOn(db, fakeClips(), { GEMINI_READ_TOKEN: TOK, ALLOWED_EMAIL: ME });
  const get = async (env, path, init) => worker.fetch(new Request(`http://localhost${path}`, { headers: { authorization: `Bearer ${TOK}`, "content-type": "application/json" }, ...init }), env, { waitUntil() {} });
  const md = await (await get(e, "/gemini/summary")).text();
  assert.ok(md.indexOf("Serum tips") > 0 && md.indexOf("Serum tips") < md.indexOf("Old talk"), "unwatched first");
  assert.doesNotMatch(md, /Deleted one/);
  assert.match(md, /clips saved 3, watched 2, unwatched 7/);
  const rpc = await (await get(e, "/gemini/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_clips", arguments: { q: "serum" } } }) })).json();
  assert.match(rpc.result.content[0].text, /Serum tips/);
  assert.doesNotMatch(rpc.result.content[0].text, /Old talk/);

  const down = envOn(db, fakeClips({ down: true }), { GEMINI_READ_TOKEN: TOK, ALLOWED_EMAIL: ME });
  const md2 = await (await get(down, "/gemini/summary")).text();
  assert.match(md2, /Clips OS is not answering right now/);
  assert.match(md2, /clips: not available/);
});

// ---- Telegram bot, end to end through the webhook ----
let uid = 7000;
function tgApi() {
  const calls = [];
  const f = async (url, init) => {
    const method = String(url).split("/").pop(); calls.push({ method, body: init?.body ? JSON.parse(init.body) : {} });
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text); return f;
}
async function post(env, update, f) {
  const req = new Request("http://localhost/telegram/webhook", { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env), "content-type": "application/json" }, body: JSON.stringify(update) });
  const realFetch = globalThis.fetch; globalThis.fetch = f;
  try { return await worker.fetch(req, env, { waitUntil() {} }); } finally { globalThis.fetch = realFetch; }
}
const msg = (text) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text } });

test("on: a video link sent to the bot is saved in Clips OS; repeat says already saved; other notes unchanged", async () => {
  const db = makeD1(), clips = fakeClips(), e = envOn(db, clips, { TELEGRAM_BOT_TOKEN: TG });
  await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run();
  const f = tgApi();
  await post(e, msg("later https://youtu.be/newone?si=abc"), f);
  assert.match(f.sent().at(-1), /Saved to Clips: A new video/);
  assert.deepEqual({ url: clips.rows.at(-1).url, note: clips.rows.at(-1).note }, { url: "https://youtu.be/newone", note: "later" });
  await post(e, msg("https://youtu.be/newone"), f);
  assert.match(f.sent().at(-1), /Already in Clips/);
  await post(e, msg("call mom tomorrow"), f);
  assert.doesNotMatch(f.sent().at(-1), /Clips/);
  assert.equal(lifeClips(db), 0);

  const down = envOn(db, fakeClips({ down: true }), { TELEGRAM_BOT_TOKEN: TG });
  await post(down, msg("https://youtu.be/zzz"), f);
  assert.match(f.sent().at(-1), /Clips OS isn't answering/);
});

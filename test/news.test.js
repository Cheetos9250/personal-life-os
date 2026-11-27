// Daily news digest: parsing, dedupe, ranking, learning from thumbs, AI summaries with fallback, cron, API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { handleNewsIngest, cleanMail, topicOfText, regionOfText, parseFeed, scoreOf, pick, parseSummaries, buildNews, runNews, loadPrefs, applyFeedback, decayPrefs, focusFrom, digestText, feedsOf, DEFAULT_FEEDS, TOPIC_KEYS, titleKey } from "../src/news.js";

const ME = "me@example.com";
const NOW = Date.parse("2026-11-27T02:00:00Z"); // 09:00 Bangkok
const TOKEN = "123456:" + "A".repeat(35);
const hoursAgo = (h) => new Date(NOW - h * 3600000).toUTCString();

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map((i) => `<item><title><![CDATA[${i.t}]]></title><link>${i.l}</link><pubDate>${i.d || hoursAgo(2)}</pubDate><description>${i.s || ""}</description>${i.src ? `<source url="https://x.test">${i.src}</source>` : ""}</item>`).join("")}</channel></rss>`;
// One feed set: every feed returns a few items that carry its own topic word in the title.
const bodyFor = (url) => {
  const topic = DEFAULT_FEEDS.find((f) => f.url === url)?.topic;
  if (!topic) return rss([]);
  const n = DEFAULT_FEEDS.indexOf(DEFAULT_FEEDS.find((f) => f.url === url));
  return rss([1, 2].map((k) => ({ t: `${topic}${n}${k} headline zebra${n}${k} quartz${k}${n} marble${n * 7 + k} cobalt${k * 11 + n}`, l: `https://news.test/${topic}/${n}/${k}`, src: `Outlet${n}` })));
};
const fetchOf = (calls = []) => async (url, init) => {
  if (String(url).includes("api.telegram.org")) { (calls.tg ||= []).push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true, result: {} })); }
  return new Response(bodyFor(String(url)), { status: 200 });
};
const aiOf = (fn) => ({ run: async (_m, req) => ({ response: fn(req.messages[1].content) }) });
const goodAi = () => aiOf((u) => JSON.stringify([...JSON.parse(u.match(/<data>(.*)<\/data>/s)[1])].map((x) => ({ i: x.i, s: `สรุป ${x.i}` }))));
const linked = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "42", "x").run();

test("parseFeed: RSS items, outlet suffix stripped, Google-style repeated snippet dropped, bad links ignored", () => {
  const x = parseFeed(rss([{ t: "Hello &amp; world - BBC", l: "https://n.test/1", src: "BBC", s: "Hello &amp; world" }, { t: "x", l: "javascript:1" }]));
  assert.equal(x.length, 1); assert.equal(x[0].title, "Hello & world"); assert.equal(x[0].source, "BBC"); assert.equal(x[0].snippet, "");
});

test("default feeds cover every topic and use https", () => {
  for (const t of TOPIC_KEYS) assert.ok(DEFAULT_FEEDS.some((f) => f.topic === t), t);
  assert.ok(DEFAULT_FEEDS.every((f) => f.url.startsWith("https://")));
  assert.equal(feedsOf({ NEWS_FEEDS: JSON.stringify([{ topic: "tech", url: "https://ok.test/rss" }, { topic: "x", url: "https://bad.test" }, { topic: "tech", url: "http://bad.test" }]) }).length, DEFAULT_FEEDS.length + 1);
});

test("ranking: fresher beats older, topic weight and outlet bias matter, weight 0 removes a topic", () => {
  const prefs = { topics: {}, sources: {} }, focus = { boosts: {}, kw: [] };
  const c = (o) => ({ topic: "tech", title: "t", coverage: 1, published: new Date(NOW - 2 * 3600000).toISOString(), source: "A", ...o });
  assert.ok(scoreOf(c(), prefs, focus, NOW) > scoreOf(c({ published: new Date(NOW - 60 * 3600000).toISOString() }), prefs, focus, NOW));
  assert.ok(scoreOf(c(), { topics: { tech: 2 }, sources: {} }, focus, NOW) > scoreOf(c(), prefs, focus, NOW));
  assert.ok(scoreOf(c(), { topics: {}, sources: { A: 1 } }, focus, NOW) > scoreOf(c(), prefs, focus, NOW));
  assert.ok(scoreOf(c({ coverage: 3 }), prefs, focus, NOW) > scoreOf(c(), prefs, focus, NOW));
  assert.equal(scoreOf(c(), { topics: { tech: 0 }, sources: {} }, focus, NOW), -1);
});

test("pick: spreads across topics by weight, skips off topics, fills when a topic is short", () => {
  const mk = (topic, n) => Array.from({ length: n }, (_, i) => ({ id: `${topic}${i}`, topic, score: 10 - i }));
  const all = TOPIC_KEYS.flatMap((t) => mk(t, 5));
  const even = pick(all, { topics: {} }, 6);
  assert.equal(even.length, 6);
  assert.ok(new Set(even.map((c) => c.topic)).size >= 5, "every topic represented");
  const heavy = pick(all, { topics: { tech: 3, markets: 0 } }, 6);
  assert.ok(heavy.filter((c) => c.topic === "tech").length >= 2);
  assert.ok(!heavy.some((c) => c.topic === "markets"));
  const short = pick([...mk("econ", 1), ...mk("tech", 8)], { topics: {} }, 6);
  assert.equal(short.length, 6, "filled from the topic that has stories");
});

test("study focus: an accounting exam this week boosts economy and its keywords", () => {
  const f = focusFrom({ exams: [{ title: "Accounting final", date: "2026-11-30", course: "acc" }, { title: "Old", date: "2026-10-01" }, { title: "Far economics", date: "2027-03-01" }] }, "2026-11-27");
  assert.equal(f.boosts.econ, 0.6); assert.deepEqual(f.notes, ["Accounting exam in 3 days"]);
  assert.ok(f.kw.some((k) => k.re.test("ภาษีใหม่")));
  assert.deepEqual(focusFrom(null, "2026-11-27").notes, []);
});

test("parseSummaries: accepts array or wrapped object, drops links, empty and out-of-range", () => {
  const m = parseSummaries('noise [{"i":0,"s":"หนึ่ง"},{"i":1,"s":"see http://x.test"},{"i":9,"s":"x"},{"i":2,"s":""}]', 3);
  assert.deepEqual([...m], [[0, "หนึ่ง"]]);
  assert.equal(parseSummaries('{"items":[{"i":1,"s":"ok"}]}', 3).get(1), "ok");
  assert.equal(parseSummaries("garbage", 3).size, 0);
});

test("buildNews: picks the configured count, summarises with AI, does not store snippets, never repeats a story", async () => {
  const db = makeD1(), env = { DB: db, AI: goodAi() };
  const r = await buildNews(env, db, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(r.picked, 6); assert.equal(r.summarized, 6); assert.equal(r.failed, 0);
  const rows = (await db.prepare("SELECT * FROM news_items ORDER BY rank").all()).results;
  assert.equal(rows.length, 6); assert.ok(rows.every((x) => x.summary?.startsWith("สรุป") && x.url.startsWith("https://")));
  assert.ok(!("snippet" in rows[0]) && !("content" in rows[0]));
  // same day again: reuse, no second AI call
  let calls = 0; const counting = { DB: db, AI: { run: async () => { calls++; return { response: "[]" }; } } };
  const again = await buildNews(counting, db, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(again.reused, true); assert.equal(calls, 0);
  // next day: none of yesterday's stories come back
  const next = await buildNews(env, db, ME, { now: NOW + 86400000, fetchImpl: fetchOf() });
  const keys = (await db.prepare("SELECT title_key FROM news_items").all()).results.map((x) => x.title_key);
  assert.equal(new Set(keys).size, keys.length); assert.ok(next.picked >= 1);
});

test("AI down or off: headline + link only, and a later refresh fills the missing summaries once", async () => {
  const db = makeD1();
  const broken = { DB: db, AI: { run: async () => { throw new Error("down"); } } };
  const r = await buildNews(broken, db, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(r.picked, 6); assert.equal(r.summarized, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM news_items WHERE summary IS NOT NULL").first()).n, 0);
  const fixed = await buildNews({ DB: db, AI: goodAi() }, db, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(fixed.summarized, 6);
  const db2 = makeD1(); await db2.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:ai", 0, "x").run();
  let calls = 0;
  await buildNews({ DB: db2, AI: { run: async () => { calls++; return { response: "[]" }; } } }, db2, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(calls, 0, "free mode never calls the AI");
});

test("all feeds down: nothing picked, no crash", async () => {
  const db = makeD1();
  const r = await buildNews({ DB: db }, db, ME, { now: NOW, fetchImpl: async () => new Response("no", { status: 503 }) });
  assert.equal(r.picked, 0); assert.equal(r.fetched, 0); assert.equal(r.failed, DEFAULT_FEEDS.length);
});

test("thumbs move topic and outlet weights, undo restores them, weights stay in bounds, decay drifts back", async () => {
  const db = makeD1(), item = { topic: "tech", source: "Outlet1" };
  await applyFeedback(db, ME, item, 0, 1);
  let p = await loadPrefs(db, ME);
  assert.equal(p.topics.tech, 1.15); assert.equal(p.sources.Outlet1, 0.2);
  await applyFeedback(db, ME, item, 1, 0);
  p = await loadPrefs(db, ME); assert.equal(p.topics.tech, 1); assert.equal(p.sources.Outlet1, 0);
  for (let i = 0; i < 40; i++) await applyFeedback(db, ME, item, 0, -1);
  p = await loadPrefs(db, ME); assert.equal(p.topics.tech, 0.1, "never silently off"); assert.equal(p.sources.Outlet1, -2);
  await decayPrefs(db, ME);
  p = await loadPrefs(db, ME); assert.ok(p.topics.tech > 0.1 && p.topics.tech < 1);
  await db.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "topic:edu", 0, "x").run();
  await decayPrefs(db, ME); assert.equal((await loadPrefs(db, ME)).topics.edu, 0, "explicit off stays off");
});

test("digest text: links, summaries, disclaimer only with markets items", () => {
  const a = { topic: "tech", title: "T", source: "S", summary: "สรุป", url: "https://x.test/1" };
  assert.ok(!/investment advice/.test(digestText([a])));
  const t = digestText([a, { topic: "markets", title: "M", url: "https://x.test/2" }]);
  assert.match(t, /investment advice/); assert.match(t, /https:\/\/x\.test\/1/); assert.match(t, /สรุป/);
});

test("cron: nothing before 07:00, one build and one Telegram message per day, retried when the send fails, respects settings", async () => {
  const db = makeD1(), env = { DB: db, AI: goodAi(), TELEGRAM_BOT_TOKEN: TOKEN };
  await linked(db);
  assert.equal((await runNews(env, ME, { now: Date.parse("2026-11-26T22:00:00Z"), fetchImpl: fetchOf() })).skipped, "too_early");
  const calls = [];
  const r = await runNews(env, ME, { now: NOW, fetchImpl: fetchOf(calls) });
  assert.equal(r.sent, 6); assert.equal(calls.tg.length, 1);
  await runNews(env, ME, { now: NOW + 900000, fetchImpl: fetchOf(calls) });
  assert.equal(calls.tg.length, 1, "once a day");
  // failed send is retried by the next tick
  const db2 = makeD1(); await linked(db2); let fail = true; const c2 = [];
  const flaky = async (u, i) => (String(u).includes("api.telegram.org") && fail ? new Response("x", { status: 500 }) : fetchOf(c2)(u, i));
  await runNews({ ...env, DB: db2 }, ME, { now: NOW, fetchImpl: flaky });
  assert.equal(c2.tg, undefined); fail = false;
  await runNews({ ...env, DB: db2 }, ME, { now: NOW + 900000, fetchImpl: flaky });
  assert.equal(c2.tg.length, 1);
  // Telegram off: page still built, nothing sent
  const db3 = makeD1(); await linked(db3);
  await db3.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:telegram", 0, "x").run();
  const c3 = []; const r3 = await runNews({ ...env, DB: db3 }, ME, { now: NOW, fetchImpl: fetchOf(c3) });
  assert.equal(r3.sent, undefined); assert.equal(r3.build.picked, 6); assert.equal(c3.tg, undefined);
  // whole digest off
  const db4 = makeD1(); await db4.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:on", 0, "x").run();
  assert.equal((await runNews({ DB: db4 }, ME, { now: NOW, fetchImpl: fetchOf() })).skipped, "off");
  // every feed down: key released so the next tick retries
  const db5 = makeD1(), down = async () => new Response("no", { status: 503 });
  assert.equal((await runNews({ DB: db5 }, ME, { now: NOW, fetchImpl: down })).build.retry, true);
  assert.equal((await runNews({ DB: db5, AI: goodAi() }, ME, { now: NOW + 900000, fetchImpl: fetchOf() })).build.picked, 6);
});

async function api(db, method, path, body, extra = {}) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", AI: goodAi(), ...extra }, url, { fetch: fetchOf() });
  return { status: res.status, body: await res.json() };
}

test("API: refresh, list, thumbs, topic weight, settings, validation, export", async () => {
  const db = makeD1();
  assert.equal((await api(db, "GET", "/api/news")).body.items.length, 0);
  const r = await api(db, "POST", "/api/news/refresh", {});
  assert.equal(r.status, 200); assert.equal(r.body.items.length, 6); assert.match(r.body.disclaimer, /not investment advice/);
  const id = r.body.items[0].id;
  let x = await api(db, "PATCH", `/api/news/${id}`, { feedback: 1 });
  assert.equal(x.body.items.find((i) => i.id === id).feedback, 1);
  assert.ok(x.body.topics.find((t) => t.key === r.body.items[0].topic).weight > 1);
  assert.equal((await api(db, "PATCH", `/api/news/${id}`, { feedback: 5 })).status, 400);
  assert.equal((await api(db, "PATCH", "/api/news/nope", { feedback: 1 })).status, 404);
  x = await api(db, "PUT", "/api/news/topics/edu", { weight: 2 }); assert.equal(x.body.topics.find((t) => t.key === "edu").weight, 2);
  assert.equal((await api(db, "PUT", "/api/news/topics/edu", { weight: 9 })).status, 400);
  assert.equal((await api(db, "PUT", "/api/news/topics/bogus", { weight: 1 })).status, 404);
  x = await api(db, "PUT", "/api/news/settings", { count: 8, ai: false }); assert.equal(x.body.settings.count, 8); assert.equal(x.body.settings.ai, false);
  assert.equal((await api(db, "PUT", "/api/news/settings", { count: 9 })).status, 400);
  assert.equal((await api(db, "PUT", "/api/news/settings", { count: 4 })).status, 400);
  assert.equal((await api(db, "PUT", "/api/news/settings", { ai: "yes" })).status, 400);
  // force re-pick keeps what was rated and tops up to the new count
  const f = await api(db, "POST", "/api/news/refresh", { force: true });
  assert.equal(f.body.items.length, 8); assert.ok(f.body.items.some((i) => i.id === id && i.feedback === 1));
  const exp = await handleApi(new Request("http://localhost/api/export"), { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME }, new URL("http://localhost/api/export"), {});
  const j = await exp.json(); assert.ok(j.news_items.length >= 8 && j.news_prefs.length >= 3);
});

test("regions: half Thailand, half International, items carry their region, digest has two sections", async () => {
  const db = makeD1();
  await buildNews({ DB: db }, db, ME, { now: NOW, fetchImpl: fetchOf() });
  const rows = (await db.prepare("SELECT region FROM news_items").all()).results;
  assert.equal(rows.filter((r) => r.region === "th").length, 3); assert.equal(rows.filter((r) => r.region === "intl").length, 3);
  for (const f of DEFAULT_FEEDS) assert.ok(["th", "intl"].includes(f.region), f.label);
  assert.ok(DEFAULT_FEEDS.some((f) => f.region === "intl") && DEFAULT_FEEDS.some((f) => f.region === "th"));
  const t = digestText([{ region: "th", topic: "econ", title: "ไทย", url: "https://a.test" }, { region: "intl", topic: "tech", title: "World", url: "https://b.test" }]);
  assert.ok(t.indexOf("🌍 International") < t.indexOf("🇹🇭 Thailand"));
  assert.ok(t.indexOf("1. 🤖 World") > t.indexOf("🌍") && t.indexOf("2. 💼 ไทย") > t.indexOf("🇹🇭"));
  // a region with no stories is topped up from the other one
  const db2 = makeD1(), onlyIntl = async (u) => new Response(DEFAULT_FEEDS.find((f) => f.url === String(u))?.region === "intl" ? bodyFor(String(u)) : rss([]));
  const r = await buildNews({ DB: db2 }, db2, ME, { now: NOW, fetchImpl: onlyIntl });
  assert.equal(r.picked, 6);
});

test("newsletter text helpers: topic by keywords, Thai text goes to Thailand", () => {
  assert.equal(topicOfText("Bitcoin falls as markets wobble"), "markets"); assert.equal(topicOfText("OpenAI ships a new model"), "tech");
  assert.equal(topicOfText("Fed holds interest rates"), "econ"); assert.equal(topicOfText("University fees rise"), "edu");
  assert.equal(topicOfText("The week in photos"), "general");
  assert.equal(regionOfText("ข่าวเช้า"), "th"); assert.equal(regionOfText("Morning Brew"), "intl");
});

const ingest = (db, body, env = {}, token = "T".repeat(40)) => handleNewsIngest(new Request("http://x/api/news-ingest", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), { DB: db, GOOGLE_SYNC_TOKEN: "T".repeat(40), ...env }, ME);
const MAILS = { messages: [
  { id: "m1", from: '"Morning Brew" <a@b.test>', subject: "Markets rally as Fed signals cuts", date: new Date(NOW - 3600000).toISOString(), url: "https://mail.google.com/mail/u/0/#inbox/m1", body: "<p>Stocks climbed https://track.test/x today.</p>".repeat(200) },
  { id: "m2", from: "NYT", subject: "Bad link", date: new Date(NOW).toISOString(), url: "https://evil.test/x", body: "x" },
  { id: "", from: "NYT", subject: "No id", url: "https://mail.google.com/x" } ] };

test("newsletters: ignored while the switch is off, auth required, cleaned and capped when on", async () => {
  const db = makeD1();
  assert.equal((await ingest(db, MAILS, {}, "wrong".repeat(10))).status, 401);
  assert.equal((await ingest(db, MAILS, { GOOGLE_SYNC_TOKEN: undefined })).status, 503);
  const off = await (await ingest(db, MAILS)).json();
  assert.equal(off.enabled, false); assert.equal((await db.prepare("SELECT COUNT(*) n FROM news_mail").first()).n, 0);
  await db.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:mail", 1, "x").run();
  const on = await (await ingest(db, MAILS)).json();
  assert.equal(on.stored, 1, "bad link and missing id dropped");
  const row = await db.prepare("SELECT * FROM news_mail").first();
  assert.ok(row.snippet.length <= 1200 && !/https?:|<p>/.test(row.snippet)); assert.equal(row.sender, "Morning Brew");
  assert.equal((await (await ingest(db, MAILS)).json()).stored, 0, "same mail twice is stored once");
  assert.equal(cleanMail({ messages: "x" }).length, 0);
  assert.equal(cleanMail({ messages: Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, subject: "s", url: "https://mail.google.com/x" })) }).length, 15);
});

test("newsletters become picks (curated, own region and topic), drop their text once picked, and expire", async () => {
  const db = makeD1();
  await db.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:mail", 1, "x").run();
  await ingest(db, MAILS);
  let seenPrompt = "";
  const ai = { run: async (_m, req) => { seenPrompt = req.messages[1].content; return { response: JSON.stringify(JSON.parse(seenPrompt.match(/<data>(.*)<\/data>/s)[1]).map((x) => ({ i: x.i, s: "สรุป" }))) }; } };
  const r = await buildNews({ DB: db, AI: ai }, db, ME, { now: NOW, fetchImpl: fetchOf() });
  assert.equal(r.mail, 1);
  const it = await db.prepare("SELECT * FROM news_items WHERE url LIKE 'https://mail.google.com/%'").first();
  assert.ok(it, "the curated newsletter was picked"); assert.equal(it.topic, "markets"); assert.equal(it.region, "intl"); assert.equal(it.source, "Morning Brew");
  assert.match(seenPrompt, /"newsletter":true/);
  assert.equal((await db.prepare("SELECT snippet FROM news_mail").first()).snippet, null, "text start cleared once picked");
  // switch off: mail is not used
  const db2 = makeD1(); await db2.prepare("INSERT INTO news_prefs (user_email,key,val,updated_at) VALUES (?,?,?,?)").bind(ME, "cfg:mail", 1, "x").run(); await ingest(db2, MAILS);
  await db2.prepare("UPDATE news_prefs SET val=0 WHERE key='cfg:mail'").run();
  assert.equal((await buildNews({ DB: db2 }, db2, ME, { now: NOW, fetchImpl: fetchOf() })).mail, undefined);
  // old mail is dropped by the next ingest
  await db.prepare("UPDATE news_mail SET stored_at='2020-01-01T00:00:00Z'").run();
  await ingest(db, { messages: [] });
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM news_mail").first()).n, 0);
});

test("API: newsletter switch is a boolean setting and reports the script status", async () => {
  const db = makeD1();
  let x = await api(db, "GET", "/api/news"); assert.equal(x.body.settings.mail, false); assert.equal(x.body.settings.mail_ready, false);
  x = await api(db, "PUT", "/api/news/settings", { mail: true }, { GOOGLE_SYNC_TOKEN: "T".repeat(40) }); assert.equal(x.body.settings.mail, true); assert.equal(x.body.settings.mail_ready, true);
  assert.equal((await api(db, "PUT", "/api/news/settings", { mail: "yes" })).status, 400);
  assert.equal(x.body.regions.length, 2);
});

test("API only shows the signed-in user's news", async () => {
  const db = makeD1();
  await db.prepare("INSERT INTO news_items (id,user_email,day,topic,title,title_key,url,picked_at) VALUES ('n1','other@example.com','2026-11-27','tech','Secret','secret','https://x.test','x')").run();
  assert.equal((await api(db, "GET", "/api/news")).body.items.length, 0);
  assert.equal((await api(db, "PATCH", "/api/news/n1", { feedback: 1 })).status, 404);
});

// Opportunity tracker: parsing, filter, deadline reading, dedupe, daily digest, reminders and the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { parseFeed, scoreItem, extractDeadline, cleanUrl, titleKey, scanOpportunities, runOpportunities, feedsOf, DEFAULT_FEEDS, digestText, reminderRows } from "../src/opps.js";

const ME = "me@example.com";
const NOW = Date.parse("2026-11-27T02:00:00Z"); // 09:00 Bangkok
const TODAY = "2026-11-27";
const TOKEN = "123456:" + "A".repeat(35);

const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map((i) => `<item><title><![CDATA[${i.t}]]></title><link>${i.l}</link><pubDate>${i.d || "Thu, 26 Nov 2026 10:00:00 GMT"}</pubDate><description>${i.s || ""}</description>${i.src ? `<source url="https://x.test">${i.src}</source>` : ""}</item>`).join("")}</channel></rss>`;
const GOOD = { t: "ทุนเต็มจำนวน ปริญญาตรี สาขาบัญชี ปิดรับสมัคร 15 ธ.ค. 2569 - Thai News", l: "https://news.test/a?utm_source=x", src: "Thai News" };
const OTHER = { t: "Fully funded scholarship for bachelor accounting students - BBC", l: "https://news.test/b", src: "BBC" };
const LOAN = { t: "ทุนกู้ยืม กยศ. ปริญญาตรี", l: "https://news.test/c" };
const MASTER = { t: "Scholarship for master and PhD students fully funded", l: "https://news.test/d" };
const DEAL = { t: "โปรโมชั่น นักศึกษา ลด 50% ฟรีค่าส่ง", l: "https://news.test/e" };

function fetchOf(map, calls = []) {
  return async (url, init) => {
    calls.push(String(url));
    if (String(url).includes("api.telegram.org")) { calls.tg = (calls.tg || []); calls.tg.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true, result: {} })); }
    const body = typeof map === "function" ? map(String(url)) : map;
    if (body === null) return new Response("nope", { status: 503 });
    return new Response(body, { status: 200 });
  };
}

test("parseFeed reads RSS items, strips the outlet suffix and decodes entities", () => {
  const items = parseFeed(rss([{ t: "A &amp; B scholarship - Outlet", l: "https://n.test/1", src: "Outlet", s: "&lt;p&gt;Deadline: 5 Dec&lt;/p&gt;" }, { t: "no link", l: "javascript:x" }]));
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "A & B scholarship");
  assert.equal(items[0].summary, "Deadline: 5 Dec");
  assert.equal(items[0].published, "2026-11-26T10:00:00.000Z");
});

test("scholarship filter: keeps accounting/full-grant bachelor items, drops loans and master-only", () => {
  assert.ok(scoreItem("scholarship", { title: GOOD.t }).keep);
  assert.ok(scoreItem("scholarship", { title: OTHER.t }).keep);
  assert.ok(!scoreItem("scholarship", { title: LOAN.t }).keep, "loan");
  assert.ok(!scoreItem("scholarship", { title: MASTER.t }).keep, "master/PhD only");
  assert.ok(scoreItem("scholarship", { title: "Scholarship for bachelor or master, fully funded" }).keep, "mentions bachelor too");
  assert.ok(!scoreItem("scholarship", { title: "Weather today" }).keep);
  assert.ok(!scoreItem("scholarship", { title: "Scholarship announced" }).keep, "no signals = below threshold");
  assert.ok(scoreItem("deal", { title: DEAL.t }).keep);
  assert.ok(!scoreItem("deal", { title: "Phone review" }).keep);
});

test("extractDeadline reads Thai (Buddhist year), English and missing-year dates", () => {
  assert.equal(extractDeadline("ปิดรับสมัคร 15 ธ.ค. 2569", TODAY), "2026-12-15");
  assert.equal(extractDeadline("สมัครได้ถึง 3 มกราคม 2570", TODAY), "2027-01-03");
  assert.equal(extractDeadline("Application deadline: December 15, 2026", TODAY), "2026-12-15");
  assert.equal(extractDeadline("apply by 5th Jan", TODAY), "2027-01-05", "missing year = next time round? Jan is past in 2026 → 2027 only when >60 days old");
  assert.equal(extractDeadline("Deadline 20 Nov", TODAY), "2026-11-20", "recently passed stays this year so it can be dropped as closed");
  assert.equal(extractDeadline("Deadline 31 Feb 2026", TODAY), null, "impossible date");
  assert.equal(extractDeadline("nothing here", TODAY), null);
});

test("dedupe helpers: tracking params dropped, same title from two outlets collapses", () => {
  assert.equal(cleanUrl("https://a.test/x?utm_source=1&id=2#top"), "https://a.test/x?id=2");
  assert.equal(titleKey("Full Scholarship! – Bachelor"), titleKey("full scholarship bachelor"));
});

test("scan stores passing items once, drops closed ones, survives a failed feed", async () => {
  const db = makeD1(), env = { DB: db };
  const closed = { t: "Fully funded bachelor accounting scholarship deadline 1 Nov 2026", l: "https://news.test/closed" };
  const xml = rss([GOOD, OTHER, LOAN, MASTER, closed, { ...OTHER, l: "https://mirror.test/b" }]);
  let n = 0;
  const f = async (url) => (++n === 1 ? new Response("x", { status: 500 }) : new Response(xml));
  const r = await scanOpportunities(env, db, ME, { now: NOW, fetchImpl: f });
  assert.equal(r.failed, 1);
  assert.equal(r.added, 2, "GOOD + OTHER only (mirror has the same title, closed one is dropped)");
  const again = await scanOpportunities(env, db, ME, { now: NOW, fetchImpl: fetchOf(xml) });
  assert.equal(again.added, 0, "second scan adds nothing");
  const rows = (await db.prepare("SELECT title,deadline FROM opportunities").all()).results;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((x) => x.title.startsWith("ทุนเต็ม")).deadline, "2026-12-15");
});

test("old news is ignored", async () => {
  const db = makeD1();
  const old = { ...OTHER, d: "Mon, 01 Sep 2026 10:00:00 GMT" };
  const r = await scanOpportunities({ DB: db }, db, ME, { now: NOW, fetchImpl: fetchOf(rss([old])) });
  assert.equal(r.added, 0);
});

test("OPP_FEEDS adds only https feeds with a known kind", () => {
  const env = { OPP_FEEDS: JSON.stringify([{ kind: "scholarship", url: "https://ok.test/rss", label: "ok" }, { kind: "scholarship", url: "http://bad.test" }, { kind: "x", url: "https://bad2.test" }]) };
  assert.equal(feedsOf(env).length, DEFAULT_FEEDS.length + 1);
  assert.equal(feedsOf({ OPP_FEEDS: "not json" }).length, DEFAULT_FEEDS.length);
});

async function linked(db) { await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, "42", "x").run(); }

test("daily run: scans once, sends one digest, never repeats, waits until 07:00 Bangkok", async () => {
  const db = makeD1(), env = { DB: db, TELEGRAM_BOT_TOKEN: TOKEN };
  await linked(db);
  const calls = [];
  const f = fetchOf(rss([GOOD, OTHER]), calls);
  assert.deepEqual(await runOpportunities(env, ME, { now: Date.parse("2026-11-26T21:00:00Z"), fetchImpl: f }), { skipped: "too_early" }); // 04:00 BKK
  const r = await runOpportunities(env, ME, { now: NOW, fetchImpl: f });
  assert.equal(r.digest, 2);
  assert.equal(calls.tg.length, 1);
  assert.match(calls.tg[0].text, /New opportunities \(2\)/);
  assert.match(calls.tg[0].text, /2026-12-15 \(in 18 days\)/);
  const before = calls.length;
  const r2 = await runOpportunities(env, ME, { now: NOW + 15 * 60000, fetchImpl: f });
  assert.equal(calls.length, before, "no new fetch or message the same day");
  assert.equal(r2.digest, undefined);
  const next = await runOpportunities(env, ME, { now: NOW + 86400000, fetchImpl: f });
  assert.equal(next.scan.added, 0); assert.equal(next.digest, undefined, "already announced items are not sent again");
});

test("scan works without Telegram, and a day with every feed down is retried on the next tick", async () => {
  const db = makeD1(), env = { DB: db };
  const down = await runOpportunities(env, ME, { now: NOW, fetchImpl: fetchOf(null) });
  assert.equal(down.scan.fetched, 0);
  const up = await runOpportunities(env, ME, { now: NOW + 900000, fetchImpl: fetchOf(rss([GOOD])) });
  assert.equal(up.scan.added, 1);
  assert.equal((await db.prepare("SELECT notified_at FROM opportunities").first()).notified_at, null, "no Telegram = nothing marked announced");
});

test("a failed Telegram send leaves items to be announced on the next tick", async () => {
  const db = makeD1(), env = { DB: db, TELEGRAM_BOT_TOKEN: TOKEN };
  await linked(db);
  const bad = async (url) => (String(url).includes("telegram") ? new Response(JSON.stringify({ ok: false, description: "x" }), { status: 500 }) : new Response(rss([GOOD])));
  const r = await runOpportunities(env, ME, { now: NOW, fetchImpl: bad });
  assert.equal(r.digest, undefined);
  const calls = [];
  const r2 = await runOpportunities(env, ME, { now: NOW + 900000, fetchImpl: fetchOf(rss([GOOD]), calls) });
  assert.equal(r2.digest, 1);
});

test("deadline reminders: only interested items, once per stage", async () => {
  const db = makeD1(), env = { DB: db, TELEGRAM_BOT_TOKEN: TOKEN };
  await linked(db);
  await scanOpportunities(env, db, ME, { now: NOW, fetchImpl: fetchOf(rss([GOOD])) });
  const id = (await db.prepare("SELECT id FROM opportunities").first()).id;
  assert.deepEqual(await reminderRows(db, ME, "2026-12-08"), [], "status new → no reminder");
  await db.prepare("UPDATE opportunities SET status='interested'").run();
  assert.equal((await reminderRows(db, ME, "2026-12-08"))[0].key, `opp:${id}:2026-12-15:d7`);
  assert.equal((await reminderRows(db, ME, "2026-12-13"))[0].key, `opp:${id}:2026-12-15:d3`);
  assert.equal((await reminderRows(db, ME, "2026-12-15"))[0].key, `opp:${id}:2026-12-15:d0`);
  assert.deepEqual(await reminderRows(db, ME, "2026-12-01"), [], "more than 7 days away");
  const calls = [];
  const day = Date.parse("2026-12-08T02:00:00Z");
  const f = fetchOf(rss([]), calls);
  await runOpportunities(env, ME, { now: day, fetchImpl: f });
  await runOpportunities(env, ME, { now: day + 900000, fetchImpl: f });
  assert.equal(calls.tg.filter((m) => /deadlines/.test(m.text)).length, 1);
  assert.match(digestText([{ kind: "deal", title: "T", url: "https://x", deadline: null }], TODAY), /no deadline found/);
});

async function api(db, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" }, url, { fetch: fetchOf(rss([GOOD, DEAL])) });
  return { status: res.status, body: await res.json() };
}

test("API: scan, list, mark status, edit deadline, add by hand, validation", async () => {
  const db = makeD1();
  const s = await api(db, "POST", "/api/opps/scan", {});
  assert.equal(s.status, 200); assert.ok(s.body.scan.added >= 2);
  const items = (await api(db, "GET", "/api/opps")).body.items;
  const id = items.find((o) => o.kind === "scholarship").id;
  let r = await api(db, "PATCH", `/api/opps/${id}`, { status: "interested", deadline: "2026-12-20", note: "ask teacher" });
  assert.equal(r.body.items[0].id, id); assert.equal(r.body.items[0].status, "interested"); assert.equal(r.body.items[0].deadline, "2026-12-20");
  assert.equal((await api(db, "PATCH", `/api/opps/${id}`, { status: "bogus" })).status, 400);
  assert.equal((await api(db, "PATCH", `/api/opps/${id}`, { deadline: "31/12" })).status, 400);
  assert.equal((await api(db, "PATCH", `/api/opps/${id}`, {})).status, 400);
  assert.equal((await api(db, "PATCH", `/api/opps/nope`, { status: "skip" })).status, 404);
  r = await api(db, "POST", "/api/opps", { title: "My own scholarship", url: "https://uni.test/s", deadline: "2027-01-10", kind: "scholarship" });
  assert.equal(r.status, 201);
  assert.equal((await api(db, "POST", "/api/opps", { title: "My own scholarship" })).status, 409);
  assert.equal((await api(db, "POST", "/api/opps", { title: "x", url: "javascript:alert(1)" })).status, 400);
  assert.equal((await api(db, "POST", "/api/opps", { title: "" })).status, 400);
  const exp = await handleApi(new Request("http://localhost/api/export"), { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME }, new URL("http://localhost/api/export"), {});
  assert.ok((await exp.json()).opportunities.length >= 3, "included in Download all data");
});

test("API only shows the signed-in user's items", async () => {
  const db = makeD1();
  await db.prepare("INSERT INTO opportunities (id,user_email,title,title_key,found_at,updated_at) VALUES ('o1','other@example.com','Secret','secret','x','x')").run();
  assert.equal((await api(db, "GET", "/api/opps")).body.items.length, 0);
  assert.equal((await api(db, "PATCH", "/api/opps/o1", { status: "skip" })).status, 404);
});

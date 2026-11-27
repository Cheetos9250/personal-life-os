// System status: GET-only checks, states, the /api/status route, and the once-a-day Telegram alert.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { systemStatus } from "../src/status.js";
import { runNotifications } from "../src/telegram.js";

const ME = "me@example.com", TG = "123456789:" + "A".repeat(35), CHAT = "4242", STUDY = "t".repeat(40);
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, CHAT, "x").run();

/** One fake network. `down` lists hosts/paths that fail. Records every call. */
function net({ down = [] } = {}) {
  const calls = [];
  const f = async (url, init = {}) => {
    const u = new URL(String(url)), method = init.method || "GET";
    if (u.hostname === "api.telegram.org") { calls.push({ tg: u.pathname.split("/").pop(), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, result: {} })); }
    calls.push({ url: u.href, method, auth: init.headers?.authorization || null });
    if (down.some((d) => u.href.includes(d))) throw new TypeError("network down");
    if (u.pathname === "/health") return new Response('{"ok":true}');
    if (u.pathname === "/digest") return new Response('{"v":1,"kind":"digest","courses":[]}', { status: init.headers?.authorization ? 200 : 401 });
    return new Response("<html></html>");
  };
  f.calls = calls; f.sent = () => calls.filter((c) => c.tg === "sendMessage").map((c) => c.body.text);
  return f;
}
const byId = (st) => Object.fromEntries(st.items.map((x) => [x.id, x]));

test("nothing set up: Life OS and the Study site are checked, the rest are 'off'", async () => {
  const f = net(), st = await systemStatus(env(makeD1()), ME, { fetchImpl: f });
  const s = byId(st);
  assert.equal(s.life_os.state, "ok"); assert.equal(s.study_site.state, "ok");
  for (const k of ["study_mcp", "study_sync", "telegram", "google", "github_actions"]) assert.equal(s[k].state, "off", k);
  assert.equal(st.overall, "ok");
  assert.ok(f.calls.every((c) => c.method === "GET"));
});

test("all set up and healthy: GET only, /health without the token, /digest with it", async () => {
  const db = makeD1(); await link(db); const now = at("2030-01-02", 10);
  await db.prepare("INSERT INTO google_feed (user_email,json,pushed_at) VALUES (?,?,?)").bind(ME, "{}", new Date(now - 10 * 60000).toISOString()).run();
  await db.prepare("INSERT INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(ME, "digest:morning:2030-01-02", new Date(now - 3 * 3600000).toISOString()).run();
  const f = net(), st = await systemStatus(env(db, { STUDY_OS_TOKEN: STUDY, STUDY_OS_URL: "https://study.example", TELEGRAM_BOT_TOKEN: TG }), ME, { now, fetchImpl: f });
  const s = byId(st);
  for (const k of Object.keys(s).filter((k) => k !== "github_actions")) assert.equal(s[k].state, "ok", `${k}: ${s[k].detail}`);
  assert.match(s.google.detail, /10 min ago/); assert.match(s.telegram.detail, /3 h ago/);
  assert.ok(f.calls.every((c) => c.method === "GET"));
  assert.equal(f.calls.find((c) => c.url.endsWith("/health")).auth, null);
  assert.equal(f.calls.find((c) => c.url.endsWith("/digest")).auth, `Bearer ${STUDY}`);
  assert.ok(!JSON.stringify(st).includes(STUDY)); assert.ok(!JSON.stringify(st).includes(TG));
});

test("Study reader down → reader and sync are down; Google 2 h late = warn, 7 h = down; Telegram silent 30 h = warn", async () => {
  const db = makeD1(); await link(db); const now = at("2030-01-02", 10);
  await db.prepare("INSERT INTO google_feed (user_email,json,pushed_at) VALUES (?,?,?)").bind(ME, "{}", new Date(now - 2 * 3600000).toISOString()).run();
  await db.prepare("INSERT INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(ME, "digest:evening:2029-12-31", new Date(now - 30 * 3600000).toISOString()).run();
  const e = env(db, { STUDY_OS_TOKEN: STUDY, STUDY_OS_URL: "https://study.example", TELEGRAM_BOT_TOKEN: TG });
  let s = byId(await systemStatus(e, ME, { now, fetchImpl: net({ down: ["study.example"] }) }));
  assert.equal(s.study_mcp.state, "down"); assert.equal(s.study_sync.state, "down");
  assert.equal(s.google.state, "warn"); assert.equal(s.telegram.state, "warn");
  s = byId(await systemStatus(e, ME, { now: now + 5 * 3600000, fetchImpl: net() }));
  assert.equal(s.google.state, "down");
});

test("GET /api/status returns the checks", async () => {
  const db = makeD1(), url = new URL("http://localhost/api/status");
  const res = await handleApi(new Request(url), env(db), url, { fetch: net() });
  assert.equal(res.status, 200);
  const body = JSON.parse(await res.text());
  assert.equal(body.items.length, 7); assert.ok(["ok", "warn", "down"].includes(body.overall));
});

test("hourly check at :45 sends one alert per broken part per day; no alert when all is well", async () => {
  const db = makeD1(); await link(db);
  const e = env(db, { TELEGRAM_BOT_TOKEN: TG, STUDY_OS_TOKEN: STUDY, STUDY_OS_URL: "https://study.example" });
  const bad = net({ down: ["study.example"] });
  await runNotifications(e, ME, { now: at("2030-01-02", 13, 45), fetchImpl: bad });
  await runNotifications(e, ME, { now: at("2030-01-02", 14, 45), fetchImpl: bad });
  const alerts = bad.sent().filter((t) => t.startsWith("🩺 System check"));
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /Study OS reader/); assert.match(alerts[0], /Study OS cloud sync/);
  assert.ok(!alerts[0].includes(STUDY));
  // Not on the :00/:15/:30 ticks, and not at night.
  const quiet = net({ down: ["study.example"] });
  await runNotifications(e, ME, { now: at("2030-01-03", 13, 0), fetchImpl: quiet });
  await runNotifications(e, ME, { now: at("2030-01-03", 23, 45), fetchImpl: quiet });
  assert.equal(quiet.sent().filter((t) => t.startsWith("🩺")).length, 0);
  // Next day it may alert again; a healthy system sends nothing.
  await runNotifications(e, ME, { now: at("2030-01-03", 9, 45), fetchImpl: quiet });
  assert.equal(quiet.sent().filter((t) => t.startsWith("🩺")).length, 1);
  const ok = net();
  await runNotifications(env(makeD1(), { TELEGRAM_BOT_TOKEN: TG }), ME, { now: at("2030-01-04", 9, 45), fetchImpl: ok });
  const db2 = makeD1(); await link(db2);
  await runNotifications(env(db2, { TELEGRAM_BOT_TOKEN: TG }), ME, { now: at("2030-01-04", 9, 45), fetchImpl: ok });
  assert.equal(ok.sent().filter((t) => t.startsWith("🩺")).length, 0);
});

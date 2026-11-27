// Read-only Study OS feed: token check, /plan and /export fallback, cache, Today + Plan, never writes upstream.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { cleanFeed, syncStudyOs } from "../src/studyos.js";

const ME = "me@example.com", TOKEN = "s".repeat(40);
const today = bkkDay();
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", STUDY_OS_TOKEN: TOKEN, ...extra });
const FEED = { tasks: [
  { id: "t1", title: "Group video", date: addDays(today, 1), pri: "high", done: false, link: "https://classroom.google.com/c/1" },
  { id: "t2", title: "Finished one", date: today, done: true },
  { id: "t3", title: "Far away", date: addDays(today, 20) },
  { id: "t4", title: "Bad link", link: "javascript:alert(1)" }],
  exams: [{ title: "Accounting final", date: addDays(today, 1), course: "acc" }, { title: "Far exam", date: addDays(today, 40) }], classes: [] };
function fakeFetch(calls, { planStatus = 200 } = {}) {
  return async (url, init) => {
    calls.push({ url, method: init?.method || "GET", auth: init?.headers?.authorization });
    if (url.endsWith("/plan")) return planStatus === 200 ? new Response(JSON.stringify(FEED)) : new Response("{}", { status: planStatus });
    if (url.endsWith("/export")) return new Response(JSON.stringify({ sheets: { Tasks: [["Task", "Due", "Priority", "Done", "Repeats", "Link"], ["Read Ch7", today, "high", "", "", ""], ["Old", "", "", "yes", "", ""]],
      Exams: [["Exam", "Date", "Days left", "Chapters"], ["Eco final", addDays(today, 2), 2, ""], ["Past", "2000-01-01", -5, ""]] } }));
    return new Response("{}", { status: 404 });
  };
}
async function call(e, method, path, body, deps = {}) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, deps);
  return { status: res.status, body: JSON.parse(await res.text()) };
}

test("cleanFeed keeps only safe fields", () => {
  const f = cleanFeed(FEED);
  assert.equal(f.tasks.length, 4); assert.equal(f.tasks[3].link, null); assert.equal(f.tasks[0].pri, "high"); assert.equal(f.tasks[2].pri, "medium");
  assert.deepEqual(cleanFeed(null), { tasks: [], exams: [], classes: [] });
});

test("not configured: no network calls, Plan says how to connect", async () => {
  const calls = [], e = env(makeD1(), { STUDY_OS_TOKEN: undefined });
  const p = await call(e, "GET", "/api/plan", null, { fetch: fakeFetch(calls), ctx: { waitUntil() {} } });
  assert.equal(p.body.study.configured, false);
  assert.equal((await call(e, "POST", "/api/plan/study/refresh", {}, { fetch: fakeFetch(calls) })).status, 503);
  assert.equal(calls.length, 0);
});

test("refresh reads /plan with the Bearer token (GET only); Today shows near study tasks and exams; Plan shows all open", async () => {
  const calls = [], e = env(makeD1()), f = fakeFetch(calls);
  const r = await call(e, "POST", "/api/plan/study/refresh", {}, { fetch: f });
  assert.equal(r.status, 200); assert.equal(r.body.refresh.ok, true);
  assert.ok(calls.every((c) => c.method === "GET" && c.auth === `Bearer ${TOKEN}`));
  assert.deepEqual(r.body.study.tasks.map((t) => t.title), ["Group video", "Far away", "Bad link"]);
  assert.deepEqual(r.body.study.exams.map((x) => x.title), ["Accounting final", "Far exam"]);
  const waits = [];
  const t = await call(e, "GET", "/api/today", null, { fetch: f, ctx: { waitUntil: (p) => waits.push(p) } });
  const st = t.body.tasks.filter((x) => x.source === "study");
  assert.deepEqual(st.map((x) => x.title).sort(), ["Bad link", "Group video"], "due within 2 days or no date");
  assert.ok(st.every((x) => x.read_only && x.url.startsWith("https://")));
  assert.equal(t.body.next_action.title, "Group video", "high priority, due tomorrow");
  assert.deepEqual(t.body.study_exams.map((x) => x.title), ["Accounting final"]);
  assert.equal(waits.length, 0, "fresh cache: no background refresh");
});

test("older Study OS Worker without /plan: falls back to /export; a failure keeps the last copy", async () => {
  const db = makeD1(), calls = [];
  const r = await syncStudyOs(env(db), ME, fakeFetch(calls, { planStatus: 404 }));
  assert.deepEqual(r, { ok: true, tasks: 2, exams: 1 });
  const bad = await syncStudyOs(env(db), ME, async () => new Response("x", { status: 401 }));
  assert.deepEqual(bad, { ok: false, error: "study_http_401" });
  const p = await call(env(db), "GET", "/api/plan", null, {});
  assert.deepEqual(p.body.study.tasks.map((t) => t.title), ["Read Ch7"]);
  assert.equal(p.body.study.last_error, "study_http_401");
});

test("stale cache starts one background refresh from Today", async () => {
  const calls = [], waits = [], e = env(makeD1());
  await call(e, "GET", "/api/today", null, { fetch: fakeFetch(calls), ctx: { waitUntil: (p) => waits.push(p) } });
  assert.equal(waits.length, 1); await Promise.all(waits);
  assert.ok(calls.some((c) => c.url.endsWith("/plan")));
});

test("uses the STUDY_OS service binding when present (workers.dev → workers.dev fetch is blocked by Cloudflare)", async () => {
  const db = makeD1(); const seen = [];
  const binding = { fetch: async (req) => { seen.push({ url: req.url, auth: req.headers.get("authorization") }); return req.url.endsWith("/plan") ? new Response(JSON.stringify(FEED)) : new Response("{}", { status: 404 }); } };
  const neverFetch = async () => { throw new Error("plain fetch must not be used"); };
  const r = await syncStudyOs(env(db, { STUDY_OS: binding }), ME, neverFetch);
  assert.equal(r.ok, true); assert.equal(seen.length, 2, "/plan, then /digest (also through the binding)");
  assert.match(seen[0].url, /\/plan$/); assert.match(seen[1].url, /\/digest$/);
  assert.ok(seen.every((x) => x.auth === `Bearer ${TOKEN}`));
});

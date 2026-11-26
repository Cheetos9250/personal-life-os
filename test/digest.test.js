// AI digest: rules fallback without AI, AI text when a provider answers, bad kind, never writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { fallbackDigest, digestFacts, buildDigest } from "../src/digest.js";
import { bkkDay } from "../src/life.js";

const ME = "me@example.com";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
async function get(e, path) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url), e, url, {});
  return { status: res.status, body: JSON.parse(await res.text()) };
}

test("no AI configured: plain digest, 200", async () => {
  const r = await get(env(makeD1()), "/api/digest?kind=evening");
  assert.equal(r.status, 200);
  assert.equal(r.body.source, "rules");
  assert.equal(r.body.kind, "evening");
  assert.match(r.body.text, /^- /);
});

test("bad kind is rejected", async () => {
  assert.equal((await get(env(makeD1()), "/api/digest?kind=nope")).status, 400);
});

test("AI text is used when the provider answers, fallback when it fails", async () => {
  const db = makeD1();
  const ok = async () => new Response(JSON.stringify({ choices: [{ message: { content: "- Do the exam prep first." } }] }));
  const e = env(db, { AI_PROVIDER: "openai", OPENAI_API_KEY: "k" });
  const a = await buildDigest(e, db, ME, "morning", { today: bkkDay(), fetchImpl: ok });
  assert.equal(a.source, "ai"); assert.match(a.text, /exam prep/);
  const bad = async () => new Response("{}", { status: 500 });
  const b = await buildDigest(e, db, ME, "morning", { today: bkkDay(), fetchImpl: bad });
  assert.equal(b.source, "rules");
});

test("fallback text mentions overdue bills and exams, week shows spending", () => {
  const f = { kind: "morning", bills_due: [{ name: "Internet", amount_thb: 599, state: "overdue", days_left: -2 }], study: { exams: [{ title: "Final", date: "2030-01-01" }], tasks_due: [] }, doing_now: [], inbox_to_sort: 2 };
  const t = fallbackDigest(f);
  assert.match(t, /Internet.*overdue/); assert.match(t, /Exam: Final/); assert.match(t, /2 notes/);
  assert.match(fallbackDigest({ kind: "week", spent_thb: 100, spent_prev_week_thb: 80, income_thb: 0, tasks_done: 1, tasks_doing: 0, tasks_backlog: 2 }), /Spent ฿100/);
});

test("digestFacts keeps only summary numbers", () => {
  const f = digestFacts({ today: { date: "2030-01-01", doing: [] }, week: { from: "a", to: "b" } }, { exams: [], tasks_due: [] }, "week");
  assert.equal(f.kind, "week");
  assert.ok(!("email" in f));
});

test("digest is cached for 30 minutes (one AI call), Refresh (?fresh=1) rewrites it, fallback text is never cached", async () => {
  const db = makeD1(); let calls = 0;
  const ai = async () => { calls++; return new Response(JSON.stringify({ choices: [{ message: { content: `- Plan number ${calls}` } }] })); };
  const e = env(db, { AI_PROVIDER: "openai", OPENAI_API_KEY: "k" });
  const get2 = async (path) => { const url = new URL(`http://localhost${path}`); const res = await handleApi(new Request(url), e, url, { fetch: ai }); return res.json(); };
  const a = await get2("/api/digest?kind=morning"), b = await get2("/api/digest?kind=morning");
  assert.equal(calls, 1); assert.equal(a.text, "- Plan number 1"); assert.equal(b.text, "- Plan number 1"); assert.equal(b.cached, true);
  const c = await get2("/api/digest?kind=morning&fresh=1");
  assert.equal(calls, 2); assert.equal(c.text, "- Plan number 2");
  assert.equal((await get2("/api/digest?kind=morning")).text, "- Plan number 2");
  await get2("/api/digest?kind=evening"); assert.equal(calls, 3); // other kind is its own entry
  await db.prepare("UPDATE digest_cache SET created_at=?").bind(new Date(Date.now() - 31 * 60000).toISOString()).run();
  await get2("/api/digest?kind=morning"); assert.equal(calls, 4); // older than 30 minutes → regenerated
  const bad = async () => new Response("{}", { status: 500 });
  const db2 = makeD1(); const e2 = env(db2, { AI_PROVIDER: "openai", OPENAI_API_KEY: "k" });
  const url = new URL("http://localhost/api/digest?kind=morning");
  const r = await (await handleApi(new Request(url), e2, url, { fetch: bad })).json();
  assert.equal(r.source, "rules"); assert.equal(await db2.prepare("SELECT 1 FROM digest_cache").first(), null);
});

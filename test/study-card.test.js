// ecosystem/v1: Life OS reads Study OS /plan and /digest (shared fixture from study-os docs/ecosystem/v1.fixture.json)
// and shows a read-only Study card on Today.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { cleanFeed, cleanStudyDigest, studyCard, studyFeed, syncStudyOs } from "../src/studyos.js";

const FIX = JSON.parse(readFileSync(new URL("./fixtures/ecosystem-v1.json", import.meta.url), "utf8"));
const ME = "me@example.com", TOKEN = "s".repeat(40), today = bkkDay();
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", STUDY_OS_TOKEN: TOKEN });
const plan = { ...FIX.plan, exams: [{ title: "Eco final", date: addDays(today, 2), course: "eco" }, { title: "Math final", date: addDays(today, 5), course: "math" }, { title: "Acc final", date: addDays(today, 7), course: "acc" }] };
const fetcher = (calls, { digest = 200, planStatus = 200 } = {}) => async (url, init) => {
  calls.push({ url, method: init?.method || "GET" });
  if (url.endsWith("/plan")) return planStatus === 200 ? new Response(JSON.stringify(plan)) : new Response("{}", { status: planStatus });
  if (url.endsWith("/digest")) return digest === 200 ? new Response(JSON.stringify(FIX.digest)) : new Response("{}", { status: digest });
  if (url.endsWith("/export")) return new Response(JSON.stringify({ sheets: { Tasks: [["Task", "Due", "Priority", "Done", "Repeats", "Link"], ["Big one", today, "High", "", "", ""], ["Small one", today, "Low", "", "", ""]], Exams: [] } }));
  return new Response("{}", { status: 404 });
};
async function today_(e, deps) {
  const url = new URL("http://localhost/api/today");
  const res = await handleApi(new Request(url, { method: "GET" }), e, url, deps);
  return JSON.parse(await res.text());
}

test("the shared ecosystem/v1 fixture parses with nothing lost that Life OS uses", () => {
  const f = cleanFeed(FIX.plan);
  assert.deepEqual(f.tasks.map((t) => [t.id, t.pri, t.date, t.link]), FIX.plan.tasks.map((t) => [t.id, t.pri, t.date, t.link]));
  assert.deepEqual(f.exams, FIX.plan.exams);
  assert.deepEqual(f.classes, FIX.plan.classes);
  const d = cleanStudyDigest(FIX.digest);
  assert.deepEqual(d.courses.map((c) => [c.name, c.cards_due, c.quiz_due, c.pct]), FIX.digest.courses.map((c) => [c.name, c.cards_due, c.quiz_due, c.pct]));
  assert.equal(d.courses[0].weak[0].label, "Sample chapter");
});

test("old /export fallback keeps Study OS priorities (High/Medium/Low), not all medium", async () => {
  const db = makeD1();
  await syncStudyOs(env(db), ME, fetcher([], { planStatus: 404 }));
  const s = await studyFeed(env(db), ME);
  assert.deepEqual(s.tasks.map((t) => [t.title, t.pri]), [["Big one", "high"], ["Small one", "low"]]);
});

test("sync caches /digest with the plan; Today gets a Study card (next exam, due counts, accuracy, weakest); GET only", async () => {
  const db = makeD1(), calls = [];
  const r = await syncStudyOs(env(db), ME, fetcher(calls));
  assert.equal(r.ok, true);
  assert.ok(calls.every((c) => c.method === "GET"));
  assert.ok(calls.some((c) => c.url.endsWith("/digest")));
  const t = await today_(env(db), { fetch: fetcher([]), ctx: { waitUntil() {} } });
  const c = t.study_card;
  assert.deepEqual(c.next_exam, { title: "Eco final", date: addDays(today, 2), days: 2 });
  assert.equal(c.cards_due, 12); assert.equal(c.quiz_due, 5);
  assert.deepEqual(c.courses, [{ name: "Accounting", pct: 75 }], "courses with no answers are left out");
  assert.deepEqual(c.weakest, { course: "Accounting", label: "Sample chapter", pct: 50 });
  assert.match(c.site, /^https:\/\//);
});

test("an older Study OS without /digest still syncs; the card shows the exam only; nothing at all = no card", async () => {
  const db = makeD1();
  assert.equal((await syncStudyOs(env(db), ME, fetcher([], { digest: 404 }))).ok, true);
  const c = (await today_(env(db), { fetch: fetcher([]), ctx: { waitUntil() {} } })).study_card;
  assert.equal(c.next_exam.title, "Eco final"); assert.equal(c.cards_due, 0); assert.deepEqual(c.courses, []); assert.equal(c.weakest, null);
  assert.equal(studyCard({ exams: [], digest: null }, today), null);
  assert.equal(studyCard({ exams: [{ title: "Past", date: addDays(today, -1) }], digest: null }, today), null, "past exams do not count");
  const off = await today_({ ...env(makeD1()), STUDY_OS_TOKEN: undefined }, { fetch: fetcher([]), ctx: { waitUntil() {} } });
  assert.equal(off.study_card, null);
});

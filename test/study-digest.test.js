// Study OS block in the Telegram morning message: exact counts from GET /digest, GET only, sent without it when Study OS fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { runNotifications } from "../src/telegram.js";
import { cleanStudyDigest, studyProgressText, fetchStudyDigest } from "../src/studyos.js";

const ME = "me@example.com", TG = "123456789:" + "A".repeat(35), CHAT = "4242", STUDY = "s".repeat(40);
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", TELEGRAM_BOT_TOKEN: TG, STUDY_OS_TOKEN: STUDY, ...extra });
const at = (day, h, m = 0) => Date.parse(`${day}T00:00:00+07:00`) + (h * 60 + m) * 60000;
const link = (db) => db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, CHAT, "x").run();
const DIGEST = { courses: [
  { name: "Accounting", cards_due: 12, quiz_due: 5, answered: 80, pct: 61, recent: { days: 7, answered: 30, correct: 18 }, weak: [{ label: "Ch7 Sales", pct: 40, answered: 10 }, { label: "Ch6", pct: 60, answered: 8 }] },
  { name: "Economics", cards_due: 3, quiz_due: 0, answered: 20, pct: 80, recent: { days: 7, answered: 10, correct: 9 }, weak: [{ label: "Money", pct: 55, answered: 4 }] },
  { name: "Math", cards_due: 0, quiz_due: 0, answered: 0, pct: null, recent: { days: 7, answered: 0, correct: 0 }, weak: [] }] };
function fake({ digestStatus = 200, throwDigest = false } = {}) {
  const calls = [];
  const f = async (url, init) => {
    url = String(url);
    if (url.includes("api.telegram.org")) { calls.push({ kind: "tg", method: url.split("/").pop(), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ ok: true, result: {} })); }
    calls.push({ kind: "study", url, method: init?.method || "GET", auth: init?.headers?.authorization });
    if (url.endsWith("/digest")) { if (throwDigest) throw new Error("down"); return new Response(JSON.stringify(DIGEST), { status: digestStatus }); }
    return new Response("{}", { status: 404 });
  };
  f.calls = calls; return f;
}
const sends = (f) => f.calls.filter((c) => c.kind === "tg" && c.method === "sendMessage");

test("studyProgressText: totals, 3 weakest across courses, 7-day accuracy; empty when nothing to say", () => {
  const t = studyProgressText(cleanStudyDigest(DIGEST));
  assert.equal(t, "📚 Study OS\n- 15 cards and 5 review questions due\n- Weakest: Accounting Ch7 Sales 40%, Economics Money 55%, Accounting Ch6 60%\n- Last 7 days: 40 answered, 68% right");
  assert.equal(studyProgressText({ courses: [] }), ""); assert.equal(studyProgressText(null), "");
  assert.equal(studyProgressText(cleanStudyDigest({ courses: [{ name: "Math", weak: [] }] })), "");
  assert.match(studyProgressText(cleanStudyDigest({ courses: [{ name: "A", cards_due: 1, quiz_due: 1 }] })), /1 card and 1 review question due/);
});

test("cleanStudyDigest keeps only counts and short names, whatever the upstream sends", () => {
  const d = cleanStudyDigest({ courses: [{ name: "X".repeat(99), cards_due: -4, quiz_due: "7", secret: "no", recent: { answered: 9e9 }, weak: [{ label: "L", pct: 150 }, { label: "bad", pct: null }, { label: "", pct: 3 }] }, null, { nope: 1 }] });
  assert.equal(d.courses.length, 1); assert.equal(d.courses[0].name.length, 40); assert.equal(d.courses[0].cards_due, 0); assert.equal(d.courses[0].quiz_due, 7);
  assert.equal(d.courses[0].recent.answered, 1e6); assert.deepEqual(d.courses[0].weak, [{ label: "L", pct: 100 }]); assert.equal("secret" in d.courses[0], false);
  assert.deepEqual(cleanStudyDigest(null), { courses: [] });
});

test("morning message ends with the Study OS block; the fetch is a GET with the Bearer token", async () => {
  const db = makeD1(); await link(db); const f = fake();
  await runNotifications(env(db), ME, { now: at("2030-01-02", 7, 0), fetchImpl: f });
  const m = sends(f); assert.equal(m.length, 1);
  assert.match(m[0].body.text, /^🌅 Morning plan\n- /);
  assert.match(m[0].body.text, /\n\n📚 Study OS\n- 15 cards and 5 review questions due\n- Weakest: .*\n- Last 7 days: 40 answered, 68% right$/);
  const s = f.calls.filter((c) => c.kind === "study" && c.url.endsWith("/digest"));
  assert.equal(s.length, 1); assert.equal(s[0].method, "GET"); assert.equal(s[0].auth, `Bearer ${STUDY}`);
  assert.ok(f.calls.filter((c) => c.kind === "study").every((c) => c.method === "GET"));
  assert.ok(!m[0].body.text.includes(STUDY));
});

test("old Study OS Worker (404), network error or no token: morning message still goes out without the block", async () => {
  for (const [f, e] of [[fake({ digestStatus: 404 }), {}], [fake({ throwDigest: true }), {}], [fake(), { STUDY_OS_TOKEN: undefined }]]) {
    const db = makeD1(); await link(db);
    await runNotifications(env(db, e), ME, { now: at("2030-01-02", 8, 0), fetchImpl: f });
    const m = sends(f); assert.equal(m.length, 1); assert.doesNotMatch(m[0].body.text, /Study OS/);
  }
  assert.equal(await fetchStudyDigest({}, async () => { throw new Error("must not be called"); }), null);
});

test("evening digest has no Study OS block and makes no /digest call", async () => {
  const db = makeD1(); await link(db); const f = fake();
  await runNotifications(env(db), ME, { now: at("2030-01-02", 21, 0), fetchImpl: f });
  assert.doesNotMatch(sends(f)[0].body.text, /📚 Study OS/);
  assert.equal(f.calls.filter((c) => c.kind === "study" && c.url.endsWith("/digest")).length, 0);
});

test("a retried morning send does not duplicate: block appears once", async () => {
  const db = makeD1(); await link(db); const f = fake(), e = env(db);
  await runNotifications(e, ME, { now: at("2030-01-02", 7, 0), fetchImpl: f });
  await runNotifications(e, ME, { now: at("2030-01-02", 7, 15), fetchImpl: f });
  assert.equal(sends(f).filter((c) => c.body.text.startsWith("🌅")).length, 1);
});

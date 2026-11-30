// Finished subjects (owner, 30 Nov 2026): after a course's last exam it leaves review counts and "Weakest".
import { test } from "node:test";
import assert from "node:assert/strict";
import { activeDigest, studyProgressText, studyCard } from "../src/studyos.js";

const c = (name, quiz, weak) => ({ name, cards_due: 0, quiz_due: quiz, answered: 10, pct: 80, recent: { answered: 0, correct: 0 }, weak: weak ? [{ label: weak, pct: 25 }] : [] });
const dg = { courses: [c("Accounting", 118, "Ch5"), c("Economics", 68, "Macro · Monetary Policy"), c("Math for Life", 0, null), c("English", 3, null)] };
// Study OS sends only upcoming exams.
const exams = [{ title: "Math final", date: "2026-12-01", course: "math" }];

test("while an exam is ahead only its course counts", () => {
  assert.deepEqual(activeDigest(dg, exams, "2026-11-30").courses.map((x) => x.name), ["Math for Life"]);
  const t = studyProgressText(activeDigest(dg, exams, "2026-11-30"));
  assert.ok(!/Economics|Accounting|118|186/.test(t), t);
});

test("no exam data → nothing filtered; the Today card uses the same rule", () => {
  assert.equal(activeDigest(dg, [], "2026-11-30").courses.length, 4);
  const card = studyCard({ exams, digest: dg }, "2026-11-30");
  assert.equal(card.quiz_due, 0); assert.equal(card.weakest, null); assert.equal(card.next_exam.title, "Math final");
});

test("finished flag from Study OS drops a course even with no exam ahead (next term)", async () => {
  const { cleanStudyDigest } = await import("../src/studyos.js");
  const d = cleanStudyDigest({ courses: [{ ...c("Accounting", 118, "Ch5"), finished: true }, c("English", 3, null)] });
  assert.equal(d.courses[0].finished, true);
  assert.deepEqual(activeDigest(d, [], "2027-01-10").courses.map((x) => x.name), ["English"]);
});

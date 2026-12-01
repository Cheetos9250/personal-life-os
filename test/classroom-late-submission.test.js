import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanClassroom } from "../src/classroom.js";
test("Late submission posts are skipped", () => {
  const t = cleanClassroom({ tasks: [{ id: "a", title: "Late submission - Fake Ch 5" }, { id: "b", title: "Fake essay" }, { id: "c", title: "late Submission: fake" }] });
  assert.deepEqual(t.map((x) => x.source_id), ["b"]);
});

// Closing the app with unsent captures asks first (the queue is tab-only by design, never written to storage).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEphemeralQueue } from "../public/offline-queue.js";

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("app.js warns on beforeunload only while entries are pending", () => {
  const m = /window\.addEventListener\("beforeunload", \(e\) => \{([\s\S]*?)\n\}\);/.exec(src);
  assert.ok(m, "beforeunload handler present");
  const handler = new Function("pendingQueue", "e", m[1]);
  const q = createEphemeralQueue();
  const quiet = { prevented: false, preventDefault() { this.prevented = true; } };
  handler(q, quiet);
  assert.equal(quiet.prevented, false);
  q.add({ text: "lunch 65", idempotency_key: "k-12345678" });
  const busy = { prevented: false, preventDefault() { this.prevented = true; } };
  handler(q, busy);
  assert.equal(busy.prevented, true);
  assert.ok(busy.returnValue);
});

test("the queue still never touches browser storage", () => {
  assert.doesNotMatch(src.slice(src.indexOf("beforeunload") - 200, src.indexOf("beforeunload") + 300), /localStorage\.setItem|sessionStorage/);
});

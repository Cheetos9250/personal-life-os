import { test } from "node:test";
import assert from "node:assert/strict";
import { createEphemeralQueue, purgeLegacyPersistentQueue, MAX_PENDING } from "../public/offline-queue.js";

const job = (n) => ({ text: "ข้าว " + n, idempotency_key: "k-" + n, client_time: "2026-11-12T10:00:00.000Z" });

test("offline capture queue is in-memory only and never accesses browser storage", () => {
  const q = createEphemeralQueue();
  assert.equal(q.add(job(1)), true);
  assert.equal(q.size, 1);
  assert.deepEqual(q.list(), [job(1)]);
  const freshTab = createEphemeralQueue();
  assert.equal(freshTab.size, 0, "new tab/process cannot see queued private text");
});

test("idempotency key deduplicates reconnect retries", () => {
  const q = createEphemeralQueue();
  q.add(job(1));
  q.add({ ...job(1), text: "ข้าว 1 (แก้ข้อความ)" });
  assert.equal(q.size, 1);
  assert.equal(q.list()[0].text, "ข้าว 1 (แก้ข้อความ)");
  q.remove("k-1");
  assert.equal(q.size, 0);
});

test("never silently enqueue beyond configured memory bound", () => {
  const q = createEphemeralQueue();
  for (let i = 0; i < MAX_PENDING; i++) assert.equal(q.add(job(i)), true);
  assert.equal(q.add(job(MAX_PENDING)), false);
  assert.equal(q.size, MAX_PENDING);
});

test("logging out clears pending content and returns defensive copies", () => {
  const q = createEphemeralQueue();
  const j = job(1);
  q.add(j);
  j.text = "changed";
  const copy = q.list();
  copy[0].text = "changed again";
  assert.equal(q.list()[0].text, "ข้าว 1");
  q.clear();
  assert.deepEqual(q.list(), []);
});

test("legacy persistent queue is purged without exposing its raw contents", () => {
  let deleted = 0;
  const s = {
    getItem(k) { assert.equal(k, "plos-queue"); return '[{"text":"sensitive"}]'; },
    removeItem(k) { assert.equal(k, "plos-queue"); deleted++; },
  };
  assert.equal(purgeLegacyPersistentQueue(s), true);
  assert.equal(deleted, 1);
});

test("legacy storage unavailable never blocks app startup", () => {
  const s = { getItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(purgeLegacyPersistentQueue(s), false);
  assert.equal(purgeLegacyPersistentQueue(null), false);
});

test("malformed or empty jobs are not persisted in memory", () => {
  const q = createEphemeralQueue();
  assert.equal(q.add({ text: "", idempotency_key: "key" }), false);
  assert.equal(q.add({ text: "OK", idempotency_key: "" }), false);
  assert.equal(q.add(null), false);
  assert.equal(q.size, 0);
});

test("the browser application and service worker remain syntax-valid and avoid persistent queue writes", async () => {
  const { spawnSync } = await import("node:child_process");
  const { readFileSync } = await import("node:fs");
  for (const path of ["public/app.js", "public/offline-queue.js", "public/sw.js"]) {
    const checked = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
    assert.equal(checked.status, 0, path + ": " + checked.stderr);
  }
  const client = readFileSync("public/app.js", "utf8");
  assert.doesNotMatch(client, /localStorage\.setItem\s*\(/);
  assert.match(client, /clearCaptureSession\(\)/);
  assert.match(client, /"activity", "inboxText", "spendToday"/);
});

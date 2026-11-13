// Synthetic D1 tests: deleting a record and writing its audit are one atomic operation.
// No Cloudflare calls, production credentials, or real user data.
import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const OWNER = "atomic-delete@example.test";
let seq = 0;

function seedTask(db, { createdBy = "user", owner = OWNER } = {}) {
  const id = `tsk_atomic_${++seq}`;
  const at = new Date().toISOString();
  db.raw.prepare(`INSERT INTO tasks (id,user_email,title,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?)`).run(id, owner, "Synthetic accounting task", createdBy, at, at);
  return id;
}
const row = (db, id) => db.raw.prepare("SELECT deleted_at FROM tasks WHERE id=?").get(id);
const audits = (db) => db.raw.prepare(
  "SELECT action,user_email,entity_id FROM activity_log ORDER BY action"
).all();
async function call(db, method, path, body, email = OWNER) {
  const url = new URL(path, "http://localhost");
  const request = new Request(url, {
    method,
    headers: { "content-type": "application/json", "x-requested-with": "plos" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const response = await handleApi(request, {
    DB: db, AUTH_MODE: "dev", DEV_EMAIL: email, EXTRACT_MODE: "rules",
  }, url);
  return { status: response.status, body: await response.json() };
}

test("Delete audit failure rolls back the task's deleted_at", async () => {
  const db = makeD1({ failOn: /INSERT INTO activity_log/ });
  try {
    const id = seedTask(db);
    await assert.rejects(call(db, "DELETE", `/api/records/${id}`, { confirm: true }), /simulated outage/);
    assert.equal(row(db, id).deleted_at, null);
    assert.deepEqual(audits(db), []);
  } finally { db.raw.close(); }
});

test("Undo audit failure rolls back the task's deleted_at", async () => {
  const db = makeD1({ failOn: /INSERT INTO activity_log/ });
  try {
    const id = seedTask(db, { createdBy: "ai_auto" });
    await assert.rejects(call(db, "POST", "/api/undo", { record_id: id }), /simulated outage/);
    assert.equal(row(db, id).deleted_at, null);
    assert.deepEqual(audits(db), []);
  } finally { db.raw.close(); }
});

test("Concurrent delete requests may have only one winner and one audit", async () => {
  const db = makeD1();
  try {
    const id = seedTask(db);
    const results = await Promise.all(Array.from({ length: 7 }, () =>
      call(db, "DELETE", `/api/records/${id}`, { confirm: true })));
    assert.equal(results.filter(r => r.status === 200).length, 1);
    assert.ok(results.every(r => [200, 404, 409].includes(r.status)),
      JSON.stringify(results));
    assert.ok(row(db, id).deleted_at);
    const events = audits(db);
    assert.equal(events.length, 1);
    assert.deepEqual({ ...events[0] }, { action: "delete", user_email: OWNER, entity_id: id });
  } finally { db.raw.close(); }
});

test("Undo succeeds once and logs the intended record owner", async () => {
  const db = makeD1();
  try {
    const id = seedTask(db, { createdBy: "ai_confirmed" });
    const response = await call(db, "POST", "/api/undo", { record_id: id });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(row(db, id).deleted_at);
    const events = audits(db);
    assert.equal(events.length, 1);
    assert.deepEqual({ ...events[0] }, { action: "undo", user_email: OWNER, entity_id: id });
    const repeated = await call(db, "POST", "/api/undo", { record_id: id });
    assert.equal(repeated.status, 404);
    assert.equal(audits(db).length, 1);
  } finally { db.raw.close(); }
});

test("Another user cannot delete a record or generate an audit entry", async () => {
  const db = makeD1();
  try {
    const id = seedTask(db);
    const result = await call(db, "DELETE", `/api/records/${id}`, { confirm: true }, "other@example.test");
    assert.equal(result.status, 404);
    assert.equal(row(db, id).deleted_at, null);
    assert.deepEqual(audits(db), []);
  } finally { db.raw.close(); }
});

// Execute the real Task API using disposable SQLite only; no Cloudflare calls.
import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const OWNER = "task-atomic@example.test";
let serial = 0;
const seed = (db, options = {}) => {
  const id = "tsk_atomic_" + ++serial;
  const email = options.email || OWNER;
  const initial = options.updatedAt || "2026-11-13T08:00:00.000Z";
  db.raw.prepare(
    "INSERT INTO tasks (id,user_email,title,due,priority,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
  ).run(id, email, options.title || "Accounting quiz", "2026-11-15", "medium", options.status || "todo", "user", initial, initial);
  return id;
};
const taskRow = (db, id) => db.raw.prepare(
  "SELECT title,due,priority,status,updated_at,started_at,completed_at FROM tasks WHERE id=?"
).get(id);
const logs = (db) => db.raw.prepare(
  "SELECT action,actor,user_email,entity_type,entity_id,detail_json FROM activity_log ORDER BY action"
).all();
async function call(db, method, path, body, email = OWNER) {
  const url = new URL(path, "http://localhost");
  const response = await handleApi(new Request(url, {
    method,
    headers: { "content-type": "application/json", "x-requested-with": "plos" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), { DB: db, AUTH_MODE: "dev", DEV_EMAIL: email, EXTRACT_MODE: "rules" }, url);
  return { status: response.status, body: await response.json() };
}

test("Task status change rolls back if activity audit cannot be inserted", async () => {
  const db = makeD1({ failOn: /INSERT INTO activity_log/ });
  try {
    const id = seed(db);
    const before = taskRow(db, id);
    await assert.rejects(call(db, "POST", "/api/tasks/" + id + "/action", { action: "start" }), /simulated outage/);
    assert.deepEqual(taskRow(db, id), before);
    assert.equal(logs(db).length, 0);
  } finally { db.raw.close(); }
});

test("Task edit rolls back all fields if activity audit cannot be inserted", async () => {
  const db = makeD1({ failOn: /INSERT INTO activity_log/ });
  try {
    const id = seed(db);
    const before = taskRow(db, id);
    await assert.rejects(call(db, "PATCH", "/api/tasks/" + id, {
      title: "Updated title", due: "2026-11-18", priority: "high"
    }), /simulated outage/);
    assert.deepEqual(taskRow(db, id), before);
    assert.equal(logs(db).length, 0);
  } finally { db.raw.close(); }
});

test("Parallel competing edits cannot silently overwrite each other", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    const results = await Promise.all([
      call(db, "PATCH", "/api/tasks/" + id, { title: "Plan A" }),
      call(db, "PATCH", "/api/tasks/" + id, { title: "Plan B" }),
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const actual = taskRow(db, id);
    assert.ok(["Plan A", "Plan B"].includes(actual.title));
    const audit = logs(db);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, "task_edit");
    assert.equal(audit[0].entity_id, id);
    const detail = JSON.parse(audit[0].detail_json);
    assert.equal(detail.before.title, "Accounting quiz");
    assert.equal(detail.after.title, actual.title);
  } finally { db.raw.close(); }
});

test("Parallel task actions have one winner with a matching transition audit", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    const results = await Promise.all([
      call(db, "POST", "/api/tasks/" + id + "/action", { action: "start" }),
      call(db, "POST", "/api/tasks/" + id + "/action", { action: "complete" }),
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    const actual = taskRow(db, id);
    const audit = logs(db);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].entity_id, id);
    assert.equal(JSON.parse(audit[0].detail_json).from, "todo");
    assert.equal(JSON.parse(audit[0].detail_json).to, actual.status);
    assert.equal(audit[0].action, actual.status === "done" ? "task_complete" : "task_start");
  } finally { db.raw.close(); }
});

test("An action and edit racing on the same version cannot lose an update", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    const responses = await Promise.all([
      call(db, "POST", "/api/tasks/" + id + "/action", { action: "start" }),
      call(db, "PATCH", "/api/tasks/" + id, { priority: "high" }),
    ]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 409]);
    assert.equal(logs(db).length, 1);
    const actual = taskRow(db, id);
    assert.ok(
      (actual.status === "in_progress" && actual.priority === "medium") ||
      (actual.status === "todo" && actual.priority === "high")
    );
  } finally { db.raw.close(); }
});

test("Repeated identical actions and edits are idempotent with no extra audit", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    assert.equal((await call(db, "POST", "/api/tasks/" + id + "/action", { action: "start" })).status, 200);
    const revision = taskRow(db, id).updated_at;
    assert.equal((await call(db, "POST", "/api/tasks/" + id + "/action", { action: "start" })).status, 200);
    assert.equal(taskRow(db, id).updated_at, revision);
    assert.equal((await call(db, "PATCH", "/api/tasks/" + id, { title: "Accounting quiz" })).status, 200);
    assert.equal(taskRow(db, id).updated_at, revision);
    assert.equal(logs(db).length, 1);
    assert.equal(logs(db)[0].action, "task_start");
  } finally { db.raw.close(); }
});

test("Other users cannot mutate a task or create an activity audit", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    const before = taskRow(db, id);
    assert.equal((await call(db, "POST", "/api/tasks/" + id + "/action", { action: "complete" }, "another@example.test")).status, 404);
    assert.equal((await call(db, "PATCH", "/api/tasks/" + id, { title: "Attack" }, "another@example.test")).status, 404);
    assert.deepEqual(taskRow(db, id), before);
    assert.equal(logs(db).length, 0);
  } finally { db.raw.close(); }
});

test("Unsupported or inherited task action keys fail closed without updates", async () => {
  const db = makeD1();
  try {
    const id = seed(db);
    const before = taskRow(db, id);
    for (const action of ["constructor", "toString", "__proto__", "valueOf", "unknown"]) {
      const response = await call(db, "POST", "/api/tasks/" + id + "/action", { action });
      assert.equal(response.status, 400, action);
      assert.equal(response.body.error, "invalid_action");
    }
    assert.deepEqual(taskRow(db, id), before);
    assert.equal(logs(db).length, 0);
  } finally { db.raw.close(); }
});

// Ideas land in the Quick Inbox (one place to jot things down); old ideas are copied once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { d1Store } from "../src/store.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  return { status: res.status, body: await res.json() };
}

test("an AI-saved idea goes to the Quick Inbox and can be undone", async () => {
  const db = makeD1();
  const id = await d1Store(db, ME).insert("idea", { text: "Start a bubble tea budget", created_by: "ai" });
  assert.match(id, /^ibx_/);
  const plan = await call(env(db), "GET", "/api/plan");
  assert.ok(plan.body.inbox.some((n) => n.text === "Start a bubble tea budget"));
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM ideas").get().n, 0);
  const undo = await call(env(db), "POST", "/api/undo", { record_id: id });
  assert.equal(undo.body.status, "undone");
  assert.ok(!(await call(env(db), "GET", "/api/plan")).body.inbox.some((n) => n.id === id));
});

test("migration 0017 copies open ideas into the inbox and keeps the ideas table", () => {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files.filter((f) => f < "0017")) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const ins = db.prepare("INSERT INTO ideas (id,user_email,text,tags,created_by,inferred_fields,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,?)");
  ins.run("idea_aaaaaaaaaaaaaaaaaaaa", ME, "Learn Excel pivots", "[]", "ai", "[]", "2026-11-01T00:00:00Z", "2026-11-01T00:00:00Z", null);
  ins.run("idea_bbbbbbbbbbbbbbbbbbbb", ME, "deleted one", "[]", "ai", "[]", "2026-11-02T00:00:00Z", "2026-11-02T00:00:00Z", "2026-11-03T00:00:00Z");
  for (const f of files.filter((f) => f >= "0017")) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const rows = db.prepare("SELECT id, text, created_at FROM inbox_notes").all();
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ id: "ibx_aaaaaaaaaaaaaaaaaaaa", text: "Learn Excel pivots", created_at: "2026-11-01T00:00:00Z" }]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ideas").get().n, 2, "ideas table untouched");
});

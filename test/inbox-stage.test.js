// Quick Inbox idea stages: raw -> exploring -> building, then "To task" promotes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { INBOX_STAGES } from "../src/plan.js";

const ME = "me@example.com";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("new inbox items start raw; stage can move forward and back; bad stage refused; promote keeps working", async () => {
  const e = env(makeD1());
  assert.deepEqual(INBOX_STAGES, ["raw", "exploring", "building"]);
  const a = await call(e, "POST", "/api/plan/inbox", { text: "Idea: study group app" });
  const id = a.body.inbox[0].id;
  assert.equal(a.body.inbox[0].stage, "raw");
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, { stage: "exploring" })).body.inbox[0].stage, "exploring");
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, { stage: "building" })).body.inbox[0].stage, "building");
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, { stage: "raw" })).body.inbox[0].stage, "raw");
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, { stage: "launched" })).status, 400);
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, {})).status, 400);
  assert.equal((await call(e, "POST", `/api/plan/inbox/nope/stage`, { stage: "raw" })).status, 404);
  const t = await call(e, "POST", `/api/plan/inbox/${id}/task`, {});
  assert.equal(t.status, 201); assert.equal(t.body.inbox.length, 0);
  assert.equal((await call(e, "POST", `/api/plan/inbox/${id}/stage`, { stage: "exploring" })).status, 409, "sorted items cannot change stage");
});

test("the migration only adds a column with a default, and the UI has the stage chip", () => {
  const sql = readFileSync(new URL("../migrations/0016_inbox_stage.sql", import.meta.url), "utf8").replace(/--.*$/gm, "").trim();
  assert.equal(sql, "ALTER TABLE inbox_notes ADD COLUMN stage TEXT NOT NULL DEFAULT 'raw';");
  const js = readFileSync(new URL("../public/plan.js", import.meta.url), "utf8");
  assert.match(js, /data-note-act="stage"/);
  assert.match(js, /\/stage`, "POST"/);
});

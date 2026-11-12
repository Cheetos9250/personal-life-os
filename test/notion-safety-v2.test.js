import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { syncNotionTasks } from "../src/notion.js";

const ME = "me@example.com";
const env = (DB) => ({ DB, NOTION_READ_TOKEN: "fixture", NOTION_TASK_DATA_SOURCE: "tasks" });
const page = (id, title = id) => ({ id, url: "https://notion.so/" + id, properties: { Name: { type: "title", title: [{ plain_text: title }] } } });
const result = (items, has_more = false, next_cursor = null) => ({ results: items, has_more, next_cursor });
const mock = (responses) => async (_url, options) => {
  const request = JSON.parse(options.body);
  assert.deepEqual(request.sorts, [{ timestamp: "created_time", direction: "ascending" }]);
  const item = responses[request.start_cursor || "first"];
  if (!item) throw new Error("unhandled cursor");
  if (item.status) return new Response("error", { status: item.status });
  return Response.json(item);
};
const sync = (DB, items, email = ME) => syncNotionTasks(env(DB), email, mock({ first: result(items) }));
const rows = (DB, email = ME) => DB.raw.prepare("SELECT source_id,status,missing_runs,synced_at FROM external_tasks WHERE user_email=? ORDER BY source_id").all(email);

test("incremental sync does not rewrite unchanged records", async () => {
  const DB = makeD1();
  assert.equal((await sync(DB, [page("a")])).updated, 1);
  const first = rows(DB)[0].synced_at;
  const second = await sync(DB, [page("a")]);
  assert.equal(second.updated, 0);
  assert.equal(rows(DB)[0].synced_at, first);
});
test("missing requires two full snapshots, reopened records reset counter", async () => {
  const DB = makeD1(); await sync(DB, [page("a")]);
  await sync(DB, []);
  assert.equal(rows(DB)[0].status, "open");
  assert.equal(rows(DB)[0].missing_runs, 1);
  await sync(DB, []);
  assert.equal(rows(DB)[0].status, "closed");
  await sync(DB, [page("a")]);
  assert.equal(rows(DB)[0].status, "open");
  assert.equal(rows(DB)[0].missing_runs, 0);
});
test("suspicious count drop does not close known rows", async () => {
  const DB = makeD1();
  await sync(DB, Array.from({ length: 6 }, (_, i) => page("p" + i)));
  const out = await sync(DB, [page("p0")]);
  assert.equal(out.ok, true);
  assert.equal(out.warning, "notion_suspicious_drop");
  assert.equal(rows(DB).filter(x => x.status === "open").length, 6);
  assert.equal(DB.raw.prepare("SELECT last_error FROM sync_state").get().last_error, "notion_suspicious_drop");
});
test("two extra concurrent syncs are rejected while lease is active", async () => {
  const DB = makeD1(); let release, ready;
  const gate = new Promise(r => release = r), started = new Promise(r => ready = r);
  const slow = syncNotionTasks(env(DB), ME, async () => {
    ready(); await gate; return Response.json(result([page("first")]));
  });
  await started;
  const other = await Promise.all([sync(DB, [page("second")]), sync(DB, [page("third")])]);
  assert.equal(other[0].error, "notion_in_progress");
  assert.equal(other[1].error, "notion_in_progress");
  release();
  assert.equal((await slow).ok, true);
  assert.deepEqual(rows(DB).map(x => x.source_id), ["first"]);
});
test("429 preserves last success and releases lease", async () => {
  const DB = makeD1(); await sync(DB, [page("known")]);
  const before = DB.raw.prepare("SELECT last_ok_at FROM sync_state").get().last_ok_at;
  const bad = await syncNotionTasks(env(DB), ME, mock({ first: { status: 429 } }));
  assert.equal(bad.error, "notion_http_429");
  assert.equal(DB.raw.prepare("SELECT last_ok_at FROM sync_state").get().last_ok_at, before);
  assert.equal((await sync(DB, [page("known")])).ok, true);
});
test("different user snapshots never close each other's tasks", async () => {
  const DB = makeD1(); await sync(DB, [page("one")], ME);
  await sync(DB, [page("two")], "other@example.com");
  await sync(DB, []); await sync(DB, []);
  assert.equal(rows(DB)[0].status, "closed");
  assert.equal(rows(DB, "other@example.com")[0].status, "open");
});
test("1,000 initial tasks use up to 25 JSON1 bulk statements", async () => {
  const DB = makeD1();
  const snapshots = {};
  for (let i = 0; i < 10; i++) snapshots[i ? "c" + i : "first"] =
    result(Array.from({length:100}, (_,j) => page("p" + i + "-" + j)), i < 9, i < 9 ? "c" + (i + 1) : null);
  const original = DB.prepare;
  let bulk = 0;
  const wrapped = { ...env(DB), DB: { ...DB, prepare(sql) {
    if (sql.includes("INSERT INTO external_tasks") && sql.includes("FROM json_each(?)")) bulk++;
    return original(sql);
  } } };
  const first = await syncNotionTasks(wrapped, ME, mock(snapshots));
  assert.equal(first.ok, true);
  assert.equal(first.updated, 1000);
  assert.ok(bulk <= 25, "too many SQL bulk statements");
  assert.equal(rows(DB).length, 1000);
  const again = await syncNotionTasks(wrapped, ME, mock(snapshots));
  assert.equal(again.updated, 0);
});
test("invalid pagination leaves open tasks untouched", async () => {
  const DB = makeD1(); await sync(DB, [page("old")]);
  const res = await syncNotionTasks(env(DB), ME, mock({ first: result([page("new")], true, null) }));
  assert.equal(res.error, "notion_invalid_cursor");
  assert.deepEqual(rows(DB).map(x => x.source_id), ["old"]);
});
test("missing DB availability during lease claim fails safely", async () => {
  const DB = makeD1({ failOn: /INSERT INTO sync_state/ });
  const res = await syncNotionTasks(env(DB), ME, mock({ first: result([page("a")]) }));
  assert.equal(res.error, "notion_db_unavailable");
});

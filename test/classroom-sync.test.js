// Classroom push feed: token-only, sanitised, open assignments show on Today; Notion copies hidden while active.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { cleanClassroom } from "../src/classroom.js";
import { bkkDay, addDays } from "../src/life.js";

const ME = "me@example.com", TOKEN = "c".repeat(40);
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", CLASSROOM_SYNC_TOKEN: TOKEN, ...extra });
const push = async (env, body, auth = `Bearer ${TOKEN}`) => {
  const res = await worker.fetch(new Request("http://localhost/api/classroom-sync", { method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const today = async (env) => (await (await worker.fetch(new Request("http://localhost/api/today", { headers: { "x-requested-with": "plos" } }), env, { waitUntil() {} })).json());
const day = bkkDay();
const task = (id, extra = {}) => ({ id, title: "HW " + id, course: "Accounting", due: addDays(day, 1), url: "https://classroom.google.com/c/x/a/" + id, ...extra });
const rows = (db, src = "classroom") => db.prepare("SELECT source_id,status FROM external_tasks WHERE source=? ORDER BY source_id").bind(src).all().then((r) => r.results.map((x) => ({ ...x })));

test("not configured → 503; wrong or missing token → 401; bad body → 400", async () => {
  const db = makeD1();
  assert.equal((await push(mk(db, { CLASSROOM_SYNC_TOKEN: undefined }), { tasks: [] })).status, 503);
  assert.equal((await push(mk(db), { tasks: [] }, "Bearer nope")).status, 401);
  assert.equal((await push(mk(db), { tasks: [] }, null)).status, 401);
  assert.equal((await push(mk(db), "not json")).status, 400);
  assert.equal((await push(mk(db), { nope: 1 })).status, 400);
  assert.deepEqual(await rows(db), []);
});

test("cleaning: done items, bad urls/dates, duplicates and control characters are dropped", () => {
  const t = cleanClassroom({ tasks: [task("a", { title: "x\u0000y" }), task("a"), task("b", { done: true }),
    task("c", { url: "https://evil.example/", due: "tomorrow" }), { title: "no id" }] });
  assert.deepEqual(t.map((x) => x.source_id), ["a", "c"]);
  assert.equal(t[0].title, "x y");
  assert.equal(t[1].url, null);
  assert.equal(t[1].due, null);
});

test("push opens tasks, a later push closes the ones that are gone; Today shows them as Classroom", async () => {
  const db = makeD1(), env = mk(db);
  const r = await push(env, { tasks: [task("a"), task("b"), task("c")] });
  assert.equal(r.status, 200); assert.equal(r.body.open, 3);
  let t = await today(env);
  const mine = t.tasks.filter((x) => x.source === "classroom");
  assert.equal(mine.length, 3);
  assert.ok(mine.every((x) => x.read_only && x.study_type === "Accounting"));
  const r2 = await push(env, { tasks: [task("a"), task("b", { done: true })] });
  assert.equal(r2.body.closed, 2);
  assert.deepEqual(await rows(db), [{ source_id: "a", status: "open" }, { source_id: "b", status: "closed" }, { source_id: "c", status: "closed" }]);
  t = await today(env);
  assert.equal(t.tasks.filter((x) => x.source === "classroom").length, 1);
});

test("an empty push with several open tasks is ignored (the script probably lost access)", async () => {
  const db = makeD1(), env = mk(db);
  await push(env, { tasks: [task("a"), task("b"), task("c")] });
  const r = await push(env, { tasks: [] });
  assert.equal(r.status, 409);
  assert.equal((await rows(db)).filter((x) => x.status === "open").length, 3);
});

test("while the direct push is active, Notion rows that came from Classroom are hidden on Today", async () => {
  const db = makeD1(), env = mk(db, { NOTION_TOKEN: "secret_" + "n".repeat(40), NOTION_READ_TOKEN: "secret_" + "n".repeat(40), NOTION_TASK_DATA_SOURCE: "3c2f0298-4125-8072-b4a9-000be5ff0e05" });
  const now = new Date().toISOString();
  for (const [id, src] of [["n1", "Google Classroom"], ["n2", "Manual"]]) {
    await db.prepare(`INSERT INTO external_tasks (id,user_email,source,source_id,title,due,priority,task_source,status,synced_at)
      VALUES (?,?,'notion',?,?,?,'medium',?,'open',?)`).bind("ext_" + id, ME, id, "Notion " + id, addDays(day, 1), src, now).run();
  }
  // Fresh Notion sync state so Today does not start a background sync in the test.
  await db.prepare("INSERT INTO sync_state (user_email,source,last_ok_at,last_attempt_at,last_import_at) VALUES (?,'notion',?,?,?)").bind(ME, now, now, now).run();
  let titles = (await today(env)).tasks.map((x) => x.title);
  assert.ok(titles.includes("Notion n1") && titles.includes("Notion n2"));
  await push(env, { tasks: [task("a")] });
  titles = (await today(env)).tasks.map((x) => x.title);
  assert.ok(!titles.includes("Notion n1"), "Classroom copy in Notion hidden");
  assert.ok(titles.includes("Notion n2") && titles.includes("HW a"));
});

// Notion retired (owner, 30 Nov 2026): NOTION_RETIRED="true" stops the sync and the news bot and hides Notion rows; rows stay in D1.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { notionConfigured } from "../src/notion.js";
import { newsConfigured } from "../src/news.js";
import { bkkDay, addDays } from "../src/life.js";

const ME = "me@example.com";
const N = { NOTION_TOKEN: "secret_" + "n".repeat(40), NOTION_READ_TOKEN: "secret_" + "n".repeat(40), NOTION_TASK_DATA_SOURCE: "3c2f0298-4125-8072-b4a9-000be5ff0e05" };
const mk = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...N, ...extra });
const today = async (env) => (await (await worker.fetch(new Request("http://localhost/api/today", { headers: { "x-requested-with": "plos" } }), env, { waitUntil() {} })).json());

test("retired: Notion sync and news bot are off", () => {
  assert.equal(notionConfigured({ ...N }), true);
  assert.equal(notionConfigured({ ...N, NOTION_RETIRED: "true" }), false);
  assert.equal(newsConfigured({ ...N, NOTION_RETIRED: "true", TELEGRAM_NEWS_BOT_TOKEN: "123456789:AA" + "x".repeat(33), NEWS_DATA_SOURCE: "x" }), false);
});

test("retired: Notion rows disappear from Today but stay in the database; Classroom rows still show", async () => {
  const db = makeD1(), now = new Date().toISOString(), due = addDays(bkkDay(), 1);
  for (const [id, src] of [["n1", "notion"], ["c1", "classroom"]])
    await db.prepare(`INSERT INTO external_tasks (id,user_email,source,source_id,title,due,priority,task_source,status,synced_at) VALUES (?,?,?,?,?,?,'medium','x','open',?)`)
      .bind("ext_" + id, ME, src, id, "Task " + id, due, now).run();
  await db.prepare("INSERT INTO sync_state (user_email,source,last_ok_at,last_attempt_at,last_import_at) VALUES (?,'notion',?,?,?)").bind(ME, now, now, now).run();
  let t = (await today(mk(db))).tasks.map((x) => x.title);
  assert.ok(t.includes("Task n1") && t.includes("Task c1"));
  const r = await today(mk(db, { NOTION_RETIRED: "true" }));
  t = r.tasks.map((x) => x.title);
  assert.ok(!t.includes("Task n1") && t.includes("Task c1"));
  assert.equal(r.notion_sync ?? null, null, "no Notion warning banner");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM external_tasks WHERE source='notion'").first()).n, 1, "kept in D1");
});

import test from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "today-synthetic@example.com";
const env = DB => ({ DB, AUTH_MODE: "dev", DEV_EMAIL: ME,
  NOTION_READ_TOKEN: "synthetic-only", NOTION_TASK_DATA_SOURCE: "synthetic-only" });
async function request(DB, date = "2026-11-13") {
  const url = new URL("http://localhost/api/today?date=" + encodeURIComponent(date));
  const response = await handleApi(new Request(url), env(DB), url);
  return { status: response.status, body: await response.json() };
}
function insertNotion(DB, id, owner, sourceId, url) {
  DB.raw.prepare("INSERT INTO external_tasks (id,user_email,source,source_id,title,due,priority,status,synced_at,url) VALUES (?,?,'notion',?,?,NULL,'high','open',?,?)")
    .run(id, owner, sourceId, "Synthetic " + id, "2026-11-13T00:00:00Z", url);
}

test("Today Notion links use only validated page IDs, not cached imported URLs", async () => {
  const DB = makeD1();
  try {
    const id = "0123456789abcdef0123456789abcdef";
    insertNotion(DB, "ext_safe", ME, id, "javascript:alert(1)");
    insertNotion(DB, "ext_invalid", ME, "bad-page-id", "https://phishing.example/secret");
    insertNotion(DB, "ext_other", "other@example.com", id, "https://phishing.example/");
    const { status, body } = await request(DB);
    assert.equal(status, 200);
    assert.equal(body.tasks.length, 2);
    const safe = body.tasks.find(item => item.id === "ext_safe");
    const invalid = body.tasks.find(item => item.id === "ext_invalid");
    assert.equal(safe.url, "https://www.notion.so/" + id);
    assert.equal(invalid.url, null);
    assert.ok(body.next_action === null || [safe.url, null].includes(body.next_action.url));
    assert.doesNotMatch(JSON.stringify(body), /javascript:|phishing\.example/);
  } finally { DB.raw.close(); }
});

test("Today rejects impossible and malformed day filters instead of issuing invalid DB queries", async () => {
  const DB = makeD1();
  try {
    for (const date of ["2026-02-31", "2026-13-01", "not-a-day", "2026-11-13T09:00:00+07:00"]) {
      const result = await request(DB, date);
      assert.equal(result.status, 400, date);
      assert.equal(result.body.error, "invalid_date");
    }
    assert.equal((await request(DB, "2028-02-29")).status, 200);
  } finally { DB.raw.close(); }
});

test("Done Today respects both Bangkok-day boundaries and owner isolation", async () => {
  const DB = makeD1();
  try {
    const addCompleted = (id, email, completed) => {
      DB.raw.prepare("INSERT INTO tasks (id,user_email,title,status,created_by,created_at,updated_at,completed_at) VALUES (?,?,?,'done','user',?,?,?)")
        .run(id,email,"Synthetic "+id,completed,completed,completed);
    };
    addCompleted("task_before", ME, "2026-11-12T16:59:59.999Z");
    addCompleted("task_first", ME, "2026-11-12T17:00:00.000Z");
    addCompleted("task_last", ME, "2026-11-13T16:59:59.999Z");
    addCompleted("task_after", ME, "2026-11-13T17:00:00.000Z");
    addCompleted("task_other_owner", "other@example.com", "2026-11-13T01:00:00.000Z");
    const getIds = async day => (await request(DB, day)).body.done_today.map(task => task.id).sort();
    assert.deepEqual(await getIds("2026-11-13"), ["task_first", "task_last"]);
    assert.deepEqual(await getIds("2026-11-12"), ["task_before"]);
    assert.deepEqual(await getIds("2026-11-14"), ["task_after"]);
  } finally { DB.raw.close(); }
});

test("Today event overlap compares instants across offsets and excludes midnight-only overlap", async () => {
  const DB = makeD1();
  try {
    const addEvent = (id, owner, start, end) => {
      DB.raw.prepare(`INSERT INTO events (id,user_email,title,start,"end",created_by,created_at,updated_at) VALUES (?,?,?,?,?,'user',?,?)`)
        .run(id, owner, id, start, end, "2026-11-13T00:00:00Z", "2026-11-13T00:00:00Z");
    };
    addEvent("ends_at_start", ME, "2026-11-12T15:00:00Z", "2026-11-12T17:00:00Z");
    addEvent("crosses_start", ME, "2026-11-12T16:59:00Z", "2026-11-12T17:01:00Z");
    addEvent("inside_bkk", ME, "2026-11-13T09:00:00+07:00", "2026-11-13T10:00:00+07:00");
    addEvent("ends_at_end", ME, "2026-11-13T16:59:00Z", "2026-11-13T17:00:00Z");
    addEvent("starts_at_end", ME, "2026-11-13T17:00:00Z", "2026-11-13T18:00:00Z");
    addEvent("other_owner", "other@example.com", "2026-11-13T00:00:00Z", "2026-11-13T01:00:00Z");
    const result = await request(DB);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.events.map(x => x.id), ["crosses_start", "inside_bkk", "ends_at_end"]);
    // The selected day can still be in progress. Verify historical next-event behavior
    // with a separate date guaranteed to be in the past.
    addEvent("past_event", ME, "2020-05-01T10:00:00Z", "2020-05-01T11:00:00Z");
    const past = await request(DB, "2020-05-01");
    assert.deepEqual(past.body.events.map(x => x.id), ["past_event"]);
    assert.equal(past.body.next_event, null);
  } finally { DB.raw.close(); }
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { makeD1 } from "./d1shim.js";
import { mcpActions } from "../src/worker.js";
import { verifyConfirmation } from "../src/mcp.js";
import { handleTelegramWebhook, webhookSecret } from "../src/telegram-bot.js";

const key = "k".repeat(32), id = "00000000-0000-4000-8000-000000000001";
const hash = (s) => createHash("sha256").update(s).digest("hex");
function sign(method, json, expires_at = Date.now() + 60000) {
  const message = ["os-mcp-confirm-v1", id, method, hash(json), String(expires_at)].join("\n");
  return { id, expires_at, signature: createHmac("sha256", key).update(message).digest("hex") };
}

test("shared HMAC vector (independent of clock)", async () => {
  const json = '{"id":"tsk_1"}';
  const signature = "2b1675506942847bcf8bd331049e09186eaa5ab8503d0f5a46851242892f7bfe";
  assert.equal(await verifyConfirmation(key, "delete_task", json, { id, expires_at: 1800000000000, signature }), true);
});

const ids = Array.from({ length: 12 }, (_, i) => "txn_" + i);
function setup(txns = ids) {
  const DB = makeD1(), db = DB.raw;
  const env = { DB, MCP_CONFIRM_KEY: key, TELEGRAM_BOT_TOKEN: "12345:" + "t".repeat(32) };
  db.exec(`INSERT INTO tasks (id,user_email,title,created_by,created_at,updated_at) VALUES ('tsk_1','owner','Test'||char(10)||'task'||char(1),'user','a','a');
    INSERT INTO health_entries (id,user_email,kind,day,data,note,created_at,updated_at) VALUES ('hlt_1','owner','visit','2026-01-01','{}','private note','a','a');
    INSERT INTO skin_products (id,user_email,name,created_at,updated_at) VALUES ('skp_1','owner','Product','a','a');
    INSERT INTO telegram_link VALUES ('owner','111','a');`);
  for (const txn of txns) db.prepare(`INSERT INTO transactions (id,user_email,direction,amount_satang,occurred_at,description,created_by,created_at,updated_at)
    VALUES (?,'owner','expense',100,'2026-01-01','sample','user','a','a')`).run(txn);
  const call = async (payload, status = 200) => {
    const res = await mcpActions.fetch(new Request("https://life.internal/", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(payload) }), env);
    const body = await res.json();
    assert.equal(res.status, status, `${payload.method} ${body.error}`);
    assert.equal(body.ok, status === 200);
    return body;
  };
  return { db, env, call };
}

const risky = [
  ["delete_transaction", { id: ids[0] }, "transactions", "Delete expense"],
  ["edit_transaction_amount", { id: ids[0], amount: 2.34 }, "transactions", "Change amount"],
  ["recategorize", { ids, category: "Food" }, "transactions", "Change category of 12 entries to Food"],
  ["delete_task", { id: "tsk_1" }, "tasks", "Delete task"],
  ["delete_health_entry", { id: "hlt_1" }, "health_entries", "Delete health entry\nvisit · 2026-01-01"],
  ["delete_skincare_product", { id: "skp_1" }, "skin_products", "Delete skincare product"],
];

for (const [method, args, table, verb] of risky) test(`${method} requires exact, current owner confirmation and executes once`, async () => {
  const { db, env, call } = setup();
  const prepare = { method: "prepare", args: { method, args } };
  const { args_json, summary } = (await call(prepare)).data;
  assert.ok(summary.startsWith(verb));
  assert.ok(!summary.includes("private note"));
  const seen = Object.fromEntries((args.ids || [args.id]).map((k) => [k, "a"]));
  assert.deepEqual(JSON.parse(args_json), { ...args, seen });
  if (args.ids) assert.equal(summary.split("\n").length, ids.length + 1);
  const confirmation = sign(method, args_json);
  const request = { method, args_json, confirmation };
  const changes = () => db.prepare("SELECT total_changes() AS n").get().n;
  const before = changes();
  const refused = async (payload, error = "invalid_confirmation") => {
    assert.equal((await call(payload, 403)).error, error);
    assert.equal(changes(), before);
  };
  await refused({ method, args, idempotency_key: "client-123" }, "confirmation_required");
  await refused({ method, args_json }, "confirmation_required");
  await refused({ ...request, confirmation: { ...confirmation, signature: "0".repeat(64) } });
  await refused({ ...request, confirmation: sign(method === "delete_task" ? "delete_transaction" : "delete_task", args_json) });
  await refused({ ...request, args_json: args_json.replace('"a"', '"b"') });
  await refused({ ...request, confirmation: sign(method, args_json, Date.now() - 1000) });
  const missing = JSON.stringify({ ...args, seen: {} });
  await refused({ method, args_json: missing, confirmation: sign(method, missing) });
  for (const secret of [undefined, "x".repeat(31), "!".repeat(32)]) {
    env.MCP_CONFIRM_KEY = secret;
    await refused(request);
    await refused(prepare);
  }
  env.MCP_CONFIRM_KEY = key;
  const result = await call(request);
  const once = changes();
  assert.deepEqual(await call(request), { ...result, duplicate: true });
  assert.equal(changes(), once);
  const log = db.prepare("SELECT * FROM activity_log WHERE id=?").get("mcp_" + hash("owner\nmcp-confirm:" + id).slice(0, 40));
  assert.equal(log.actor, "ai");
  assert.equal(log.action, "mcp_" + method);
  assert.equal(log.entity_id, args.id || ids[0]);
  const detail = JSON.parse(log.detail_json);
  assert.equal(detail.created_by, "mcp");
  assert.equal(detail.state, "done");
  assert.deepEqual(detail.result, result.data);
  if (args.ids) assert.deepEqual(detail.before.map((r) => r.id), ids);
  else assert.equal(detail.before.id, args.id);
  if (table === "transactions") assert.equal(result.data.ledger, "Life OS (not Money OS)");
  if (args.ids) assert.equal(db.prepare("SELECT count(*) AS n FROM transactions WHERE category='Food'").get().n, ids.length);
  else {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(args.id);
    if (args.amount) assert.equal(row.amount_satang, 234);
    else {
      assert.ok(row.deleted_at);
      assert.equal(row.updated_at, row.deleted_at);
      const audit = db.prepare("SELECT * FROM activity_log WHERE actor='user' AND entity_id=?").get(args.id);
      if (table === "health_entries") {
        assert.equal(audit.action, "health_delete");
        assert.equal(audit.detail_json, null);
      } else if (table !== "skin_products") {
        assert.equal(audit.action, "delete");
        assert.equal(audit.entity_type, table);
        assert.deepEqual(JSON.parse(audit.detail_json).snapshot, detail.before);
      }
    }
  }
});

for (const [method, args, table] of risky) if (method.startsWith("delete_")) test(`${method} rejects an edit before write`, async () => {
  const { call, db } = setup();
  const { args_json } = (await call({ method: "prepare", args: { method, args } })).data;
  // Saving the before snapshot falls between liveRows and the actual delete.
  db.exec(`CREATE TRIGGER edit_after_check AFTER UPDATE OF detail_json ON activity_log
    BEGIN UPDATE ${table} SET updated_at='b' WHERE id='${args.id}'; END`);
  assert.equal((await call({ method, args_json, confirmation: sign(method, args_json) }, 409)).error, "changed");
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(args.id);
  assert.equal(row.updated_at, "b");
  assert.equal(row.deleted_at, null);
  assert.equal(db.prepare("SELECT count(*) AS n FROM activity_log").get().n, 0);
});

test("recategorize sends all 50 long rows", async (t) => {
  const ids = Array.from({ length: 50 }, (_, i) => "txn_" + i);
  const { call, db } = setup(ids);
  const category = "N".repeat(20), old = "C".repeat(20);
  db.prepare("INSERT INTO settings VALUES ('owner',?,'a')").run(JSON.stringify({ categories: [category, old] }));
  for (const txn of ids) db.prepare("UPDATE transactions SET amount_satang=99999999,category=?,description=? WHERE id=?")
    .run(old, (txn + ":").padEnd(200, "x"), txn);
  let sent;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    sent = JSON.parse(opts.body).text;
    return Response.json({ ok: true });
  });
  const method = "recategorize";
  const { args_json, summary } = (await call({ method: "prepare", args: { method, args: { ids, category } } })).data;
  await call({ method: "ask_owner", args: { method, args_json, id, expires_at: Date.now() + 60000 } });
  assert.equal(sent, summary);
  assert.ok(sent.length <= 4096);
  const [header, ...lines] = sent.split("\n");
  assert.ok(header.endsWith(category));
  assert.equal(lines.length, ids.length);
  ids.forEach((txn, i) => assert.ok(lines[i].startsWith(`999999.99 THB · 2026-01-01 · ${old} · ${txn}:`)));
});

test("a single stale row blocks the entire batch and stale messages", async () => {
  const { call, db } = setup();
  const method = "recategorize", args = { ids: ids.slice(0, 4), category: "Food" };
  await call({ method, args, idempotency_key: "safe-key" }, 403);
  const { args_json } = (await call({ method: "prepare", args: { method, args } })).data;
  db.exec("UPDATE transactions SET updated_at='b' WHERE id='txn_3'");
  const confirmation = sign(method, args_json);
  assert.equal((await call({ method, args_json, confirmation }, 409)).error, "changed");
  assert.equal((await call({ method: "ask_owner", args: { method, id, args_json, expires_at: confirmation.expires_at } }, 409)).error, "changed");
  assert.equal(db.prepare("SELECT count(*) AS n FROM transactions WHERE category='Food'").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM activity_log").get().n, 0);
});

test("ask_owner rebuilds a short private plain text prompt and never accepts a supplied summary", async (t) => {
  const { env, call, db } = setup();
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    sent.push(JSON.parse(opts.body));
    return Response.json({ ok: true, result: {} });
  });
  env.TELEGRAM_ROOMS = JSON.stringify({ group: -999 });
  const method = "delete_task";
  const { args_json, summary } = (await call({ method: "prepare", args: { method, args: { id: "tsk_1" } } })).data;
  assert.equal(summary, "Delete task\nTest task");
  const args = { method, args_json, id, expires_at: Date.now() + 60000 };
  await call({ method: "ask_owner", args: { ...args, summary: "Injected" } }, 400);
  assert.deepEqual((await call({ method: "ask_owner", args })).data, { sent: true });
  assert.equal(sent[0].text, summary);
  assert.equal(sent[0].chat_id, "111");
  assert.equal(sent[0].parse_mode, undefined);
  assert.deepEqual(sent[0].reply_markup.inline_keyboard, [[{ text: "Confirm", callback_data: `mcp:${id}:y` }, { text: "Cancel", callback_data: `mcp:${id}:n` }]]);
  db.exec("UPDATE telegram_link SET chat_id='-999'");
  assert.equal((await call({ method: "ask_owner", args }, 503)).error, "telegram_unavailable");
  assert.equal(sent.length, 1);
});

test("private buttons reject missing/wrong senders and malformed data, retries keep buttons", async (t) => {
  const { env } = setup();
  let update_id = 0, status = "retry", message;
  const calls = [], telegram = [];
  const binding = { async fetch(req) {
    assert.equal(req.method, "POST");
    calls.push(await req.json());
    if (status === "offline") throw new Error("offline");
    return Response.json({ status, message });
  } };
  env.MCP_CONFIRM = binding;
  async function press(from, data = `mcp:${id}:y`, chat = { type: "private", id: 111 }) {
    telegram.length = 0;
    const callback_query = { from, data, id: "cb", message: { message_id: 7, text: "Original", chat } };
    const req = new Request("https://life.internal/telegram/webhook", { method: "POST",
      headers: { "x-telegram-bot-api-secret-token": await webhookSecret(env) }, body: JSON.stringify({ update_id: ++update_id, callback_query }) });
    await handleTelegramWebhook(req, env, { email: "owner", handle: () => assert.fail(), fetchImpl: async (url, opts) => {
      telegram.push({ method: url.split("/").pop(), ...JSON.parse(opts.body) });
      return Response.json({ ok: true });
    } });
  }
  const owner = { id: 111 };
  await press(undefined);
  await press({ id: 222 });
  for (const data of ["mcp:x:y", `mcp:${id}:x`, `mcp:${id}:n:y`]) await press(owner, data);
  assert.equal(calls.length, 0);
  await t.test("ignore owner taps in configured groups", async () => {
    env.TELEGRAM_ROOMS = JSON.stringify({ group: -999, plan: 2 });
    await press(owner, `mcp:${id}:y`, { type: "supergroup", id: -999 });
    assert.equal(calls.length, 0);
    assert.equal(telegram.length, 0);
  });
  for (status of ["missing", "offline", "retry"]) {
    env.MCP_CONFIRM = status === "missing" ? undefined : binding;
    await press(owner);
    assert.equal(telegram.length, 1);
    assert.equal(telegram[0].method, "answerCallbackQuery");
    assert.equal(telegram[0].show_alert, true);
    assert.equal(telegram[0].text, "Could not reach the confirmation service. Please try again.");
  }
  await t.test("retry alerts show up to 200 characters", async () => {
    message = "Still running. ".repeat(20);
    await press(owner);
    assert.equal(telegram.length, 1);
    assert.equal(telegram[0].method, "answerCallbackQuery");
    assert.equal(telegram[0].show_alert, true);
    assert.equal(telegram[0].text, message.slice(0, 200));
  });
  message = "Result";
  for (status of ["done", "cancelled", "expired", "failed", "already_handled", "not_found"]) {
    await press(owner, `mcp:${id}:${status === "cancelled" ? "n" : "y"}`);
    assert.deepEqual(calls.at(-1), { id, decision: status === "cancelled" ? "cancel" : "confirm" });
    assert.equal(telegram.at(-1).method, "editMessageText");
    const final = ["already_handled", "not_found"].includes(status) ? "failed" : status;
    assert.equal(telegram.at(-1).text, `Original\n\n${final} — Result`);
  }
});

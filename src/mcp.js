// Private Life OS actions. The only caller is the mcpActions service binding.
import { d1Store } from "./store.js";
import { addDays, bkkDay, SKIN_CONCERNS, streaks } from "./life.js";
import { displayCategory, LEGACY_LABEL } from "./core/categories.js";
import { cleanGoogle } from "./googlefeed.js";
import { cleanFeed, studyCard, studyTasks } from "./studyos.js";
import { moneyOn, moneySummary } from "./moneyos.js";
import { askOwner, confirmationId } from "./telegram-bot.js";

const ledger = "Life OS (not Money OS)";
const money = new Set(["money_summary", "list_transactions", "add_expense", "add_income", "recategorize", "delete_transaction", "edit_transaction_amount"]);
const reads = {
  today: "", money_summary: "month", list_transactions: "from to category q", list_tasks: "status", get_plan: "",
  assignments_due: "days", list_events: "from to", habits: "days", health: "from to", skincare: "from to", search_clips: "q",
};
const writes = {
  add_expense: "amount category note date", add_income: "amount category note date", add_task: "title due priority",
  complete_task: "id", add_inbox_note: "text", log_meal: "day slot text",
  log_checkin: "day mood energy energy_am sleep_quality sleep_hours water note",
  log_skincare: "day am pm rating concerns note", check_habit: "id day", recategorize: "ids category",
  delete_transaction: "id", edit_transaction_amount: "id amount", delete_task: "id", delete_health_entry: "id", delete_skincare_product: "id",
};
const targets = {
  delete_transaction: ["txn", "transactions"], edit_transaction_amount: ["txn", "transactions"], recategorize: ["txn", "transactions"],
  delete_task: ["tsk", "tasks"], delete_health_entry: ["hlt", "health_entries"], delete_skincare_product: ["skp", "skin_products"],
};
const risky = (method, a) => Object.hasOwn(targets, method) && (method !== "recategorize" || a.ids.length > 3);
const object = (a) => a !== null && typeof a === "object" && !Array.isArray(a);
const fields = (a, names) => object(a) && Object.keys(a).every((k) => names.split(" ").includes(k) && k !== "");
class Refused extends Error {
  constructor(status, error, message) { super(message); this.status = status; this.error = error; }
}
function check(ok, message = "Invalid arguments.") {
  if (!ok) throw new Refused(400, "invalid_args", message);
}
function invalid() { throw new Refused(403, "invalid_confirmation", "Confirmation is invalid or expired."); }
function requireConfirmation() { throw new Refused(403, "confirmation_required", "Confirm this action in Telegram first."); }
function changed() { throw new Refused(409, "changed", "An entry changed. Request a new confirmation."); }
function checkMoney(env, method) {
  if (money.has(method) && moneyOn(env)) throw new Refused(409, "moved_to_money_os", "Use Money OS for this action.");
}

const date = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= "0001-01-01" && Number.isFinite(Date.parse(d)) && addDays(d, 0) === d;
const text = (v, n) => typeof v === "string" && v.length <= n && !!v.trim();
const idFor = (v, prefix) => typeof v === "string" && v.startsWith(prefix + "_") && /^[\w-]{1,100}$/.test(v.slice(4));
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function validate(method, a, today) {
  const spec = Object.hasOwn(reads, method) ? reads[method] : writes[method];
  check(fields(a, spec) && !Object.values(a).includes(null));
  const keys = spec.split(" ");
  if (keys.includes("from")) check(date(a.from) && date(a.to) && a.from <= a.to && Date.parse(a.to) - Date.parse(a.from) < 366 * 86400000, "Use a range of 1 to 366 calendar days.");
  if ("month" in a) check(typeof a.month === "string" && date(a.month + "-01"));
  if ("days" in a) check(int(a.days, 1, method === "habits" ? 365 : 60));
  if ("q" in a || method === "search_clips") check(text(a.q, method === "search_clips" ? 100 : 200));
  if ("status" in a) check(["open", "done", "all"].includes(a.status));
  if ("due" in a) check(date(a.due) && a.due >= "2000-01-01" && a.due <= "2100-12-31");
  if ("priority" in a) check(["low", "medium", "high"].includes(a.priority));
  if ("date" in a) check(date(a.date) && a.date <= today);
  if ("day" in a) check(date(a.day) && a.day >= "2000-01-01" && a.day <= today);
  if ("note" in a) check(text(a.note, method === "log_checkin" ? 300 : method === "log_skincare" ? 500 : 200));
  if (keys.includes("amount")) check(Number.isFinite(a.amount) && a.amount > 0 && a.amount < 1e6 && Math.round(a.amount * 100) / 100 === a.amount, "Use a positive amount below 1000000 with up to two decimals.");
  if (keys.includes("id")) check(idFor(a.id, method === "check_habit" ? "hab" : method === "complete_task" ? "tsk" : targets[method][0]));
  if (method === "recategorize") check(Array.isArray(a.ids) && int(a.ids.length, 1, 50) && new Set(a.ids).size === a.ids.length && a.ids.every((id) => idFor(id, "txn")));
  if (method === "add_task") check(text(a.title, 200));
  if (method === "add_inbox_note") check(text(a.text, 1000));
  if (method === "log_meal") check(text(a.text, 300) && ["morning", "noon", "evening", "order"].includes(a.slot));
  if (method === "log_checkin" || method === "log_skincare") {
    check(Object.keys(a).some((k) => k !== "day"), "Supply at least one value.");
    for (const k of ["mood", "energy", "energy_am", "sleep_quality", "rating"]) if (k in a) check(int(a[k], 1, 5));
    if ("sleep_hours" in a) check(Number.isFinite(a.sleep_hours) && int(a.sleep_hours * 2, 0, 48), "Use half-hour steps from 0 to 24.");
    if ("water" in a) check(int(a.water, 0, 30));
    for (const k of ["am", "pm"]) if (k in a) check(typeof a[k] === "boolean");
    if ("concerns" in a) check(Array.isArray(a.concerns) && a.concerns.length <= SKIN_CONCERNS.length && a.concerns.every((c) => SKIN_CONCERNS.includes(c)));
  }
}

const enc = new TextEncoder();
async function sha256(s) {
  const hash = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, "0")).join("");
}
const validKey = (key) => typeof key === "string" && /^[A-Za-z0-9_-]{32,200}$/.test(key);
const validTime = (c) => confirmationId(c.id) && Number.isSafeInteger(c.expires_at) && c.expires_at > Date.now();

export async function verifyConfirmation(secret, method, json, { id, expires_at, signature }) {
  if (!validKey(secret) || typeof signature !== "string" || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const data = ["os-mcp-confirm-v1", id, method, await sha256(json), String(expires_at)].join("\n");
  // Web Crypto performs the constant-time MAC comparison.
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(signature.match(/../g), (b) => parseInt(b, 16)), enc.encode(data));
}

function unpack(method, json, today) {
  let parsed;
  try { parsed = JSON.parse(json); } catch { invalid(); }
  if (!object(parsed) || !object(parsed.seen)) invalid();
  const { seen, ...args } = parsed;
  validate(method, args, today);
  if (!risky(method, args)) invalid();
  const ids = args.ids || [args.id];
  if (Object.keys(seen).length !== ids.length || ids.some((id) => typeof seen[id] !== "string")) invalid();
  return { args, seen };
}

async function liveRows(ctx, method, a, seen) {
  const ids = a.ids || [a.id], table = targets[method][1];
  const rows = await ctx.all(`SELECT * FROM ${table} WHERE user_email=? AND deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids));
  if (seen && (rows.length !== ids.length || rows.some((r) => seen[r.id] !== r.updated_at))) changed();
  if (rows.length !== ids.length) throw new Refused(404, "not_found", "Entry not found.");
  return ids.map((id) => rows.find((r) => r.id === id));
}

const plain = (v, n = 80) => String(v || "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, n).replace(/[\uD800-\uDBFF]$/, "");
// Keep 50 lines within say's 3900 characters and leave room for the final status.
function txnLine(r, compact = false) {
  const n = compact ? 20 : 80;
  return `${r.amount_satang / 100} THB · ${plain(r.occurred_at, compact ? 10 : 80)} · ${plain(r.category, n)} · ${plain(r.description, n)}`;
}
function summary(method, a, rows) {
  const r = rows[0];
  switch (method) {
    case "delete_transaction": return `Delete ${r.direction}\n${txnLine(r)}`;
    case "edit_transaction_amount": return `Change amount from ${r.amount_satang / 100} to ${a.amount} THB\n${txnLine(r)}`;
    case "recategorize": return [`Change category of ${rows.length} entries to ${plain(a.category)}`,
      ...rows.map((row) => txnLine(row, true))].join("\n");
    case "delete_task": return `Delete task\n${plain(r.title)} ${plain(r.due)}`.trim();
    case "delete_health_entry": return `Delete health entry\n${plain(r.kind)} · ${plain(r.day)} ${plain(r.time)}`.trim();
    case "delete_skincare_product": return `Delete skincare product\n${plain(r.name)} · ${plain(r.slot)} · ${plain(r.note)}`;
  }
}

async function categories(ctx, a, required = true) {
  const { categories } = await ctx.loadSettings(ctx.db, ctx.email);
  if (required || "category" in a) check(categories.includes(a.category), `Allowed categories: ${categories.join(", ")}.`);
  return categories;
}

async function helper(ctx, name, a) {
  const prepare = name === "prepare";
  check(fields(a, prepare ? "method args" : "id method args_json expires_at"));
  const { method } = a;
  check(typeof method === "string" && Object.hasOwn(targets, method));
  checkMoney(ctx.env, method);
  if (!validKey(ctx.env.MCP_CONFIRM_KEY)) invalid();
  if (prepare) {
    validate(method, a.args, ctx.today);
    check(risky(method, a.args));
    if (method === "recategorize") await categories(ctx, a.args);
    const rows = await liveRows(ctx, method, a.args);
    const seen = Object.fromEntries(rows.map((r) => [r.id, r.updated_at]));
    return { args_json: JSON.stringify({ ...a.args, seen }), summary: summary(method, a.args, rows) };
  }
  if (!validTime(a) || typeof a.args_json !== "string") invalid();
  const { args, seen } = unpack(method, a.args_json, ctx.today);
  if (method === "recategorize") await categories(ctx, args);
  const rows = await liveRows(ctx, method, args, seen);
  if (!await askOwner(ctx.env, ctx.email, a.id, summary(method, args, rows)))
    throw new Refused(503, "telegram_unavailable", "Could not send a private Telegram message.");
  return { sent: true };
}

async function api(ctx, verb, path, body) {
  const r = await ctx.handle(verb, path, body);
  if (r.status >= 500) throw new Error("handler_failed");
  if (r.status >= 400) throw new Refused(r.status, r.body.error, r.body.message);
  return r.body;
}

async function write(ctx, method, a, seen, rememberBefore) {
  const { db, email, today, first } = ctx;
  const store = d1Store(db, email), day = a.day || today;
  if (method === "add_expense" || method === "add_income") {
    const allowed = await categories(ctx, a, false);
    const txn = ctx.cleanTxn({ direction: method.slice(4), amount: a.amount, description: a.note, category: a.category, occurred_at: a.date || today }, allowed);
    check(!txn.error, txn.error);
    return { id: await store.insert("transaction", { ...txn, created_by: "mcp" }), amount: txn.amount, category: txn.category, date: txn.occurred_at };
  }
  if (method === "add_task") return { id: await store.insert("task", { ...a, title: a.title.trim(), created_by: "mcp" }) };
  if (method === "add_inbox_note") {
    const open = await first("SELECT COUNT(*) AS n FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL");
    check(open.n < 500, "The inbox is full.");
    return { id: await store.insert("idea", { text: a.text.trim(), created_by: "mcp" }) };
  }
  if (method === "complete_task") {
    await api(ctx, "POST", `/api/tasks/${a.id}/action`, { action: "complete" });
    return { id: a.id, status: "done" };
  }
  if (method === "check_habit") {
    await api(ctx, "POST", `/api/habits/${a.id}/check`, { day, done: true });
    return { id: a.id, day, done: true };
  }
  if (method === "log_meal") {
    const r = await db.prepare("INSERT INTO food_log (user_email,day,slot,text) VALUES (?,?,?,?) RETURNING rowid AS id").bind(email, day, a.slot, a.text.trim()).first();
    return { id: String(r.id), day, slot: a.slot };
  }
  if (method === "log_checkin" || method === "log_skincare") {
    const skin = method === "log_skincare";
    const before = await first(`SELECT * FROM ${skin ? "skin_logs" : "checkins"} WHERE user_email=? AND day=?`, day);
    if (before) delete before.user_email;
    await rememberBefore(before);
    await api(ctx, "PUT", skin ? "/api/skin/log" : "/api/checkin", { ...a, day });
    return { day };
  }

  // Settings and rows can change after a successful call. Check them only on a new claim.
  if (method === "recategorize") await categories(ctx, a);
  const rows = await liveRows(ctx, method, a, seen);
  for (const row of rows) delete row.user_email;
  await rememberBefore(method === "recategorize" ? rows : rows[0]);
  // A single conditional update prevents partial changes if one of the entries was edited.
  const versions = JSON.stringify(seen || Object.fromEntries(rows.map((r) => [r.id, r.updated_at])));
  const table = targets[method][1], now = new Date().toISOString();
  const [column, value] = method.startsWith("delete_") ? ["deleted_at", now]
    : method === "recategorize" ? ["category", a.category] : ["amount_satang", Math.round(a.amount * 100)];
  const result = await db.prepare(`WITH current AS (
      SELECT t.id FROM ${table} t JOIN json_each(?) j ON t.id=j.key
      WHERE t.user_email=? AND t.deleted_at IS NULL AND t.updated_at=j.value)
    UPDATE ${table} SET ${column}=?, updated_at=?
    WHERE id IN (SELECT id FROM current) AND (SELECT COUNT(*) FROM current)=?`)
    .bind(versions, email, value, now, rows.length).run();
  if (!result.meta.changes) changed();
  if (column !== "deleted_at") return { ...a };
  if (table === "health_entries") await store.logActivity("user", "health_delete", "health_entry", a.id, null, null);
  else if (table === "transactions" || table === "tasks") await store.logActivity("user", "delete", table, a.id, null, { snapshot: rows[0] });
  return { id: a.id, status: "deleted" };
}

async function claim(ctx, method, a, key, json, seen) {
  const { db, email } = ctx;
  const id = "mcp_" + (await sha256(email + "\n" + key)).slice(0, 40);
  const action = "mcp_" + method;
  const detail = { created_by: "mcp", state: "started", args_hash: await sha256(json) };
  if (method === "log_meal") detail.text = a.text;
  const r = await db.prepare("INSERT OR IGNORE INTO activity_log (id,user_email,at,actor,action,detail_json) VALUES (?,?,?,'ai',?,?)")
    .bind(id, email, new Date().toISOString(), action, JSON.stringify(detail)).run();
  if (!r.meta.changes) {
    const row = await ctx.first("SELECT action,detail_json FROM activity_log WHERE user_email=? AND id=?", id);
    const previous = row && JSON.parse(row.detail_json);
    if (row && (row.action !== action || previous.args_hash !== detail.args_hash))
      throw new Refused(409, "key_reused", "This key was used for a different request.");
    if (previous?.state !== "done") throw new Refused(409, "in_progress", "Check whether it was saved before trying again with a new key.");
    return { data: previous.result, duplicate: true };
  }
  // Keep the snapshot even if the write succeeds but the final log update fails.
  const rememberBefore = async (before) => {
    detail.before = before;
    await db.prepare("UPDATE activity_log SET detail_json=? WHERE id=? AND user_email=?")
      .bind(JSON.stringify(detail), id, email).run();
  };
  let data;
  try {
    data = await write(ctx, method, a, seen, rememberBefore);
  } catch (e) {
    // Only explicit refusals mean no mutation. A timeout or a failed log update is ambiguous.
    if (e instanceof Refused && e.status < 500)
      await db.prepare("DELETE FROM activity_log WHERE id=? AND user_email=?").bind(id, email).run();
    throw e;
  }
  if (money.has(method)) data.ledger = ledger;
  const entity = data.id || data.ids?.[0] || data.day;
  await db.prepare("UPDATE activity_log SET entity_id=?, detail_json=? WHERE id=? AND user_email=?")
    .bind(entity, JSON.stringify({ ...detail, state: "done", result: data }), id, email).run();
  return { data };
}

async function dispatch(ctx, body) {
  check(object(body) && typeof body.method === "string");
  const { method, args, args_json, confirmation, idempotency_key } = body;
  checkMoney(ctx.env, method);
  if ("confirmation" in body || "args_json" in body) {
    if (!confirmation && Object.hasOwn(targets, method)) requireConfirmation();
    if (!fields(body, "method args_json confirmation") || !Object.hasOwn(targets, method) || typeof args_json !== "string" ||
        !fields(confirmation, "id expires_at signature") || !validTime(confirmation) ||
        !await verifyConfirmation(ctx.env.MCP_CONFIRM_KEY, method, args_json, confirmation)) invalid();
    const parsed = unpack(method, args_json, ctx.today);
    return claim(ctx, method, parsed.args, "mcp-confirm:" + confirmation.id, args_json, parsed.seen);
  }
  check(fields(body, "method args idempotency_key"));
  if (method === "prepare" || method === "ask_owner") return { data: await helper(ctx, method, args) };
  check(Object.hasOwn(reads, method) || Object.hasOwn(writes, method), "Unknown method.");
  validate(method, args, ctx.today);
  if (risky(method, args)) requireConfirmation();
  if (Object.hasOwn(reads, method)) {
    if ("category" in args) await categories(ctx, args);
    const data = await read(ctx, method, args);
    if (money.has(method)) data.ledger = ledger;
    return { data };
  }
  if (typeof idempotency_key !== "string" || !/^[\w.:-]{8,100}$/.test(idempotency_key) || idempotency_key.startsWith("mcp-confirm:"))
    throw new Refused(400, "invalid_key", "Supply a valid idempotency key.");
  return claim(ctx, method, args, idempotency_key, JSON.stringify(args, Object.keys(args).sort()));
}

export async function handleMcp(request, env, deps) {
  try {
    if (request.method !== "POST") throw new Refused(405, "method_not_allowed", "Use POST.");
    const body = await request.json().catch(() => null);
    const db = env.DB;
    const first = (sql, ...args) => db.prepare(sql).bind(deps.email, ...args).first();
    const all = async (sql, ...args) => (await db.prepare(sql).bind(deps.email, ...args).all()).results;
    const result = await dispatch({ ...deps, env, db, first, all, today: bkkDay() }, body);
    return Response.json({ ok: true, ...result });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return Response.json({ ok: false, error: e.error, message: e.message }, { status: e.status });
  }
}

// Each query fetches one extra row so combined responses can report truncation.
function lists(data, limit = 100) {
  let truncated = false;
  for (const [key, rows] of Object.entries(data)) {
    if (Array.isArray(rows) && rows.length > limit) {
      data[key] = rows.slice(0, limit);
      truncated = true;
    }
  }
  return { ...data, truncated };
}

const eventMs = (s) => Date.parse(s.length === 10 ? s + "T00:00:00+07:00" : s);
async function events(ctx, from, to) {
  const start = from + "T00:00:00+07:00", end = to + "T23:59:59.999+07:00";
  const own = await ctx.all(`SELECT id,title,start,"end",location,'life' AS source FROM events
    WHERE user_email=? AND deleted_at IS NULL AND julianday(start)<=julianday(?)
    AND julianday(CASE WHEN length("end")=10 THEN "end" || 'T00:00:00+07:00' ELSE "end" END)>julianday(?)
    ORDER BY julianday(start) LIMIT 101`, end, start);
  const cache = await ctx.first("SELECT json FROM google_feed WHERE user_email=?");
  const google = cleanGoogle(JSON.parse(cache?.json || "{}")).events.filter((e) => {
    const s = eventMs(e.start), t = e.end ? eventMs(e.end) : s + (e.all_day ? 86400000 : 3600000);
    return s <= Date.parse(end) && t > Date.parse(start);
  }).map((e) => ({ ...e, source: "google" }));
  return [...own, ...google].sort((a, b) => eventMs(a.start) - eventMs(b.start));
}

async function study(ctx) {
  const cache = await ctx.first("SELECT json FROM study_feed WHERE user_email=?");
  const raw = JSON.parse(cache?.json || "{}");
  if (Array.isArray(raw.exams)) raw.exams = raw.exams.filter((e) => !e?.done);
  return cleanFeed(raw);
}

async function assignments(ctx, feed, until, includeExams) {
  const rows = await ctx.all(`SELECT id,title,substr(due,1,10) AS due,priority,source,url FROM external_tasks
    WHERE user_email=? AND source='classroom' AND status='open' AND substr(due,1,10)<=? ORDER BY due LIMIT 101`, until);
  const exams = includeExams ? feed.exams.map((e) => ({ title: e.title, due: e.date, source: "study", kind: "exam" })) : [];
  return [...rows, ...studyTasks(feed), ...exams].filter((t) => t.due && t.due <= until)
    .map((t) => ({ ...t, overdue: t.due < ctx.today })).sort((a, b) => a.due.localeCompare(b.due));
}

async function todayView(ctx) {
  const { first, all, today, env } = ctx;
  const feed = await study(ctx), until = addDays(today, 2);
  const own = await all(`SELECT id,title,due,priority,status FROM tasks WHERE user_email=? AND deleted_at IS NULL
    AND status!='done' AND (due IS NULL OR substr(due,1,10)<=?) ORDER BY due IS NULL,due LIMIT 101`, until);
  const tasks = [...own, ...await assignments(ctx, feed, until, false)].sort((a, b) => (a.due || "z").localeCompare(b.due || "z"));
  const habits = await first(`SELECT count(c.day) AS done,count(*) AS total FROM habits h LEFT JOIN habit_checks c
    ON c.user_email=h.user_email AND c.habit_id=h.id AND c.day=?2 WHERE h.user_email=?1 AND h.archived_at IS NULL`, today);
  const skin = await first("SELECT am,pm FROM skin_logs WHERE user_email=? AND day=?", today);
  const inbox = await first("SELECT count(*) AS n FROM inbox_notes WHERE user_email=? AND processed_at IS NULL AND deleted_at IS NULL");
  const remote = await moneySummary(env);
  const local = remote ? null : await first(`SELECT coalesce(sum(CASE WHEN direction='expense' THEN amount_satang END),0)/100.0 AS expense_thb,
    coalesce(sum(CASE WHEN direction='income' THEN amount_satang END),0)/100.0 AS income_thb
    FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at=?`, today);
  return lists({ date: today, tasks, events: await events(ctx, today, today), habits,
    money: remote ? { ledger: "Money OS", spend_thb: remote.today?.date === today ? remote.today.spend_thb : null } : { ledger, ...local },
    skincare: { am: !!skin?.am, pm: !!skin?.pm }, next_exam: studyCard(feed, today)?.next_exam || null, inbox_count: inbox.n });
}

async function read(ctx, method, a) {
  const { first, all, today } = ctx, range = [a.from, a.to];
  switch (method) {
    case "today": return todayView(ctx);
    case "money_summary": {
      const { transactions, ...summary } = await api(ctx, "GET", "/api/transactions?month=" + (a.month || today.slice(0, 7)));
      return lists(summary);
    }
    case "list_transactions": {
      const where = ["user_email=?", "deleted_at IS NULL", "substr(occurred_at,1,10) BETWEEN ? AND ?"];
      if (a.category) {
        where.push("category IN (SELECT value FROM json_each(?))");
        range.push(JSON.stringify([a.category, ...Object.keys(LEGACY_LABEL).filter((k) => displayCategory(k) === a.category)]));
      }
      if (a.q) {
        where.push("instr(lower(coalesce(description,'') || ' ' || category),lower(?))>0");
        range.push(a.q.trim());
      }
      const rows = await all(`SELECT id,direction,amount_satang/100.0 AS amount_thb,category,description,occurred_at,count(*) OVER() AS total
        FROM transactions WHERE ${where.join(" AND ")} ORDER BY occurred_at DESC,created_at DESC LIMIT 100`, ...range);
      const total = rows[0]?.total || 0;
      return { transactions: rows.map(({ total, ...r }) => ({ ...r, category: displayCategory(r.category) })), total, truncated: total > 100 };
    }
    case "list_tasks": {
      const filter = a.status === "all" ? "" : a.status === "done" ? "AND status='done'" : "AND status!='done'";
      return lists({ tasks: await all(`SELECT id,title,due,priority,status,project_id,goal_id FROM tasks
        WHERE user_email=? AND deleted_at IS NULL ${filter} ORDER BY due IS NULL,due,created_at LIMIT 101`) });
    }
    case "get_plan": {
      const { study, ...plan } = await api(ctx, "GET", "/api/plan");
      const feed = lists({ tasks: study.tasks, exams: study.exams, classes: study.classes });
      const result = lists(plan);
      return { ...result, study: feed, truncated: result.truncated || feed.truncated };
    }
    case "assignments_due": return lists({ assignments: await assignments(ctx, await study(ctx), addDays(today, a.days || 7), true) });
    case "list_events": return lists({ events: await events(ctx, ...range) });
    case "habits": {
      const from = addDays(today, 1 - (a.days || 30));
      const rows = await all(`SELECT h.id,h.name,(SELECT json_group_array(day) FROM habit_checks c
        WHERE c.user_email=h.user_email AND c.habit_id=h.id AND day<=?2) AS days
        FROM habits h WHERE h.user_email=?1 AND archived_at IS NULL ORDER BY created_at LIMIT 101`, today);
      return lists({ from, to: today, habits: rows.map((r) => {
        const days = JSON.parse(r.days).sort();
        return { ...r, days: days.filter((d) => d >= from), ...streaks(days, today) };
      }) });
    }
    case "health": {
      const food_log = await all("SELECT day,slot,text FROM food_log WHERE user_email=? AND day BETWEEN ? AND ? ORDER BY day DESC,rowid LIMIT 101", ...range);
      const checkins = await all("SELECT day,mood,energy,energy_am,sleep_quality,sleep_hours,water,note FROM checkins WHERE user_email=? AND day BETWEEN ? AND ? ORDER BY day DESC LIMIT 101", ...range);
      const entries = await all("SELECT id,kind,day,time,data,note FROM health_entries WHERE user_email=? AND deleted_at IS NULL AND day BETWEEN ? AND ? ORDER BY day DESC,time DESC LIMIT 101", ...range);
      return lists({ food_log, checkins, health_entries: entries.map((r) => ({ ...r, data: JSON.parse(r.data) })) });
    }
    case "skincare": {
      const logs = await all("SELECT day,am,pm,rating,concerns,note FROM skin_logs WHERE user_email=? AND day BETWEEN ? AND ? ORDER BY day DESC LIMIT 101", ...range);
      const products = await all("SELECT id,name,kind,slot,opened_at,note,active FROM skin_products WHERE user_email=? AND deleted_at IS NULL ORDER BY active DESC,created_at LIMIT 101");
      const photos = await all("SELECT day,count(*) AS n FROM skin_photos WHERE user_email=? AND deleted_at IS NULL AND day BETWEEN ? AND ? GROUP BY day ORDER BY day LIMIT 366", ...range);
      return lists({ logs: logs.map((r) => ({ ...r, am: !!r.am, pm: !!r.pm, concerns: JSON.parse(r.concerns || "[]") })), products,
        photos: { count: photos.reduce((n, r) => n + r.n, 0), days: photos.map((r) => r.day) } });
    }
    case "search_clips": {
      const cols = ["title", "summary", "note", "tags", "caption", "topic", "key_points", "url", "platform"];
      const match = cols.map((c) => `instr(lower(${c}),lower(?2))>0`).join(" OR ");
      const clips = await all(`SELECT title,url,platform,topic,summary,key_points,date(created_at,'+7 hours') AS saved_day FROM clips
        WHERE user_email=?1 AND deleted_at IS NULL AND (${match}) ORDER BY created_at DESC LIMIT 21`, a.q.trim());
      return lists({ clips: clips.map((r) => ({ ...r, key_points: JSON.parse(r.key_points || "[]") })) }, 20);
    }
  }
}

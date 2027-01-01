// Money OS bridge (money-os docs/plan.md steps 5–7). Off until ALL of these are set, then one switch moves money out:
//   [vars] MONEY_OS = "on" · service binding MONEY → Worker "money-os" · secret MONEY_SERVICE_TOKEN (same value as in Money OS)
// When on: the Telegram bot and the capture pipeline save money through Money OS, Today / digest / reminders /
// Gemini read money from Money OS, and the old money API answers 410 to the browser. Life OS money tables are
// left as they are (not read, not written, not deleted). Turning the switch off puts everything back.
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const ORIGIN = "https://money-os.internal"; // service bindings ignore the host; only the path matters
const TIMEOUT_MS = 8000;

export const moneyOn = (env) => env?.MONEY_OS === "on" && typeof env.MONEY?.fetch === "function" && TOKEN_RE.test(env.MONEY_SERVICE_TOKEN || "");
export const moneyUrl = (env) => (/^https:\/\/[a-z0-9.-]+\/?$/i.test(env?.MONEY_OS_URL || "") ? env.MONEY_OS_URL : null);

/** One call to Money OS as the owner. Returns { status, body }; network trouble → status 503. */
export async function moneyCall(env, method, path, body) {
  try {
    const res = await env.MONEY.fetch(new Request(ORIGIN + path, {
      method, headers: { "content-type": "application/json", "x-money-service": `Bearer ${env.MONEY_SERVICE_TOKEN}` },
      ...(method === "GET" || body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(TIMEOUT_MS) }));
    return { status: res.status, body: await res.json().catch(() => ({})) };
  } catch (e) {
    console.error("money_os_unreachable", e?.name || e?.message);
    return { status: 503, body: { error: "money_os_unreachable", message: "Money OS is not answering right now." } };
  }
}

/**
 * A category button under a payment message (sent by Money OS, pressed in our bot). Works without the switch above: its own binding,
 * MONEY_BUTTONS, reaches only the "telegramButtons" entrypoint of money-os. Returns { note, text?, reply_markup? }.
 */
export async function pressMoneyButton(env, data) {
  try {
    const res = await env.MONEY_BUTTONS.fetch(new Request(ORIGIN + "/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ data }), signal: AbortSignal.timeout(TIMEOUT_MS) }));
    const r = await res.json();
    if (typeof r?.note === "string") return r;
  } catch (e) { console.error("money_os_unreachable", e?.name || e?.message); }
  return { note: "Money OS isn't answering. Try again in a minute." };
}

/** Money numbers for Today / digest / reminders. undefined = switch off (read Life OS tables); { unavailable: true } = Money OS down. */
export async function moneySummary(env) {
  if (!moneyOn(env)) return undefined;
  const r = await moneyCall(env, "GET", "/api/summary");
  return r.status === 200 && r.body?.today && r.body?.week ? r.body : { unavailable: true };
}

/** Money OS categories (so notes are sorted into the list the owner keeps there). null when off or unreachable. */
export async function moneyCategories(env) {
  if (!moneyOn(env)) return null;
  const r = await moneyCall(env, "GET", "/api/categories");
  return r.status === 200 && Array.isArray(r.body?.categories) && r.body.categories.length ? r.body.categories : null;
}

const isTxn = (id) => String(id || "").startsWith("txn_");

/** Wraps the D1 store: transactions go to Money OS, everything else (tasks, events, ideas, captures) stays in Life OS. */
export function moneyStore(store, env) {
  return {
    ...store,
    async insert(type, d) {
      if (type !== "transaction") return store.insert(type, d);
      const r = await moneyCall(env, "POST", "/api/transactions", {
        direction: d.direction, amount: d.amount, category: d.category, description: d.description, occurred_at: d.occurred_at,
        reference: d.reference, created_by: d.created_by, source_capture_id: d.source_capture_id, inferred_fields: d.inferred_fields || [] });
      if (r.status !== 201 || !r.body?.id) throw Object.assign(new Error("money_os_save_failed"), { status: r.status, reason: r.body?.error });
      await store.logActivity(d.created_by === "user" ? "user" : "ai", "create", "transaction", r.body.id, d.source_capture_id, { saved_in: "money-os" });
      return r.body.id;
    },
    async get(id) {
      if (!isTxn(id)) return store.get(id);
      const r = await moneyCall(env, "GET", `/api/transactions/${encodeURIComponent(id)}`);
      return r.status === 200 ? r.body : null;
    },
    async findDuplicateTxn(d, clientTime) {
      const r = await moneyCall(env, "POST", "/api/transactions/check-duplicate", { amount: d.amount, category: d.category || "Other", reference: d.reference, client_time: clientTime });
      // Unreachable: no duplicate info; the save itself then fails (and Money OS still refuses a repeated slip reference).
      return r.status === 200 ? r.body.duplicate || null : null;
    },
  };
}

// Money routes of the old Life OS API. Browser → 410 (use Money OS). Telegram bot (trusted) → forwarded to Money OS.
export function isMoneyRoute(p, method, body) {
  if (["transactions", "accounts", "slips", "bills"].includes(p[1])) return true;
  if (p[1] === "records" && p[2] && method === "DELETE") return isTxn(p[2]);
  return false;
}
export function moved(env) {
  const url = moneyUrl(env);
  return new Response(JSON.stringify({ error: "moved_to_money_os", message: "Money now lives in Money OS." + (url ? ` Open ${url}` : ""), url }), {
    status: 410, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
export async function forward(env, method, url, body) {
  const r = await moneyCall(env, method, url.pathname + url.search, method === "GET" ? undefined : body);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
/** Undo of a transaction saved from a note: Life OS checks its own rules first, Money OS does the delete. */
export const undoInMoney = (env, id) => moneyCall(env, "POST", `/api/transactions/${encodeURIComponent(id)}/undo`, {});
export { isTxn };

/** Money parts of the Gemini Doc / MCP, read from Money OS /api/overview (memoised per request). */
export function remoteMoneySource(env) {
  const memo = new Map();
  const get = (q) => {
    const path = `/api/overview?${new URLSearchParams(q)}`;
    if (!memo.has(path)) memo.set(path, moneyCall(env, "GET", path).then((r) => (r.status === 200 && r.body?.money ? r.body : null)));
    return memo.get(path);
  };
  return {
    remote: true,
    async money(month) { const o = await get({ month, limit: "1" }); return o?.money || { month, spent: 0, received: 0, left: 0, by: [], unavailable: true }; },
    async transactions({ month, category, limit = 50 } = {}) {
      const o = await get({ ...(month ? { transactions_month: month } : {}), ...(category ? { category } : {}), limit: String(limit) });
      return o?.transactions || [];
    },
    async balances() { return (await get({ limit: "1" }))?.balances || []; },
    async bills() { return (await get({ limit: "1" }))?.bills || []; },
    summary: () => moneySummary(env),
    /** True when a read above failed: its empty lists then mean "unknown", not zero. */
    async failed() { return (await Promise.all(memo.values())).includes(null); },
  };
}

// Read-only access for Gemini (and any MCP client), same pattern as Study OS:
//   GET  /gemini/summary          Markdown overview, for the Google Apps Script that fills the Doc "Life OS live"
//   GET  /gemini/export           every table as rows, for the Sheet "Life OS data"
//   GET  /gemini/code             the app's source code (bundled at deploy), for the "Life OS code – …" Docs
//   POST /gemini/mcp[/<token>]    MCP (Streamable HTTP, JSON responses) with read-only tools
// Auth: secret GEMINI_READ_TOKEN (32+ letters/digits/-/_), as "Authorization: Bearer <token>" or in the MCP path.
// Changing the secret revokes every client. Nothing here writes to the database.
import { displayCategory } from "./core/categories.js";
// Source code bundled at deploy by scripts/build-gemini-code.mjs (the committed file is an empty placeholder).
import CODE from "./gemini-code.json" with { type: "json" };

const PROTOCOL = "2025-06-18";
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const enc = new TextEncoder();
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });
const bkk = (now) => new Date(now + 7 * 3600e3).toISOString();
const thb = (n) => "฿" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const addMonths = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const list = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const cell = (v) => { const s = String(v ?? ""); return s.length > 45000 ? s.slice(0, 45000) + "…" : s; };

async function all(db, sql, ...args) { return (await db.prepare(sql).bind(...args).all()).results || []; }

async function money(db, email, month) {
  const rows = await all(db, "SELECT direction, category, amount_satang FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ?", email, `${month}-%`);
  const by = {}; let spent = 0, received = 0;
  for (const r of rows) {
    const v = r.amount_satang / 100;
    if (r.direction === "income") received += v;
    else { spent += v; const c = displayCategory(r.category); by[c] = (by[c] || 0) + v; }
  }
  return { month, spent, received, left: received - spent, by: Object.entries(by).sort((a, b) => b[1] - a[1]) };
}

async function transactions(db, email, { month, category, limit = 50 } = {}) {
  const rows = month
    ? await all(db, "SELECT occurred_at, direction, amount_satang, category, description, reference FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ? ORDER BY occurred_at DESC, created_at DESC", email, `${month}-%`)
    : await all(db, "SELECT occurred_at, direction, amount_satang, category, description, reference FROM transactions WHERE user_email=? AND deleted_at IS NULL ORDER BY occurred_at DESC, created_at DESC LIMIT 5000", email);
  return rows.map((r) => ({ ...r, category: displayCategory(r.category), amount: r.amount_satang / 100 }))
    .filter((r) => !category || r.category.toLowerCase() === String(category).toLowerCase()).slice(0, limit);
}

async function clips(db, email, { q, status, limit = 30 } = {}) {
  const rows = await all(db, "SELECT url, platform, title, author, note, summary, key_points, tags, topic, ai_status, status, created_at FROM clips WHERE user_email=? AND deleted_at IS NULL ORDER BY status='done', created_at DESC LIMIT 2000", email);
  const needle = String(q || "").toLowerCase();
  return rows.filter((c) => (!status || status === "all" || c.status === status) &&
    (!needle || [c.title, c.summary, c.note, c.tags, c.topic, c.author].some((x) => String(x || "").toLowerCase().includes(needle)))).slice(0, limit);
}

async function balances(db, email) {
  return all(db, `SELECT a.name, a.kind, s.balance_satang, s.observed_at FROM balance_accounts a
    LEFT JOIN account_balance_snapshots s ON s.id = (SELECT id FROM account_balance_snapshots x WHERE x.account_id=a.id AND x.user_email=a.user_email AND x.deleted_at IS NULL ORDER BY observed_at DESC, created_at DESC LIMIT 1)
    WHERE a.user_email=? AND a.archived_at IS NULL ORDER BY a.name`, email);
}

async function tasks(db, email) {
  const own = await all(db, "SELECT title, due, priority, status FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' ORDER BY due IS NULL, due LIMIT 200", email);
  const notion = await all(db, "SELECT title, due, priority FROM external_tasks WHERE user_email=? AND status='open' ORDER BY due IS NULL, due LIMIT 200", email).catch(() => []);
  return [...own.map((t) => ({ ...t, source: "Life OS" })), ...notion.map((t) => ({ ...t, status: "open", source: "Notion" }))];
}

const events = (db, email, from, limit = 50) =>
  all(db, 'SELECT title, start, "end", schedule_type, location FROM events WHERE user_email=? AND deleted_at IS NULL AND start >= ? ORDER BY start LIMIT ?', email, from, limit);

const clipMd = (c) => [`- **${one(c.title) || c.url}** (${c.platform}${c.topic ? `, ${c.topic}` : ""}, ${c.status === "done" ? "watched" : "unwatched"}, saved ${c.created_at.slice(0, 10)})`,
  c.summary ? `  ${one(c.summary)}` : "", ...list(c.key_points).map((k) => `  - ${one(k)}`),
  c.note ? `  Note: ${one(c.note)}` : "", list(c.tags).length ? `  Tags: ${list(c.tags).map((t) => "#" + t).join(" ")}` : "", `  Link: ${c.url}`].filter(Boolean).join("\n");

export async function overview(db, email, now = Date.now()) {
  const iso = bkk(now), day = iso.slice(0, 10), month = day.slice(0, 7);
  const [m, recent, bal, open, ev, cl, ideas] = await Promise.all([
    money(db, email, month), transactions(db, email, { month, limit: 20 }), balances(db, email), tasks(db, email),
    events(db, email, `${day}T00:00:00+07:00`, 30), clips(db, email, { limit: 30 }),
    all(db, "SELECT text, tags, created_at FROM ideas WHERE user_email=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20", email).catch(() => []),
  ]);
  const trend = [];
  for (let i = 5; i >= 0; i--) trend.push(await money(db, email, addMonths(month, -i)));
  const out = [`# Life OS overview`, `Today: ${day} (Bangkok). Amounts in Thai baht. Read-only copy of the owner's personal Life OS.`, "",
    `## Money: ${month}`, `Spent ${thb(m.spent)} · Received ${thb(m.received)} · Left over ${thb(m.left)}`, "",
    "### Where the money went", ...(m.by.length ? m.by.map(([c, v]) => `- ${c}: ${thb(v)} (${m.spent ? Math.round((v / m.spent) * 100) : 0}%)`) : ["- No spending this month yet"]), "",
    "### Last 6 months", "| Month | Spent | Received |", "|---|---|---|", ...trend.map((t) => `| ${t.month} | ${thb(t.spent)} | ${thb(t.received)} |`), "",
    "### Latest entries this month", ...(recent.length ? recent.map((t) => `- ${t.occurred_at} ${t.direction === "income" ? "+" : "−"}${thb(t.amount)} ${t.category}${t.description ? ` · ${one(t.description)}` : ""}`) : ["- None"]), "",
    "### Account balances (last recorded, not live bank data)", ...(bal.length ? bal.map((b) => `- ${b.name} (${b.kind}): ${b.balance_satang == null ? "no balance yet" : `${thb(b.balance_satang / 100)} on ${String(b.observed_at).slice(0, 10)}`}`) : ["- No accounts"]), "",
    "## Schedule (from today)", ...(ev.length ? ev.map((e) => `- ${e.start.slice(0, 16).replace("T", " ")}–${e["end"].slice(11, 16)} ${one(e.title)}${e.location ? ` @ ${one(e.location)}` : ""}${e.schedule_type === "flexible" ? " (flexible)" : ""}`) : ["- Nothing scheduled"]), "",
    "## Open tasks", ...(open.length ? open.map((t) => `- ${one(t.title)}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""}${t.priority === "high" ? " · high priority" : ""}${t.status === "in_progress" ? " · in progress" : ""} (${t.source})`) : ["- None"]), "",
    "## Saved clips (unwatched first)", ...(cl.length ? cl.map(clipMd) : ["- No clips yet"]), "",
    "## Recent ideas and notes", ...(ideas.length ? ideas.map((i) => `- ${i.created_at.slice(0, 10)} ${one(i.text)}`) : ["- None"]), ""];
  return out.join("\n");
}

export async function exportSheets(db, email, now = Date.now()) {
  const day = bkk(now).slice(0, 10);
  const [txns, cl, bal, open, ev, ideas] = await Promise.all([
    transactions(db, email, { limit: 5000 }), clips(db, email, { limit: 2000 }), balances(db, email), tasks(db, email),
    events(db, email, `${addMonths(day.slice(0, 7), -3)}-01T00:00:00+07:00`, 1000),
    all(db, "SELECT text, tags, created_at FROM ideas WHERE user_email=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 2000", email).catch(() => []),
  ]);
  const md = await overview(db, email, now);
  return {
    Summary: md.split("\n").map((l) => [cell(l)]),
    Transactions: [["Date", "Type", "Amount (THB)", "Category", "Details", "Slip reference"],
      ...txns.map((t) => [t.occurred_at, t.direction, String(t.amount), t.category, cell(t.description), t.reference || ""])],
    Clips: [["Saved", "Status", "Platform", "Title", "Author", "Topic", "Summary", "Key points", "Tags", "Note", "Link"],
      ...cl.map((c) => [c.created_at.slice(0, 10), c.status === "done" ? "watched" : "unwatched", c.platform, cell(c.title), cell(c.author), c.topic || "",
        cell(c.summary), cell(list(c.key_points).join(" / ")), list(c.tags).join(", "), cell(c.note), c.url])],
    Tasks: [["Task", "Due", "Priority", "Status", "Source"], ...open.map((t) => [cell(t.title), t.due || "", t.priority || "", t.status || "", t.source])],
    Events: [["Start", "End", "Event", "Type", "Location"], ...ev.map((e) => [e.start, e["end"], cell(e.title), e.schedule_type, cell(e.location)])],
    Balances: [["Account", "Kind", "Last balance (THB)", "Recorded at"], ...bal.map((b) => [b.name, b.kind, b.balance_satang == null ? "" : String(b.balance_satang / 100), b.observed_at || ""])],
    Ideas: [["Saved", "Text", "Tags"], ...ideas.map((i) => [i.created_at.slice(0, 10), cell(i.text), list(i.tags).join(", ")])],
  };
}

const RO = { readOnlyHint: true, openWorldHint: false };
export const TOOLS = [
  { name: "get_overview", title: "Life OS overview", description: "Live summary of the owner's Life OS: this month's spending by category, 6-month trend, latest entries, account balances, schedule, open tasks, saved video clips with AI summaries, and recent ideas. Call this first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
  { name: "get_transactions", title: "Money entries", description: "Income and expense entries (amounts in THB), newest first. Filter by month (YYYY-MM) and category.",
    inputSchema: { type: "object", properties: { month: { type: "string", pattern: "^\\d{4}-\\d{2}$" }, category: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 500 } }, additionalProperties: false }, annotations: RO },
  { name: "get_clips", title: "Saved clips", description: "Video clips the owner saved (TikTok, YouTube, Instagram, Facebook) with AI summary, key points, tags and note. Search with q; filter by status.",
    inputSchema: { type: "object", properties: { q: { type: "string" }, status: { type: "string", enum: ["all", "new", "done"] }, limit: { type: "integer", minimum: 1, maximum: 200 } }, additionalProperties: false }, annotations: RO },
  { name: "get_tasks", title: "Tasks and schedule", description: "Open tasks (Life OS and Notion) and upcoming events.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: RO },
];

class RpcError extends Error { constructor(code, message) { super(message); this.code = code; } }

async function callTool(db, email, name, args, now) {
  args = args && typeof args === "object" ? args : {};
  if (name === "get_overview") return overview(db, email, now);
  if (name === "get_transactions") {
    if (args.month && !/^\d{4}-\d{2}$/.test(args.month)) throw new RpcError(-32602, "month must be YYYY-MM");
    const rows = await transactions(db, email, { month: args.month, category: args.category, limit: Math.min(500, Number(args.limit) || 100) });
    return rows.length ? rows.map((t) => `- ${t.occurred_at} ${t.direction === "income" ? "+" : "−"}${thb(t.amount)} ${t.category}${t.description ? ` · ${one(t.description)}` : ""}`).join("\n") : "No entries found.";
  }
  if (name === "get_clips") {
    const rows = await clips(db, email, { q: args.q, status: args.status, limit: Math.min(200, Number(args.limit) || 30) });
    return rows.length ? rows.map(clipMd).join("\n") : "No clips found.";
  }
  if (name === "get_tasks") {
    const day = bkk(now).slice(0, 10);
    const [open, ev] = await Promise.all([tasks(db, email), events(db, email, `${day}T00:00:00+07:00`, 50)]);
    return ["## Open tasks", ...(open.length ? open.map((t) => `- ${one(t.title)}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""} (${t.source})`) : ["- None"]), "",
      "## Upcoming events", ...(ev.length ? ev.map((e) => `- ${e.start.slice(0, 16).replace("T", " ")} ${one(e.title)}`) : ["- None"])].join("\n");
  }
  throw new RpcError(-32602, "Unknown tool: " + name);
}

async function rpc(db, email, msg, now) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid request" } };
  const isNote = msg.id === undefined;
  try {
    let result;
    switch (msg.method) {
      case "initialize":
        result = { protocolVersion: typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : PROTOCOL, capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "life-os", title: "Life OS", version: "1.0.0" }, instructions: "Read-only access to one person's Life OS (money, clips, tasks, schedule). Use get_overview first. Amounts are Thai baht." };
        break;
      case "ping": result = {}; break;
      case "tools/list": result = { tools: TOOLS }; break;
      case "tools/call":
        try { result = { content: [{ type: "text", text: await callTool(db, email, msg.params?.name, msg.params?.arguments, now) }] }; }
        catch (e) { if (e instanceof RpcError) throw e; result = { content: [{ type: "text", text: "Could not read Life OS: " + e.message }], isError: true }; }
        break;
      default: if (isNote) return null; throw new RpcError(-32601, "Method not found");
    }
    return isNote ? null : { jsonrpc: "2.0", id: msg.id, result };
  } catch (e) { return isNote ? null : { jsonrpc: "2.0", id: msg.id, error: { code: e.code || -32603, message: e.message } }; }
}

export async function handleGemini(request, env, url, email) {
  const path = url.pathname;
  const isSummary = path === "/gemini/summary", isExport = path === "/gemini/export", isCode = path === "/gemini/code";
  const m = isSummary || isExport || isCode ? [] : path.match(/^\/gemini\/mcp(?:\/([A-Za-z0-9_-]{1,200}))?\/?$/);
  if (!m) return json({ error: "Not found" }, 404);
  const token = env.GEMINI_READ_TOKEN;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return json({ error: "Not configured" }, 503);
  const given = m[1] || (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!safeEqual(given, token)) return json({ error: "Unauthorized" }, 401);
  const now = Date.now();
  if (isSummary || isExport || isCode) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405, { Allow: "GET" });
    if (isCode) return json(CODE);
    if (isSummary) return new Response(await overview(env.DB, email, now), { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "no-store" } });
    return json({ sheets: await exportSheets(env.DB, email, now) });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405, { Allow: "POST" });
  let body;
  try { body = JSON.parse(await request.text()); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((x) => rpc(env.DB, email, x, now)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await rpc(env.DB, email, body, now);
  return out ? json(out) : new Response(null, { status: 202 });
}

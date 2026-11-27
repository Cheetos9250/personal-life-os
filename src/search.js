// Global search: one box over every part of Life OS. Read-only, scoped to the signed-in user, never logs the query or any result.
// Every source is tried on its own; a table that does not exist yet (e.g. Chances or coupons before their migrations are applied) is skipped.
const MAX_Q = 80, MAX_TERMS = 5, PER_SOURCE = 6, MAX_TOTAL = 40;

const esc = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
export const terms = (q) => [...new Set(String(q ?? "").normalize("NFKC").toLowerCase().trim().slice(0, MAX_Q).split(/\s+/).filter(Boolean))].slice(0, MAX_TERMS);
const clip = (s, n = 120) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
/** A short piece of `text` around the first term it contains, so a hit deep inside a long note is visible. */
export function snippet(text, ts, n = 120) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim(), low = t.toLowerCase();
  const at = Math.min(...ts.map((x) => low.indexOf(x)).filter((i) => i >= 0), Infinity);
  if (!Number.isFinite(at) || at < n / 3) return clip(t, n);
  const from = Math.max(0, at - 30); return `…${t.slice(from, from + n - 1).trim()}${from + n - 1 < t.length ? "…" : ""}`;
}
const thb = (satang) => `฿${(satang / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

// Each source: columns to match (every term must be found in at least one), the SQL (user scope + soft-delete), and how a row becomes a result.
// The `match` columns may include fields that are never shown (a coupon code), but results only carry what the owner already sees in that page.
export const SOURCES = [
  { type: "transaction", label: "Money", view: "finance", table: "transactions", match: ["description", "category"], where: "deleted_at IS NULL", order: "occurred_at DESC",
    out: (r) => ({ title: clip(r.description || r.category, 80), sub: `${r.direction === "income" ? "+" : "−"}${thb(r.amount_satang)} · ${r.category} · ${String(r.occurred_at).slice(0, 10)}` }) },
  { type: "bill", label: "Bills", view: "finance", table: "bills", match: ["name", "note", "category"], where: "deleted_at IS NULL", order: "next_due",
    out: (r) => ({ title: clip(r.name, 80), sub: `${thb(r.amount_satang)} ${r.cycle} · next ${r.next_due}` }) },
  { type: "coupon", label: "Discount codes", view: "finance", table: "coupons", match: ["store", "code", "description", "note"], where: "deleted_at IS NULL", order: "created_at DESC",
    out: (r) => ({ title: clip(r.store, 60), sub: [r.description && clip(r.description, 60), r.status === "used" ? "used" : r.expires_on ? `until ${r.expires_on}` : "no expiry"].filter(Boolean).join(" · ") }) },
  { type: "chance", label: "Chances", view: "opps", table: "opportunities", match: ["title", "summary", "note", "source"], where: "status != 'skip'", order: "found_at DESC",
    out: (r) => ({ title: clip(r.title, 100), sub: `${r.kind}${r.deadline ? ` · deadline ${r.deadline}` : ""}${r.status !== "new" ? ` · ${r.status}` : ""}` }) },
  { type: "habit", label: "Habits", view: "life", tab: "habits", table: "habits", match: ["name"], where: "archived_at IS NULL", order: "created_at DESC",
    out: (r) => ({ title: clip(r.name, 80), sub: "" }) },
  { type: "journal", label: "Journal", view: "life", tab: "journal", table: "journal_entries", match: ["text"], where: "deleted_at IS NULL", order: "day DESC", snippetOf: "text",
    out: (r) => ({ title: r.day, sub: "" }) },
  { type: "goal", label: "Goals", view: "life", tab: "goals", table: "goals", match: ["title", "why"], where: "deleted_at IS NULL", order: "created_at DESC",
    out: (r) => ({ title: clip(r.title, 100), sub: `${r.status} · ${r.progress}%` }) },
  { type: "task", label: "Tasks", view: "plan", table: "tasks", match: ["title", "notes"], where: "deleted_at IS NULL", order: "status='done', created_at DESC",
    out: (r) => ({ title: clip(r.title, 100), sub: `${r.status}${r.due ? ` · due ${String(r.due).slice(0, 10)}` : ""}` }) },
  { type: "note", label: "Inbox notes", view: "plan", table: "inbox_notes", match: ["text"], where: "deleted_at IS NULL", order: "created_at DESC", snippetOf: "text",
    out: (r) => ({ title: clip(r.text, 100), sub: r.processed_at ? "sorted" : "in inbox" }) },
  { type: "idea", label: "Ideas", view: "plan", table: "ideas", match: ["text", "tags"], where: "deleted_at IS NULL", order: "created_at DESC", snippetOf: "text",
    out: (r) => ({ title: clip(r.text, 100), sub: r.tags ? clip(r.tags, 60) : "" }) },
  { type: "project", label: "Projects", view: "plan", table: "projects", match: ["name"], where: "deleted_at IS NULL", order: "created_at DESC",
    out: (r) => ({ title: clip(r.name, 80), sub: r.status }) },
  { type: "clip", label: "Clips", view: "clips", table: "clips", match: ["title", "author", "caption", "note", "summary", "tags", "topic"], where: "deleted_at IS NULL", order: "created_at DESC", snippetOf: "summary",
    out: (r) => ({ title: clip(r.title || r.author || r.platform, 100), sub: r.platform }) },
];

async function searchSource(db, email, src, ts) {
  const cond = ts.map(() => `(${src.match.map((c) => `LOWER(COALESCE(${c},'')) LIKE ? ESCAPE '\\'`).join(" OR ")})`).join(" AND ");
  const binds = ts.flatMap((t) => src.match.map(() => `%${esc(t)}%`));
  const rows = (await db.prepare(`SELECT * FROM ${src.table} WHERE user_email=? AND ${src.where} AND ${cond} ORDER BY ${src.order} LIMIT ${PER_SOURCE}`).bind(email, ...binds).all()).results;
  return rows.map((r) => {
    const o = src.out(r);
    return { type: src.type, label: src.label, id: r.id, view: src.view, tab: src.tab || null, title: o.title || "(untitled)",
      sub: src.snippetOf ? snippet(r[src.snippetOf], ts) : o.sub };
  });
}

/** { q, terms, results: [{type,label,id,view,tab,title,sub}], skipped }. Min one term of 2+ characters (or 1 digit) or nothing is searched. */
export async function searchAll(db, email, q) {
  const ts = terms(q);
  if (!ts.length || !ts.some((t) => t.length >= 2 || /\d/.test(t))) return { terms: ts, results: [], skipped: 0 };
  let skipped = 0;
  const lists = await Promise.all(SOURCES.map((s) => searchSource(db, email, s, ts).catch(() => { skipped++; return []; })));
  return { terms: ts, results: lists.flat().slice(0, MAX_TOTAL), skipped };
}

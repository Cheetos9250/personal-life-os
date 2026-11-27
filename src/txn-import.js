// Bulk import of past income/expense rows (parsed in the browser from the user's own bank file).
// Dry run first: counts new / duplicate / invalid rows, saves nothing. Commit inserts only new rows.
// Duplicate = same day + direction + amount as a row already saved. Counted, so two real purchases of
// the same amount on one day are kept when the file has two and the database has one. Re-importing the
// same file is therefore safe, also after a partly failed run.
// Privacy: amounts and descriptions are never logged. The activity log keeps counts only.
import { toUserCategory } from "./core/categories.js";
import { normDesc } from "../public/import-parse.js";

export const IMPORT_MAX = 2000;
const MAX_AMOUNT = 1e7;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const nowIso = () => new Date().toISOString();
const uid = () => `txn_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

function cleanRow(r, categories) {
  if (!r || typeof r !== "object") return null;
  const amount = typeof r.amount === "number" ? r.amount : Number(String(r.amount ?? "").replace(/,/g, ""));
  if (!(amount > 0) || amount >= MAX_AMOUNT) return null;
  const satang = Math.round(amount * 100);
  if (Math.abs(satang / 100 - amount) > 1e-6) return null;
  const date = String(r.date || "");
  if (!ISO_DAY.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null;
  if (r.direction !== "expense" && r.direction !== "income") return null;
  return { date, satang, direction: r.direction, force: r.force === true, skip: r.skip === true,
    description: String(r.description || "").trim().slice(0, 200) || null,
    category: toUserCategory(String(r.category || ""), categories) };
}

export async function handleImport(db, email, body, categories, store) {
  const dry = body?.dry_run !== false; // anything but an explicit false is a dry run
  const input = Array.isArray(body?.rows) ? body.rows : null;
  if (!input) return { status: 400, error: "invalid_rows", message: "No rows to import." };
  if (input.length > IMPORT_MAX) return { status: 400, error: "too_many_rows", message: `Import up to ${IMPORT_MAX} rows at a time.` };

  const rows = input.map((r) => cleanRow(r, categories));
  const valid = rows.filter(Boolean);
  const existing = new Map();
  const hist = new Map();
  if (valid.length) {
    const dates = valid.map((r) => r.date).sort();
    const found = (await db.prepare("SELECT occurred_at, direction, amount_satang FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at >= ? AND occurred_at <= ?")
      .bind(email, dates[0], `${dates[dates.length - 1]}~`).all()).results || [];
    for (const t of found) { const k = `${t.occurred_at.slice(0, 10)}|${t.direction}|${t.amount_satang}`; existing.set(k, (existing.get(k) || 0) + 1); }
    if (dry) {
      // Categories the user already chose for the same text (newest wins) beat keyword guesses.
      const past = (await db.prepare("SELECT description, category FROM transactions WHERE user_email=? AND deleted_at IS NULL AND description IS NOT NULL AND category <> 'Other' ORDER BY created_at DESC LIMIT 3000").bind(email).all()).results || [];
      for (const p of past) { const k = normDesc(p.description); if (k.length >= 3 && !hist.has(k)) hist.set(k, p.category); }
    }
  }

  const seen = new Map(); const out = []; const insert = [];
  const sum = { total: rows.length, new: 0, duplicate: 0, invalid: 0, skipped: 0 };
  for (const r of rows) {
    if (!r) { sum.invalid++; out.push({ status: "invalid" }); continue; }
    const k = `${r.date}|${r.direction}|${r.satang}`;
    const n = (seen.get(k) || 0) + 1; seen.set(k, n);
    // A row the user unticked still takes its place in the count, so the rows after it are judged the same as in the dry run.
    if (r.skip) { sum.skipped++; out.push({ status: "skipped" }); continue; }
    const isDup = n <= (existing.get(k) || 0);
    if (isDup && !r.force) { sum.duplicate++; out.push({ status: "duplicate" }); continue; }
    sum.new++; insert.push(r);
    const h = r.description ? hist.get(normDesc(r.description)) : null;
    out.push({ status: "new", ...(dry && h ? { history_category: toUserCategory(h, categories) } : {}) });
  }
  if (dry) return { status: 200, dry_run: true, ...sum, rows: out };

  let inserted = 0; const t = nowIso();
  for (let i = 0; i < insert.length; i += 50) {
    const chunk = insert.slice(i, i + 50).map((r) => db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,currency,category,description,occurred_at,reference,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(uid(), email, r.direction, r.satang, "THB", r.category, r.description, r.date, null, null, "import", "[]", t, t));
    await db.batch(chunk);
    inserted += chunk.length;
  }
  const months = [...new Set(insert.map((r) => r.date.slice(0, 7)))].sort();
  if (inserted) await store.logActivity("user", "transactions_import", "transaction", null, null, { inserted, duplicates: sum.duplicate, invalid: sum.invalid, from: months[0], to: months[months.length - 1] });
  return { status: 200, dry_run: false, ...sum, inserted, months };
}

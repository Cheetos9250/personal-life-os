// Subscriptions: month-over-month comparison of what active bills cost per month.
// Snapshots are taken from the bills table; nothing here changes bills or transactions. Amounts are never logged.
const monthlyOf = (b) => (b.cycle === "weekly" ? (b.amount_satang * 52) / 12 : b.cycle === "yearly" ? b.amount_satang / 12 : b.amount_satang);
const addMonths = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** Pure: what changed between two snapshots' items ([{id,name,m}] with m = satang per month). */
export function diffItems(prev, cur) {
  const pm = new Map(prev.map((x) => [x.id, x])), cm = new Map(cur.map((x) => [x.id, x])), out = [];
  for (const c of cur) {
    const p = pm.get(c.id);
    if (!p) out.push({ kind: "added", name: c.name, to_thb: c.m / 100 });
    else if (p.m !== c.m) out.push({ kind: c.m > p.m ? "price_up" : "price_down", name: c.name, from_thb: p.m / 100, to_thb: c.m / 100 });
  }
  for (const p of prev) if (!cm.has(p.id)) out.push({ kind: "removed", name: p.name, from_thb: p.m / 100 });
  return out;
}

const itemsOf = (rows) => rows.filter((b) => b.active).map((b) => ({ id: b.id, name: b.name, m: Math.round(monthlyOf(b)) }));

/** Saves this month's snapshot of the live bills (idempotent). */
export async function snapshotBills(db, email, month, rows) {
  const items = itemsOf(rows ?? (await db.prepare("SELECT * FROM bills WHERE user_email=? AND deleted_at IS NULL").bind(email).all()).results);
  await db.prepare("INSERT INTO bill_snapshots (user_email,month,total_satang,items_json,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_email,month) DO UPDATE SET total_satang=excluded.total_satang, items_json=excluded.items_json, updated_at=excluded.updated_at")
    .bind(email, month, items.reduce((a, x) => a + x.m, 0), JSON.stringify(items), new Date().toISOString()).run();
}

/** This month's live cost against last month's snapshot, plus a 6-month history. */
export async function billCompare(db, email, today, rows) {
  const month = today.slice(0, 7), last = addMonths(month, -1);
  await snapshotBills(db, email, month, rows);
  const snaps = (await db.prepare("SELECT month, total_satang, items_json FROM bill_snapshots WHERE user_email=? AND month>=? AND month<=? ORDER BY month").bind(email, addMonths(month, -5), month).all()).results;
  const items = itemsOf(rows), total = items.reduce((a, x) => a + x.m, 0);
  const prev = snaps.find((s) => s.month === last);
  return { month, last_month: last, total_thb: total / 100, yearly_thb: (total * 12) / 100,
    last_total_thb: prev ? prev.total_satang / 100 : null,
    delta_thb: prev ? (total - prev.total_satang) / 100 : null,
    changes: prev ? diffItems(JSON.parse(prev.items_json), items) : [],
    history: snaps.map((s) => ({ month: s.month, total_thb: s.total_satang / 100 })) };
}

/** Telegram line, once per month (key subs:<month>): this month vs last, only when last month's snapshot exists. */
export async function subsAlert(db, email, today) {
  const rows = (await db.prepare("SELECT * FROM bills WHERE user_email=? AND deleted_at IS NULL").bind(email).all()).results;
  const c = await billCompare(db, email, today, rows);
  if (c.delta_thb === null || (c.total_thb === 0 && c.last_total_thb === 0)) return null;
  const d = c.delta_thb, what = d === 0 ? "same as last month" : `${d > 0 ? "up" : "down"} ${baht(Math.abs(d))} from last month`;
  const ch = c.changes.slice(0, 4).map((x) => x.kind === "added" ? `+ ${x.name}` : x.kind === "removed" ? `− ${x.name}` : `${x.name} ${baht(x.from_thb)}→${baht(x.to_thb)}`).join(", ");
  return { key: `subs:${c.month}`, text: `🔁 Subscriptions this month: ${baht(c.total_thb)} (${what})${ch ? `. ${ch}` : ""}` };
}

// Savings goals (Money): a target, saved so far, optional deadline, progress and a suggested amount per month.
// Deposits are plain records, separate from income/expense. Amounts are never logged.
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const uid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const bkkDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const validDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= "2100-12-31";
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const text = (v, n) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const money = (v) => { const a = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(a) && Math.abs(a) < 1e8 && Math.round(a * 100) !== 0 ? Math.round(a * 100) : null; };

/** Pure view of one goal. `today` is a Bangkok day. */
export function goalView(g, saved, today = bkkDay()) {
  const remaining = Math.max(0, g.target_satang - saved), pct = Math.min(100, Math.floor((saved * 100) / g.target_satang));
  const days = g.deadline ? daysBetween(today, g.deadline) : null;
  const done = saved >= g.target_satang;
  const months = days === null ? null : Math.max(1, Math.ceil(days / 30.4375));
  return { id: g.id, name: g.name, target_thb: g.target_satang / 100, saved_thb: saved / 100, remaining_thb: remaining / 100, pct,
    deadline: g.deadline, days_left: days, done,
    state: done ? "done" : days !== null && days < 0 ? "overdue" : "active",
    suggested_monthly_thb: done || days === null || days < 0 ? null : Math.ceil(remaining / months) / 100 };
}

export async function savingsOut(db, email, today = bkkDay()) {
  const [goals, sums] = await Promise.all([
    db.prepare("SELECT * FROM savings_goals WHERE user_email=? AND deleted_at IS NULL ORDER BY created_at").bind(email).all().then((r) => r.results),
    db.prepare("SELECT goal_id, SUM(amount_satang) AS s FROM savings_deposits WHERE user_email=? GROUP BY goal_id").bind(email).all().then((r) => r.results),
  ]);
  const sm = new Map(sums.map((x) => [x.goal_id, x.s]));
  const list = goals.map((g) => goalView(g, sm.get(g.id) || 0, today))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.deadline || "9").localeCompare(b.deadline || "9"));
  const active = list.filter((g) => !g.done);
  return { today, goals: list, saved_total_thb: list.reduce((a, g) => a + g.saved_thb, 0),
    suggested_monthly_total_thb: Math.round(active.reduce((a, g) => a + (g.suggested_monthly_thb || 0), 0) * 100) / 100 };
}

const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
/** Telegram: a goal whose deadline is within 7 days and not reached. Once per goal and deadline. */
export async function savingsAlerts(db, email, day) {
  return (await savingsOut(db, email, day)).goals.filter((g) => !g.done && g.days_left !== null && g.days_left >= 0 && g.days_left <= 7)
    .map((g) => ({ key: `saving:${g.id}:${g.deadline}:week`,
      text: `🎯 ${g.name}: ${g.days_left === 0 ? "deadline is today" : `${g.days_left} day${g.days_left === 1 ? "" : "s"} left`}, ${baht(g.saved_thb)} of ${baht(g.target_thb)} saved (${baht(g.remaining_thb)} to go)` }));
}

export async function handleSavingsApi(db, email, method, p, body, log = async () => {}) {
  const today = bkkDay(), t = new Date().toISOString();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const clean = (b, cur = {}) => {
    const name = b.name !== undefined ? text(b.name, 60) : cur.name;
    if (!name) return { error: "Give the goal a name, e.g. Tuition (up to 60 characters)." };
    let target = cur.target_satang;
    if (b.target !== undefined) { target = money(b.target); if (!target || target < 0 || target >= 1e10) return { error: "Enter a target above 0." }; }
    if (!target) return { error: "Enter a target above 0." };
    const deadline = b.deadline !== undefined ? (b.deadline ? b.deadline : null) : cur.deadline ?? null;
    if (deadline !== null && !validDay(deadline)) return { error: "Invalid deadline." };
    return { name, target, deadline };
  };
  if (!p[2] && method === "GET") return J(await savingsOut(db, email, today));
  if (!p[2] && method === "POST") {
    const c = clean(body || {}); if (c.error) return err(400, "invalid_goal", c.error);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM savings_goals WHERE user_email=? AND deleted_at IS NULL").bind(email).first();
    if (n.n >= 30) return err(400, "too_many", "Up to 30 goals.");
    let start = 0;
    if (body.saved !== undefined && body.saved !== "") { start = money(body.saved); if (!start || start < 0) return err(400, "invalid_amount", "Already saved must be above 0."); }
    const id = uid("sav");
    await run("INSERT INTO savings_goals (id,user_email,name,target_satang,deadline,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", id, email, c.name, c.target, c.deadline, t, t);
    if (start) await run("INSERT INTO savings_deposits (id,user_email,goal_id,amount_satang,day,created_at) VALUES (?,?,?,?,?,?)", uid("sdp"), email, id, start, today, t);
    await log("user", "savings_goal_create", "savings_goal", id);
    return J(await savingsOut(db, email, today), 201);
  }
  const g = p[2] && await db.prepare("SELECT * FROM savings_goals WHERE id=? AND user_email=? AND deleted_at IS NULL").bind(p[2], email).first();
  if (!g) return err(404, "not_found", "Goal not found.");
  if (!p[3] && method === "PATCH") {
    const c = clean(body || {}, g); if (c.error) return err(400, "invalid_goal", c.error);
    await run("UPDATE savings_goals SET name=?, target_satang=?, deadline=?, updated_at=? WHERE id=? AND user_email=?", c.name, c.target, c.deadline, t, g.id, email);
    await log("user", "savings_goal_edit", "savings_goal", g.id);
    return J(await savingsOut(db, email, today));
  }
  if (p[3] === "deposit" && method === "POST") {
    const a = money(body?.amount); if (!a) return err(400, "invalid_amount", "Enter an amount (use − to take money out).");
    const day = body.day || today; if (!validDay(day) || day > today) return err(400, "invalid_day", "The date can't be in the future.");
    const cur = (await db.prepare("SELECT COALESCE(SUM(amount_satang),0) AS s FROM savings_deposits WHERE user_email=? AND goal_id=?").bind(email, g.id).first()).s;
    if (cur + a < 0) return err(400, "below_zero", "That is more than what is saved in this goal.");
    await run("INSERT INTO savings_deposits (id,user_email,goal_id,amount_satang,day,created_at) VALUES (?,?,?,?,?,?)", uid("sdp"), email, g.id, a, day, t);
    await log("user", a > 0 ? "savings_deposit" : "savings_withdraw", "savings_goal", g.id);
    return J(await savingsOut(db, email, today));
  }
  if (!p[3] && method === "DELETE") {
    if (body?.confirm !== true) return err(428, "confirmation_required", "Please confirm the delete.");
    await run("UPDATE savings_goals SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", t, t, g.id, email);
    await log("user", "savings_goal_delete", "savings_goal", g.id);
    return J(await savingsOut(db, email, today));
  }
  return err(404, "not_found", "Endpoint not found.");
}

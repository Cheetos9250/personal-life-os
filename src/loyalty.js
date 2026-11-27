// Loyalty points tracker (manual entry: these apps have no public API). Programs, an earn/redeem log, reward goals,
// expiry reminders and "what can I redeem now". Every query is scoped to the signed-in user. The full member number is
// never stored (only the last 4 characters) and never written to the activity log or Telegram.
const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const bkkDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const validDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= "2100-12-31";
const text = (v, n) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const MAX_PROGRAMS = 40, MAX_REWARDS = 20, MAX_POINTS = 100_000_000;
export const REMIND_DAYS = [30, 14, 7, 3, 1, 0];

/** Common Thai programs offered as one-tap starters. baht_per_point is only a rough estimate: the owner edits it. */
export const PRESETS = [
  { name: "AIS Points", baht_per_point: 0.1 },
  { name: "True Points", baht_per_point: 0.1 },
  { name: "dtac Rewards", baht_per_point: 0.1 },
  { name: "PTT Blue Card", baht_per_point: 0.1 },
  { name: "Bangchak Fuel Card", baht_per_point: 0.1 },
  { name: "Shell Club Smart", baht_per_point: 0.1 },
  { name: "Caltex Starcard", baht_per_point: 0.1 },
  { name: "The 1", baht_per_point: 0.1 },
  { name: "7-Eleven All Member", baht_per_point: 0.1 },
  { name: "K PLUS point", baht_per_point: 0.1 },
  { name: "Shopee Coins", baht_per_point: 0.01, unit: "coins" },
  { name: "Grab Rewards", baht_per_point: 0.1 },
  { name: "Lotus's Points", baht_per_point: 0.1 },
  { name: "Big C Card", baht_per_point: 0.1 },
  { name: "Airline miles", baht_per_point: 0.5, unit: "miles" },
];

export const maskMember = (last4) => (last4 ? `•••• ${last4}` : null);
const last4Of = (v) => { const s = String(v ?? "").replace(/[\s-]/g, ""); return s ? s.slice(-4) : null; };
const baht2 = (n) => Math.round(n * 100) / 100;

/** The reminder stage (30/14/7/3/1/0 days) a program is in today, or null. */
export const expiryStage = (days) => (days == null || days < 0 ? null : REMIND_DAYS.find((s, i) => days <= s && (REMIND_DAYS[i + 1] === undefined || days > REMIND_DAYS[i + 1])) ?? null);

export function programView(p, balance, rewards, today = bkkDay()) {
  const days = p.expires_on ? daysBetween(today, p.expires_on) : null;
  const atRisk = p.expires_on && days != null && days >= 0 ? Math.min(balance, p.expiring_points ?? balance) : 0;
  const rw = rewards.map((r) => ({ id: r.id, title: r.title, cost_points: r.cost_points, note: r.note,
    can_redeem: balance >= r.cost_points, short_by: Math.max(0, r.cost_points - balance), progress: Math.min(100, Math.round((balance / r.cost_points) * 100)) }))
    .sort((a, b) => Number(b.can_redeem) - Number(a.can_redeem) || a.short_by - b.short_by);
  return { id: p.id, name: p.name, unit: p.unit, member: maskMember(p.member_last4), baht_per_point: p.baht_per_point, expires_on: p.expires_on,
    expiring_points: p.expiring_points, note: p.note, balance, value_thb: baht2(balance * p.baht_per_point),
    days_left: days, expired: days != null && days < 0 && p.expires_on != null, at_risk_points: atRisk, at_risk_thb: baht2(atRisk * p.baht_per_point),
    rewards: rw, redeemable: rw.filter((r) => r.can_redeem).length };
}

async function loadAll(db, email, today) {
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const progs = await all("SELECT * FROM loyalty_programs WHERE user_email=? AND deleted_at IS NULL ORDER BY created_at", email);
  const bal = new Map((await all("SELECT program_id, COALESCE(SUM(delta),0) AS b FROM loyalty_log WHERE user_email=? AND deleted_at IS NULL GROUP BY program_id", email)).map((r) => [r.program_id, r.b]));
  const rewards = await all("SELECT * FROM loyalty_rewards WHERE user_email=? AND deleted_at IS NULL ORDER BY cost_points", email);
  return progs.map((p) => programView(p, bal.get(p.id) || 0, rewards.filter((r) => r.program_id === p.id), today));
}

/** Small read-only summary for Today / Telegram. */
export async function loyaltySummary(db, email, today = bkkDay()) {
  const ps = await loadAll(db, email, today);
  return { programs: ps.length, total_value_thb: baht2(ps.reduce((a, p) => a + p.value_thb, 0)),
    redeemable: ps.reduce((a, p) => a + p.redeemable, 0), expiring_soon: ps.filter((p) => p.at_risk_points > 0 && p.days_left <= 30).length };
}

const PROMO_STAGES = [7, 3, 1, 0];
export const promoView = (r, programName, today = bkkDay()) => {
  const days = r.expires_on ? daysBetween(today, r.expires_on) : null;
  return { id: r.id, program_id: r.program_id, brand: r.brand, program: programName || null, title: r.title, conditions: r.conditions, expires_on: r.expires_on, link: r.link,
    days_left: days, state: r.status !== "open" ? r.status : days != null && days < 0 ? "expired" : days != null && days <= 7 ? "ending" : "open" };
};
async function loadPromos(db, email, today) {
  const names = new Map((await db.prepare("SELECT id,name FROM loyalty_programs WHERE user_email=? AND deleted_at IS NULL").bind(email).all()).results.map((p) => [p.id, p.name]));
  const rows = (await db.prepare("SELECT * FROM loyalty_promos WHERE user_email=? AND deleted_at IS NULL").bind(email).all()).results;
  const rank = { ending: 0, open: 0, claimed: 1, skipped: 2, expired: 2 };
  return rows.map((r) => promoView(r, names.get(r.program_id), today)).sort((a, b) => rank[a.state] - rank[b.state] || (a.expires_on || "9999").localeCompare(b.expires_on || "9999") || a.brand.localeCompare(b.brand));
}
/** Telegram reminders for open promotions: 7/3/1 days before the deadline and on the day. Names only, no link. */
export async function promoReminders(db, email, today = bkkDay()) {
  const out = [];
  for (const r of await loadPromos(db, email, today)) {
    if (r.state !== "open" && r.state !== "ending") continue;
    const stage = r.days_left == null ? null : PROMO_STAGES.find((s, i) => r.days_left <= s && (PROMO_STAGES[i + 1] === undefined || r.days_left > PROMO_STAGES[i + 1]));
    if (stage == null) continue;
    out.push({ key: `loyalty:promo:${r.id}:${r.expires_on}:${stage}`, text: `🎉 ${r.brand}: "${r.title}" ${r.days_left === 0 ? "ends today" : `ends in ${r.days_left} day${r.days_left === 1 ? "" : "s"}`}. Sign up or claim it in Life OS → Money → Points & rewards.` });
  }
  return out;
}

/** Telegram reminders: points about to expire (30/14/7/3/1/0 days, once per stage and date) and a reward that just became affordable. */
export async function loyaltyReminders(db, email, today = bkkDay()) {
  const out = [];
  for (const p of await loadAll(db, email, today)) {
    const stage = expiryStage(p.days_left);
    if (stage != null && p.at_risk_points > 0) {
      const can = p.rewards.filter((r) => r.can_redeem);
      out.push({ key: `loyalty:exp:${p.id}:${p.expires_on}:${stage}`,
        text: `⭐ ${p.name}: ${p.at_risk_points.toLocaleString("en-US")} ${p.unit} (≈ ฿${p.at_risk_thb.toLocaleString("en-US")}) ${p.days_left === 0 ? "expire today" : `expire in ${p.days_left} day${p.days_left === 1 ? "" : "s"}`}.${can.length ? ` You can redeem now: ${can.slice(0, 3).map((r) => r.title).join(", ")}.` : " Use them before then."}` });
    }
    for (const r of p.rewards) if (r.can_redeem) out.push({ key: `loyalty:afford:${r.id}`, text: `🎁 ${p.name}: you have enough for "${r.title}" (${r.cost_points.toLocaleString("en-US")} ${p.unit}). Redeem it in the store or app, then log it in Life OS → Money → Points.` });
  }
  out.push(...(await promoReminders(db, email, today)));
  return out;
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9฀-๿]+/g, "");
/** Find the program a Telegram word refers to: exact name first, then a name that starts with / contains it. */
export function matchProgram(programs, word) {
  const w = norm(word); if (!w) return { error: "none" };
  const exact = programs.filter((p) => norm(p.name) === w);
  if (exact.length === 1) return { program: exact[0] };
  const part = programs.filter((p) => norm(p.name).startsWith(w) || norm(p.name).includes(w));
  if (part.length === 1) return { program: part[0] };
  return { error: part.length ? "several" : "none", options: part };
}
/** "/points ais +120" → {word:"ais", op:"+", n:120}; "ais 3,400" sets the balance; null = just list. */
export function parsePointsArgs(arg) {
  const s = String(arg || "").trim(); if (!s) return null;
  const m = /^(.*?)\s*([+\-=]?)\s*(\d[\d,]*)$/.exec(s);
  if (!m || !m[1].trim()) return { error: "format" };
  const n = Number(m[3].replace(/,/g, ""));
  if (!Number.isSafeInteger(n) || n > MAX_POINTS) return { error: "format" };
  return { word: m[1].trim(), op: m[2] || "=", n };
}

export const pointsList = (ps) => ps.length ? ps.map((p) => `⭐ ${p.name}: ${p.balance.toLocaleString("en-US")} ${p.unit} (≈ ฿${p.value_thb.toLocaleString("en-US")})${p.at_risk_points ? ` · ${p.days_left}d to expiry` : ""}${p.redeemable ? ` · 🎁 ${p.redeemable} reward${p.redeemable === 1 ? "" : "s"} ready` : ""}`).join("\n")
  : "No programs yet. Add one in Life OS → Money → Points & rewards.";

export async function handleLoyaltyApi(db, email, method, p, body, log = async () => {}) {
  const today = bkkDay();
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const out = async (status = 200) => {
    const ps = await loadAll(db, email, today);
    const recent = await all("SELECT l.id, l.program_id, l.delta, l.kind, l.day, l.note, l.transaction_id FROM loyalty_log l WHERE l.user_email=? AND l.deleted_at IS NULL ORDER BY l.day DESC, l.created_at DESC LIMIT 60", email);
    return J({ today, presets: PRESETS, programs: ps, log: recent, promos: await loadPromos(db, email, today),
      total_value_thb: baht2(ps.reduce((a, x) => a + x.value_thb, 0)), at_risk_thb: baht2(ps.reduce((a, x) => a + x.at_risk_thb, 0)), redeemable: ps.reduce((a, x) => a + x.redeemable, 0) }, status);
  };
  const cleanProgram = (b, cur = {}) => {
    const name = b.name !== undefined ? text(b.name, 60) : cur.name;
    if (!name) return { error: "Give the program a name (up to 60 characters)." };
    const rate = b.baht_per_point !== undefined ? Number(b.baht_per_point) : cur.baht_per_point ?? 0.1;
    if (!Number.isFinite(rate) || rate < 0 || rate > 1000) return { error: "Value per point must be a number from 0 to 1000 baht." };
    const expires = b.expires_on !== undefined ? (b.expires_on || null) : cur.expires_on ?? null;
    if (expires && !validDay(expires)) return { error: "Invalid expiry date." };
    let ep = b.expiring_points !== undefined ? (b.expiring_points === null || b.expiring_points === "" ? null : Number(b.expiring_points)) : cur.expiring_points ?? null;
    if (ep != null && (!Number.isInteger(ep) || ep < 0 || ep > MAX_POINTS)) return { error: "Expiring points must be a whole number." };
    if (!expires) ep = null;
    return { name, rate, expires, ep, unit: b.unit !== undefined ? (text(b.unit, 12) || "points") : cur.unit || "points",
      last4: b.member_number !== undefined ? last4Of(b.member_number) : cur.member_last4 ?? null,
      note: b.note !== undefined ? (text(b.note, 200) || null) : cur.note ?? null };
  };
  const addLog = async (programId, delta, kind, b, rewardId = null) => {
    const day = b.day || today;
    if (!validDay(day) || day > today) return { error: "Invalid date." };
    let tx = null;
    if (b.transaction_id) {
      tx = String(b.transaction_id);
      if (!(await first("SELECT 1 AS x FROM transactions WHERE id=? AND user_email=? AND deleted_at IS NULL", tx, email))) return { error: "That expense was not found." };
    }
    const id = uid("lyl");
    await run("INSERT INTO loyalty_log (id,user_email,program_id,delta,kind,day,note,transaction_id,reward_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)", id, email, programId, delta, kind, day, text(b.note, 120) || null, tx, rewardId, nowIso());
    await log("user", `loyalty_${kind}`, "loyalty", id);
    return { id };
  };

  if (p[1] !== "loyalty") return err(404, "not_found", "Endpoint not found.");
  if (!p[2] && method === "GET") return out();
  if (p[2] === "promos") {
    const clean = (b, cur = {}) => {
      const title = b.title !== undefined ? text(b.title, 120) : cur.title;
      if (!title) return { error: "Describe the promotion (up to 120 characters)." };
      let programId = b.program_id !== undefined ? (b.program_id || null) : cur.program_id ?? null;
      let brand = b.brand !== undefined ? text(b.brand, 60) : cur.brand;
      if (programId) return { title, programId, brand, check: true };
      if (!brand) return { error: "Name the brand or pick one of your programs." };
      const expires = b.expires_on !== undefined ? (b.expires_on || null) : cur.expires_on ?? null;
      return { title, programId: null, brand, expires };
    };
    const fields = async (b, cur = {}) => {
      const c = clean(b, cur); if (c.error) return c;
      if (c.programId) {
        const pr = await first("SELECT name FROM loyalty_programs WHERE id=? AND user_email=? AND deleted_at IS NULL", c.programId, email);
        if (!pr) return { error: "Program not found." };
        c.brand = pr.name;
      }
      c.expires = b.expires_on !== undefined ? (b.expires_on || null) : cur.expires_on ?? null;
      if (c.expires && !validDay(c.expires)) return { error: "Invalid deadline." };
      c.link = b.link !== undefined ? (String(b.link ?? "").trim() || null) : cur.link ?? null;
      if (c.link && !(/^https?:\/\/[^\s]+$/i.test(c.link) && c.link.length <= 300)) return { error: "The link must start with http:// or https://." };
      c.conditions = b.conditions !== undefined ? (text(b.conditions, 300) || null) : cur.conditions ?? null;
      return c;
    };
    if (!p[3] && method === "POST") {
      const c = await fields(body || {}); if (c.error) return err(400, "invalid_promo", c.error);
      if ((await first("SELECT COUNT(*) AS n FROM loyalty_promos WHERE user_email=? AND deleted_at IS NULL", email)).n >= 200) return err(400, "too_many", "Up to 200 promotions.");
      const id = uid("lyo"), t = nowIso();
      await run("INSERT INTO loyalty_promos (id,user_email,program_id,brand,title,conditions,expires_on,link,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", id, email, c.programId, c.brand, c.title, c.conditions, c.expires, c.link, t, t);
      await log("user", "loyalty_promo_create", "loyalty", id);
      return out(201);
    }
    const row = p[3] && (await first("SELECT * FROM loyalty_promos WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
    if (!row) return err(404, "not_found", "Promotion not found.");
    if (!p[4] && method === "PATCH") {
      const c = await fields(body || {}, row); if (c.error) return err(400, "invalid_promo", c.error);
      let status = row.status;
      if (body?.status !== undefined) { if (!["open", "claimed", "skipped"].includes(body.status)) return err(400, "invalid_promo", "Status must be open, claimed or skipped."); status = body.status; }
      await run("UPDATE loyalty_promos SET program_id=?, brand=?, title=?, conditions=?, expires_on=?, link=?, status=?, updated_at=? WHERE id=? AND user_email=?", c.programId, c.brand, c.title, c.conditions, c.expires, c.link, status, nowIso(), row.id, email);
      return out();
    }
    if (!p[4] && method === "DELETE") {
      await run("UPDATE loyalty_promos SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), row.id, email);
      await log("user", "loyalty_promo_delete", "loyalty", row.id);
      return out();
    }
    return err(405, "method_not_allowed", "Not supported.");
  }
  if (p[2] !== "programs") return err(404, "not_found", "Endpoint not found.");

  if (!p[3] && method === "POST") {
    const c = cleanProgram(body || {}); if (c.error) return err(400, "invalid_program", c.error);
    if ((await first("SELECT COUNT(*) AS n FROM loyalty_programs WHERE user_email=? AND deleted_at IS NULL", email)).n >= MAX_PROGRAMS) return err(400, "too_many", `Up to ${MAX_PROGRAMS} programs.`);
    const id = uid("lyp"), t = nowIso();
    await run("INSERT INTO loyalty_programs (id,user_email,name,unit,member_last4,baht_per_point,expires_on,expiring_points,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", id, email, c.name, c.unit, c.last4, c.rate, c.expires, c.ep, c.note, t, t);
    await log("user", "loyalty_program_create", "loyalty", id);
    const start = body?.balance;
    if (start !== undefined && start !== null && start !== "") {
      const n = Number(start);
      if (!Number.isInteger(n) || n < 0 || n > MAX_POINTS) return err(400, "invalid_points", "Points must be a whole number from 0 up.");
      if (n > 0) await addLog(id, n, "adjust", { note: "Starting balance" });
    }
    return out(201);
  }
  const prog = p[3] && (await first("SELECT * FROM loyalty_programs WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
  if (!prog) return err(404, "not_found", "Program not found.");
  const balance = async () => (await first("SELECT COALESCE(SUM(delta),0) AS b FROM loyalty_log WHERE user_email=? AND program_id=? AND deleted_at IS NULL", email, prog.id)).b;

  if (!p[4] && method === "PATCH") {
    const c = cleanProgram(body || {}, prog); if (c.error) return err(400, "invalid_program", c.error);
    await run("UPDATE loyalty_programs SET name=?, unit=?, member_last4=?, baht_per_point=?, expires_on=?, expiring_points=?, note=?, updated_at=? WHERE id=? AND user_email=?", c.name, c.unit, c.last4, c.rate, c.expires, c.ep, c.note, nowIso(), prog.id, email);
    await log("user", "loyalty_program_edit", "loyalty", prog.id);
    return out();
  }
  if (!p[4] && method === "DELETE") {
    await run("UPDATE loyalty_programs SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), prog.id, email);
    await run("UPDATE loyalty_promos SET program_id=NULL, updated_at=? WHERE program_id=? AND user_email=?", nowIso(), prog.id, email);
    await log("user", "loyalty_program_delete", "loyalty", prog.id);
    return out();
  }
  // Points movements: {kind: earn|redeem|expire, points} or {set_balance}
  if (p[4] === "points" && method === "POST") {
    const b = body || {};
    if (b.set_balance !== undefined) {
      const target = Number(b.set_balance);
      if (!Number.isInteger(target) || target < 0 || target > MAX_POINTS) return err(400, "invalid_points", "Balance must be a whole number from 0 up.");
      const diff = target - (await balance());
      if (diff !== 0) { const r = await addLog(prog.id, diff, "adjust", { ...b, note: b.note || "Balance set" }); if (r.error) return err(400, "invalid_log", r.error); }
      return out();
    }
    const n = Number(b.points);
    if (!["earn", "redeem", "expire"].includes(b.kind)) return err(400, "invalid_log", "Kind must be earn, redeem or expire.");
    if (!Number.isInteger(n) || n <= 0 || n > MAX_POINTS) return err(400, "invalid_points", "Points must be a whole number above 0.");
    if (b.kind !== "earn" && n > (await balance())) return err(400, "not_enough", "You don't have that many points.");
    const r = await addLog(prog.id, b.kind === "earn" ? n : -n, b.kind, b);
    if (r.error) return err(400, "invalid_log", r.error);
    return out(201);
  }
  if (p[4] === "points" && p[5] && method === "DELETE") {
    const row = await first("SELECT id FROM loyalty_log WHERE id=? AND program_id=? AND user_email=? AND deleted_at IS NULL", p[5], prog.id, email);
    if (!row) return err(404, "not_found", "Entry not found.");
    await run("UPDATE loyalty_log SET deleted_at=? WHERE id=? AND user_email=?", nowIso(), row.id, email);
    await log("user", "loyalty_log_delete", "loyalty", row.id);
    return out();
  }
  // Reward goals
  if (p[4] === "rewards" && !p[5] && method === "POST") {
    const title = text(body?.title, 80), cost = Number(body?.cost_points);
    if (!title) return err(400, "invalid_reward", "Give the reward a name (up to 80 characters).");
    if (!Number.isInteger(cost) || cost <= 0 || cost > MAX_POINTS) return err(400, "invalid_reward", "Cost must be a whole number of points above 0.");
    if ((await first("SELECT COUNT(*) AS n FROM loyalty_rewards WHERE user_email=? AND program_id=? AND deleted_at IS NULL", email, prog.id)).n >= MAX_REWARDS) return err(400, "too_many", `Up to ${MAX_REWARDS} rewards per program.`);
    const t = nowIso();
    await run("INSERT INTO loyalty_rewards (id,user_email,program_id,title,cost_points,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)", uid("lyr"), email, prog.id, title, cost, text(body?.note, 200) || null, t, t);
    return out(201);
  }
  if (p[4] === "rewards" && p[5]) {
    const rw = await first("SELECT * FROM loyalty_rewards WHERE id=? AND program_id=? AND user_email=? AND deleted_at IS NULL", p[5], prog.id, email);
    if (!rw) return err(404, "not_found", "Reward not found.");
    if (p[6] === "redeem" && method === "POST") {
      if ((await balance()) < rw.cost_points) return err(400, "not_enough", "Not enough points yet.");
      const r = await addLog(prog.id, -rw.cost_points, "redeem", { ...(body || {}), note: body?.note || rw.title }, rw.id);
      if (r.error) return err(400, "invalid_log", r.error);
      return out(201);
    }
    if (!p[6] && method === "DELETE") {
      await run("UPDATE loyalty_rewards SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), rw.id, email);
      return out();
    }
  }
  return err(405, "method_not_allowed", "Not supported.");
}

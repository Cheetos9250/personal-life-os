// Life modules: habits, journal, long-term goals, skincare (routine, products, skin progress), and the
// daily/weekly summary shown on Today and Progress. Every query is scoped to the signed-in user.
import { googleView } from "./googlefeed.js";
import { planSummary } from "./plan.js";
const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);

export const bkkDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
export function addDays(day, n) { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d) => typeof d === "string" && ISO_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01";
const text = (v, n) => String(v ?? "").trim().slice(0, n);
const optText = (v, n) => text(v, n) || null;
const intIn = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

export const SKIN_KINDS = ["cleanser", "toner", "serum", "moisturiser", "sunscreen", "treatment", "mask", "other"];
export const SKIN_CONCERNS = ["acne", "dryness", "oiliness", "redness", "dark spots", "irritation"];
const MAX_PHOTO = 1_500_000; // data URL characters (~1.1 MB JPEG); the client sends ~150-300 KB.
const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Current streak (ending today, or yesterday if today is not ticked yet) and best streak. */
/** Habit heatmap: for the last `weeks` weeks (ending today), how many habits were done each day. Pure. */
export function heatmap(daysPerHabit, today, weeks = 12) {
  const n = weeks * 7, days = Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));
  const idx = new Map(days.map((d, i) => [d, i])), counts = new Array(n).fill(0);
  for (const list of daysPerHabit) for (const d of new Set(list)) { const i = idx.get(d); if (i !== undefined) counts[i]++; }
  return { days, counts, total: daysPerHabit.length };
}

export function streaks(days, today) {
  const set = new Set(days);
  let cur = 0, d = set.has(today) ? today : addDays(today, -1);
  while (set.has(d)) { cur++; d = addDays(d, -1); }
  let best = 0, run = 0, prev = null;
  for (const x of [...set].sort()) { run = prev && addDays(prev, 1) === x ? run + 1 : 1; best = Math.max(best, run); prev = x; }
  return { streak: cur, best };
}

const goalView = (g) => {
  const steps = JSON.parse(g.steps || "[]");
  const progress = steps.length ? Math.round((steps.filter((s) => s.done).length / steps.length) * 100) : g.progress;
  return { id: g.id, title: g.title, why: g.why, target_date: g.target_date, status: g.status, steps, progress, manual_progress: g.progress, created_at: g.created_at, updated_at: g.updated_at };
};
const cleanSteps = (v) => (Array.isArray(v) ? v.slice(0, 30).map((s) => ({ text: text(s?.text, 140), done: s?.done === true })).filter((s) => s.text) : null);
const skinLogView = (r) => r && ({ day: r.day, am: !!r.am, pm: !!r.pm, rating: r.rating, concerns: JSON.parse(r.concerns || "[]"), note: r.note });
const productView = (r) => ({ id: r.id, name: r.name, kind: r.kind, slot: r.slot, opened_at: r.opened_at, note: r.note, active: !!r.active });

export async function handleLifeApi(db, email, method, p, body, url, log = async () => {}) {
  const today = bkkDay();
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const confirmOk = () => body?.confirm === true;

  // ---------- Habits ----------
  if (p[1] === "habits") {
    const habitsOut = async () => {
      const habits = await all("SELECT id,name,created_at FROM habits WHERE user_email=? AND archived_at IS NULL ORDER BY created_at", email);
      const checks = await all("SELECT habit_id, day FROM habit_checks WHERE user_email=? AND day >= ?", email, addDays(today, -400));
      const by = new Map();
      for (const c of checks) { if (!by.has(c.habit_id)) by.set(c.habit_id, []); by.get(c.habit_id).push(c.day); }
      const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
      return { today, week, heat: heatmap(habits.map((h) => by.get(h.id) || []), today), habits: habits.map((h) => {
        const days = by.get(h.id) || [];
        return { id: h.id, name: h.name, done: week.filter((d) => days.includes(d)), ...streaks(days, today) };
      }) };
    };
    if (!p[2] && method === "GET") return J(await habitsOut());
    if (!p[2] && method === "POST") {
      const name = text(body.name, 60);
      if (!name) return err(400, "invalid_name", "Give the habit a name (up to 60 characters).");
      const n = await first("SELECT COUNT(*) AS n FROM habits WHERE user_email=? AND archived_at IS NULL", email);
      if (n.n >= 30) return err(400, "too_many", "Up to 30 habits.");
      const id = uid("hab"), t = nowIso();
      await run("INSERT INTO habits (id,user_email,name,created_at,updated_at) VALUES (?,?,?,?,?)", id, email, name, t, t);
      await log("user", "habit_create", "habit", id);
      return J(await habitsOut(), 201);
    }
    const h = p[2] && (await first("SELECT * FROM habits WHERE id=? AND user_email=? AND archived_at IS NULL", p[2], email));
    if (!h) return err(404, "not_found", "Habit not found.");
    if (p[3] === "check" && method === "POST") {
      const day = body.day || today;
      if (!validDay(day) || day > today || day < addDays(today, -6)) return err(400, "invalid_day", "You can tick the last 7 days only.");
      if (body.done === false) await run("DELETE FROM habit_checks WHERE user_email=? AND habit_id=? AND day=?", email, h.id, day);
      else await run("INSERT OR IGNORE INTO habit_checks (user_email,habit_id,day,created_at) VALUES (?,?,?,?)", email, h.id, day, nowIso());
      return J(await habitsOut());
    }
    if (!p[3] && method === "PATCH") {
      const name = text(body.name, 60);
      if (!name) return err(400, "invalid_name", "Give the habit a name (up to 60 characters).");
      await run("UPDATE habits SET name=?, updated_at=? WHERE id=? AND user_email=?", name, nowIso(), h.id, email);
      return J(await habitsOut());
    }
    if (!p[3] && method === "DELETE") {
      if (!confirmOk()) return err(428, "confirmation_required", "Please confirm.");
      await run("UPDATE habits SET archived_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), h.id, email);
      await log("user", "habit_archive", "habit", h.id);
      return J(await habitsOut());
    }
  }

  // ---------- Journal ----------
  if (p[1] === "journal") {
    const view = (r) => ({ id: r.id, day: r.day, mood: r.mood, text: r.text, created_at: r.created_at, updated_at: r.updated_at });
    if (!p[2] && method === "GET") {
      const q = text(url.searchParams.get("q"), 100);
      let sql = "SELECT * FROM journal_entries WHERE user_email=? AND deleted_at IS NULL"; const args = [email];
      // instr, not LIKE: D1 refuses a LIKE pattern over 50 bytes, which is only 16 Thai letters.
      if (q) { sql += " AND instr(lower(text), lower(?)) > 0"; args.push(q); }
      const rows = await all(`${sql} ORDER BY day DESC, created_at DESC LIMIT 100`, ...args);
      return J({ today, entries: rows.map(view) });
    }
    const clean = (b, cur = {}) => {
      const t = b.text !== undefined ? text(b.text, 5000) : cur.text;
      const day = b.day !== undefined ? b.day : cur.day || today;
      const mood = b.mood === undefined ? (cur.mood ?? null) : b.mood === null ? null : intIn(b.mood, 1, 5);
      if (!t) return { error: "Write something first (up to 5000 characters)." };
      if (!validDay(day) || day > today) return { error: "Invalid date." };
      if (b.mood !== undefined && b.mood !== null && mood === null) return { error: "Mood is 1 to 5." };
      return { text: t, day, mood };
    };
    if (!p[2] && method === "POST") {
      const c = clean(body); if (c.error) return err(400, "invalid_entry", c.error);
      const id = uid("jrn"), t = nowIso();
      await run("INSERT INTO journal_entries (id,user_email,day,mood,text,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", id, email, c.day, c.mood, c.text, t, t);
      await log("user", "journal_create", "journal", id);
      return J({ entry: view(await first("SELECT * FROM journal_entries WHERE id=?", id)) }, 201);
    }
    const r = p[2] && (await first("SELECT * FROM journal_entries WHERE id=? AND user_email=? AND deleted_at IS NULL", p[2], email));
    if (!r) return err(404, "not_found", "Entry not found.");
    if (!p[3] && method === "PATCH") {
      const c = clean(body, r); if (c.error) return err(400, "invalid_entry", c.error);
      await run("UPDATE journal_entries SET text=?, day=?, mood=?, updated_at=? WHERE id=? AND user_email=?", c.text, c.day, c.mood, nowIso(), r.id, email);
      return J({ entry: view(await first("SELECT * FROM journal_entries WHERE id=?", r.id)) });
    }
    if (!p[3] && method === "DELETE") {
      if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
      await run("UPDATE journal_entries SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), r.id, email);
      await log("user", "journal_delete", "journal", r.id);
      return J({ id: r.id, status: "deleted" });
    }
  }

  // ---------- Long-term goals ----------
  if (p[1] === "goals") {
    if (!p[2] && method === "GET") {
      const rows = await all("SELECT * FROM goals WHERE user_email=? AND deleted_at IS NULL ORDER BY status='active' DESC, target_date IS NULL, target_date, created_at", email);
      return J({ today, goals: rows.map(goalView) });
    }
    const clean = (b, cur = {}) => {
      const title = b.title !== undefined ? text(b.title, 120) : cur.title;
      if (!title) return { error: "Give the goal a title (up to 120 characters)." };
      const target = b.target_date !== undefined ? (b.target_date || null) : (cur.target_date ?? null);
      if (target && !validDay(target)) return { error: "Invalid target date." };
      const status = b.status !== undefined ? b.status : cur.status || "active";
      if (!["active", "done", "dropped"].includes(status)) return { error: "Invalid status." };
      const progress = b.progress !== undefined ? intIn(b.progress, 0, 100) : (cur.progress ?? 0);
      if (progress === null) return { error: "Progress is 0 to 100." };
      const steps = b.steps !== undefined ? cleanSteps(b.steps) : JSON.parse(cur.steps || "[]");
      if (!steps) return { error: "Invalid steps." };
      return { title, why: b.why !== undefined ? optText(b.why, 1000) : (cur.why ?? null), target, status, progress, steps: JSON.stringify(steps) };
    };
    if (!p[2] && method === "POST") {
      const c = clean(body); if (c.error) return err(400, "invalid_goal", c.error);
      const id = uid("gol"), t = nowIso();
      await run("INSERT INTO goals (id,user_email,title,why,target_date,status,progress,steps,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", id, email, c.title, c.why, c.target, c.status, c.progress, c.steps, t, t);
      await log("user", "goal_create", "goal", id);
      return J({ goal: goalView(await first("SELECT * FROM goals WHERE id=?", id)) }, 201);
    }
    const g = p[2] && (await first("SELECT * FROM goals WHERE id=? AND user_email=? AND deleted_at IS NULL", p[2], email));
    if (!g) return err(404, "not_found", "Goal not found.");
    if (!p[3] && method === "PATCH") {
      const c = clean(body, g); if (c.error) return err(400, "invalid_goal", c.error);
      await run("UPDATE goals SET title=?, why=?, target_date=?, status=?, progress=?, steps=?, updated_at=? WHERE id=? AND user_email=?", c.title, c.why, c.target, c.status, c.progress, c.steps, nowIso(), g.id, email);
      if (c.status !== g.status) await log("user", `goal_${c.status}`, "goal", g.id);
      return J({ goal: goalView(await first("SELECT * FROM goals WHERE id=?", g.id)) });
    }
    if (!p[3] && method === "DELETE") {
      if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
      await run("UPDATE goals SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), g.id, email);
      await log("user", "goal_delete", "goal", g.id);
      return J({ id: g.id, status: "deleted" });
    }
  }

  // ---------- Skincare ----------
  if (p[1] === "skin") {
    if (!p[2] && method === "GET") {
      const products = await all("SELECT * FROM skin_products WHERE user_email=? AND deleted_at IS NULL ORDER BY active DESC, slot, created_at", email);
      const logs = await all("SELECT * FROM skin_logs WHERE user_email=? AND day >= ? ORDER BY day", email, addDays(today, -89));
      const photos = await all("SELECT id, day, note FROM skin_photos WHERE user_email=? AND deleted_at IS NULL ORDER BY day, created_at", email);
      return J({ today, kinds: SKIN_KINDS, concerns: SKIN_CONCERNS, products: products.map(productView), logs: logs.map(skinLogView),
        today_log: skinLogView(logs.find((l) => l.day === today)) || { day: today, am: false, pm: false, rating: null, concerns: [], note: null }, photos });
    }
    if (p[2] === "products") {
      const clean = (b, cur = {}) => {
        const name = b.name !== undefined ? text(b.name, 80) : cur.name;
        if (!name) return { error: "Give the product a name (up to 80 characters)." };
        const kind = b.kind !== undefined ? b.kind : cur.kind || "other";
        const slot = b.slot !== undefined ? b.slot : cur.slot || "both";
        if (!SKIN_KINDS.includes(kind) || !["am", "pm", "both"].includes(slot)) return { error: "Invalid type or time." };
        const opened = b.opened_at !== undefined ? (b.opened_at || null) : (cur.opened_at ?? null);
        if (opened && (!validDay(opened) || opened > today)) return { error: "Invalid opened date." };
        const active = b.active !== undefined ? (b.active ? 1 : 0) : (cur.active ?? 1);
        return { name, kind, slot, opened, active, note: b.note !== undefined ? optText(b.note, 300) : (cur.note ?? null) };
      };
      if (!p[3] && method === "POST") {
        const c = clean(body); if (c.error) return err(400, "invalid_product", c.error);
        const id = uid("skp"), t = nowIso();
        await run("INSERT INTO skin_products (id,user_email,name,kind,slot,opened_at,note,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", id, email, c.name, c.kind, c.slot, c.opened, c.note, c.active, t, t);
        return J({ product: productView(await first("SELECT * FROM skin_products WHERE id=?", id)) }, 201);
      }
      const r = p[3] && (await first("SELECT * FROM skin_products WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
      if (!r) return err(404, "not_found", "Product not found.");
      if (method === "PATCH") {
        const c = clean(body, r); if (c.error) return err(400, "invalid_product", c.error);
        await run("UPDATE skin_products SET name=?, kind=?, slot=?, opened_at=?, note=?, active=?, updated_at=? WHERE id=? AND user_email=?", c.name, c.kind, c.slot, c.opened, c.note, c.active, nowIso(), r.id, email);
        return J({ product: productView(await first("SELECT * FROM skin_products WHERE id=?", r.id)) });
      }
      if (method === "DELETE") {
        if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
        await run("UPDATE skin_products SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), r.id, email);
        return J({ id: r.id, status: "deleted" });
      }
    }
    if (p[2] === "log" && method === "PUT") {
      const day = body.day || today;
      if (!validDay(day) || day > today) return err(400, "invalid_day", "Invalid date.");
      const cur = skinLogView(await first("SELECT * FROM skin_logs WHERE user_email=? AND day=?", email, day)) || { am: false, pm: false, rating: null, concerns: [], note: null };
      const rating = body.rating === undefined ? cur.rating : body.rating === null ? null : intIn(body.rating, 1, 5);
      if (body.rating !== undefined && body.rating !== null && rating === null) return err(400, "invalid_rating", "Skin rating is 1 to 5.");
      const concerns = Array.isArray(body.concerns) ? [...new Set(body.concerns.filter((c) => SKIN_CONCERNS.includes(c)))] : cur.concerns;
      const am = typeof body.am === "boolean" ? body.am : cur.am, pm = typeof body.pm === "boolean" ? body.pm : cur.pm;
      const note = body.note !== undefined ? optText(body.note, 500) : cur.note;
      const t = nowIso();
      await run("INSERT INTO skin_logs (user_email,day,am,pm,rating,concerns,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(user_email,day) DO UPDATE SET am=excluded.am, pm=excluded.pm, rating=excluded.rating, concerns=excluded.concerns, note=excluded.note, updated_at=excluded.updated_at",
        email, day, am ? 1 : 0, pm ? 1 : 0, rating, JSON.stringify(concerns), note, t, t);
      return J({ log: skinLogView(await first("SELECT * FROM skin_logs WHERE user_email=? AND day=?", email, day)) });
    }
    if (p[2] === "photos") {
      if (!p[3] && method === "POST") {
        const image = String(body.image || "");
        if (image.length > MAX_PHOTO || !PHOTO_RE.test(image)) return err(400, "invalid_image", "Invalid photo (JPG/PNG/WebP, about 1 MB at most).");
        const day = body.day || today;
        if (!validDay(day) || day > today) return err(400, "invalid_day", "Invalid date.");
        const n = await first("SELECT COUNT(*) AS n FROM skin_photos WHERE user_email=? AND deleted_at IS NULL", email);
        if (n.n >= 300) return err(400, "too_many", "Photo limit reached (300). Delete old photos first.");
        const id = uid("skf");
        await run("INSERT INTO skin_photos (id,user_email,day,image,note,created_at) VALUES (?,?,?,?,?,?)", id, email, day, image, optText(body.note, 200), nowIso());
        await log("user", "skin_photo_add", "skin_photo", id);
        return J({ photo: { id, day, note: optText(body.note, 200) } }, 201);
      }
      const r = p[3] && (await first("SELECT * FROM skin_photos WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
      if (!r) return err(404, "not_found", "Photo not found.");
      if (method === "GET") return J({ id: r.id, day: r.day, note: r.note, image: r.image });
      if (method === "DELETE") {
        if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
        await run("UPDATE skin_photos SET deleted_at=? WHERE id=? AND user_email=?", nowIso(), r.id, email);
        await log("user", "skin_photo_delete", "skin_photo", r.id);
        return J({ id: r.id, status: "deleted" });
      }
    }
  }

  // ---------- Daily + weekly summary ----------
  if (p[1] === "summary" && method === "GET") return J(await buildSummary(db, email, today));

  return err(404, "not_found", "Endpoint not found.");
}

const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

/** Today + last 7 days (vs the 7 days before), read-only. */
// `money` (optional): Money OS /api/summary, or { unavailable: true } when it is down — then money numbers come from
// Money OS (null + money_unavailable when down) and Life OS money tables are not read.
// `clips` (optional): Clips OS /api/summary, or { unavailable: true } when it is down — then clip numbers come from
// Clips OS (null + clips_unavailable when down) and the Life OS clips table is not read.
export async function buildSummary(db, email, today = bkkDay(), { money, clips } = {}) {
  const remote = money !== undefined, down = !!money?.unavailable, mt = money?.today || {}, mw = money?.week || {};
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const from = addDays(today, -6), prevFrom = addDays(today, -13), prevTo = addDays(today, -7);
  const sum = async (dir, a, b) => (await first("SELECT COALESCE(SUM(amount_satang),0) AS s, COUNT(*) AS n FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction=? AND occurred_at>=? AND occurred_at<=?", email, dir, a, b));
  const zero = { s: 0, n: 0 };
  const [spendToday, spendWeek, spendPrev, incomeWeek] = remote ? [zero, zero, zero, zero]
    : await Promise.all([sum("expense", today, today), sum("expense", from, today), sum("expense", prevFrom, prevTo), sum("income", from, today)]);
  const cats = remote ? [] : await all("SELECT category, SUM(amount_satang) AS s FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at>=? AND occurred_at<=? GROUP BY category ORDER BY s DESC LIMIT 3", email, from, today);

  const weekStartIso = new Date(Date.parse(`${from}T00:00:00+07:00`)).toISOString();
  const clipsDown = !!clips?.unavailable, cn = (v) => ({ n: clipsDown ? null : v });
  const [unwatched, clipsSaved, clipsWatched] = clips !== undefined
    ? [cn(clips.clips_unwatched), cn(clips.clips_saved_week), cn(clips.clips_watched_week)]
    : await Promise.all([
      first("SELECT COUNT(*) AS n FROM clips WHERE user_email=? AND deleted_at IS NULL AND status='new'", email),
      first("SELECT COUNT(*) AS n FROM clips WHERE user_email=? AND deleted_at IS NULL AND created_at>=?", email, weekStartIso),
      first("SELECT COUNT(*) AS n FROM clips WHERE user_email=? AND deleted_at IS NULL AND status='done' AND updated_at>=?", email, weekStartIso)]);

  const habits = await all("SELECT id,name FROM habits WHERE user_email=? AND archived_at IS NULL ORDER BY created_at", email);
  const checks = await all("SELECT habit_id, day FROM habit_checks WHERE user_email=? AND day>=?", email, addDays(today, -400));
  const habitRows = habits.map((h) => {
    const days = checks.filter((c) => c.habit_id === h.id).map((c) => c.day);
    return { name: h.name, today: days.includes(today), week: days.filter((d) => d >= from && d <= today).length, ...streaks(days, today) };
  });

  const journal = await all("SELECT day, mood FROM journal_entries WHERE user_email=? AND deleted_at IS NULL AND day>=? AND day<=?", email, from, today);
  const goals = (await all("SELECT * FROM goals WHERE user_email=? AND deleted_at IS NULL AND status='active'", email)).map(goalView);
  const doneGoals = await first("SELECT COUNT(*) AS n FROM goals WHERE user_email=? AND deleted_at IS NULL AND status='done' AND updated_at>=?", email, weekStartIso);
  const skin = await all("SELECT day, am, pm, rating FROM skin_logs WHERE user_email=? AND day>=? AND day<=?", email, prevFrom, today);
  const skinWeek = skin.filter((s) => s.day >= from), skinPrev = skin.filter((s) => s.day < from);
  const skinToday = skin.find((s) => s.day === today);
  const photos = await first("SELECT COUNT(*) AS n FROM skin_photos WHERE user_email=? AND deleted_at IS NULL AND day>=?", email, from);

  const bal = remote ? { n: 0, s: 0 } : await first("SELECT COUNT(*) AS n, COALESCE(SUM(b),0) AS s FROM (SELECT (SELECT s.balance_satang FROM account_balance_snapshots s WHERE s.user_email=a.user_email AND s.account_id=a.id AND s.deleted_at IS NULL ORDER BY s.observed_at DESC, s.rowid DESC LIMIT 1) AS b FROM balance_accounts a WHERE a.user_email=? AND a.archived_at IS NULL) WHERE b IS NOT NULL", email);
  const plan = await planSummary(db, email, today, { money });
  return {
    today: {
      ...plan.today,
      date: today,
      ...(remote ? { spend_thb: down ? null : mt.spend_thb, spend_count: down ? null : mt.spend_count, money_now_thb: down ? null : mt.money_now_thb ?? null, money_unavailable: down }
        : { spend_thb: spendToday.s / 100, spend_count: spendToday.n, money_now_thb: bal.n ? bal.s / 100 : null }),
      google: await googleView(db, email, today),
      clips_unwatched: unwatched.n, ...(clipsDown ? { clips_unavailable: true } : {}),
      habits_done: habitRows.filter((h) => h.today).length, habits_total: habitRows.length,
      journal_written: journal.some((j) => j.day === today),
      skin: { am: !!skinToday?.am, pm: !!skinToday?.pm, rating: skinToday?.rating ?? null },
    },
    week: {
      ...plan.week,
      from, to: today,
      ...(remote ? { spend_thb: down ? null : mw.spend_thb, spend_prev_thb: down ? null : mw.spend_prev_thb, income_thb: down ? null : mw.income_thb, top_categories: down ? [] : mw.top_categories || [] }
        : { spend_thb: spendWeek.s / 100, spend_prev_thb: spendPrev.s / 100, income_thb: incomeWeek.s / 100, top_categories: cats.map((c) => ({ category: c.category, thb: c.s / 100 })) }),
      clips_saved: clipsSaved.n, clips_watched: clipsWatched.n, clips_unwatched: unwatched.n,
      habits: habitRows.map(({ name, week, streak, best }) => ({ name, week, streak, best })),
      habit_rate: habitRows.length ? Math.round((habitRows.reduce((a, h) => a + h.week, 0) / (habitRows.length * 7)) * 100) : null,
      journal_entries: journal.length, journal_days: new Set(journal.map((j) => j.day)).size,
      mood_avg: avg(journal.map((j) => j.mood).filter((m) => m)),
      goals_active: goals.length, goals_avg_progress: goals.length ? Math.round(goals.reduce((a, g) => a + g.progress, 0) / goals.length) : null,
      goals_done: doneGoals.n,
      goals_due_soon: goals.filter((g) => g.target_date && g.target_date <= addDays(today, 30)).map((g) => ({ title: g.title, target_date: g.target_date, progress: g.progress })),
      skin_rating_avg: avg(skinWeek.map((s) => s.rating).filter((r) => r)), skin_rating_prev_avg: avg(skinPrev.map((s) => s.rating).filter((r) => r)),
      skin_routine_days: skinWeek.filter((s) => s.am && s.pm).length, skin_photos: photos.n,
    },
  };
}

// Plan: Quick Inbox, projects and the task board (Backlog / Doing / Done), recurring bills and
// subscriptions (tied into Money), and the daily mood / energy / sleep check-in.
// Every query is scoped to the signed-in user. Nothing here rewrites older rows.
import { studyFeed, syncStudyOs } from "./studyos.js";
const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);

const bkkDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d) => typeof d === "string" && ISO_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= "2100-12-31";
const text = (v, n) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const scale = (v) => (v === null ? null : Number.isInteger(v) && v >= 1 && v <= 5 ? v : undefined);

// Board columns over the existing task statuses (paused tasks sit in Backlog).
export const COLUMN = { todo: "backlog", paused: "backlog", in_progress: "doing", done: "done" };
const TO_STATUS = { backlog: "todo", doing: "in_progress", done: "done" };
export const INBOX_STAGES = ["raw", "exploring", "building"];
export const CYCLES = ["weekly", "monthly", "yearly"];

const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m is 0-based
/** Next charge date after `due`, keeping the original day of the month (31 → end of shorter months). */
export function nextDue(due, cycle, anchor) {
  if (cycle === "weekly") return addDays(due, 7);
  const [y, m] = due.split("-").map(Number);
  const months = cycle === "yearly" ? 12 : 1;
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const day = Math.min(anchor || Number(due.slice(8, 10)), dim(t.getUTCFullYear(), t.getUTCMonth()));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
/** What one bill costs per month on average (for the subscriptions total). */
export const monthlyCost = (b) => (b.cycle === "weekly" ? (b.amount_satang * 52) / 12 : b.cycle === "yearly" ? b.amount_satang / 12 : b.amount_satang);

export const billView = (b, today = bkkDay()) => {
  const days = daysBetween(today, b.next_due);
  return { id: b.id, name: b.name, amount_thb: b.amount_satang / 100, category: b.category, cycle: b.cycle, next_due: b.next_due,
    remind_days: b.remind_days, note: b.note, active: !!b.active, last_paid_at: b.last_paid_at, days_left: days,
    state: !b.active ? "paused" : days < 0 ? "overdue" : days <= b.remind_days ? "due_soon" : "later",
    monthly_thb: Math.round(monthlyCost(b)) / 100 };
};

/** Small, explainable patterns from the last 30 check-ins. */
const dayEnergy = (r) => r.energy_am || r.energy || null;
export function checkinInsights(rows) {
  rows = rows.map((r) => ({ ...r, energy_any: dayEnergy(r) }));
  const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const out = { days: rows.length, mood_avg: avg(rows.map((r) => r.mood).filter(Boolean)), energy_avg: avg(rows.map((r) => r.energy_any).filter(Boolean)),
    water_avg: avg(rows.map((r) => r.water).filter((w) => w != null)),
    sleep_avg: avg(rows.map((r) => r.sleep_hours).filter((h) => h != null)),
    exercise_days: rows.filter((r) => r.exercise === 1).length, exercise_answered: rows.filter((r) => r.exercise != null).length, notes: [] };
  const withBoth = rows.filter((r) => r.sleep_hours != null && r.energy_any);
  const good = withBoth.filter((r) => r.sleep_hours >= 7), short = withBoth.filter((r) => r.sleep_hours < 7);
  if (good.length >= 3 && short.length >= 3) {
    const a = avg(good.map((r) => r.energy_any)), b = avg(short.map((r) => r.energy_any));
    out.notes.push(a > b ? `Energy is ${a}/5 after 7h+ sleep vs ${b}/5 after less.` : a < b ? `Energy was not higher after 7h+ sleep (${a}/5 vs ${b}/5).` : `Energy is about the same after 7h+ sleep and less (${a}/5).`);
  }
  const ex = rows.filter((r) => r.exercise != null && r.mood), moved = ex.filter((r) => r.exercise === 1), rest = ex.filter((r) => r.exercise === 0);
  if (moved.length >= 3 && rest.length >= 3) {
    const a = avg(moved.map((r) => r.mood)), b = avg(rest.map((r) => r.mood));
    out.notes.push(a > b ? `Mood is ${a}/5 on days you exercised vs ${b}/5 on days you did not.` : `Mood was about the same on days you exercised (${a}/5) and did not (${b}/5).`);
  }
  const low = rows.filter((r) => r.energy_any && r.energy_any <= 2).length;
  if (rows.length >= 7 && low >= Math.ceil(rows.length / 3)) out.notes.push(`Low energy (1–2) on ${low} of ${rows.length} days. Worth a look at sleep and load.`);
  return out;
}

export async function handlePlanApi(db, email, method, p, body, url, settings, log = async () => {}, deps = {}) {
  const today = bkkDay();
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const confirmOk = () => body?.confirm === true;
  const ownProject = async (id) => (id ? first("SELECT id, goal_id FROM projects WHERE id=? AND user_email=? AND deleted_at IS NULL", id, email) : null);
  const ownGoal = async (id) => (id ? first("SELECT id FROM goals WHERE id=? AND user_email=? AND deleted_at IS NULL", id, email) : null);

  // ---------- Plan: inbox + projects + board ----------
  if (p[1] === "plan") {
    const planOut = async () => {
      const [inbox, projects, goals, tasks] = await Promise.all([
        all("SELECT id, text, stage, created_at FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL ORDER BY created_at DESC LIMIT 200", email),
        all("SELECT id, name, goal_id, status, created_at FROM projects WHERE user_email=? AND deleted_at IS NULL ORDER BY status='active' DESC, created_at", email),
        all("SELECT id, title FROM goals WHERE user_email=? AND deleted_at IS NULL AND status='active' ORDER BY created_at", email),
        // Open tasks, plus Done from the last 14 days so the Done column stays short.
        all("SELECT id, title, due, priority, status, project_id, goal_id, completed_at, created_at FROM tasks WHERE user_email=? AND deleted_at IS NULL AND (status!='done' OR completed_at >= ?) ORDER BY due IS NULL, due, created_at LIMIT 500",
          email, new Date(Date.parse(`${addDays(today, -13)}T00:00:00+07:00`)).toISOString()),
      ]);
      const counts = await all("SELECT project_id, status, COUNT(*) AS n FROM tasks WHERE user_email=? AND deleted_at IS NULL AND project_id IS NOT NULL GROUP BY project_id, status", email);
      const study = deps.env ? await studyFeed(deps.env, email, deps.ctx, deps.fetch) : { configured: false, tasks: [], exams: [], classes: [] };
      return { today, inbox, goals, study: { ...study, tasks: study.tasks.filter((t) => !t.done), exams: study.exams.filter((x) => x.date >= today) },
        projects: projects.map((pr) => {
          const c = counts.filter((x) => x.project_id === pr.id), total = c.reduce((a, x) => a + x.n, 0), done = c.filter((x) => x.status === "done").reduce((a, x) => a + x.n, 0);
          return { ...pr, tasks_total: total, tasks_done: done, progress: total ? Math.round((done / total) * 100) : 0 };
        }),
        tasks: tasks.map((t) => ({ ...t, due: t.due ? String(t.due).slice(0, 10) : null, column: COLUMN[t.status] || "backlog" })) };
    };
    const cleanLinks = async (b, cur = {}) => {
      const project_id = b.project_id !== undefined ? (b.project_id || null) : (cur.project_id ?? null);
      const goal_id = b.goal_id !== undefined ? (b.goal_id || null) : (cur.goal_id ?? null);
      if (project_id && !(await ownProject(project_id))) return { error: "Project not found." };
      if (goal_id && !(await ownGoal(goal_id))) return { error: "Goal not found." };
      return { project_id, goal_id };
    };
    const cleanDue = (v, cur) => (v === undefined ? cur ?? null : v === null || v === "" ? null : validDay(v) ? v : undefined);

    if (!p[2] && method === "GET") return J(await planOut());
    if (p[2] === "study" && p[3] === "refresh" && method === "POST") {
      if (!deps.env) return err(503, "study_not_configured", "Study OS is not connected.");
      const r = await syncStudyOs(deps.env, email, deps.fetch);
      if (r.error === "not_configured") return err(503, "study_not_configured", "Study OS is not connected yet.");
      return J({ ...(await planOut()), refresh: r });
    }

    // Quick Inbox
    if (p[2] === "inbox") {
      if (!p[3] && method === "POST") {
        const t = String(body.text ?? "").trim().slice(0, 1000);
        if (!t) return err(400, "invalid_text", "Type something to keep (up to 1000 characters).");
        const open = await first("SELECT COUNT(*) AS n FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL", email);
        if (open.n >= 500) return err(400, "too_many", "The inbox is full (500). Sort some items first.");
        const id = uid("ibx");
        await run("INSERT INTO inbox_notes (id,user_email,text,created_at) VALUES (?,?,?,?)", id, email, t, nowIso());
        await log("user", "inbox_add", "inbox_note", id);
        return J(await planOut(), 201);
      }
      const n = p[3] && (await first("SELECT * FROM inbox_notes WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
      if (!n) return err(404, "not_found", "Inbox item not found.");
      if (n.processed_at) return err(409, "already_done", "This item was already sorted.");
      if (p[4] === "task" && method === "POST") {
        const links = await cleanLinks(body); if (links.error) return err(400, "invalid_link", links.error);
        const due = cleanDue(body.due, null); if (due === undefined) return err(400, "invalid_due", "Invalid due date.");
        const id = uid("tsk"), t = nowIso();
        const title = text(body.title ?? n.text, 200) || text(n.text, 200);
        await db.batch([
          db.prepare("INSERT INTO tasks (id,user_email,title,notes,due,priority,status,project_id,goal_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .bind(id, email, title, n.text.length > 200 ? n.text : null, due, "medium", "todo", links.project_id, links.goal_id, "user", "[]", t, t),
          db.prepare("UPDATE inbox_notes SET processed_at=?, task_id=? WHERE id=? AND user_email=?").bind(t, id, n.id, email),
        ]);
        await log("user", "inbox_to_task", "task", id);
        return J(await planOut(), 201);
      }
      if (p[4] === "stage" && method === "POST") {
        const st = String(body.stage ?? "");
        if (!INBOX_STAGES.includes(st)) return err(400, "invalid_stage", "Stage must be raw, exploring or building.");
        await run("UPDATE inbox_notes SET stage=? WHERE id=? AND user_email=?", st, n.id, email);
        await log("user", "inbox_stage", "inbox_note", n.id);
        return J(await planOut());
      }
      if (p[4] === "done" && method === "POST") {
        await run("UPDATE inbox_notes SET processed_at=? WHERE id=? AND user_email=?", nowIso(), n.id, email);
        await log("user", "inbox_sorted", "inbox_note", n.id);
        return J(await planOut());
      }
      if (!p[4] && method === "DELETE") {
        await run("UPDATE inbox_notes SET deleted_at=? WHERE id=? AND user_email=?", nowIso(), n.id, email);
        await log("user", "inbox_delete", "inbox_note", n.id);
        return J(await planOut());
      }
    }

    // Projects
    if (p[2] === "projects") {
      if (!p[3] && method === "POST") {
        const name = text(body.name, 80);
        if (!name) return err(400, "invalid_name", "Give the project a name (up to 80 characters).");
        if (body.goal_id && !(await ownGoal(body.goal_id))) return err(400, "invalid_link", "Goal not found.");
        const n = await first("SELECT COUNT(*) AS n FROM projects WHERE user_email=? AND deleted_at IS NULL AND status='active'", email);
        if (n.n >= 50) return err(400, "too_many", "Up to 50 active projects.");
        const id = uid("prj"), t = nowIso();
        await run("INSERT INTO projects (id,user_email,name,goal_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)", id, email, name, body.goal_id || null, "active", t, t);
        await log("user", "project_create", "project", id);
        return J(await planOut(), 201);
      }
      const pr = p[3] && (await first("SELECT * FROM projects WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
      if (!pr) return err(404, "not_found", "Project not found.");
      if (!p[4] && method === "PATCH") {
        const name = body.name !== undefined ? text(body.name, 80) : pr.name;
        if (!name) return err(400, "invalid_name", "Give the project a name (up to 80 characters).");
        const goal = body.goal_id !== undefined ? (body.goal_id || null) : pr.goal_id;
        if (goal && !(await ownGoal(goal))) return err(400, "invalid_link", "Goal not found.");
        const status = body.status !== undefined ? body.status : pr.status;
        if (!["active", "done"].includes(status)) return err(400, "invalid_status", "Invalid status.");
        await run("UPDATE projects SET name=?, goal_id=?, status=?, updated_at=? WHERE id=? AND user_email=?", name, goal, status, nowIso(), pr.id, email);
        if (status !== pr.status) await log("user", `project_${status}`, "project", pr.id);
        return J(await planOut());
      }
      if (!p[4] && method === "DELETE") {
        if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
        // Tasks stay; they just lose the project link.
        await db.batch([
          db.prepare("UPDATE projects SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?").bind(nowIso(), nowIso(), pr.id, email),
          db.prepare("UPDATE tasks SET project_id=NULL, updated_at=? WHERE project_id=? AND user_email=?").bind(nowIso(), pr.id, email),
        ]);
        await log("user", "project_delete", "project", pr.id);
        return J(await planOut());
      }
    }

    // Board tasks
    if (p[2] === "tasks") {
      if (!p[3] && method === "POST") {
        const title = text(body.title, 200);
        if (!title) return err(400, "invalid_title", "A task needs a title.");
        const links = await cleanLinks(body); if (links.error) return err(400, "invalid_link", links.error);
        const due = cleanDue(body.due, null); if (due === undefined) return err(400, "invalid_due", "Invalid due date.");
        const status = TO_STATUS[body.column || "backlog"]; if (!status) return err(400, "invalid_column", "Invalid column.");
        const priority = ["high", "medium", "low"].includes(body.priority) ? body.priority : "medium";
        const id = uid("tsk"), t = nowIso();
        await run("INSERT INTO tasks (id,user_email,title,due,priority,status,project_id,goal_id,started_at,completed_at,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          id, email, title, due, priority, status, links.project_id, links.goal_id, status === "in_progress" ? t : null, status === "done" ? t : null, "user", "[]", t, t);
        await log("user", "create", "task", id);
        return J(await planOut(), 201);
      }
      const tk = p[3] && (await first("SELECT * FROM tasks WHERE id=? AND user_email=? AND deleted_at IS NULL", p[3], email));
      if (!tk) return err(404, "not_found", "Task not found.");
      if (!p[4] && method === "PATCH") {
        const title = body.title !== undefined ? text(body.title, 200) : tk.title;
        if (!title) return err(400, "invalid_title", "A task needs a title.");
        const links = await cleanLinks(body, tk); if (links.error) return err(400, "invalid_link", links.error);
        const due = cleanDue(body.due, tk.due); if (due === undefined) return err(400, "invalid_due", "Invalid due date.");
        const priority = body.priority !== undefined ? body.priority : tk.priority;
        if (!["high", "medium", "low"].includes(priority)) return err(400, "invalid_priority", "Invalid priority.");
        let status = tk.status;
        if (body.column !== undefined) {
          if (!TO_STATUS[body.column]) return err(400, "invalid_column", "Invalid column.");
          if (COLUMN[tk.status] !== body.column) status = TO_STATUS[body.column];
        }
        const t = nowIso();
        await run("UPDATE tasks SET title=?, due=?, priority=?, project_id=?, goal_id=?, status=?, started_at=COALESCE(started_at, CASE WHEN ?='in_progress' THEN ? END), completed_at=CASE WHEN ?='done' THEN COALESCE(completed_at, ?) ELSE NULL END, updated_at=? WHERE id=? AND user_email=?",
          title, due, priority, links.project_id, links.goal_id, status, status, t, status, t, t, tk.id, email);
        await log("user", status !== tk.status ? `task_${COLUMN[status]}` : "task_edit", "task", tk.id);
        return J(await planOut());
      }
    }
    return err(404, "not_found", "Endpoint not found.");
  }

  // ---------- Bills & subscriptions ----------
  if (p[1] === "bills") {
    const cats = settings?.categories || [];
    const pickCat = (c) => (cats.includes(c) ? c : cats.includes("Bills") ? "Bills" : cats.includes("Other") ? "Other" : cats[cats.length - 1] || "Other");
    const billsOut = async () => {
      const rows = await all("SELECT * FROM bills WHERE user_email=? AND deleted_at IS NULL ORDER BY active DESC, next_due, created_at", email);
      const bills = rows.map((b) => billView(b, today));
      const active = rows.filter((b) => b.active);
      return { today, categories: cats, bills,
        monthly_total_thb: Math.round(active.reduce((a, b) => a + monthlyCost(b), 0)) / 100,
        due_soon: bills.filter((b) => b.state === "overdue" || b.state === "due_soon").length };
    };
    const clean = (b, cur = {}) => {
      const name = b.name !== undefined ? text(b.name, 60) : cur.name;
      if (!name) return { error: "Give the bill a name, e.g. Netflix (up to 60 characters)." };
      let amount = cur.amount_satang;
      if (b.amount !== undefined) {
        const a = typeof b.amount === "number" ? b.amount : Number(String(b.amount ?? "").replace(/,/g, ""));
        if (!(a > 0) || a >= 1e6) return { error: "Invalid amount." };
        amount = Math.round(a * 100);
      }
      const cycle = b.cycle !== undefined ? b.cycle : cur.cycle || "monthly";
      if (!CYCLES.includes(cycle)) return { error: "Invalid repeat." };
      const due = b.next_due !== undefined ? b.next_due : cur.next_due;
      if (!validDay(due)) return { error: "Pick the next charge date." };
      const remind = b.remind_days !== undefined ? b.remind_days : cur.remind_days ?? 3;
      if (!Number.isInteger(remind) || remind < 0 || remind > 30) return { error: "Remind 0–30 days before." };
      return { name, amount, cycle, due, remind, anchor: b.next_due !== undefined ? Number(due.slice(8, 10)) : cur.anchor_day ?? Number(due.slice(8, 10)),
        category: b.category !== undefined ? pickCat(String(b.category)) : cur.category || pickCat(""),
        note: b.note !== undefined ? (text(b.note, 200) || null) : cur.note ?? null,
        active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active ?? 1 };
    };
    if (!p[2] && method === "GET") return J(await billsOut());
    if (!p[2] && method === "POST") {
      const c = clean(body); if (c.error) return err(400, "invalid_bill", c.error);
      if (c.amount == null) return err(400, "invalid_bill", "Invalid amount.");
      const n = await first("SELECT COUNT(*) AS n FROM bills WHERE user_email=? AND deleted_at IS NULL", email);
      if (n.n >= 100) return err(400, "too_many", "Up to 100 bills.");
      const id = uid("bil"), t = nowIso();
      await run("INSERT INTO bills (id,user_email,name,amount_satang,category,cycle,anchor_day,next_due,remind_days,note,active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id, email, c.name, c.amount, c.category, c.cycle, c.anchor, c.due, c.remind, c.note, c.active, t, t);
      await log("user", "bill_create", "bill", id);
      return J(await billsOut(), 201);
    }
    const b = p[2] && (await first("SELECT * FROM bills WHERE id=? AND user_email=? AND deleted_at IS NULL", p[2], email));
    if (!b) return err(404, "not_found", "Bill not found.");
    if (!p[3] && method === "PATCH") {
      const c = clean(body, b); if (c.error) return err(400, "invalid_bill", c.error);
      await run("UPDATE bills SET name=?, amount_satang=?, category=?, cycle=?, anchor_day=?, next_due=?, remind_days=?, note=?, active=?, updated_at=? WHERE id=? AND user_email=?",
        c.name, c.amount, c.category, c.cycle, c.anchor, c.due, c.remind, c.note, c.active, nowIso(), b.id, email);
      await log("user", "bill_edit", "bill", b.id);
      return J(await billsOut());
    }
    // Paid: saves a normal expense entry (shows in Money) and moves the bill to its next date.
    // Skip: moves on without an entry. Both name the due date being handled, so a double tap is refused.
    if ((p[3] === "pay" || p[3] === "skip") && method === "POST") {
      if (body.due !== b.next_due) return err(409, "already_handled", "This charge was already handled. Refresh to see the next one.");
      const next = nextDue(b.next_due, b.cycle, b.anchor_day), t = nowIso();
      if (p[3] === "skip") {
        await run("UPDATE bills SET next_due=?, updated_at=? WHERE id=? AND user_email=? AND next_due=?", next, t, b.id, email, b.next_due);
        await log("user", "bill_skip", "bill", b.id);
        return J(await billsOut());
      }
      let amount = b.amount_satang;
      if (body.amount !== undefined) {
        const a = Number(String(body.amount).replace(/,/g, ""));
        if (!(a > 0) || a >= 1e6) return err(400, "invalid_amount", "Invalid amount.");
        amount = Math.round(a * 100);
      }
      const day = body.day || (b.next_due <= today ? b.next_due : today);
      if (!validDay(day) || day > today) return err(400, "invalid_day", "The paid date can't be in the future.");
      const txn = uid("txn");
      const res = await db.batch([
        db.prepare("UPDATE bills SET next_due=?, last_paid_at=?, updated_at=? WHERE id=? AND user_email=? AND next_due=?").bind(next, day, t, b.id, email, b.next_due),
        db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,currency,category,description,occurred_at,reference,source_capture_id,created_by,inferred_fields,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes() = 1")
          .bind(txn, email, "expense", amount, "THB", pickCat(b.category), b.name, day, null, null, "user", JSON.stringify(["bill:" + b.id]), t, t),
      ]);
      if (!res[0]?.meta?.changes) return err(409, "already_handled", "This charge was already handled. Refresh to see the next one.");
      await log("user", "bill_paid", "bill", b.id);
      return J({ ...(await billsOut()), transaction_id: txn });
    }
    if (!p[3] && method === "DELETE") {
      if (!confirmOk()) return err(428, "confirmation_required", "Please confirm the delete.");
      await run("UPDATE bills SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), b.id, email);
      await log("user", "bill_delete", "bill", b.id);
      return J(await billsOut());
    }
    return err(404, "not_found", "Endpoint not found.");
  }

  // ---------- Daily check-in ----------
  if (p[1] === "checkin") {
    const out = async () => {
      const rows = await all("SELECT day, mood, energy, energy_am, water, sleep_hours, sleep_quality, exercise, note FROM checkins WHERE user_email=? AND day>=? ORDER BY day", email, addDays(today, -29));
      const t = rows.find((r) => r.day === today) || { day: today, mood: null, energy: null, energy_am: null, water: null, sleep_hours: null, sleep_quality: null, exercise: null, note: null };
      return { today, today_checkin: t, days: rows, insights: checkinInsights(rows) };
    };
    if (!p[2] && method === "GET") return J(await out());
    if (!p[2] && method === "PUT") {
      const day = body.day || today;
      if (!validDay(day) || day > today || day < addDays(today, -6)) return err(400, "invalid_day", "You can fill in the last 7 days only.");
      const cur = (await first("SELECT * FROM checkins WHERE user_email=? AND day=?", email, day)) || {};
      const next = {};
      for (const k of ["mood", "energy", "energy_am", "sleep_quality"]) {
        if (body[k] === undefined) { next[k] = cur[k] ?? null; continue; }
        const v = scale(body[k]); if (v === undefined) return err(400, "invalid_value", `${({ energy_am: "morning energy", sleep_quality: "sleep quality" }[k] || k)} must be 1–5.`);
        next[k] = v;
      }
      if (body.sleep_hours === undefined) next.sleep_hours = cur.sleep_hours ?? null;
      else if (body.sleep_hours === null) next.sleep_hours = null;
      else {
        const h = Number(body.sleep_hours);
        if (!Number.isFinite(h) || h < 0 || h > 24) return err(400, "invalid_value", "Sleep must be 0–24 hours.");
        next.sleep_hours = Math.round(h * 2) / 2;
      }
      if (body.water === undefined) next.water = cur.water ?? null;
      else if (body.water === null) next.water = null;
      else if (Number.isInteger(body.water) && body.water >= 0 && body.water <= 30) next.water = body.water;
      else return err(400, "invalid_value", "Water must be 0–30 glasses.");
      if (body.exercise === undefined) next.exercise = cur.exercise ?? null;
      else if (body.exercise === null) next.exercise = null;
      else if (body.exercise === true || body.exercise === 1) next.exercise = 1;
      else if (body.exercise === false || body.exercise === 0) next.exercise = 0;
      else return err(400, "invalid_value", "Exercise must be yes or no.");
      next.note = body.note !== undefined ? (text(body.note, 300) || null) : cur.note ?? null;
      const t = nowIso();
      await run(`INSERT INTO checkins (user_email,day,mood,energy,energy_am,water,sleep_hours,sleep_quality,exercise,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(user_email,day) DO UPDATE SET mood=excluded.mood, energy=excluded.energy, energy_am=excluded.energy_am, water=excluded.water, sleep_hours=excluded.sleep_hours, sleep_quality=excluded.sleep_quality, exercise=excluded.exercise, note=excluded.note, updated_at=excluded.updated_at`,
        email, day, next.mood, next.energy, next.energy_am, next.water, next.sleep_hours, next.sleep_quality, next.exercise, next.note, t, t);
      return J(await out());
    }
    return err(404, "not_found", "Endpoint not found.");
  }
  return err(404, "not_found", "Endpoint not found.");
}

/** Plan, bills and check-in numbers for Today and the 7-day summary (read-only). */
export async function planSummary(db, email, today = bkkDay()) {
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const from = addDays(today, -6), prevFrom = addDays(today, -13);
  const weekStartIso = new Date(Date.parse(`${from}T00:00:00+07:00`)).toISOString();
  const [inbox, doing, backlog, doneWeek, bills, paid, checks, projects] = await Promise.all([
    first("SELECT COUNT(*) AS n FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL", email),
    all("SELECT title FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status='in_progress' ORDER BY updated_at DESC LIMIT 20", email),
    first("SELECT COUNT(*) AS n FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status IN ('todo','paused')", email),
    first("SELECT COUNT(*) AS n FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status='done' AND completed_at>=?", email, weekStartIso),
    all("SELECT * FROM bills WHERE user_email=? AND deleted_at IS NULL AND active=1 ORDER BY next_due", email),
    first("SELECT COUNT(*) AS n, COALESCE(SUM(amount_satang),0) AS s FROM transactions WHERE user_email=? AND deleted_at IS NULL AND inferred_fields LIKE '%\"bill:%' AND occurred_at>=? AND occurred_at<=?", email, from, today),
    all("SELECT day, mood, energy, energy_am, water, sleep_hours, sleep_quality, exercise FROM checkins WHERE user_email=? AND day>=? AND day<=? ORDER BY day", email, prevFrom, today),
    all("SELECT p.name, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.user_email=p.user_email AND t.deleted_at IS NULL) AS total, (SELECT COUNT(*) FROM tasks t WHERE t.project_id=p.id AND t.user_email=p.user_email AND t.deleted_at IS NULL AND t.status='done') AS done FROM projects p WHERE p.user_email=? AND p.deleted_at IS NULL AND p.status='active' ORDER BY p.created_at", email),
  ]);
  const views = bills.map((b) => billView(b, today));
  const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const wk = checks.filter((c) => c.day >= from), prev = checks.filter((c) => c.day < from);
  const ck = checks.find((c) => c.day === today);
  return {
    today: {
      inbox_open: inbox.n, doing: doing.map((d) => d.title), backlog: backlog.n,
      bills_due: views.filter((b) => b.state === "overdue" || b.state === "due_soon").map(({ id, name, amount_thb, next_due, days_left, state }) => ({ id, name, amount_thb, next_due, days_left, state })),
      checkin: { mood: ck?.mood ?? null, energy: ck?.energy ?? null, sleep_quality: ck?.sleep_quality ?? null, energy_am: ck?.energy_am ?? null, water: ck?.water ?? null, sleep_hours: ck?.sleep_hours ?? null, exercise: ck?.exercise ?? null },
    },
    week: {
      tasks_done: doneWeek.n, tasks_doing: doing.length, tasks_backlog: backlog.n, inbox_open: inbox.n,
      projects: projects.map((p) => ({ name: p.name, done: p.done, total: p.total, progress: p.total ? Math.round((p.done / p.total) * 100) : 0 })),
      bills_paid: paid.n, bills_paid_thb: paid.s / 100,
      bills_next7: views.filter((b) => b.days_left <= 7).map(({ name, amount_thb, next_due, state }) => ({ name, amount_thb, next_due, state })),
      subscriptions_monthly_thb: Math.round(bills.reduce((a, b) => a + monthlyCost(b), 0)) / 100,
      checkin_days: wk.length, exercise_days: wk.filter((c) => c.exercise === 1).length, exercise_prev_days: prev.filter((c) => c.exercise === 1).length,
      checkin_mood_avg: avg(wk.map((c) => c.mood).filter(Boolean)), checkin_mood_prev_avg: avg(prev.map((c) => c.mood).filter(Boolean)),
      energy_avg: avg(wk.map(dayEnergy).filter(Boolean)), energy_prev_avg: avg(prev.map(dayEnergy).filter(Boolean)),
      water_avg: avg(wk.map((c) => c.water).filter((w) => w != null)),
      sleep_avg: avg(wk.map((c) => c.sleep_hours).filter((h) => h != null)), sleep_prev_avg: avg(prev.map((c) => c.sleep_hours).filter((h) => h != null)),
      checkins: wk.map(({ day, mood, energy, energy_am, water, sleep_hours }) => ({ day, mood, energy, energy_am, water, sleep_hours })),
    },
  };
}

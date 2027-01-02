// Health and food are for the signed-in user's page and personal export only.
import { bkkDay, addDays } from "./life.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, error, message) => J({ error, message }, status);
const view = ({ id, kind, day, time, data, note }) => ({ id, kind, day, time, data: JSON.parse(data), note });
const kinds = ["weight", "waist", "bp", "sugar", "exercise", "visit", "lab"];
const contexts = ["fasting", "before_meal", "after_meal", "bedtime", "other"];
const slots = ["morning", "noon", "evening", "order"];
const object = (v) => v && typeof v === "object" && !Array.isArray(v);

class Invalid extends Error {}
function check(ok, message) { if (!ok) throw new Invalid(message); }

function date(day, last) {
  check(typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= "2000-01-01" && day <= last &&
    !Number.isNaN(Date.parse(day)) && addDays(day, 0) === day, `day must be a real YYYY-MM-DD from 2000-01-01 to ${last}.`);
  return day;
}

function text(field, value, max, min = 0) {
  if (typeof value === "string") value = value.trim();
  check(typeof value === "string" && value.length <= max && value.length >= min,
    `${field} must be text of ${min}-${max} characters.`);
  return value;
}

function number(field, value, min, max, integer = true) {
  check((integer ? Number.isInteger(value) : Number.isFinite(value)) && value >= min && value <= max,
    `${field} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}.`);
  return integer ? value : Math.round(value * 10) / 10;
}

function cleanData(kind, d) {
  check(object(d), "data must be an object.");
  switch (kind) {
    case "weight": return { kg: number("kg", d.kg, 20, 400, false) };
    case "waist": return { cm: number("cm", d.cm, 30, 250, false) };
    case "bp": {
      const sys = number("sys", d.sys, 50, 300), dia = number("dia", d.dia, 30, 200);
      check(sys > dia, "sys must be greater than dia.");
      return { sys, dia, pulse: d.pulse == null ? null : number("pulse", d.pulse, 25, 250) };
    }
    case "sugar":
      check(contexts.includes(d.context), "context must be fasting, before_meal, after_meal, bedtime or other.");
      return { mgdl: number("mgdl", d.mgdl, 20, 800), context: d.context };
    case "exercise": return { type: text("type", d.type, 40, 1), minutes: number("minutes", d.minutes, 1, 1440) };
    case "visit": return { place: text("place", d.place, 80, 1), reason: text("reason", d.reason === undefined ? "" : d.reason, 120) };
    case "lab": return { name: text("name", d.name, 60, 1), value: text("value", d.value, 40, 1),
      unit: text("unit", d.unit === undefined ? "" : d.unit, 20), ref: text("ref", d.ref === undefined ? "" : d.ref, 40) };
  }
}

function cleanEntry({ kind, day, time = null, data, note = null }, today) {
  check(kinds.includes(kind), "kind must be weight, waist, bp, sugar, exercise, visit or lab.");
  // Clamp a leap-day anniversary to February 28.
  const last = kind === "visit" ? (Number(today.slice(0, 4)) + 5) + today.slice(4).replace("-02-29", "-02-28") : today;
  const required = kind === "bp" || kind === "sugar";
  check((!required && time === null) || (typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)),
    `time must be HH:MM from 00:00 to 23:59${required ? "" : " or null"}.`);
  return { kind, day: date(day, last), time, data: cleanData(kind, data), note: note === null ? null : text("note", note, 300) || null };
}

export async function handleHealthApi(db, email, method, p, body, url, log = async () => {}) {
  const today = bkkDay(), id = p[2];
  const all = async (sql, ...args) => (await db.prepare(sql).bind(email, ...args).all()).results;
  const active = "FROM health_entries WHERE user_email=? AND deleted_at IS NULL";
  const missing = () => err(404, "not_found", "Entry not found.");
  if (p[3]) return missing();

  if (method === "GET" && !id) {
    const ranges = url.searchParams.getAll("days"), range = ranges[0] ?? "30";
    if (ranges.length > 1 || !["30", "90", "365"].includes(range)) return err(400, "invalid_days", "days must be 30, 90 or 365.");
    const days = Number(range), from = addDays(today, 1 - days);
    const [entries, visits, labs, water, rows, counts] = await Promise.all([
      all(`SELECT * ${active} AND kind NOT IN ('visit','lab') AND day BETWEEN ? AND ? ORDER BY day,time,created_at`, from, today),
      all(`SELECT * ${active} AND kind='visit' AND day>=? ORDER BY day,time,created_at`, addDays(today, -364)),
      all(`SELECT * ${active} AND kind='lab' ORDER BY day DESC,time DESC,created_at DESC LIMIT 200`),
      all("SELECT day,water AS glasses FROM checkins WHERE user_email=? AND water IS NOT NULL AND day BETWEEN ? AND ? ORDER BY day", from, today),
      all("SELECT day,slot,text FROM food_log WHERE user_email=? AND day BETWEEN ? AND ? ORDER BY day DESC,rowid LIMIT 400", from, today),
      all("SELECT count(*) AS total FROM food_log WHERE user_email=?")
    ]);
    return J({ today, from, days, entries: entries.map(view), visits: visits.map(view), labs: labs.map(view),
      water, food: { total: counts[0].total, rows } });
  }

  const food = method === "PUT" && id === "food";
  if ((food || (method === "DELETE" && id)) && body?.confirm !== true)
    return err(428, "confirmation_required", "Please confirm.");
  const now = new Date().toISOString();
  try {
    if (food) {
      check(Array.isArray(body.rows) && body.rows.length >= 1 && body.rows.length <= 3000, "rows must contain 1-3000 food entries.");
      const rows = body.rows.map((r) => {
        check(slots.includes(r?.slot), "slot must be morning, noon, evening or order.");
        return { day: date(r.day, today), slot: r.slot, text: text("text", r.text, 300, 1) };
      });
      const statements = [db.prepare("DELETE FROM food_log WHERE user_email=?").bind(email)];
      for (let i = 0; i < rows.length; i += 500) {
        statements.push(db.prepare(`INSERT INTO food_log (user_email,day,slot,text)
          SELECT ?,json_extract(value,'$.day'),json_extract(value,'$.slot'),json_extract(value,'$.text') FROM json_each(?)`)
          .bind(email, JSON.stringify(rows.slice(i, i + 500))));
      }
      await db.batch(statements);
      await log("food_import", "food_log", null);
      return J({ total: rows.length });
    }

    if (method === "POST" && !id) {
      check(object(body), "body must be an object.");
      const entry = { id: "hlt_" + crypto.randomUUID(), ...cleanEntry({ day: today, ...body }, today) };
      await db.prepare("INSERT INTO health_entries (id,user_email,kind,day,time,data,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(entry.id, email, entry.kind, entry.day, entry.time, JSON.stringify(entry.data), entry.note, now, now).run();
      await log("health_create", "health_entry", entry.id);
      return J({ entry }, 201);
    }

    if (method === "PATCH" && id) {
      const row = await db.prepare(`SELECT * ${active} AND id=?`).bind(email, id).first();
      if (!row) return missing();
      check(object(body), "body must be an object.");
      const entry = { id, ...cleanEntry({ ...view(row), ...body, kind: row.kind }, today) };
      const result = await db.prepare("UPDATE health_entries SET day=?,time=?,data=?,note=?,updated_at=? WHERE user_email=? AND id=? AND deleted_at IS NULL AND updated_at=?")
        .bind(entry.day, entry.time, JSON.stringify(entry.data), entry.note, now, email, id, row.updated_at).run();
      if (!result.meta.changes) return err(409, "conflict", "Entry changed. Reload and try again.");
      await log("health_update", "health_entry", id);
      return J({ entry });
    }

    if (method === "DELETE" && id) {
      const result = await db.prepare("UPDATE health_entries SET deleted_at=?,updated_at=? WHERE user_email=? AND id=? AND deleted_at IS NULL")
        .bind(now, now, email, id).run();
      if (!result.meta.changes) return missing();
      await log("health_delete", "health_entry", id);
      return J({ ok: true });
    }
    return missing();
  } catch (e) {
    if (e instanceof Invalid) return err(400, "invalid_input", e.message);
    throw e;
  }
}

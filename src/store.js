// D1-backed store. Every query is scoped to the signed-in user's email (no cross-account reads).
const nowIso = () => new Date().toISOString();
const uid = (p) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const PREFIX = { transaction: "txn", task: "tsk", event: "evt", idea: "idea" };
const TABLE = { txn: "transactions", tsk: "tasks", evt: "events", idea: "ideas" };
export const tableFor = (id) => TABLE[String(id).split("_")[0]];
const toSatang = (a) => Math.round(Number(a) * 100);

export function d1Store(db, email) {
  const log = (actor, action, entity_type, entity_id, capture_id, detail) =>
    db.prepare("INSERT INTO activity_log (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(uid("log"), email, nowIso(), actor, action, entity_type ?? null, entity_id ?? null, capture_id ?? null, detail ? JSON.stringify(detail) : null).run();

  const store = {
    email,
    logActivity: log,

    async getByIdempotencyKey(k) {
      const r = await db.prepare("SELECT result_json FROM captures WHERE user_email=? AND idempotency_key=? AND result_json IS NOT NULL").bind(email, k).first();
      return r ? JSON.parse(r.result_json) : null;
    },
    async rememberResult(k, result) {
      await db.prepare("UPDATE captures SET result_json=? WHERE user_email=? AND idempotency_key=?").bind(JSON.stringify(result), email, k).run();
    },
    async saveRaw(req) {
      try {
        await db.prepare("INSERT INTO captures (id,idempotency_key,user_email,source,text,client_time,timezone,model,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(req.capture_id, req.idempotency_key, email, req.source || "quick_capture", req.text, req.client_time || null, req.timezone || "Asia/Bangkok", req.model || null, nowIso()).run();
      } catch (e) {
        if (/UNIQUE/i.test(String(e?.message || e))) throw Object.assign(new Error("dup"), { code: "DUPLICATE_KEY" });
        throw e;
      }
    },
    async log({ capture_id, result }) {
      await log("ai", "capture_processed", "capture", capture_id, capture_id, { overall: result.overall, items: result.items.map((i) => ({ type: i.type, status: i.status, record_id: i.record_id, reasons: i.reasons })) });
    },
    async savePending({ capture_id, item, status, reasons }) {
      const id = uid("pend"); const t = nowIso();
      await db.prepare("INSERT INTO capture_items (id,user_email,capture_id,item_index,type,status,reasons,proposed_json,missing_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, email, capture_id, item.item_index, item.type, status, JSON.stringify(reasons), JSON.stringify({ data: item.data, inferred_fields: item.inferred_fields, options: item.options, conflicts: item.conflicts, duplicate_of: item.duplicateOf }), JSON.stringify(item.missing_fields || []), t, t).run();
      return id;
    },
    async insert(type, d) {
      const p = PREFIX[type]; if (!p) throw new Error(`unsupported type ${type}`);
      const id = uid(p); const t = nowIso(); const inf = JSON.stringify(d.inferred_fields || []);
      if (type === "transaction")
        await db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,currency,category,description,occurred_at,reference,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id, email, d.direction, toSatang(d.amount), "THB", d.category || "Other", d.description || null, d.occurred_at, d.reference || null, d.source_capture_id || null, d.created_by, inf, t, t).run();
      else if (type === "task")
        await db.prepare("INSERT INTO tasks (id,user_email,title,notes,due,priority,estimated_minutes,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(id, email, d.title, d.notes || null, d.due || null, d.priority || "medium", d.estimated_minutes ?? null, d.source_capture_id || null, d.created_by, inf, t, t).run();
      else if (type === "event")
        await db.prepare('INSERT INTO events (id,user_email,title,start,"end",schedule_type,location,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(id, email, d.title, d.start, d.end, d.schedule_type || "fixed", d.location || null, d.source_capture_id || null, d.created_by, inf, t, t).run();
      else if (type === "idea")
        await db.prepare("INSERT INTO ideas (id,user_email,text,tags,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(id, email, d.text, JSON.stringify(d.tags || []), d.source_capture_id || null, d.created_by, inf, t, t).run();
      await log(d.created_by === "user" ? "user" : "ai", "create", type, id, d.source_capture_id, null);
      return id;
    },
    async get(id) {
      const tbl = tableFor(id); if (!tbl) return null;
      return db.prepare(`SELECT * FROM ${tbl} WHERE id=? AND user_email=? AND deleted_at IS NULL`).bind(id, email).first();
    },
    async findDuplicateTxn(d, clientTime) {
      if (d.reference) {
        const r = await db.prepare("SELECT id FROM transactions WHERE user_email=? AND reference=? AND deleted_at IS NULL").bind(email, d.reference).first();
        if (r) return { id: r.id, certain: true };
      }
      if (d.amount == null) return null;
      // Same amount + category, created within ±10 minutes → possible duplicate (CAP-01 §7).
      const at = new Date(clientTime || Date.now()).getTime();
      const r = await db.prepare("SELECT id FROM transactions WHERE user_email=? AND amount_satang=? AND category=? AND deleted_at IS NULL AND created_at BETWEEN ? AND ? LIMIT 1")
        .bind(email, toSatang(d.amount), d.category || "Other", new Date(at - 600000).toISOString(), new Date(at + 600000).toISOString()).first();
      return r ? { id: r.id, certain: false } : null;
    },
    async findConflicts(start, end) {
      // Mixed ISO timezone offsets must be compared as instants, not strings.
      // Half-open intervals: an event ending exactly at the new start is not a conflict.
      const r = await db.prepare('SELECT id,title,start,"end" FROM events WHERE user_email=? AND deleted_at IS NULL AND schedule_type=\'fixed\' AND julianday(start) < julianday(?) AND julianday("end") > julianday(?)')
        .bind(email, end, start).all();
      return r.results || [];
    },
  };
  return store;
}

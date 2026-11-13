// Personal Life OS — Phase 1 Worker (API + static PWA).
import { authenticate } from "./auth.js";
import { passphraseConfigured, passphraseMatches, makeSession, readSession,
  registerSession, revokeSession, revokeAllSessions, setCookie, clearCookie, loginBlocked, recordAttempt } from "./session.js";
import { d1Store, tableFor } from "./store.js";
import { handleRoutinesApi } from "./routines.js";
import { handleAccountsApi } from "./accounts.js";
import { studyOverview, notionPageUrl } from "./study.js";
import { processCapture, toBkk } from "./core/pipeline.js";
import { DEFAULTS } from "./core/permissions.js";
import { validateExtraction, CATEGORIES } from "./core/validate.js";
import { resolveDate, isDueDate, isIsoDate } from "./core/dateResolver.js";
import { DUE_INSTANT_SQL, dueBangkokDay } from "./core/due.js";
import { reprocessForUser, reprocessAll, aiStatusOf } from "./reprocess.js";
import { syncNotionTasks, notionConfigured, notionStatus } from "./notion.js";
import { OWNER } from "./session.js";
const ownerEmail = (env) => (env.ACCESS_AUD && env.ALLOWED_EMAIL ? env.ALLOWED_EMAIL.toLowerCase() : env.AUTH_MODE === "dev" ? env.DEV_EMAIL : OWNER);
import { extractWithAI, extractWithRules, answerWithAI, modelOf, providerOf } from "./extract.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const nowIso = () => new Date().toISOString();
// Strictly advance the row revision even when two changes arrive in one millisecond.
// Compare-and-swap on updated_at makes stale mutations fail instead of overwriting.
const nextTaskRevision = (previous) => {
  const prior = Date.parse(previous);
  if (!Number.isFinite(prior)) throw new Error("invalid_task_revision");
  return new Date(Math.max(Date.now(), prior + 1)).toISOString();
};

export default {
  async scheduled(event, env, ctx) {
    if (event.cron === "*/15 * * * *" && notionConfigured(env)) ctx.waitUntil(syncNotionTasks(env, ownerEmail(env)).then((r) => console.log("notion_sync", JSON.stringify(r))));
    if (event.cron === "15 0 * * *")
      ctx.waitUntil(reprocessAll(env).then((r) => console.log("ai_reread", JSON.stringify(r))).catch((e) => console.error("ai_reread_failed", e?.stack || e)));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    if (url.pathname === "/api/health") return J({ ok: true, version: env.APP_VERSION || "dev" });
    try {
      return await handleApi(request, env, url, { ctx });
    } catch (e) {
      console.error("api_error", e?.stack || e);
      return err(500, "server_error", "เกิดข้อผิดพลาดในระบบ ข้อมูลที่ส่งมายังถูกเก็บไว้ (ถ้าส่งถึงระบบแล้ว)");
    }
  },
};

export async function handleApi(request, env, url, deps = {}) {
  // ---- Login / logout (passphrase mode) ----
  if (url.pathname === "/api/login" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    if (!passphraseConfigured(env)) return err(503, "auth_not_configured", "ยังไม่ได้ตั้งรหัสผ่านของแอป");
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (await loginBlocked(env.DB, ip)) return err(429, "too_many_attempts", "ใส่รหัสผิดหลายครั้ง ลองใหม่ใน 15 นาที");
    const body = await request.json().catch(() => ({}));
    const ok = await passphraseMatches(env, body.passphrase);
    await recordAttempt(env.DB, ip, ok);
    if (!ok) return err(401, "wrong_passphrase", "รหัสผ่านไม่ถูกต้อง");
    // Fail safe: public computer mode unless explicitly opting into personal.
    const publicDevice = body.public_device !== false;
    const s = await makeSession(env, undefined, 30, { publicDevice });
    try { await registerSession(env.DB, s); }
    catch { return err(503, "auth_store_unavailable", "ยังไม่สามารถเปิดเซสชันได้"); }
    return new Response(JSON.stringify({ ok: true, mode: s.mode }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": setCookie(s.value, s.maxAge),
    } });
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    if (!passphraseConfigured(env)) return err(503, "auth_not_configured", "ระบบล็อกอินยังไม่พร้อม");
    const token = await readSession(request, env);
    try { if (token) await revokeSession(env.DB, token.sid); }
    catch { return err(503, "auth_store_unavailable", "ยังยืนยันการออกจากระบบไม่ได้"); }
    return new Response(JSON.stringify({ ok: true }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": clearCookie(),
    } });
  }
  if (url.pathname === "/api/logout-all" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    const auth = await authenticate(request, env, deps.fetch);
    if (!auth.ok) return err(auth.status, auth.why, "ไม่ได้รับอนุญาต");
    if (!auth.sessionId) return err(400, "auth_mode_not_supported", "ออกจากทุกเครื่องใช้ได้ในโหมดรหัสผ่าน");
    try { await revokeAllSessions(env.DB); }
    catch { return err(503, "auth_store_unavailable", "ยังยืนยันการออกจากทุกเครื่องไม่ได้"); }
    return new Response(JSON.stringify({ ok: true }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": clearCookie(),
    } });
  }
  const auth = await authenticate(request, env, deps.fetch);
  if (!auth.ok) return err(auth.status, auth.why, "ไม่ได้รับอนุญาต");
  const method = request.method;
  // Cross-site request guard for state-changing calls.
  if (method !== "GET" && request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");

  const db = env.DB;
  const store = d1Store(db, auth.email);
  const settings = await loadSettings(db, auth.email);
  const p = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const body = method === "GET" ? null : await request.json().catch(() => ({}));

  // Study Hub is read-only; authenticated request context was established above.
  if (p[1] === "study" && p.length === 2) {
    if (method !== "GET") return err(405, "method_not_allowed", "หน้านี้อ่านข้อมูลเท่านั้น");
    return J(await studyOverview(env, auth.email));
  }

  // ---- Capture (CAP-01..05) ----
  if (p[1] === "captures" && !p[2] && method === "POST") {
    const text = String(body.text || "").trim();
    if (!text || text.length > 2000) return err(400, "invalid_text", "ข้อความต้องมี 1–2000 ตัวอักษร");
    const key = String(body.idempotency_key || "");
    if (!/^[\w.:-]{8,100}$/.test(key)) return err(400, "invalid_key", "missing idempotency_key");
    const useRules = env.EXTRACT_MODE === "rules" && env.AUTH_MODE === "dev";
    if (!useRules) {
      const used = await db.prepare("SELECT COUNT(*) AS n FROM captures WHERE user_email=? AND created_at >= ?").bind(auth.email, new Date(Date.now() - 86400000).toISOString()).first();
      if (used.n >= Number(env.DAILY_CAPTURE_LIMIT || 300)) return err(429, "daily_limit", "ส่งข้อความครบโควตาวันนี้แล้ว");
    }
    const req = { capture_id: `cap_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, idempotency_key: key,
      client_time: body.client_time || new Date().toISOString(), timezone: "Asia/Bangkok", source: body.source || "quick_capture", text,
      model: useRules ? "rules" : `${providerOf(env)}:${modelOf(env)}` };
    const extract = deps.extract || (useRules ? async (r) => extractWithRules(r) : async (r) => {
      try { return await extractWithAI(r, env, deps.fetch); }
      catch (e) {
        // Fallback mode: simple rules, and EVERY item needs the user's confirmation.
        const x = extractWithRules(r);
        x.fallback = e?.reason || "ai_error";
        x.items.forEach((i) => { i.fallback = true; });
        return x;
      }
    });
    const result = await processCapture(req, { extract, store, settings });
    if (result.items?.some((i) => i.type === "question") && !result.answer) {
      const ctx = await chatContext(db, auth.email);
      result.answer = useRules ? null : await answerWithAI(text, ctx, env, deps.fetch);
      if (!result.answer) result.answer = "ยังตอบคำถามนี้ไม่ได้ (AI ยังไม่พร้อม) — ดูข้อมูลได้ที่หน้า Today";
    }
    if (result.overall !== "in_progress")
      await db.prepare("UPDATE captures SET ai_status=? WHERE id=? AND user_email=?").bind(useRules ? "ok" : aiStatusOf(result), req.capture_id, auth.email).run();
    return J(result, result.overall === "in_progress" ? 409 : 200);
  }
  if (p[1] === "captures" && p[2] === "reprocess" && method === "POST") {
    const s = await reprocessForUser(env, auth.email, { limit: 20, fetchImpl: deps.fetch });
    return J(s);
  }
  if (p[1] === "captures" && p[2] === "unread" && method === "GET") {
    const r = await db.prepare("SELECT COUNT(*) AS n FROM captures WHERE user_email=? AND ai_status IN ('fallback','failed')").bind(auth.email).first();
    return J({ unread: r.n });
  }

  // ---- Today (PLAN-01/02/03/05) ----
  if (p[1] === "today" && method === "GET") {
    const day = url.searchParams.get("date") || resolveDate("วันนี้", new Date().toISOString()).dates[0];
    if (!isIsoDate(day)) return err(400, "invalid_date", "วันที่ไม่ถูกต้อง");
    const dayStart = `${day}T00:00:00+07:00`;
    const dayAfter = `${addDays(day, 1)}T00:00:00+07:00`;
    // Compare instants, not ISO strings: a UTC Z suffix and +07:00 offset sort differently.
    // Use half-open day bounds to exclude events ending at exactly local midnight.
    const events = (await db.prepare('SELECT id,title,start,"end",schedule_type,location,created_by,inferred_fields FROM events WHERE user_email=? AND deleted_at IS NULL AND julianday(start) < julianday(?) AND julianday("end") > julianday(?) ORDER BY julianday(start)')
      .bind(auth.email, dayAfter, dayStart).all()).results;
    // Include through the end of the second upcoming local day. Compare
    // actual instants; date-only deadlines mean 23:59 Bangkok time.
    const dueCutoff = `${addDays(day, 3)}T00:00:00+07:00`;
    const open = (await db.prepare(`SELECT * FROM tasks WHERE user_email=? AND deleted_at IS NULL
      AND status!='done' AND (due IS NULL OR ${DUE_INSTANT_SQL} < julianday(?))
      ORDER BY due IS NULL, ${DUE_INSTANT_SQL}, id LIMIT 100`)
      .bind(auth.email, dueCutoff).all()).results;
    // Completed tasks belong to the selected Bangkok calendar day, not every later day.
    const doneStart = new Date(dayStart).toISOString();
    const doneEnd = new Date(`${addDays(day, 1)}T00:00:00+07:00`).toISOString();
    const done = (await db.prepare("SELECT id,title,completed_at FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status='done' AND completed_at >= ? AND completed_at < ? ORDER BY completed_at").bind(auth.email, doneStart, doneEnd).all()).results;
    const spend = await db.prepare("SELECT COALESCE(SUM(amount_satang),0) AS s, COUNT(*) AS n FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at=?").bind(auth.email, day).first();
    const inbox = await db.prepare("SELECT COUNT(*) AS n FROM capture_items WHERE user_email=? AND status IN ('needs_info','needs_confirmation','needs_approval')").bind(auth.email).first();
    let ext = [];
    let notionSync = null;
    if (notionConfigured(env)) {
      const st = await notionStatus(db, auth.email);
      const importedAt = st?.last_import_at || st?.last_ok_at || null;
      const okAt = importedAt ? Date.parse(importedAt) : NaN;
      const recent = await db.prepare("SELECT at,detail_json FROM activity_log WHERE user_email=? AND action='notion_tasks_hidden' AND at>=? ORDER BY at DESC LIMIT 1")
        .bind(auth.email, new Date(Date.now() - 86400000).toISOString()).first();
      let hiddenCount = 0;
      try { hiddenCount = Math.max(0, Number(JSON.parse(recent?.detail_json || "{}").count || 0)); }
      catch { /* Ignore old malformed logs. */ }
      notionSync = { last_ok_at: st?.last_ok_at || null, last_import_at: importedAt,
        last_error: st?.last_error || null, recent_hidden_count: hiddenCount,
        recent_hidden_at: recent?.at || null,
        stale: !Number.isFinite(okAt) || Date.now() - okAt > 30 * 60000 };
      const stale = !st?.last_attempt_at || Date.now() - new Date(st.last_attempt_at).getTime() > 10 * 60000;
      if (stale && deps.ctx) deps.ctx.waitUntil(syncNotionTasks(env, auth.email, deps.fetch));
      ext = (await db.prepare(`SELECT id,title,due,priority,study_type,life_area,task_source,source_id
        FROM external_tasks WHERE user_email=? AND status='open'
        AND (due IS NULL OR ${DUE_INSTANT_SQL} < julianday(?))
        ORDER BY due IS NULL, ${DUE_INSTANT_SQL}, id LIMIT 60`)
        .bind(auth.email, dueCutoff).all()).results
        .map(({ source_id, ...x }) => ({ ...x, url: notionPageUrl(source_id), status: "todo", source: "notion", read_only: true }));
    }
    const tasks = [...open, ...ext].map((t) => scoreTask(t, day)).sort((a, b) => b.score - a.score);
    const eventCutoff = Math.max(Date.now(), Date.parse(dayStart));
    const nextEvent = events.find((e) => Date.parse(e.end) > eventCutoff) || null;
    return J({ date: day, next_action: tasks[0] || null, next_event: nextEvent, tasks, events, done_today: done,
      spend_today_thb: spend.s / 100, transactions_today: spend.n, inbox_count: inbox.n, emergency_stop: settings.emergencyStop, notion_sync: notionSync });
  }

  // ---- Tasks (PLAN-06) ----
  if (p[1] === "tasks" && method === "POST" && !p[2]) {
    const title = String(body.title || "").trim().slice(0, 200);
    if (!title) return err(400, "invalid_title", "ต้องมีชื่องาน");
    const due = body.due === "" || body.due == null ? null : body.due;
    if (due !== null && !isDueDate(due)) return err(400, "invalid_due", "กำหนดส่งต้องเป็นวันที่และเวลาที่มีอยู่จริง");
    const id = await store.insert("task", { title, due, priority: ["high", "medium", "low"].includes(body.priority) ? body.priority : "medium", created_by: "user" });
    return J(await store.get(id), 201);
  }
  if (p[1] === "tasks" && p[2] && method === "POST" && p[3] === "action") {
    const t = await store.get(p[2]);
    if (!t || tableFor(p[2]) !== "tasks") return err(404, "not_found", "ไม่พบงาน");
    // Only explicit actions are valid; inherited Object properties are not.
    const transitions = { start: "in_progress", pause: "paused", complete: "done", reopen: "todo" };
    const next = Object.hasOwn(transitions, body.action) ? transitions[body.action] : null;
    if (!next) return err(400, "invalid_action", "action ไม่ถูกต้อง");
    if (t.status === next) return J(t); // Idempotent action: no fake audit entry.
    const at = nextTaskRevision(t.updated_at);
    // D1.batch is transactional. A winning row-version claim and its audit
    // commit together; stale requests and failed audits cannot change status.
    const updates = await db.batch([
      db.prepare("UPDATE tasks SET status=?, started_at=COALESCE(started_at, CASE WHEN ?='in_progress' THEN ? END), completed_at=CASE WHEN ?='done' THEN ? ELSE NULL END, updated_at=? WHERE id=? AND user_email=? AND deleted_at IS NULL AND updated_at=?")
        .bind(next, next, at, next, at, at, p[2], auth.email, t.updated_at),
      db.prepare(`INSERT INTO activity_log
        (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
        SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`)
        .bind(`log_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          auth.email, at, "user", `task_${body.action}`, "task", p[2], null,
          JSON.stringify({ from: t.status, to: next })),
    ]);
    if (updates[0]?.meta?.changes !== 1) return err(409, "stale_task", "งานนี้ถูกแก้จากอุปกรณ์อื่นแล้ว กรุณาโหลดใหม่");
    if (updates[1]?.meta?.changes !== 1) throw new Error("task_action_audit_invariant");
    return J(await store.get(p[2]));
  }
  if (p[1] === "tasks" && p[2] && method === "PATCH") {
    const t = await store.get(p[2]);
    if (!t || tableFor(p[2]) !== "tasks") return err(404, "not_found", "ไม่พบงาน");
    const title = body.title !== undefined ? String(body.title).trim().slice(0, 200) : t.title;
    if (!title) return err(400, "invalid_title", "ต้องมีชื่องาน");
    const due = body.due !== undefined ? (body.due === "" ? null : body.due) : t.due;
    if (due !== null && !isDueDate(due)) return err(400, "invalid_due", "กำหนดส่งต้องเป็นวันที่และเวลาที่มีอยู่จริง");
    const prio = ["high", "medium", "low"].includes(body.priority) ? body.priority : t.priority;
    if (title === t.title && due === t.due && prio === t.priority) return J(t);
    const at = nextTaskRevision(t.updated_at);
    const edits = await db.batch([
      db.prepare("UPDATE tasks SET title=?, due=?, priority=?, updated_at=? WHERE id=? AND user_email=? AND deleted_at IS NULL AND updated_at=?")
        .bind(title, due, prio, at, p[2], auth.email, t.updated_at),
      db.prepare(`INSERT INTO activity_log
        (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
        SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`)
        .bind(`log_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
          auth.email, at, "user", "task_edit", "task", p[2], null,
          JSON.stringify({ before: { title: t.title, due: t.due, priority: t.priority },
            after: { title, due, priority: prio } })),
    ]);
    if (edits[0]?.meta?.changes !== 1) return err(409, "stale_task", "งานนี้ถูกแก้จากอุปกรณ์อื่นแล้ว กรุณาโหลดใหม่");
    if (edits[1]?.meta?.changes !== 1) throw new Error("task_edit_audit_invariant");
    return J(await store.get(p[2]));
  }

  // ---- Inbox: confirm / discard pending items (CAP-04, AGT-02) ----
  if (p[1] === "inbox" && method === "GET") {
    const rows = (await db.prepare("SELECT ci.*, c.text AS capture_text FROM capture_items ci JOIN captures c ON c.id=ci.capture_id WHERE ci.user_email=? AND ci.status IN ('needs_info','needs_confirmation','needs_approval','unauthorized') ORDER BY ci.created_at DESC LIMIT 50").bind(auth.email).all()).results;
    return J({ items: rows.map((r) => ({ id: r.id, type: r.type, status: r.status, reasons: JSON.parse(r.reasons || "[]"), missing: JSON.parse(r.missing_json || "[]"), capture_text: r.capture_text, created_at: r.created_at, ...JSON.parse(r.proposed_json) })) });
  }
  if (p[1] === "inbox" && p[2] && method === "POST") {
    const row = await db.prepare("SELECT * FROM capture_items WHERE id=? AND user_email=?").bind(p[2], auth.email).first();
    if (!row) return err(404, "not_found", "ไม่พบรายการ");
    if (["confirmed", "discarded"].includes(row.status)) return err(409, "already_done", "รายการนี้จัดการไปแล้ว");
    if (!["needs_info","needs_confirmation","needs_approval","unauthorized"].includes(row.status))
      return err(409, "already_done", "รายการนี้จัดการไปแล้ว");
    if (body.action === "discard") {
      const at = nowIso();
      // D1.batch is transactional. changes() gates the audit on this request's
      // immediately preceding status claim, so losers cannot create extra logs.
      // An audit failure rolls back the discard itself.
      const result = await db.batch([
        db.prepare(`UPDATE capture_items SET status='discarded', updated_at=?
          WHERE id=? AND user_email=? AND status IN ('needs_info','needs_confirmation','needs_approval','unauthorized')`)
          .bind(at,row.id,auth.email),
        db.prepare(`INSERT INTO activity_log
          (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
          SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`)
          .bind(`log_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,auth.email,at,
            "user","discard_pending",row.type,row.id,row.capture_id,null),
      ]);
      if (result[0]?.meta?.changes !== 1) return err(409,"already_done","รายการนี้จัดการไปแล้ว");
      if (result[1]?.meta?.changes !== 1) throw new Error("inbox_discard_audit_invariant");
      return J({ id: row.id, status: "discarded" });
    }
    if (body.action !== "confirm") return err(400, "invalid_action", "action ไม่ถูกต้อง");
    if (row.status === "unauthorized") return err(403, "blocked", "รายการนี้ถูกบล็อกตามสิทธิ์ เปิดสิทธิ์ใน Settings ก่อน");
    // L3 needs_approval has no dedicated approval flow in Phase 1.
    // Never allow a direct HTTP confirm to bypass the disabled UI control.
    if (row.status === "needs_approval") return err(403, "approval_not_supported", "รายการนี้ยังอนุมัติผ่าน Inbox ไม่ได้");
    if (!["transaction", "task", "event", "idea"].includes(row.type)) return err(422, "not_supported_phase1", "คำสั่งประเภทนี้ยังไม่รองรับใน Phase 1");
    const proposed = JSON.parse(row.proposed_json);
    // Pending fields from the original capture must be explicitly resolved.
    // Revalidating from scratch alone would silently drop an invalid task due:
    // due is optional in a new manual task but not an unresolved AI proposal.
    if (body.data != null && (typeof body.data !== "object" || Array.isArray(body.data)))
      return err(400, "invalid_data", "ข้อมูลแก้ไขต้องเป็นรายการฟิลด์");
    const corrections = body.data || {};
    const pendingMissing = JSON.parse(row.missing_json || "[]");
    if (!Array.isArray(pendingMissing)) return err(422, "invalid_data", "รายการรอแก้ไขมีข้อมูลไม่ถูกต้อง");
    const unresolved = pendingMissing.filter((field) =>
      typeof field !== "string" || !Object.prototype.hasOwnProperty.call(corrections, field));
    if (unresolved.length) return err(422, "invalid_data", `ต้องระบุข้อมูลที่ขาดก่อนยืนยัน: ${unresolved.join(", ")}`);
    const data = { ...proposed.data, ...corrections };
    const v = validateExtraction({ schema_version: "cap.v1", items: [{ type: row.type, confidence: 1, evidence_span: String(data.amount ?? ""), data, missing_fields: [] }] }, "");
    const it = v.items[0];
    const problems = [...it.missing_fields, ...it.issues.filter((i) => i !== "amount_not_in_source")];
    if (row.type === "event" && !data.end) problems.push("end");
    if (problems.length) return err(422, "invalid_data", `ข้อมูลยังไม่ครบ: ${problems.join(", ")}`);
    const id = await store.confirmPending(row, it.data, proposed.inferred_fields || []);
    if (!id) return err(409,"already_done","รายการนี้จัดการไปแล้ว");
    return J({ id: row.id, status: "confirmed", record_id: id });
  }

  // ---- Undo within window; explicit delete (AGT-04) ----
  if (p[1] === "undo" && method === "POST") {
    const rec = body.record_id && (await store.get(body.record_id));
    if (!rec) return err(404, "not_found", "ไม่พบรายการ");
    if (!String(rec.created_by).startsWith("ai")) return err(409, "not_undoable", "ย้อนกลับได้เฉพาะรายการที่ AI บันทึก");
    if (Date.now() - new Date(rec.created_at).getTime() > (settings.undoSeconds + 5) * 1000) return err(409, "undo_window_passed", "เลยเวลาย้อนกลับแล้ว ลบได้จากหน้ารายการ");
    if (!(await softDelete(db, body.record_id, auth.email, "undo", rec.source_capture_id))) return err(409, "already_done", "รายการนี้จัดการไปแล้ว");
    return J({ record_id: body.record_id, status: "undone" });
  }
  if (p[1] === "records" && p[2] && method === "DELETE") {
    if (body.confirm !== true) return err(428, "confirmation_required", "ต้องยืนยันการลบ");
    const rec = await store.get(p[2]);
    if (!rec) return err(404, "not_found", "ไม่พบรายการ");
    if (!(await softDelete(db, p[2], auth.email, "delete", null, { snapshot: rec }))) return err(409, "already_done", "รายการนี้จัดการไปแล้ว");
    return J({ record_id: p[2], status: "deleted" });
  }

  // ---- Accounts and balance snapshots (separate from income/expense) ----
  if (p[1] === "accounts") return handleAccountsApi(db, auth.email, method, p, body);

  // ---- Finance (FIN-02/05 basic) ----
  if (p[1] === "transactions" && method === "GET") {
    const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    const rows = (await db.prepare("SELECT id,direction,amount_satang,category,description,occurred_at,created_by FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ? ORDER BY occurred_at DESC, created_at DESC").bind(auth.email, `${month}-%`).all()).results;
    const byCat = {};
    let expense = 0, income = 0;
    for (const r of rows) { if (r.direction === "expense") { expense += r.amount_satang; byCat[r.category] = (byCat[r.category] || 0) + r.amount_satang; } else income += r.amount_satang; }
    return J({ month, expense_thb: expense / 100, income_thb: income / 100, by_category_thb: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, v / 100])),
      transactions: rows.map((r) => ({ ...r, amount_thb: r.amount_satang / 100 })), categories: CATEGORIES });
  }

  // ---- Notion (read-only) ----
  if (p[1] === "notion" && p[2] === "status" && method === "GET")
    return J({ configured: notionConfigured(env), ...(await notionStatus(db, auth.email)) });
  if (p[1] === "notion" && p[2] === "sync" && method === "POST") {
    if (!notionConfigured(env)) return err(503, "notion_not_configured", "ยังไม่ได้เชื่อม Notion");
    return J(await syncNotionTasks(env, auth.email, deps.fetch));
  }

  // ---- Manual routines: plans and explicit completed entries ----
  if (p[1] === "routines") return handleRoutinesApi(db, auth.email, method, p, body, url);

  // ---- Activity log, export, settings ----
  if (p[1] === "activity" && method === "GET") {
    return J({ items: (await db.prepare("SELECT at,actor,action,entity_type,entity_id,detail_json FROM activity_log WHERE user_email=? ORDER BY at DESC LIMIT 100").bind(auth.email).all()).results });
  }
  if (p[1] === "export" && method === "GET") {
    const out = { exported_at: nowIso(), user: auth.email, format: "plos-export-v1" };
    for (const t of ["captures", "capture_items", "transactions", "tasks", "events", "ideas", "activity_log", "settings", "external_tasks", "balance_accounts", "account_balance_snapshots", "routine_entries"])
      out[t] = (await db.prepare(`SELECT * FROM ${t} WHERE user_email=?`).bind(auth.email).all()).results;
    await store.logActivity("user", "export", null, null, null, null);
    return new Response(JSON.stringify(out, null, 1), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="plos-export-${out.exported_at.slice(0, 10)}.json"`, "cache-control": "no-store" } });
  }
  if (p[1] === "settings") {
    if (method === "GET") return J(settings);
    if (method === "PUT") {
      const s = { ...settings };
      if (typeof body.emergencyStop === "boolean") s.emergencyStop = body.emergencyStop;
      if (Number.isInteger(body.autoSaveExpenseLimitTHB) && body.autoSaveExpenseLimitTHB >= 0 && body.autoSaveExpenseLimitTHB <= 100000) s.autoSaveExpenseLimitTHB = body.autoSaveExpenseLimitTHB;
      if (Number.isInteger(body.undoSeconds) && body.undoSeconds >= 5 && body.undoSeconds <= 60) s.undoSeconds = body.undoSeconds;
      if (Number.isInteger(body.defaultEventMinutes) && body.defaultEventMinutes >= 15 && body.defaultEventMinutes <= 240) s.defaultEventMinutes = body.defaultEventMinutes;
      if (body.sensitive && typeof body.sensitive.health === "boolean") s.sensitive = { ...s.sensitive, health: body.sensitive.health };
      await db.prepare("INSERT INTO settings (user_email,json,updated_at) VALUES (?,?,?) ON CONFLICT(user_email) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at").bind(auth.email, JSON.stringify(s), nowIso()).run();
      await store.logActivity("user", "settings_change", "settings", null, null, { before: settings, after: s });
      return J(s);
    }
  }
  return err(404, "not_found", "ไม่พบ endpoint");
}

async function loadSettings(db, email) {
  const r = await db.prepare("SELECT json FROM settings WHERE user_email=?").bind(email).first();
  const s = r ? JSON.parse(r.json) : {};
  return { ...DEFAULTS, ...s, sensitive: { ...DEFAULTS.sensitive, ...(s.sensitive || {}) } };
}
async function softDelete(db, id, email, action, captureId = null, detail = null) {
  const table = tableFor(id);
  if (!table) throw new Error("unsupported_record_type");
  const at = nowIso();
  // One transactional status claim and winner-only audit. A failing audit
  // rolls back the soft delete; concurrent callers cannot both succeed.
  const results = await db.batch([
    db.prepare(`UPDATE ${table} SET deleted_at=?, updated_at=?
      WHERE id=? AND user_email=? AND deleted_at IS NULL`).bind(at, at, id, email),
    db.prepare(`INSERT INTO activity_log
      (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json)
      SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1`)
      .bind(`log_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
        email, at, "user", action, table, id, captureId, detail ? JSON.stringify(detail) : null),
  ]);
  if (results[0]?.meta?.changes !== 1) return false;
  if (results[1]?.meta?.changes !== 1) throw new Error("delete_audit_invariant");
  return true;
}
function addDays(day, n) { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// PLAN-03 v1: deterministic, explainable priority score.
export function scoreTask(t, day) {
  let score = 0; const why = [];
  const dueDay = dueBangkokDay(t.due);
  if (t.status === "in_progress") { score += 40; why.push("กำลังทำอยู่"); }
  if (dueDay && dueDay < day) { score += 100; why.push("เลยกำหนดแล้ว"); }
  else if (dueDay === day) { score += 80; why.push("ครบกำหนดวันนี้"); }
  else if (dueDay) { score += 50; why.push(`ครบกำหนด ${dueDay}`); }
  else { score += 10; why.push("ไม่มีกำหนดส่ง"); }
  if (t.priority === "high") { score += 30; why.push("ความสำคัญสูง"); }
  else if (t.priority === "medium") score += 10;
  return { ...t, score, reason: why.join(" · ") };
}

export async function chatContext(db, email, now = new Date()) {
  const today = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const byCat = (await db.prepare("SELECT category, SUM(amount_satang)/100.0 AS thb, COUNT(*) AS n FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at LIKE ? GROUP BY category").bind(email, `${month}-%`).all()).results;
  // AI responses must receive the same chronological deadlines as Today/Study.
  const tasks = (await db.prepare(`SELECT title,due,priority,status FROM tasks
    WHERE user_email=? AND deleted_at IS NULL AND status!='done'
    ORDER BY due IS NULL, ${DUE_INSTANT_SQL}, id LIMIT 30`).bind(email).all()).results;
  const events = (await db.prepare(`SELECT title,start,"end" FROM events
    WHERE user_email=? AND deleted_at IS NULL
      -- Include appointments carried over from the previous day (half-open overlap).
      AND julianday("end") > julianday(?)
    ORDER BY julianday(start), id LIMIT 20`).bind(email, `${today}T00:00:00+07:00`).all()).results;
  const notion = (await db.prepare(`SELECT title,due,priority FROM external_tasks
    WHERE user_email=? AND status='open'
    ORDER BY due IS NULL, ${DUE_INSTANT_SQL}, id LIMIT 30`).bind(email).all()).results;
  return { today, timezone: "Asia/Bangkok", month, spending_this_month_by_category_thb: byCat, open_tasks: tasks, notion_tasks: notion, upcoming_events: events };
}

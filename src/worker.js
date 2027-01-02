// Personal Life OS — Phase 1 Worker (API + static PWA).
import { googleAllowed, googleClientId } from "./google.js";
import { authenticate } from "./auth.js";
import { passphraseConfigured, passphraseMatches, makeSession, readSession,
  registerSession, revokeSession, revokeAllSessions, setCookie, clearCookie, loginBlocked, recordAttempt } from "./session.js";
import { d1Store, tableFor } from "./store.js";
import { handleAccountsApi } from "./accounts.js";
import { processCapture, toBkk } from "./core/pipeline.js";
import { DEFAULTS } from "./core/permissions.js";
import { validateExtraction, CATEGORIES } from "./core/validate.js";
import { isRealBkkTime, isRealDay, isRealIso, resolveDate } from "./core/dateResolver.js";
import { reprocessForUser, reprocessAll, aiStatusOf } from "./reprocess.js";
import { syncNotionTasks, notionConfigured, notionStatus } from "./notion.js";
import { OWNER } from "./session.js";
import { handleClipsApi } from "./clips.js";
import { handleLifeApi, buildSummary } from "./life.js";
import { handlePlanApi } from "./plan.js";
import { handleHealthApi } from "./health.js";
import { buildDigest, DIGEST_KINDS } from "./digest.js";
import { handleTelegramApi, runNotifications } from "./telegram.js";
import { systemStatus } from "./status.js";
import { runNews, newsConfigured, handleNewsPush } from "./news.js";
import { handleTelegramWebhook } from "./telegram-bot.js";
import { handleQuickNote } from "./quicknote.js";
import { handleGoogleSync } from "./googlefeed.js";
import { handleClassroomSync, classroomActive, hideNotionClassroom, setNotionRetired } from "./classroom.js";
import { studyCard, studyFeed, studyTasks } from "./studyos.js";
import { readSlip, parseDataUrl, visionProviderOf } from "./slip.js";
import { cleanCategories, displayCategory, englishCategories, toUserCategory } from "./core/categories.js";
const ownerEmail = (env) => (env.ACCESS_AUD && env.ALLOWED_EMAIL ? env.ALLOWED_EMAIL.toLowerCase() : env.AUTH_MODE === "dev" ? env.DEV_EMAIL : OWNER);
import { handleGemini } from "./gemini.js";
import { clipsOn, clipsSummary, clipsUrl, isClipsRoute, moved as clipsMoved, forward as clipsForward } from "./clipsos.js";
import { moneyOn, moneyStore, remoteMoneySource, moneySummary, moneyCategories, isMoneyRoute, moved, forward, undoInMoney, isTxn, moneyUrl } from "./moneyos.js";
import { extractWithAI, extractWithRules, answerWithAI, modelOf, providerOf } from "./extract.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const nowIso = () => new Date().toISOString();

export default {
  async scheduled(event, env, ctx) {
    setNotionRetired(env);
    if (event.cron === "*/15 * * * *") ctx.waitUntil(runNotifications(env, ownerEmail(env), { ctx }).then((r) => console.log("notify", JSON.stringify(r))).catch((e) => console.error("notify_failed", e?.reason || e?.message)));
    if (event.cron === "*/15 * * * *" && newsConfigured(env)) ctx.waitUntil(runNews(env, ownerEmail(env)).then((r) => console.log("news", JSON.stringify(r))).catch((e) => console.error("news_failed", e?.reason || e?.message)));
    if (event.cron === "*/15 * * * *" && notionConfigured(env)) ctx.waitUntil(syncNotionTasks(env, ownerEmail(env)).then((r) => console.log("notion_sync", JSON.stringify(r))));
    if (event.cron === "15 0 * * *")
      ctx.waitUntil(reprocessAll(env).then((r) => console.log("ai_reread", JSON.stringify(r))).catch((e) => console.error("ai_reread_failed", e?.stack || e)));
  },
  async fetch(request, env, ctx) {
    setNotionRetired(env);
    const url = new URL(request.url);
    if (url.pathname.startsWith("/gemini/")) {
      try { return await handleGemini(request, env, url, ownerEmail(env)); }
      catch (e) { console.error("gemini_error", e?.stack || e); return err(502, "gemini_read_failed", "Could not read Life OS."); }
    }
    if (url.pathname === "/telegram/webhook") {
      const email = ownerEmail(env);
      const handle = async (method, path, body) => {
        const u = new URL(path, url.origin);
        const res = await handleApi(new Request(u, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) }), env, u, { ctx, trustedEmail: email });
        return { status: res.status, body: await res.json().catch(() => ({})) };
      };
      try { return await handleTelegramWebhook(request, env, { email, handle }); }
      catch (e) { console.error("telegram_webhook_error", e?.message); return new Response("ok"); }
    }
    if (!url.pathname.startsWith("/api/")) return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    // Token-only endpoint for iPhone Shortcuts: adds one line to the Quick Inbox, nothing else.
    // Token-only endpoint for the Google Apps Script: pushes calendar events and unread mail headers.
    if (url.pathname === "/api/google-sync") return handleGoogleSync(request, env, ownerEmail(env));
    // Token-only endpoint for the Classroom Apps Script: pushes open assignments (replaces Classroom → Notion).
    if (url.pathname === "/api/classroom-sync") return handleClassroomSync(request, env, ownerEmail(env));
    if (url.pathname === "/api/news-push") return handleNewsPush(request, env, ownerEmail(env));
    if (url.pathname === "/api/quick-note") return handleQuickNote(request, env, ownerEmail(env));
    if (url.pathname === "/api/health") return J({ ok: true, version: env.APP_VERSION || "dev" });
    try {
      return await handleApi(request, env, url, { ctx });
    } catch (e) {
      console.error("api_error", e?.stack || e);
      return err(500, "server_error", "Something went wrong on the server. Anything that reached the server is still saved.");
    }
  },
};

export async function handleApi(request, env, url, deps = {}) {
  if (url.pathname === "/api/google-client" && request.method === "GET") return J({ clientId: passphraseConfigured(env) ? googleClientId(env) : "" });
  // ---- Login / logout (passphrase mode) ----
  if (url.pathname === "/api/login" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    if (!passphraseConfigured(env)) return err(503, "auth_not_configured", "The app passphrase has not been set up yet.");
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    if (await loginBlocked(env.DB, ip)) return err(429, "too_many_attempts", "Too many wrong attempts. Try again in 15 minutes.");
    const body = await request.json().catch(() => ({}));
    const ok = body.credential ? await googleAllowed(env, body.credential, deps.fetch) : await passphraseMatches(env, body.passphrase);
    await recordAttempt(env.DB, ip, ok);
    if (!ok) return body.credential ? err(401, "wrong_account", "This Google account is not allowed.") : err(401, "wrong_passphrase", "Wrong passphrase.");
    // Fail safe: public computer mode unless explicitly opting into personal.
    const publicDevice = body.public_device !== false;
    const s = await makeSession(env, undefined, 30, { publicDevice });
    try { await registerSession(env.DB, s); }
    catch { return err(503, "auth_store_unavailable", "Could not start a session yet."); }
    return new Response(JSON.stringify({ ok: true, mode: s.mode }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": setCookie(s.value, s.maxAge),
    } });
  }
  if (url.pathname === "/api/logout" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    if (!passphraseConfigured(env)) return err(503, "auth_not_configured", "Login is not ready yet.");
    const token = await readSession(request, env);
    try { if (token) await revokeSession(env.DB, token.sid); }
    catch { return err(503, "auth_store_unavailable", "Could not confirm the sign-out yet."); }
    return new Response(JSON.stringify({ ok: true }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": clearCookie(),
    } });
  }
  if (url.pathname === "/api/logout-all" && request.method === "POST") {
    if (request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");
    const auth = await authenticate(request, env, deps.fetch);
    if (!auth.ok) return err(auth.status, auth.why, "Not authorized.");
    if (!auth.sessionId) return err(400, "auth_mode_not_supported", "Signing out everywhere only works in passphrase mode.");
    try { await revokeAllSessions(env.DB); }
    catch { return err(503, "auth_store_unavailable", "Could not confirm signing out everywhere yet."); }
    return new Response(JSON.stringify({ ok: true }), { headers: {
      "content-type": "application/json", "cache-control": "no-store", "set-cookie": clearCookie(),
    } });
  }
  // deps.trustedEmail is set only by our own code (the Telegram webhook), never from a request.
  const auth = deps.trustedEmail ? { ok: true, email: deps.trustedEmail } : await authenticate(request, env, deps.fetch);
  if (!auth.ok) return err(auth.status, auth.why, "Not authorized.");
  const method = request.method;
  // Cross-site request guard for state-changing calls.
  if (method !== "GET" && request.headers.get("x-requested-with") !== "plos") return err(403, "csrf", "missing header");

  const db = env.DB;
  const p = url.pathname.split("/").filter(Boolean); // ["api", ...]
  const body = method === "GET" ? null : await request.json().catch(() => ({}));
  // Money OS switch (src/moneyos.js): money routes go to Money OS for the bot, and answer 410 to the browser.
  const money = moneyOn(env);
  if (money && isMoneyRoute(p, method)) return deps.trustedEmail ? forward(env, method, url, body) : moved(env);
  // Clips OS switch (src/clipsos.js): same idea for /api/clips.
  const clipsRemote = clipsOn(env);
  if (clipsRemote && isClipsRoute(p)) return deps.trustedEmail ? clipsForward(env, method, url, body) : clipsMoved(env);
  const store = money ? moneyStore(d1Store(db, auth.email), env) : d1Store(db, auth.email);
  const settings = await loadSettings(db, auth.email);

  // ---- Capture (CAP-01..05) ----
  if (p[1] === "captures" && !p[2] && method === "POST") {
    const text = String(body.text || "").trim();
    if (!text || text.length > 2000) return err(400, "invalid_text", "Message must be 1–2000 characters.");
    const key = String(body.idempotency_key || "");
    if (!/^[\w.:-]{8,100}$/.test(key)) return err(400, "invalid_key", "missing idempotency_key");
    const useRules = env.EXTRACT_MODE === "rules" && env.AUTH_MODE === "dev";
    if (!useRules) {
      const used = await db.prepare("SELECT COUNT(*) AS n FROM captures WHERE user_email=? AND created_at >= ?").bind(auth.email, new Date(Date.now() - 86400000).toISOString()).first();
      if (used.n >= Number(env.DAILY_CAPTURE_LIMIT || 80)) return err(429, "daily_limit", "You have reached today's message limit.");
    }
    const req = { capture_id: `cap_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, idempotency_key: key,
      client_time: isRealIso(body.client_time) ? body.client_time : new Date().toISOString(), timezone: "Asia/Bangkok", source: body.source || "quick_capture", text,
      model: useRules ? "rules" : `${providerOf(env)}:${modelOf(env)}`, categories: (money && await moneyCategories(env)) || settings.categories };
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
      const ctx = await chatContext(db, auth.email, env);
      result.answer = useRules ? null : await answerWithAI(text, ctx, env, deps.fetch);
      if (!result.answer) result.answer = "Can't answer this yet (AI not ready). Check the Today page for your data.";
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
    if (!isRealDay(day)) return err(400, "invalid_date", "That date doesn't exist. Check the day and month.");
    const dayStart = `${day}T00:00:00+07:00`, dayEnd = `${day}T23:59:59+07:00`;
    const events = (await db.prepare('SELECT id,title,start,"end",schedule_type,location,created_by,inferred_fields FROM events WHERE user_email=? AND deleted_at IS NULL AND start <= ? AND "end" >= ? ORDER BY start').bind(auth.email, dayEnd, dayStart).all()).results;
    const open = (await db.prepare("SELECT * FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' AND (due IS NULL OR due <= ?) ORDER BY due IS NULL, due LIMIT 100").bind(auth.email, `${addDays(day, 2)}T23:59:59+07:00`).all()).results;
    const done = (await db.prepare("SELECT id,title,completed_at FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status='done' AND completed_at >= ?").bind(auth.email, new Date(new Date(dayStart).getTime()).toISOString()).all()).results;
    const ms = await moneySummary(env); // undefined when Money OS is off
    const spend = ms === undefined
      ? await db.prepare("SELECT COALESCE(SUM(amount_satang),0) AS s, COUNT(*) AS n FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at=?").bind(auth.email, day).first()
      : ms.unavailable || ms.today.date !== day ? { s: null, n: null } : { s: Math.round(ms.today.spend_thb * 100), n: ms.today.spend_count };
    const inbox = await db.prepare("SELECT COUNT(*) AS n FROM capture_items WHERE user_email=? AND status IN ('needs_info','needs_confirmation','needs_approval')").bind(auth.email).first();
    let ext = [];
    let notionSync = null;
    const classroomOn = await classroomActive(db, auth.email);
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
      ext = (await db.prepare("SELECT id,title,due,priority,study_type,life_area,task_source,url FROM external_tasks WHERE user_email=? AND source='notion' AND status='open' AND (due IS NULL OR due <= ?)" + hideNotionClassroom(classroomOn) + " ORDER BY due IS NULL, due LIMIT 60")
        .bind(auth.email, `${addDays(day, 2)}T23:59:59+07:00`).all()).results
        .map((x) => ({ ...x, status: "todo", source: "notion", read_only: true }));
    }
    // Classroom assignments pushed directly by the Apps Script (no Notion needed).
    ext = ext.concat((await db.prepare("SELECT id,title,due,priority,study_type,life_area,task_source,url FROM external_tasks WHERE user_email=? AND source='classroom' AND status='open' AND (due IS NULL OR due <= ?) ORDER BY due IS NULL, due LIMIT 60")
      .bind(auth.email, `${addDays(day, 2)}T23:59:59+07:00`).all()).results
      .map((x) => ({ ...x, status: "todo", source: "classroom", read_only: true })));
    const study = await studyFeed(env, auth.email, deps.ctx, deps.fetch);
    const soon = `${addDays(day, 2)}`;
    const st = studyTasks(study).filter((t) => !t.due || t.due <= soon);
    const tasks = [...open, ...ext, ...st].map((t) => scoreTask(t, day)).sort((a, b) => b.score - a.score);
    const nowStr = toBkk(new Date());
    const nextEvent = events.find((e) => e.end > nowStr) || null;
    return J({ date: day, next_action: tasks[0] || null, next_event: nextEvent, tasks, events, done_today: done,
      spend_today_thb: spend.s == null ? null : spend.s / 100, transactions_today: spend.n,
      money_os: money ? { url: moneyUrl(env), unavailable: !!ms?.unavailable } : null,
      clips_os: clipsRemote ? { url: clipsUrl(env) } : null, inbox_count: inbox.n, emergency_stop: settings.emergencyStop, notion_sync: notionSync,
      study_exams: study.exams.filter((x) => x.date >= day && x.date <= addDays(day, 7)), study_card: study.configured ? studyCard(study, day) : null });
  }

  // ---- Tasks (PLAN-06) ----
  if (p[1] === "tasks" && method === "POST" && !p[2]) {
    const title = String(body.title || "").trim().slice(0, 200);
    if (!title) return err(400, "invalid_title", "A task needs a title.");
    if (body.due && !okDue(body.due)) return err(400, "invalid_due", "That due date doesn't exist. Check the day and month.");
    const id = await store.insert("task", { title, due: body.due || null, priority: ["high", "medium", "low"].includes(body.priority) ? body.priority : "medium", created_by: "user" });
    return J(await store.get(id), 201);
  }
  if (p[1] === "tasks" && p[2] && method === "POST" && p[3] === "action") {
    const t = await store.get(p[2]);
    if (!t || tableFor(p[2]) !== "tasks") return err(404, "not_found", "Task not found.");
    const next = { start: "in_progress", pause: "paused", complete: "done", reopen: "todo" }[body.action];
    if (!next) return err(400, "invalid_action", "Invalid action.");
    const t2 = nowIso();
    await db.prepare("UPDATE tasks SET status=?, started_at=COALESCE(started_at, CASE WHEN ?='in_progress' THEN ? END), completed_at=CASE WHEN ?='done' THEN ? ELSE NULL END, updated_at=? WHERE id=? AND user_email=?")
      .bind(next, next, t2, next, t2, t2, p[2], auth.email).run();
    await store.logActivity("user", `task_${body.action}`, "task", p[2], null, { from: t.status, to: next });
    return J(await store.get(p[2]));
  }
  if (p[1] === "tasks" && p[2] && method === "PATCH") {
    const t = await store.get(p[2]);
    if (!t || tableFor(p[2]) !== "tasks") return err(404, "not_found", "Task not found.");
    const title = body.title !== undefined ? String(body.title).trim().slice(0, 200) : t.title;
    if (!title) return err(400, "invalid_title", "A task needs a title.");
    if (body.due && !okDue(body.due)) return err(400, "invalid_due", "That due date doesn't exist. Check the day and month.");
    const due = body.due !== undefined ? body.due || null : t.due;
    const prio = ["high", "medium", "low"].includes(body.priority) ? body.priority : t.priority;
    await db.prepare("UPDATE tasks SET title=?, due=?, priority=?, updated_at=? WHERE id=? AND user_email=?").bind(title, due, prio, nowIso(), p[2], auth.email).run();
    await store.logActivity("user", "task_edit", "task", p[2], null, { before: { title: t.title, due: t.due, priority: t.priority }, after: { title, due, priority: prio } });
    return J(await store.get(p[2]));
  }

  // ---- Inbox: confirm / discard pending items (CAP-04, AGT-02) ----
  if (p[1] === "inbox" && method === "GET") {
    const rows = (await db.prepare("SELECT ci.*, c.text AS capture_text FROM capture_items ci JOIN captures c ON c.id=ci.capture_id WHERE ci.user_email=? AND ci.status IN ('needs_info','needs_confirmation','needs_approval','unauthorized') ORDER BY ci.created_at DESC LIMIT 50").bind(auth.email).all()).results;
    return J({ items: rows.map((r) => ({ id: r.id, type: r.type, status: r.status, reasons: JSON.parse(r.reasons || "[]"), missing: JSON.parse(r.missing_json || "[]"), capture_text: r.capture_text, created_at: r.created_at, ...JSON.parse(r.proposed_json) })) });
  }
  if (p[1] === "inbox" && p[2] && method === "POST") {
    const row = await db.prepare("SELECT * FROM capture_items WHERE id=? AND user_email=?").bind(p[2], auth.email).first();
    if (!row) return err(404, "not_found", "Item not found.");
    if (["confirmed", "discarded"].includes(row.status)) return err(409, "already_done", "This item was already handled.");
    if (body.action === "discard") {
      await db.prepare("UPDATE capture_items SET status='discarded', updated_at=? WHERE id=?").bind(nowIso(), row.id).run();
      await store.logActivity("user", "discard_pending", row.type, row.id, row.capture_id, null);
      return J({ id: row.id, status: "discarded" });
    }
    if (body.action !== "confirm") return err(400, "invalid_action", "Invalid action.");
    if (row.status === "unauthorized") return err(403, "blocked", "This item is blocked by your permissions. Allow it in Settings first.");
    if (!["transaction", "task", "event", "idea"].includes(row.type)) return err(422, "not_supported_phase1", "This kind of command isn't supported yet.");
    const proposed = JSON.parse(row.proposed_json);
    const data = { ...proposed.data, ...(body.data || {}) };
    const v = validateExtraction({ schema_version: "cap.v1", items: [{ type: row.type, confidence: 1, evidence_span: String(data.amount ?? ""), data, missing_fields: [] }] }, "", settings.categories);
    const it = v.items[0];
    const problems = [...it.missing_fields, ...it.issues.filter((i) => i !== "amount_not_in_source")];
    if (row.type === "event" && !data.end && !problems.includes("end")) problems.push("end");
    if (row.type === "transaction" && !data.occurred_at && !problems.includes("occurred_at")) problems.push("occurred_at");
    if (problems.length) return err(422, "invalid_data", `Missing information: ${problems.map((f) => (f === "occurred_at" ? "date" : f)).join(", ")}`);
    const id = await store.insert(row.type, { ...it.data, source_capture_id: row.capture_id, created_by: "ai_confirmed", inferred_fields: proposed.inferred_fields || [] });
    if (!(await store.get(id))) return err(500, "save_failed", "Could not save.");
    await db.prepare("UPDATE capture_items SET status='confirmed', record_type=?, record_id=?, updated_at=? WHERE id=?").bind(row.type, id, nowIso(), row.id).run();
    await store.logActivity("user", "confirm_pending", row.type, id, row.capture_id, { pending_id: row.id });
    return J({ id: row.id, status: "confirmed", record_id: id });
  }

  // ---- Undo within window; explicit delete (AGT-04) ----
  if (p[1] === "undo" && method === "POST") {
    const rec = body.record_id && (await store.get(body.record_id));
    if (!rec) return err(404, "not_found", "Item not found.");
    if (!String(rec.created_by).startsWith("ai")) return err(409, "not_undoable", "Only items saved by AI can be undone.");
    if (Date.now() - new Date(rec.created_at).getTime() > ((deps.trustedEmail ? 3600 : settings.undoSeconds) + 5) * 1000) return err(409, "undo_window_passed", "The undo window has passed. You can delete it from the list instead.");
    if (money && isTxn(body.record_id)) {
      const r = await undoInMoney(env, body.record_id);
      if (r.status !== 200) return err(r.status, r.body?.error || "undo_failed", r.body?.message || "Could not undo.");
    } else await softDelete(db, body.record_id, auth.email);
    await store.logActivity("user", "undo", tableFor(body.record_id), body.record_id, rec.source_capture_id, null);
    return J({ record_id: body.record_id, status: "undone" });
  }
  if (p[1] === "records" && p[2] && method === "DELETE") {
    if (body.confirm !== true) return err(428, "confirmation_required", "Please confirm the delete.");
    const rec = await store.get(p[2]);
    if (!rec) return err(404, "not_found", "Item not found.");
    await softDelete(db, p[2], auth.email);
    await store.logActivity("user", "delete", tableFor(p[2]), p[2], null, { snapshot: rec });
    return J({ record_id: p[2], status: "deleted" });
  }

  // ---- Accounts and balance snapshots (separate from income/expense) ----
  if (p[1] === "accounts") return handleAccountsApi(db, auth.email, method, p, body);

  // ---- Finance: month view, where money goes, manual entry, slips ----
  if (p[1] === "transactions" && !p[2] && method === "GET") {
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    const rows = (await db.prepare("SELECT id,direction,amount_satang,category,description,occurred_at,created_by,reference FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at LIKE ? ORDER BY occurred_at DESC, created_at DESC").bind(auth.email, `${month}-%`).all()).results;
    const byCat = {}, incomeByCat = {};
    let expense = 0, income = 0;
    for (const r of rows) {
      const c = displayCategory(r.category);
      if (r.direction === "expense") { expense += r.amount_satang; byCat[c] = (byCat[c] || 0) + r.amount_satang; }
      else { income += r.amount_satang; incomeByCat[c] = (incomeByCat[c] || 0) + r.amount_satang; }
    }
    const first = `${addMonths(month, -5)}-01`;
    const trend = (await db.prepare("SELECT substr(occurred_at,1,7) AS m, direction, SUM(amount_satang) AS s FROM transactions WHERE user_email=? AND deleted_at IS NULL AND occurred_at >= ? AND occurred_at <= ? GROUP BY m, direction").bind(auth.email, first, `${month}-31`).all()).results;
    const months = Array.from({ length: 6 }, (_, i) => addMonths(month, i - 5));
    const thbMap = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / 100]));
    return J({ month, expense_thb: expense / 100, income_thb: income / 100, net_thb: (income - expense) / 100,
      by_category_thb: thbMap(byCat), income_by_category_thb: thbMap(incomeByCat),
      trend: months.map((m) => ({ month: m, expense_thb: (trend.find((t) => t.m === m && t.direction === "expense")?.s || 0) / 100,
        income_thb: (trend.find((t) => t.m === m && t.direction === "income")?.s || 0) / 100 })),
      transactions: rows.map((r) => ({ ...r, category: displayCategory(r.category), amount_thb: r.amount_satang / 100 })),
      categories: settings.categories });
  }
  if (p[1] === "transactions" && !p[2] && method === "POST") {
    const d = cleanTxn(body, settings.categories);
    if (d.error) return err(400, "invalid_data", d.error);
    if (d.reference) {
      const dup = await db.prepare("SELECT id FROM transactions WHERE user_email=? AND reference=? AND deleted_at IS NULL").bind(auth.email, d.reference).first();
      if (dup) return err(409, "duplicate_slip", "This slip was already saved.");
    }
    const id = await store.insert("transaction", { ...d, created_by: body.source === "slip" ? "ai_confirmed" : "user" });
    const saved = await store.get(id);
    if (!saved) return err(500, "save_failed", "Could not save.");
    return J({ ...saved, amount_thb: saved.amount_satang / 100 }, 201);
  }
  if (p[1] === "transactions" && p[2] && method === "PATCH") {
    const t = await store.get(p[2]);
    if (!t || tableFor(p[2]) !== "transactions") return err(404, "not_found", "Item not found.");
    const category = body.category !== undefined ? toUserCategory(String(body.category), settings.categories) : t.category;
    const description = body.description !== undefined ? (String(body.description).trim().slice(0, 200) || null) : t.description;
    await db.prepare("UPDATE transactions SET category=?, description=?, updated_at=? WHERE id=? AND user_email=?").bind(category, description, nowIso(), p[2], auth.email).run();
    await store.logActivity("user", "transaction_edit", "transaction", p[2], null, { before: { category: t.category, description: t.description }, after: { category, description } });
    const saved = await store.get(p[2]);
    return J({ ...saved, category: displayCategory(saved.category), amount_thb: saved.amount_satang / 100 });
  }
  if (p[1] === "slips" && p[2] === "read" && method === "POST") {
    const img = parseDataUrl(body.image);
    if (!img) return err(400, "invalid_image", "Invalid image (JPG/PNG/WebP up to 3 MB).");
    if (visionProviderOf(env) === "none") return err(503, "ai_not_configured", "AI for reading slips is not set up yet.");
    // Each slip is one paid vision call when ANTHROPIC_API_KEY is set, so cap them per day like messages.
    const read = await db.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE user_email=? AND action='slip_read' AND at >= ?").bind(auth.email, new Date(Date.now() - 86400000).toISOString()).first();
    if (read.n >= Number(env.DAILY_SLIP_LIMIT || 30)) return err(429, "daily_limit", "You have read today's maximum number of slips. Type the amount instead, or try again tomorrow.");
    try {
      const proposal = await (deps.readSlip || readSlip)(env, img, settings.categories, deps.fetch);
      await store.logActivity("ai", "slip_read", "transaction", null, null, { amount: proposal.amount, missing: proposal.missing });
      return J(proposal);
    } catch (e) {
      console.error("slip_read_failed", e?.reason || e?.message);
      return err(502, "slip_unreadable", "AI couldn't read the slip. Try a sharper photo or enter it yourself.");
    }
  }

  // ---- Clip library ----
  if (p[1] === "clips") return handleClipsApi(db, auth.email, env, method, p, body, url, deps);

  // ---- Telegram notifications (status, connect, test) ----
  if (p[1] === "status" && !p[2] && method === "GET") return J(await systemStatus(env, auth.email, { fetchImpl: deps.fetch || fetch }));
  if (p[1] === "telegram") return handleTelegramApi(db, auth.email, env, method, p, { fetch: deps.fetch, origin: url.origin });

  // ---- AI digest (morning / evening / week). Read-only; falls back to plain text without AI ----
  if (p[1] === "digest" && !p[2] && method === "GET") {
    const kind = url.searchParams.get("kind") || "morning";
    if (!DIGEST_KINDS.includes(kind)) return err(400, "bad_kind", "kind must be morning, evening or week.");
    // Cached for 30 minutes so opening Today often does not call the AI each time; ?fresh=1 (Refresh button) rewrites it.
    return J(await buildDigest(env, db, auth.email, kind, { ctx: deps.ctx, fetchImpl: deps.fetch, cacheMinutes: url.searchParams.get("fresh") === "1" ? 0 : 30 }));
  }

  // ---- Habits, journal, goals, skincare, summary ----
  if ((money || clipsRemote) && p[1] === "summary" && method === "GET") {
    const [m, c] = await Promise.all([moneySummary(env), clipsSummary(env)]);
    const s = await buildSummary(db, auth.email, new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10), { money: m, clips: c });
    if (money) s.today.money_os = { url: moneyUrl(env) }; // bills are paid in Money OS now: Today shows a link instead of Paid / Skip
    if (clipsRemote) s.today.clips_os = { url: clipsUrl(env) };
    return J(s);
  }
  if (["habits", "journal", "goals", "skin", "summary"].includes(p[1]))
    return handleLifeApi(db, auth.email, method, p, body, url, (actor, action, type, id) => store.logActivity(actor, action, type, id, null, null));

  if (p[1] === "vitals")
    return handleHealthApi(db, auth.email, method, p, body, url, (action, type, id) => store.logActivity("user", action, type, id, null, null));

  // ---- Plan (inbox, projects, board), bills & subscriptions, daily check-in ----
  if (["plan", "bills", "checkin"].includes(p[1]))
    return handlePlanApi(db, auth.email, method, p, body, url, settings, (actor, action, type, id) => store.logActivity(actor, action, type, id, null, null), { env, ctx: deps.ctx, fetch: deps.fetch });

  // ---- Notion (read-only) ----
  if (p[1] === "notion" && p[2] === "status" && method === "GET")
    return J({ configured: notionConfigured(env), ...(await notionStatus(db, auth.email)) });
  if (p[1] === "notion" && p[2] === "sync" && method === "POST") {
    if (!notionConfigured(env)) return err(503, "notion_not_configured", "Notion is not connected.");
    return J(await syncNotionTasks(env, auth.email, deps.fetch));
  }

  // ---- Activity log, export, settings ----
  if (p[1] === "activity" && method === "GET") {
    return J({ items: (await db.prepare("SELECT at,actor,action,entity_type,entity_id,detail_json FROM activity_log WHERE user_email=? ORDER BY at DESC LIMIT 100").bind(auth.email).all()).results });
  }
  if (p[1] === "export" && method === "GET") {
    const out = { exported_at: nowIso(), user: auth.email, format: "plos-export-v1" };
    for (const t of ["captures", "capture_items", "transactions", "tasks", "events", "ideas", "activity_log", "settings", "external_tasks", "balance_accounts", "account_balance_snapshots", "clips",
      "habits", "habit_checks", "journal_entries", "goals", "skin_products", "skin_logs", "skin_photos",
      "inbox_notes", "projects", "bills", "checkins", "health_entries", "food_log"])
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
      if (body.categories !== undefined) {
        const c = cleanCategories(body.categories);
        if (!c) return err(400, "invalid_categories", "Use 1–20 categories, each up to 20 characters.");
        s.categories = c;
      }
      await db.prepare("INSERT INTO settings (user_email,json,updated_at) VALUES (?,?,?) ON CONFLICT(user_email) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at").bind(auth.email, JSON.stringify(s), nowIso()).run();
      await store.logActivity("user", "settings_change", "settings", null, null, { before: settings, after: s });
      return J(s);
    }
  }
  return err(404, "not_found", "Endpoint not found.");
}

async function loadSettings(db, email) {
  const r = await db.prepare("SELECT json FROM settings WHERE user_email=?").bind(email).first();
  const s = r ? JSON.parse(r.json) : {};
  return { ...DEFAULTS, ...s, sensitive: { ...DEFAULTS.sensitive, ...(s.sensitive || {}) }, categories: englishCategories(s.categories) };
}
async function softDelete(db, id, email) {
  await db.prepare(`UPDATE ${tableFor(id)} SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?`).bind(nowIso(), nowIso(), id, email).run();
}
function addMonths(month, n) { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); }
const okDue = (v) => isRealDay(v) || isRealBkkTime(v);
/** Validates a user-entered (or slip-confirmed) transaction. */
function cleanTxn(b, categories) {
  const amount = typeof b.amount === "number" ? b.amount : Number(String(b.amount ?? "").replace(/,/g, ""));
  if (!(amount > 0) || amount >= 1e6 || Math.round(amount * 100) !== Math.round(amount * 100 * 1e6) / 1e6) return { error: "Invalid amount." };
  const occurred_at = b.occurred_at || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  if (!isRealDay(occurred_at)) return { error: "Invalid date." };
  const reference = b.reference ? String(b.reference).replace(/\s+/g, "").slice(0, 60) || null : null;
  return { direction: b.direction === "income" ? "income" : "expense", amount: Math.round(amount * 100) / 100, occurred_at, reference,
    category: toUserCategory(String(b.category || ""), categories), description: String(b.description || "").trim().slice(0, 200) || null };
}
function addDays(day, n) { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

// PLAN-03 v1: deterministic, explainable priority score.
export function scoreTask(t, day) {
  let score = 0; const why = [];
  const dueDay = t.due ? t.due.slice(0, 10) : null;
  if (t.status === "in_progress") { score += 40; why.push("in progress"); }
  if (dueDay && dueDay < day) { score += 100; why.push("overdue"); }
  else if (dueDay === day) { score += 80; why.push("due today"); }
  else if (dueDay) { score += 50; why.push(`due ${dueDay}`); }
  else { score += 10; why.push("no due date"); }
  if (t.priority === "high") { score += 30; why.push("high priority"); }
  else if (t.priority === "medium") score += 10;
  const reason = why.join(" · ");
  return { ...t, score, reason: reason.charAt(0).toUpperCase() + reason.slice(1) };
}

async function chatContext(db, email, env) {
  const month = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const byCat = moneyOn(env) ? await moneyByCategory(env, month) : (await db.prepare("SELECT category, SUM(amount_satang)/100.0 AS thb, COUNT(*) AS n FROM transactions WHERE user_email=? AND deleted_at IS NULL AND direction='expense' AND occurred_at LIKE ? GROUP BY category").bind(email, `${month}-%`).all()).results;
  const tasks = (await db.prepare("SELECT title,due,priority,status FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' ORDER BY due IS NULL, due LIMIT 30").bind(email).all()).results;
  const events = (await db.prepare('SELECT title,start,"end" FROM events WHERE user_email=? AND deleted_at IS NULL AND start >= ? ORDER BY start LIMIT 20').bind(email, `${today}T00:00:00+07:00`).all()).results;
  const notion = (await db.prepare("SELECT title,due,priority FROM external_tasks WHERE user_email=? AND status='open'" + hideNotionClassroom(await classroomActive(db, email)) + " ORDER BY due IS NULL, due LIMIT 30").bind(email).all()).results;
  return { today, timezone: "Asia/Bangkok", month, spending_this_month_by_category_thb: byCat.length || moneyOn(env) ? byCat : NO_MONEY, open_tasks: tasks, notion_tasks: notion, upcoming_events: events };
}

/** An empty list would read as "spent nothing". */
const NO_MONEY = "Not available here (it does not mean zero). Spending is kept in Money OS.";
/** This month's spending by category from Money OS, in the shape chatContext used before. */
async function moneyByCategory(env, month) {
  const m = await remoteMoneySource(env).money(month);
  return m.unavailable ? NO_MONEY : m.by.map(([category, thb]) => ({ category, thb }));
}

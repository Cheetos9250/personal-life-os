// One-line money entry from an iPhone/iPad Shortcut (or anything that can send an HTTPS POST), without opening the app.
// "coffee 65", "ข้าว 80 เมื่อวาน", "เงินเดือน +12000" go through the SAME capture pipeline as the Telegram bot and the app
// (same parsing, categories, duplicate and confirm rules). Uncertain items are left waiting in the app, never guessed.
// Its token (QUICK_ADD_TOKEN) can only add entries (or undo one it just made). It cannot read anything and is not your login.
// Texts and amounts are never written to logs here.
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const clip = (s, n = 60) => String(s ?? "").slice(0, n);

function sameToken(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export const quickAddConfigured = (env) => typeof env.QUICK_ADD_TOKEN === "string" && TOKEN_RE.test(env.QUICK_ADD_TOKEN);

function line(type, d = {}) {
  if (type === "transaction") return `${d.direction === "income" ? "Income" : "Expense"} ${baht(d.amount)}${d.category ? ` · ${d.category}` : ""}${d.description ? ` · ${clip(d.description)}` : ""}${d.occurred_at ? ` · ${String(d.occurred_at).slice(0, 10)}` : ""}`;
  if (type === "task") return `Task: ${clip(d.title)}`;
  if (type === "event") return `Event: ${clip(d.title)}`;
  return `${type}: ${clip(d.text || d.title)}`;
}

/** `handle(method, path, body)` calls the app's own API as the owner (wired in worker.js, like the Telegram bot). */
export async function handleQuickAdd(request, env, { handle }) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!quickAddConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Quick add is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.QUICK_ADD_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);

  let text = "", undo = "", key = "", notification = null;
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) { const b = await request.json().catch(() => ({})); text = String(b.text ?? ""); undo = String(b.undo ?? ""); key = String(b.key ?? ""); notification = b.notification && typeof b.notification === "object" ? b.notification : null; }
  else if (type.includes("application/x-www-form-urlencoded")) { const p = new URLSearchParams(await request.text().catch(() => "")); text = String(p.get("text") ?? ""); undo = String(p.get("undo") ?? ""); key = String(p.get("key") ?? ""); }
  else text = await request.text().catch(() => "");

  if (undo) {
    if (!/^[\w-]{3,64}$/.test(undo)) return J({ error: "invalid_undo", message: "Bad undo id." }, 400);
    const r = await handle("POST", "/api/undo", { record_id: undo });
    if (r.status === 200) return J({ ok: true, message: "↩️ Undone. Nothing was kept." });
    return J({ ok: false, error: "undo_failed", message: r.status === 409 ? "Too late to undo here. Delete it in the app." : "Couldn't undo." }, r.status === 409 ? 409 : 502);
  }

  // Bank notification from the Android (Termux) script: parsed by rules in banknotify.js, never the AI pipeline.
  if (notification) {
    const n = notification;
    const r = await handle("POST", "/api/transactions/notification", { app: String(n.app ?? "").slice(0, 80), title: String(n.title ?? "").slice(0, 200), text: String(n.text ?? "").slice(0, 600), posted_at: String(n.posted_at ?? "").slice(0, 40), key: String(n.key ?? "").slice(0, 64) });
    if (r.status >= 500 || !r.body) return J({ ok: false, error: "failed", message: "Something went wrong. Nothing was saved." }, 502);
    if (r.status >= 400) return J({ ok: false, status: r.body.error, message: r.body.message }, r.status);
    return J({ ok: true, ...r.body, ...(r.body.status === "saved" ? { undo_id: r.body.record_id } : {}) }, r.status);
  }

  text = text.trim().slice(0, 500);
  if (!text) return J({ error: "invalid_text", message: "Send a line like: coffee 65" }, 400);
  // A retry of the same tap (same `key`) must not save twice; otherwise each tap is its own entry.
  const idem = /^[\w.:-]{8,80}$/.test(key) ? `quickadd-${key}` : `quickadd-${crypto.randomUUID()}`;
  const r = await handle("POST", "/api/captures", { text, idempotency_key: idem, source: "shortcut", client_time: new Date().toISOString() });
  if (r.status === 429 || r.status === 400) return J({ ok: false, error: "rejected", message: r.body?.message || "I couldn't use that line." }, r.status);
  if (r.status >= 500 || !r.body) return J({ ok: false, error: "failed", message: "Something went wrong. Nothing was saved." }, 502);

  const items = r.body.items || [];
  if (r.body.answer) return J({ ok: true, status: "answer", message: String(r.body.answer).slice(0, 500) });
  const parts = [], out = [];
  for (const it of items) {
    if (it.status === "answer_only") continue;
    if (it.status === "saved") { parts.push(`✅ Saved: ${line(it.type, it.data)}`); out.push({ status: "saved", type: it.type, record_id: it.record_id }); }
    else if (it.status === "discarded") { parts.push(it.reason === "duplicate" ? "↩️ Already saved earlier. Skipped." : "Skipped."); out.push({ status: "skipped" }); }
    else if (it.status === "not_recorded") { parts.push("ℹ️ That looks like a balance, not income or spending. Add it in the app (Money › Accounts) or send it to the Telegram bot."); out.push({ status: "not_recorded" }); }
    else if (it.pending_id && it.status !== "unauthorized") { parts.push(`📝 Waiting in the app: ${line(it.type, it.proposed)}${(it.missing_fields || []).length ? ` (missing ${it.missing_fields.join(", ")})` : ""}`); out.push({ status: "pending", type: it.type }); }
    else { parts.push(`⚠️ Couldn't handle that (${it.type || "item"}). Open the app to review.`); out.push({ status: "failed" }); }
  }
  if (!parts.length) return J({ ok: false, error: "nothing_found", message: "I couldn't find anything to save. Try: coffee 65" }, 422);
  const first = out.find((o) => o.status === "saved");
  return J({ ok: true, message: parts.join("\n"), items: out, ...(first ? { undo_id: first.record_id } : {}) }, 201);
}

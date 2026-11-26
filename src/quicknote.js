// One-tap notes from an iPhone Shortcut (or anything that can send an HTTPS POST).
// Deliberately tiny: it can ONLY add a line to the Quick Inbox. It cannot read anything, and its token
// (QUICK_NOTE_TOKEN) is not your login. A leaked token can at worst add junk notes.
const TOKEN_RE = /^[A-Za-z0-9_-]{32,200}$/;
const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

function sameToken(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const quickNoteConfigured = (env) => typeof env.QUICK_NOTE_TOKEN === "string" && TOKEN_RE.test(env.QUICK_NOTE_TOKEN);

export async function handleQuickNote(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!quickNoteConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Quick notes are not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.QUICK_NOTE_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);

  let text = "";
  const type = request.headers.get("content-type") || "";
  if (type.includes("application/json")) text = String((await request.json().catch(() => ({}))).text ?? "");
  else if (type.includes("application/x-www-form-urlencoded")) text = String(new URLSearchParams(await request.text().catch(() => "")).get("text") ?? "");
  else text = await request.text().catch(() => "");
  text = text.trim().slice(0, 1000);
  if (!text) return J({ error: "invalid_text", message: "Send some text (up to 1000 characters)." }, 400);

  const open = await env.DB.prepare("SELECT COUNT(*) AS n FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL").bind(email).first();
  if (open.n >= 500) return J({ error: "too_many", message: "The inbox is full (500). Sort some items first." }, 409);
  const id = `ibx_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`, now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO inbox_notes (id,user_email,text,created_at) VALUES (?,?,?,?)").bind(id, email, text, now),
    env.DB.prepare("INSERT INTO activity_log (id,user_email,at,actor,action,entity_type,entity_id,capture_id,detail_json) VALUES (?,?,?,?,?,?,?,?,?)")
      .bind(`log_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`, email, now, "user", "inbox_add", "inbox_note", id, null, JSON.stringify({ via: "shortcut" })),
  ]);
  return J({ ok: true, id }, 201);
}

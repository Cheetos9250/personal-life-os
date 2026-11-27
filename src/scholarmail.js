// Scholarship mail -> Chances. The Apps Script (opt-in) pushes mail from a Gmail label (default "ทุน") and, as a
// fallback, mail that matches scholarship words. This file parses each mail into ONE Chances item (title, organizer,
// deadline, link) and throws the text away. Mail text is never stored, never logged; answers are counts only.
import { googleConfigured, sameToken } from "./googlefeed.js";
import { extractDeadline, scoreItem, cleanUrl, titleKey } from "./opps.js";
import { bkkClock } from "./telegram.js";

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const MAX_BODY = 4000;

const ORG = /(?:จัดโดย|ผู้ให้ทุน|มอบโดย|หน่วยงาน|organi[sz]ed by|organi[sz]er|offered by|sponsored by|provided by|funded by|awarded by)\s*[:：\-–]\s*([^\n\r|]{3,80})/i;
const APPLY = /apply|application|register|details|learn more|สมัคร|ลงทะเบียน|รายละเอียด|อ่านเพิ่ม|ดูเพิ่มเติม/i;
const JUNK_LINK = /unsubscribe|optout|opt-out|preferences|manage[-_]?sub|mailto:|\.(?:png|jpe?g|gif|svg|webp)(?:\?|$)|facebook\.com|twitter\.com|x\.com|instagram\.com|linkedin\.com|youtube\.com|line\.me\/R|view[-_ ]?in[-_ ]?browser|privacy|google\.com\/maps/i;

export function titleOf(subject) {
  let t = clean(subject);
  for (let i = 0; i < 4; i++) t = t.replace(/^(?:re|fwd?|fw|ตอบกลับ|ส่งต่อ)\s*:\s*/i, "").replace(/^\[[^\]]{1,30}\]\s*/, "");
  return t.slice(0, 200);
}

export function organizerOf(body, from) {
  const m = String(body || "").match(ORG);
  return clean(m ? m[1] : from).slice(0, 80);
}

/** Best link in the text: the first one near an "apply / details" word, else the first usable one. https only. */
export function linkOf(body) {
  const text = String(body || "");
  const all = [...text.matchAll(/https:\/\/[^\s<>"'()\[\]]+/g)].map((m) => ({ u: m[0].replace(/[.,;:!?]+$/, ""), at: m.index })).filter((x) => !JUNK_LINK.test(x.u));
  if (!all.length) return null;
  const near = all.find((x) => APPLY.test(text.slice(Math.max(0, x.at - 120), x.at)));
  return cleanUrl((near || all[0]).u);
}

/** Pure: one mail -> an item, or null when it is not a usable scholarship. via "label" = you filed it yourself (trusted); "query" must also look like a scholarship. */
export function parseScholarshipMail(m, today) {
  const body = String(m?.body || "").slice(0, MAX_BODY);
  const title = titleOf(m?.subject);
  if (!title) return null;
  const via = m?.via === "label" ? "label" : "query";
  const sc = scoreItem("scholarship", { title, summary: body.slice(0, 600) });
  if (via === "query" && !sc.keep) return null;
  const deadline = extractDeadline(`${title}. ${body}`, today);
  if (deadline && deadline < today) return null; // already closed
  return { title, organizer: organizerOf(body, clean(m?.from)), deadline, url: linkOf(body), score: Math.max(sc.score, via === "label" ? 3 : 0) };
}

async function hashId(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return "opp_" + [...new Uint8Array(d)].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function ingestScholarshipMail(db, email, messages, now = Date.now()) {
  const today = bkkClock(now).day, stamp = new Date(now).toISOString();
  let scanned = 0, added = 0, skipped = 0;
  for (const m of (Array.isArray(messages) ? messages : []).slice(0, 40)) {
    const id = clean(m?.id).slice(0, 80);
    if (!id) continue;
    const claim = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, `schmail:${id}`, stamp).run();
    if (claim.meta.changes !== 1) continue; // this mail was read before
    scanned++;
    const it = parseScholarshipMail(m, today);
    if (!it) { skipped++; continue; }
    const tk = titleKey(it.title);
    if (!tk) { skipped++; continue; }
    const r = await db.prepare("INSERT OR IGNORE INTO opportunities (id,user_email,kind,title,title_key,url,source,summary,deadline,score,status,found_at,published_at,updated_at) VALUES (?,?,'scholarship',?,?,?,?,NULL,?,?,'new',?,?,?)")
      .bind(await hashId(it.url || `mail:${tk}`), email, it.title, tk, it.url, it.organizer || "Email", it.deadline, it.score, stamp, clean(m?.date) || null, stamp).run();
    if (r.meta.changes === 1) added++; else skipped++;
  }
  return { scanned, added, skipped };
}

/** POST /api/scholarship-ingest, Bearer = GOOGLE_SYNC_TOKEN. Body: { messages: [{ id, from, subject, body, date, via }] }. */
export async function handleScholarshipIngest(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!googleConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Google sync is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.GOOGLE_SYNC_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const raw = await request.text();
  if (raw.length > 400000) return J({ error: "too_big", message: "Payload too large." }, 413);
  let body; try { body = JSON.parse(raw); } catch { return J({ error: "invalid_json", message: "Send JSON: { messages: [...] }." }, 400); }
  return J({ ok: true, ...(await ingestScholarshipMail(env.DB, email, body?.messages)) });
}

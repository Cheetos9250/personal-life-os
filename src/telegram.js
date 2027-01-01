// Telegram notifications (send only). The bot token is a Worker secret; the chat is stored in D1 after
// you press "Connect" in Settings. Nothing here reads your messages except the one-time link step.
import { buildDigest, reviewPrompt } from "./digest.js";
import { planSummary } from "./plan.js";
import { moneySummary } from "./moneyos.js";
import { studyFeed, fetchStudyDigest, studyProgressText, activeDigest } from "./studyos.js";
import { addDays } from "./life.js";
import { webhookSecret } from "./telegram-bot.js";
import { googleView } from "./googlefeed.js";
import { systemStatus, statusAlertLines } from "./status.js";

const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
export const tgConfigured = (env) => typeof env.TELEGRAM_BOT_TOKEN === "string" && TOKEN_RE.test(env.TELEGRAM_BOT_TOKEN);

async function tg(env, method, payload, fetchImpl = fetch) {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload || {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) throw Object.assign(new Error(`telegram_${res.status}`), { reason: body.description || `http_${res.status}` });
  return body.result;
}

/** Plain text only (no Markdown), so nothing in a task title can break the message. `to` = { chat_id, message_thread_id? }. */
async function tgSend(env, to, text, fetchImpl = fetch) {
  await tg(env, "sendMessage", { ...to, text: String(text).slice(0, 3900), disable_web_page_preview: true }, fetchImpl);
}

// Rooms = topics of one Telegram group. Their ids are in the secret TELEGRAM_ROOMS, e.g. {"group":"-1001","payments":2,"plan":3,"news":4,"other":5}.
const ROOMS = { payments: "💳 Payments", plan: "🌅 Morning plan, evening and weekly review", news: "📰 News", other: "⏰ Other reminders and system checks" };

/** Where a room is, or null while it is not set. The General topic (0 or 1) must be sent without a thread id. */
export function roomTarget(env, room) {
  let r; try { r = JSON.parse(env.TELEGRAM_ROOMS || "null"); } catch { r = null; }
  const topic = r?.[room];
  if (!/^-\d+$/.test(String(r?.group)) || !Number.isSafeInteger(topic) || topic < 0) return null;
  return { chat_id: String(r.group), ...(topic > 1 ? { message_thread_id: topic } : {}) };
}

/** Sends to a room, or to the linked private chat when the room is not set or Telegram refuses it (topic deleted, bot removed). */
export async function sendRoom(env, room, chat, text, fetchImpl = fetch) {
  const to = roomTarget(env, room);
  if (to) {
    try { return await tgSend(env, to, text, fetchImpl); }
    catch (e) { if (!/^telegram_40[03]$/.test(e.message)) throw e; console.error("telegram_room_refused", room, e.reason); }
  }
  await tgSend(env, { chat_id: chat }, text, fetchImpl);
}

export const linkedChat = async (db, email) => (await db.prepare("SELECT chat_id FROM telegram_link WHERE user_email=?").bind(email).first())?.chat_id || null;

/** Bangkok clock: { day: "YYYY-MM-DD", hour, dow (0 = Sunday) }. */
export function bkkClock(ms = Date.now()) {
  const d = new Date(ms + 7 * 3600000);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), dow: d.getUTCDay(), ms };
}

/** Claim a message key. True only for the first caller, so overlapping runs never double-send. */
async function claim(db, email, key) {
  const r = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, key, new Date().toISOString()).run();
  return r.meta.changes === 1;
}
const release = (db, email, key) => db.prepare("DELETE FROM notify_log WHERE user_email=? AND key=?").bind(email, key).run();

const HEAD = { morning: "🌅 Morning plan", evening: "🌙 Evening review", week: "📅 Week in review" };
const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** Things that are due and have not been announced yet. Each has a key that is unique per item and due date. */
export async function dueReminders(env, db, email, clock, { ctx, fetchImpl } = {}) {
  const out = [];
  const plan = await planSummary(db, email, clock.day, { money: await moneySummary(env) });
  for (const b of plan.today.bills_due) {
    const stage = b.state === "overdue" ? "overdue" : b.days_left === 0 ? "today" : "soon";
    const when = stage === "overdue" ? "is overdue" : stage === "today" ? "is due today" : `is due in ${b.days_left} day${b.days_left === 1 ? "" : "s"}`;
    out.push({ key: `bill:${b.id}:${b.next_due}:${stage}`, room: "payments", text: `💳 ${b.name} (${baht(b.amount_thb)}) ${when}` });
  }
  const g = await googleView(db, email, clock.day, clock.ms).catch(() => null);
  for (const e of g?.upcoming || []) out.push({ key: `gcal:${e.id}:${e.start}`, text: `📅 Soon: ${e.title} at ${new Date(Date.parse(e.start) + 7 * 3600000).toISOString().slice(11, 16)}${e.location ? ` (${e.location})` : ""}` });
  const tasks = (await db.prepare("SELECT id,title FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' AND substr(due,1,10)=?").bind(email, clock.day).all()).results;
  for (const t of tasks) out.push({ key: `task:${t.id}:${clock.day}`, text: `✅ Due today: ${t.title}` });
  let study = { tasks: [], exams: [] };
  try { study = await studyFeed(env, email, ctx, fetchImpl); } catch { /* optional */ }
  for (const t of study.tasks.filter((x) => !x.done && x.date === clock.day)) out.push({ key: `study:${t.id || t.title}:${clock.day}`, text: `📚 Study task due today: ${t.title}` });
  for (const x of study.exams) {
    const stage = x.date === clock.day ? "today" : x.date === addDays(clock.day, 1) ? "tomorrow" : null;
    if (stage) out.push({ key: `exam:${x.title}:${x.date}:${stage}`, text: `📝 Exam ${stage}: ${x.title}` });
  }
  return out;
}

/**
 * One digest message. The morning and week messages end with a Study OS block (counts from Study OS /digest), added
 * outside the AI text so the numbers are always exact; if Study OS is off or unreachable the message is sent without it.
 * The week message (the Sunday weekly review) also ends with three questions; a reply to it is saved to Journal.
 */
export async function digestMessage(env, db, email, kind, { today, ctx, fetchImpl = fetch, cacheMinutes = 0 } = {}) {
  const parts = [`${HEAD[kind]}\n${(await buildDigest(env, db, email, kind, { today, ctx, fetchImpl, cacheMinutes })).text}`];
  if (kind !== "evening") {
    let exams = []; try { exams = (await studyFeed(env, email, ctx, fetchImpl)).exams || []; } catch { /* no filter */ }
    const day = today || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const study = studyProgressText(activeDigest(await fetchStudyDigest(env, fetchImpl).catch(() => null), exams, day)); if (study) parts.push(study);
  }
  if (kind === "week") parts.push(reviewPrompt());
  return parts.join("\n\n");
}

/**
 * Called every 15 minutes. Sends at most: the morning digest (07:00-11:59), the evening digest (from 21:00),
 * the week digest (Sunday from 21:00) and one batched reminder message. Date-only items start from 07:00
 * so nothing pings at midnight. A failed send is retried on the next tick.
 */
export async function runNotifications(env, email, { now = Date.now(), ctx, fetchImpl = fetch } = {}) {
  if (!tgConfigured(env) || !env.DB) return { skipped: "not_configured" };
  const db = env.DB, chat = await linkedChat(db, email);
  if (!chat) return { skipped: "not_linked" };
  const c = bkkClock(now), sent = [];
  // Housekeeping around 03:00: Telegram update ids are only needed for a few days, sent-message keys for 90.
  if (c.hour === 3) {
    await db.prepare("DELETE FROM notify_log WHERE user_email=? AND key NOT LIKE 'room:%' AND ((key LIKE 'upd:%' AND sent_at < ?) OR sent_at < ?)")
      .bind(email, new Date(now - 3 * 86400000).toISOString(), new Date(now - 90 * 86400000).toISOString()).run().catch(() => {});
  }
  const once = async (key, send) => {
    if (!(await claim(db, email, key))) return;
    try { await send(); sent.push(key); }
    catch (e) { await release(db, email, key).catch(() => {}); console.error("telegram_send_failed", e?.reason || e?.message); }
  };
  // One hello per room the first time it is set (never to the private chat), so a wrong id is noticed at once.
  for (const [room, label] of Object.entries(ROOMS)) {
    const to = roomTarget(env, room);
    if (to) await once(`room:${room}:${to.chat_id}:${to.message_thread_id || 0}`, () => tgSend(env, to, `✅ This room gets: ${label}`, fetchImpl));
  }
  const digest = (kind) => async () => sendRoom(env, "plan", chat, await digestMessage(env, db, email, kind, { today: c.day, ctx, fetchImpl }), fetchImpl);
  if (c.hour >= 7 && c.hour < 12) await once(`digest:morning:${c.day}`, digest("morning"));
  if (c.hour >= 21) {
    await once(`digest:evening:${c.day}`, digest("evening"));
    if (c.dow === 0) await once(`digest:week:${c.day}`, digest("week"));
  }
  // System check once an hour (the :45 tick, 07:45-22:45): one message per broken part per day.
  if (c.hour >= 7 && c.hour < 23 && new Date(now).getUTCMinutes() >= 45) {
    try {
      const down = [];
      for (const a of statusAlertLines(await systemStatus(env, email, { now, fetchImpl }))) if (await claim(db, email, `status:${a.key}:${c.day}`)) down.push(a);
      if (down.length) {
        try { await sendRoom(env, "other", chat, `🩺 System check\n${down.map((a) => a.text).join("\n")}\nDetails: Life OS › Settings › System status.`, fetchImpl); sent.push(...down.map((a) => `status:${a.key}`)); }
        catch (e) { for (const a of down) await release(db, email, `status:${a.key}:${c.day}`).catch(() => {}); console.error("telegram_send_failed", e?.reason || e?.message); }
      }
    } catch (e) { console.error("status_check_failed", e?.message); }
  }
  if (c.hour >= 7) {
    const fresh = [];
    for (const r of await dueReminders(env, db, email, c, { ctx, fetchImpl })) if (!(await db.prepare("SELECT 1 AS x FROM notify_log WHERE user_email=? AND key=?").bind(email, r.key).first())) fresh.push(r);
    if (fresh.length) {
      const claimed = [];
      for (const r of fresh) if (await claim(db, email, r.key)) claimed.push(r);
      // One message per destination: bills go to the payments room, the rest to "other" (one message while no room is set).
      for (const list of Object.values(Object.groupBy(claimed, (r) => JSON.stringify(roomTarget(env, r.room || "other"))))) {
        try { await sendRoom(env, list[0].room || "other", chat, `⏰ Reminder\n${list.map((r) => r.text).join("\n")}`, fetchImpl); sent.push(...list.map((r) => r.key)); }
        catch (e) { for (const r of list) await release(db, email, r.key).catch(() => {}); console.error("telegram_send_failed", e?.reason || e?.message); }
      }
    }
  }
  return { sent: sent.length };
}

/** The open link code for this owner (kept in notify_log as "tglink:<code>"), or a new one. Codes last 10 minutes. */
export async function linkCode(db, email, now = Date.now()) {
  const row = await db.prepare("SELECT key FROM notify_log WHERE user_email=? AND key LIKE 'tglink:%' AND sent_at>=? ORDER BY sent_at DESC LIMIT 1")
    .bind(email, new Date(now - 10 * 60000).toISOString()).first();
  if (row) return row.key.slice(7);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
  await db.prepare("DELETE FROM notify_log WHERE user_email=? AND key LIKE 'tglink:%'").bind(email).run();
  await db.prepare("INSERT OR REPLACE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, `tglink:${code}`, new Date(now).toISOString()).run();
  return code;
}

/** Settings API: status, connect (send the one-time code to the bot first), test, disconnect. */
export async function handleTelegramApi(db, email, env, method, p, deps = {}) {
  const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  const err = (s, code, message) => J({ error: code, message }, s);
  const configured = tgConfigured(env), chat = await linkedChat(db, email);
  let replies = false;
  if (configured && chat && !p[2] && method === "GET") {
    try { replies = (await tg(env, "getWebhookInfo", {}, deps.fetch)).url === `${deps.origin}/telegram/webhook`; } catch { /* unknown */ }
  }
  if (!p[2] && method === "GET") return J({ configured, linked: !!chat, replies });
  if (!configured) return err(503, "telegram_not_configured", "Telegram isn't set up yet. Add the TELEGRAM_BOT_TOKEN secret and deploy.");
  if (p[2] === "link" && method === "POST") {
    // One-time 6-digit code (10 minutes): only the chat that sends it to the bot is linked, so a stranger who
    // happens to message the bot first can never receive your money summaries.
    const code = await linkCode(db, email);
    let updates;
    try { updates = await tg(env, "getUpdates", { limit: 100, timeout: 0 }, deps.fetch); }
    catch (e) {
      if (/webhook/i.test(e.reason || "")) return err(400, "replies_on", "Turn off bot replies first, connect again, then turn them back on.");
      return err(502, "telegram_failed", `Telegram said: ${e.reason || "error"}`);
    }
    const chats = new Map(), codeRe = new RegExp(`^\\s*(/start\\s+)?${code}\\s*$`); // the whole message, so one message cannot try many codes
    for (const u of updates) { const m = u.message; if (m?.chat?.type === "private" && codeRe.test(String(m.text || ""))) chats.set(String(m.chat.id), m.chat); }
    if (!chats.size) return J({ error: "send_code", code, message: `Send the code ${code} to your bot in Telegram (within 10 minutes), then press Connect again.` }, 400);
    if (chats.size > 1) return err(400, "several_chats", "More than one person has messaged the bot. Ask them to stop, or create a new bot, then try again.");
    const id = [...chats.keys()][0];
    await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?) ON CONFLICT(user_email) DO UPDATE SET chat_id=excluded.chat_id, linked_at=excluded.linked_at").bind(email, id, new Date().toISOString()).run();
    await db.prepare("DELETE FROM notify_log WHERE user_email=? AND key LIKE 'tglink:%'").bind(email).run();
    try { await tgSend(env, { chat_id: id }, "✅ Life OS is connected. You'll get a morning plan (~07:00), an evening review (~21:00), a weekly review on Sundays and reminders when something is due.", deps.fetch); } catch { /* linked anyway */ }
    return J({ configured, linked: true });
  }
  if (p[2] === "test" && method === "POST") {
    if (!chat) return err(400, "not_linked", "Connect Telegram first.");
    try { await tgSend(env, { chat_id: chat }, "🔔 Test from Life OS. If you can read this, notifications work.", deps.fetch); } catch (e) { return err(502, "telegram_failed", `Telegram said: ${e.reason || "error"}`); }
    return J({ ok: true });
  }
  if (p[2] === "webhook" && (method === "POST" || method === "DELETE")) {
    if (!chat) return err(400, "not_linked", "Connect Telegram first.");
    try {
      if (method === "POST") await tg(env, "setWebhook", { url: `${deps.origin}/telegram/webhook`, secret_token: await webhookSecret(env), allowed_updates: ["message", "callback_query"], drop_pending_updates: true }, deps.fetch);
      else await tg(env, "deleteWebhook", { drop_pending_updates: true }, deps.fetch);
    } catch (e) { return err(502, "telegram_failed", `Telegram said: ${e.reason || "error"}`); }
    return J({ configured, linked: true, replies: method === "POST" });
  }
  if (p[2] === "link" && method === "DELETE") {
    await db.prepare("DELETE FROM telegram_link WHERE user_email=?").bind(email).run();
    return J({ configured, linked: false });
  }
  return err(404, "not_found", "Endpoint not found.");
}

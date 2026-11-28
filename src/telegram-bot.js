// Telegram bot, receiving side. Text and slip photos you send to YOUR bot are saved right away (same rules as the
// app: unclear or risky items still wait for Save / Discard) with an Undo button. Only the linked chat is listened to.
import { linkedChat, tgConfigured, bkkClock, digestMessage } from "./telegram.js";
import { REVIEW_TAG, reviewJournalText } from "./digest.js";
import { buildSummary } from "./life.js";
import { findCodes, ingestCodes } from "./couponfind.js";
import { looksLikeChance, saveChance, undoChance, markInterested } from "./oppcapture.js";
import { isSocialShare, propose, savePending, getPending, latestPending, setPendingDeadline, dropPending, card, commit, undoNote, readPostImage, catFromCode } from "./socialpost.js";
import { findDeadline } from "./oppcapture.js";

const enc = new TextEncoder();
const MAX_PHOTO_BYTES = 3_000_000;

/** Secret Telegram echoes back in a header, derived from the bot token so no extra secret is needed. */
export async function webhookSecret(env) {
  const key = await crypto.subtle.importKey("raw", enc.encode(env.TELEGRAM_BOT_TOKEN), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("plos-telegram-webhook-v1")));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}
const sameSecret = (a, b) => { a = String(a || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

async function tg(env, method, payload, fetchImpl) {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) throw Object.assign(new Error(`telegram_${res.status}`), { reason: body.description || `http_${res.status}` });
  return body.result;
}
const say = (env, chat, text, fetchImpl, buttons) =>
  tg(env, "sendMessage", { chat_id: chat, text: String(text).slice(0, 3900), disable_web_page_preview: true, ...(buttons ? { reply_markup: { inline_keyboard: buttons.reduce((rows, b, i) => { if (i % 2 === 0) rows.push([]); rows[rows.length - 1].push(b); return rows; }, []) } } : {}) }, fetchImpl);

const baht = (n) => `฿${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const clip = (s, n = 120) => String(s ?? "").slice(0, n);
function describe(type, d = {}) {
  if (type === "transaction") return `${d.direction === "income" ? "Income" : "Expense"} ${baht(d.amount)}${d.category ? ` · ${d.category}` : ""}${d.description ? ` · ${clip(d.description)}` : ""}${d.occurred_at ? ` · ${String(d.occurred_at).slice(0, 10)}` : ""}`;
  if (type === "task") return `Task: ${clip(d.title)}${d.due ? ` (due ${String(d.due).slice(0, 10)})` : ""}`;
  if (type === "event") return `Event: ${clip(d.title)}${d.start ? ` · ${String(d.start).replace("T", " ").slice(0, 16)}` : ""}`;
  if (type === "idea") return `Idea: ${clip(d.text || d.title)}`;
  return `${type}: ${clip(JSON.stringify(d))}`;
}
const HELP = "Commands: /post (sort a Facebook / Instagram / X post you forward or paste, or a screenshot with the caption /post, into Chances, promo, event or note; you confirm first), /chance (save a scholarship or promo announcement; or just paste or forward it), /code (save a promo code from a message; or just paste or forward the message), /today (morning plan or evening review), /week (week in review; reply to it to save a weekly review to Journal), /money (balance and spending), /tasks (tick tasks done), /inbox (sort your quick notes).\n\nSend me a note and I'll propose what to save, for example:\n• lunch 65\n• hand in report on Friday\n• how much did I spend this week?\nOr send a photo of a transfer slip. I save it right away; tap Undo if I got it wrong.";

function b64(buf) { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); }
async function downloadImage(env, fileId, fetchImpl) {
  const f = await tg(env, "getFile", { file_id: fileId }, fetchImpl);
  if (!f.file_path || (f.file_size && f.file_size > MAX_PHOTO_BYTES)) throw Object.assign(new Error("too_big"), { reason: "too_big" });
  const res = await fetchImpl(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${f.file_path}`);
  if (!res.ok) throw Object.assign(new Error("download"), { reason: "download_failed" });
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_PHOTO_BYTES) throw Object.assign(new Error("too_big"), { reason: "too_big" });
  const ext = String(f.file_path).split(".").pop().toLowerCase();
  const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  return `data:${type};base64,${b64(buf)}`;
}

/**
 * `handle(method, path, body)` calls the app's own API as the owner (the caller wires it to handleApi with trusted auth). Always answers 200 so Telegram does not retry.
 */
export async function handleTelegramWebhook(request, env, { email, handle, fetchImpl = fetch }) {
  const ok = () => new Response("ok");
  if (request.method !== "POST" || !tgConfigured(env) || !env.DB) return new Response("not found", { status: 404 });
  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token"), await webhookSecret(env))) return new Response("forbidden", { status: 403 });
  const u = await request.json().catch(() => null);
  if (!u || typeof u.update_id !== "number") return ok();
  const db = env.DB, chat = await linkedChat(db, email);
  const from = u.message?.chat || u.callback_query?.message?.chat;
  if (!chat || !from || String(from.id) !== String(chat) || from.type !== "private") return ok(); // not you: ignore silently
  const claimed = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, `upd:${u.update_id}`, new Date().toISOString()).run();
  if (claimed.meta.changes !== 1) return ok(); // Telegram retry of an update we already handled
  try {
    if (u.callback_query) await onButton(env, db, email, chat, u.callback_query, handle, fetchImpl);
    else if (u.message) await onMessage(env, db, email, chat, u, handle, fetchImpl);
  } catch (e) {
    console.error("telegram_bot_failed", e?.reason || e?.message);
    await say(env, chat, "Something went wrong on my side. Your note was not lost if it reached the app; try again in a moment.", fetchImpl).catch(() => {});
  }
  return ok();
}

async function onMessage(env, db, email, chat, u, handle, fetchImpl) {
  const m = u.message;
  const photo = m.photo?.length ? m.photo[m.photo.length - 1].file_id : /^image\/(jpeg|png|webp)$/.test(m.document?.mime_type || "") ? m.document.file_id : null;
  if (photo && /^\/(post|chance)\b/i.test(String(m.caption || ""))) return onPostPhoto(env, db, email, chat, photo, m, fetchImpl);
  if (photo) return onSlip(env, chat, photo, handle, fetchImpl);
  const text = String(m.text || "").trim();
  const cmd = /^\/(\w+)/.exec(text)?.[1]?.toLowerCase();
  if (cmd === "today" || cmd === "week") {
    const c = bkkClock(), kind = cmd === "week" ? "week" : c.hour < 15 ? "morning" : "evening";
    return say(env, chat, await digestMessage(env, db, email, kind, { today: c.day, fetchImpl, cacheMinutes: 30 }), fetchImpl);
  }
  // A reply to the weekly review message (sent by this bot) is saved to Journal, on the day the review was sent.
  const re = m.reply_to_message;
  if (text && !text.startsWith("/") && re?.from?.is_bot && String(re.text || "").includes(REVIEW_TAG)) {
    const today = bkkClock().day, sentDay = Number.isFinite(re.date) ? bkkClock(re.date * 1000).day : today;
    const r = await handle("POST", "/api/journal", { text: reviewJournalText(text), day: sentDay <= today ? sentDay : today });
    if (r.status !== 201) return say(env, chat, r.body?.message || "I couldn't save that to Journal.", fetchImpl);
    return say(env, chat, `📓 Saved your weekly review to Journal (${r.body.entry.day}). You can edit it in Life › Journal.`, fetchImpl);
  }
  if (cmd === "money") {
    const sum = await buildSummary(db, email, bkkClock().day), t = sum.today, w = sum.week;
    return say(env, chat, `💰 ${t.money_now_thb != null ? `Money now ${baht(t.money_now_thb)} (last recorded)` : "No balance recorded yet (send: balance 100)"}\nSpent today ${baht(t.spend_thb)} · last 7 days ${baht(w.spend_thb)}`, fetchImpl);
  }
  if (cmd === "tasks") {
    const rows = (await db.prepare("SELECT id,title,due,status FROM tasks WHERE user_email=? AND deleted_at IS NULL AND status!='done' ORDER BY status='in_progress' DESC, due IS NULL, due, created_at LIMIT 8").bind(email).all()).results;
    if (!rows.length) return say(env, chat, "🎉 No open tasks.", fetchImpl);
    const lines = rows.map((t, i) => `${i + 1}. ${clip(t.title, 60)}${t.status === "in_progress" ? " (doing)" : ""}${t.due ? ` · due ${String(t.due).slice(0, 10)}` : ""}`);
    return say(env, chat, `✅ Tap a task to mark it done:\n${lines.join("\n")}`, fetchImpl, rows.map((t, i) => ({ text: `${i + 1}. ${clip(t.title, 22)}`, callback_data: `k:${t.id}` })));
  }
  if (cmd === "inbox") {
    const notes = (await db.prepare("SELECT id,text FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL ORDER BY created_at DESC LIMIT 5").bind(email).all()).results;
    if (!notes.length) return say(env, chat, "📥 Inbox is empty.", fetchImpl);
    for (const n of notes) await say(env, chat, `📥 ${clip(n.text, 300)}`, fetchImpl, [{ text: "→ Task", callback_data: `i:${n.id}` }, { text: "✓ Sorted", callback_data: `o:${n.id}` }, { text: "🗑 Delete", callback_data: `r:${n.id}` }]);
    const left = (await db.prepare("SELECT COUNT(*) AS n FROM inbox_notes WHERE user_email=? AND deleted_at IS NULL AND processed_at IS NULL").bind(email).first()).n - notes.length;
    return left > 0 ? say(env, chat, `…and ${left} more in the app (Plan › Quick Inbox).`, fetchImpl) : null;
  }
  if (cmd === "code" || cmd === "coupon") {
    const body = text.replace(/^\/\w+(@\w+)?\s*/, "");
    if (!body) return say(env, chat, "🏷️ Paste or forward a promo message after /code, or just send it. I look for a code, store, discount and expiry.", fetchImpl);
    return saveCodes(env, db, email, chat, body, m, fetchImpl, true);
  }
  if (cmd === "post") {
    const body = text.replace(/^\/\w+(@\w+)?\s*/, "");
    if (!body) return say(env, chat, "📌 Forward or paste a Facebook / Instagram / X post after /post (text and/or link), or send a screenshot with the caption /post. I suggest a category (Chance, Promo, Event or Note); nothing is saved until you tap.", fetchImpl);
    return proposeSocial(env, db, email, chat, body, m, fetchImpl);
  }
  // A reply to a social-post card with a date fixes the deadline of the newest card.
  if (text && !text.startsWith("/") && re?.from?.is_bot && String(re.text || "").includes("📌") && String(re.text || "").includes("Nothing is saved yet")) {
    const day = findDeadline(text, bkkClock().day), row = await latestPending(db, email);
    if (!row) return say(env, chat, "That card has expired. Forward the post again.", fetchImpl);
    if (!day) return say(env, chat, "I couldn't read a date from that. Try for example: 15 ธ.ค. 2569 or 2026-12-15.", fetchImpl);
    const up = await setPendingDeadline(db, email, row.id, day);
    const c = card(up, bkkClock().day);
    return say(env, chat, c.text, fetchImpl, c.buttons);
  }
  if (cmd === "chance" || cmd === "opp") {
    const body = text.replace(/^\/\w+(@\w+)?\s*/, "");
    if (!body) return say(env, chat, "🎓 Paste or forward a scholarship / promo announcement after /chance, or just send it (text and/or link). I save the title, organizer, deadline and link to Chances.", fetchImpl);
    return saveChanceMsg(env, db, email, chat, body, m, fetchImpl);
  }
  if (!text || text.startsWith("/")) return say(env, chat, HELP, fetchImpl); // /start, /help, voice, stickers…
  if (await saveCodes(env, db, email, chat, text, m, fetchImpl, false)) return;
  if (looksLikeChance(text)) return saveChanceMsg(env, db, email, chat, text, m, fetchImpl);
  if (text.length >= 20 && isSocialShare(text, m)) return proposeSocial(env, db, email, chat, text, m, fetchImpl);
  const r = await handle("POST", "/api/captures", { text, idempotency_key: `telegram-update-${u.update_id}`, source: "telegram", client_time: new Date().toISOString() });
  if (r.status === 429 || r.status === 400) return say(env, chat, r.body?.message || "I couldn't use that message.", fetchImpl);
  const items = r.body?.items || [];
  if (r.body?.answer) return say(env, chat, r.body.answer, fetchImpl);
  if (!items.length) return say(env, chat, "I couldn't find anything to save in that. Try e.g. \"lunch 65\" or \"call mom tomorrow\".", fetchImpl);
  for (const it of items) {
    if (it.status === "answer_only") continue;
    if (it.status === "saved") { await say(env, chat, `✅ Saved: ${describe(it.type, it.data)}`, fetchImpl, [{ text: "↩️ Undo", callback_data: `u:${it.record_id}` }]); continue; }
    if (it.status === "discarded") { await say(env, chat, it.reason === "duplicate" ? "↩️ Already saved earlier. Skipped." : "Skipped.", fetchImpl); continue; }
    if (it.status === "not_recorded") { await proposeBalance(env, chat, it.data?.amount, handle, fetchImpl); continue; }
    if (it.pending_id && it.status !== "unauthorized") {
      const missing = it.missing_fields || [];
      const line = describe(it.type, it.proposed) + (it.duplicate_of ? "\n⚠️ Looks like something you already saved." : "") + (missing.length ? `\n❓ Missing: ${missing.join(", ")}. Open the app to finish it.` : "");
      await say(env, chat, `📝 ${line}`, fetchImpl, missing.length ? [{ text: "✖ Discard", callback_data: `d:${it.pending_id}` }] : [{ text: "✅ Save", callback_data: `c:${it.pending_id}` }, { text: "✖ Discard", callback_data: `d:${it.pending_id}` }]);
    } else await say(env, chat, `⚠️ I couldn't handle that (${it.type || "item"}). Open the app to review.`, fetchImpl);
  }
}

/**
 * A pasted or forwarded promo message with a code goes to the discount wallet. Replies with store, discount and expiry
 * only (never the code). Returns true when it answered, so a normal note falls through to the usual capture.
 */
async function saveCodes(env, db, email, chat, text, m, fetchImpl, explicit) {
  const cands = findCodes(text, { from: m.forward_origin?.sender_user?.first_name || m.forward_origin?.chat?.title || m.forward_sender_name || m.forward_from_chat?.title || "" });
  if (!cands.length) {
    if (explicit) await say(env, chat, "I couldn't find a code in that. A code usually follows words like \"code\", \"coupon\", \"voucher\" or \"โค้ด\". Add it in the app: Money › Discount codes.", fetchImpl);
    return explicit;
  }
  const r = await ingestCodes(db, email, cands);
  if (!r.added.length) { await say(env, chat, "↩️ That code is already in your wallet. Skipped.", fetchImpl); return true; }
  const lines = r.added.map((c) => `• ${c.store}${c.description ? ` · ${c.description}` : ""}${c.expires_on ? ` · expires ${c.expires_on}` : " · no expiry found"}`);
  await say(env, chat, `🏷️ Saved ${r.added.length} code${r.added.length === 1 ? "" : "s"} to Money › Discount codes:\n${lines.join("\n")}${r.skipped ? `\n(${r.skipped} already saved)` : ""}`, fetchImpl,
    r.added.slice(0, 4).map((c, i) => ({ text: `↩️ Undo ${c.store}`.slice(0, 30), callback_data: `v:${c.id}` })));
  return true;
}

/**
 * A pasted or forwarded announcement (text and/or link) becomes a Chances item with status New. Only a normal public web
 * page is read; Facebook / Instagram / X links are saved as links only. Replies with title, deadline and Undo / Interested.
 */
async function saveChanceMsg(env, db, email, chat, text, m, fetchImpl) {
  const today = bkkClock().day;
  const fwd = m.forward_origin?.chat?.title || m.forward_origin?.sender_user?.first_name || m.forward_sender_name || m.forward_from_chat?.title || "";
  const r = await saveChance(db, email, text, { today, forwardedFrom: fwd, fetchImpl });
  if (r.empty) return say(env, chat, "I couldn't find a title in that. Send the announcement text, or add it in the app: Chances › Add one.", fetchImpl);
  if (!r.added) { const e = r.existing; return say(env, chat, `↩️ Already in Chances: ${clip(e.title, 100)} (${e.status}${e.deadline ? `, deadline ${e.deadline}` : ""}). Skipped.`, fetchImpl); }
  const c = r.item, past = c.deadline && c.deadline < today;
  const lines = [`🎓 Saved to Chances (New): ${clip(c.title, 120)}`,
    c.organizer ? `🏢 ${clip(c.organizer, 80)}` : null,
    `⏳ ${c.deadline ? `Deadline ${c.deadline}${past ? " (already passed)" : ""}` : "No deadline found. Set it in Chances"}`,
    c.url ? `🔗 ${c.url}${c.hasPage ? "" : "  (link saved; page not read)"}` : null,
    "Tap Interested to get deadline reminders."].filter(Boolean);
  await say(env, chat, lines.join("\n"), fetchImpl, [{ text: "⭐ Interested", callback_data: `w:${r.item.id}` }, { text: "↩️ Undo", callback_data: `q:${r.item.id}` }]);
}

/**
 * A post forwarded or pasted from Facebook / Instagram / X: suggest a category (keywords; the AI helper only when keywords
 * are unclear) and wait for a tap. Nothing is saved until then. Only what you sent is stored, and only until you tap.
 */
async function proposeSocial(env, db, email, chat, text, m, fetchImpl) {
  const today = bkkClock().day;
  const fwd = m.forward_origin?.chat?.title || m.forward_origin?.sender_user?.first_name || m.forward_sender_name || m.forward_from_chat?.title || "";
  const p = await propose(env, text, { today, fetchImpl });
  const id = await savePending(db, email, p, fwd);
  const c = card({ id, category: p.category, fields: JSON.stringify({ ...p.fields, by: p.by, guess: p.guess }) }, today);
  return say(env, chat, c.text, fetchImpl, c.buttons);
}
async function onPostPhoto(env, db, email, chat, fileId, m, fetchImpl) {
  let image;
  try { image = await downloadImage(env, fileId, fetchImpl); }
  catch (e) { return say(env, chat, e.reason === "too_big" ? "That photo is over 3 MB. Send a smaller one." : "I couldn't download that photo. Try again.", fetchImpl); }
  const read = await readPostImage(env, image, fetchImpl);
  const caption = String(m.caption || "").replace(/^\/\w+(@\w+)?\s*/, "").trim();
  if (read === null && !caption) return say(env, chat, "I can't read text from pictures yet because no AI is set up. Paste the post text instead (/post then the text), or add it in the app.", fetchImpl);
  const text = [caption, read].filter(Boolean).join("\n");
  if (!text) return say(env, chat, "I couldn't read any text in that picture. Send a sharper one, or paste the text after /post.", fetchImpl);
  return proposeSocial(env, db, email, chat, text, m, fetchImpl);
}

/** "balance 56.61" is money you HAVE, not spending: you pick the account with a button (that press is the confirmation). */
async function proposeBalance(env, chat, amount, handle, fetchImpl) {
  const satang = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(satang) || satang < 0 || satang > 9999999999) return say(env, chat, "ℹ️ That looks like an account balance, but I couldn't read the amount. Add it in the app under Money › Accounts and balances.", fetchImpl);
  const accounts = (await handle("GET", "/api/accounts")).body?.accounts || [];
  const label = baht(satang / 100);
  if (!accounts.length) return say(env, chat, `💰 Record ${label} as the money you have now? (Not income or spending.)`, fetchImpl, [{ text: `✅ Create "Cash" and record ${label}`, callback_data: `n:${satang}` }, { text: "✖ No", callback_data: "x:0" }]);
  const rows = accounts.slice(0, 6).map((a) => ({ text: `✅ ${a.name}`.slice(0, 40), callback_data: `b:${a.id}:${satang}` }));
  await say(env, chat, `💰 Record ${label} as the money you have now. Which account? (Not income or spending.)`, fetchImpl, [...rows, { text: "✖ No", callback_data: "x:0" }]);
}

async function onSlip(env, chat, fileId, handle, fetchImpl) {
  let image;
  try { image = await downloadImage(env, fileId, fetchImpl); }
  catch (e) { return say(env, chat, e.reason === "too_big" ? "That photo is over 3 MB. Send a smaller one." : "I couldn't download that photo. Try again.", fetchImpl); }
  const r = await handle("POST", "/api/slips/read", { image });
  if (r.status !== 200) return say(env, chat, r.body?.message || "I couldn't read that slip.", fetchImpl);
  const s = r.body;
  if (s.is_slip === false || s.amount == null) return say(env, chat, "I couldn't read an amount from that photo. Send a sharper slip, or type it, e.g. \"transfer 250\".", fetchImpl);
  const save = await handle("POST", "/api/transactions", { direction: s.direction, amount: s.amount, occurred_at: s.occurred_at || undefined, category: s.category, description: s.description, reference: s.reference, source: "slip" });
  if (save.status === 409) return say(env, chat, "↩️ This slip was already saved. Skipped.", fetchImpl);
  if (save.status !== 201) return say(env, chat, `⚠️ Not saved: ${save.body?.message || "error"}`, fetchImpl);
  await say(env, chat, `✅ Saved: ${describe("transaction", { ...s, occurred_at: save.body.occurred_at })}${s.missing?.includes("occurred_at") ? "\n(No date on the slip, so today's date was used.)" : ""}`, fetchImpl, [{ text: "↩️ Undo", callback_data: `u:${save.body.id}` }]);
}

async function onButton(env, db, email, chat, cq, handle, fetchImpl) {
  const [kind, id] = String(cq.data || "").split(":");
  const mid = cq.message.message_id;
  const finish = async (text) => {
    await tg(env, "answerCallbackQuery", { callback_query_id: cq.id }, fetchImpl).catch(() => {});
    await tg(env, "editMessageText", { chat_id: chat, message_id: mid, text }, fetchImpl).catch(() => say(env, chat, text, fetchImpl));
  };
  if (kind === "c" || kind === "d") {
    const r = await handle("POST", `/api/inbox/${encodeURIComponent(id)}`, { action: kind === "c" ? "confirm" : "discard" });
    if (r.status === 200) return finish(kind === "c" ? "✅ Saved" : "✖ Discarded");
    if (r.status === 409) return finish("Already handled.");
    return finish(`⚠️ Not saved: ${r.body?.message || "error"}`);
  }
  if (kind === "k") {
    const title = (await db.prepare("SELECT title FROM tasks WHERE id=? AND user_email=?").bind(id, email).first())?.title;
    const r = await handle("POST", `/api/tasks/${encodeURIComponent(id)}/action`, { action: "complete" });
    return finish(r.status === 200 ? `✅ Done: ${clip(title || "task", 80)}` : `⚠️ Couldn't update: ${r.body?.message || "error"}`);
  }
  if (kind === "i" || kind === "o" || kind === "r") {
    const note = (await db.prepare("SELECT text FROM inbox_notes WHERE id=? AND user_email=?").bind(id, email).first())?.text || "note";
    const path = `/api/plan/inbox/${encodeURIComponent(id)}${kind === "i" ? "/task" : kind === "o" ? "/done" : ""}`;
    const r = await handle(kind === "r" ? "DELETE" : "POST", path, {});
    if (r.status === 409 || r.status === 404) return finish("Already handled.");
    if (r.status >= 400) return finish(`⚠️ Couldn't update: ${r.body?.message || "error"}`);
    return finish(`${kind === "i" ? "→ Moved to Backlog" : kind === "o" ? "✓ Sorted" : "🗑 Deleted"}: ${clip(note, 120)}`);
  }
  if (kind === "x") return finish("✖ Not recorded.");
  if (kind === "s") { // s:<pending id>:<c|p|e|n|x>
    const choice = String(cq.data).split(":")[2], today = bkkClock().day;
    const row = await getPending(db, email, id);
    if (!row) return finish("Already handled (or the card expired). Forward the post again.");
    if (choice === "x") { await dropPending(db, email, id); return finish("✖ Not saved."); }
    const cat = catFromCode(choice);
    if (!cat) return finish("Unknown choice.");
    const r = await commit(db, email, row, cat, { today, fetchImpl });
    if (!r.ok) return finish(`⚠️ ${r.msg}`);
    await dropPending(db, email, id);
    await tg(env, "answerCallbackQuery", { callback_query_id: cq.id }, fetchImpl).catch(() => {});
    const keyboard = [r.interested ? { text: "⭐ Interested", callback_data: r.interested } : null, r.undo ? { text: "↩️ Undo", callback_data: r.undo } : null].filter(Boolean);
    return tg(env, "editMessageText", { chat_id: chat, message_id: mid, text: r.msg, ...(keyboard.length ? { reply_markup: { inline_keyboard: [keyboard] } } : {}) }, fetchImpl).catch(() => say(env, chat, r.msg, fetchImpl));
  }
  if (kind === "y") return finish((await undoNote(db, email, id)) ? "↩️ Removed from Quick Inbox." : "Already handled.");
  if (kind === "v") { // Undo: the row is removed for real, so forwarding it again works
    const r = await db.prepare("DELETE FROM coupons WHERE id=? AND user_email=? AND note=?").bind(id, email, "Added automatically").run();
    return finish(r.meta.changes === 1 ? "↩️ Code removed from your wallet." : "Already handled.");
  }
  if (kind === "q") return finish((await undoChance(db, email, id)) ? "↩️ Removed from Chances." : "Already handled (or you changed it in the app).");
  if (kind === "w") return finish((await markInterested(db, email, id)) ? "⭐ Marked Interested. You'll get reminders 7, 3, 1 days and on the deadline." : "Already handled.");
  if (kind === "b" || kind === "n") {
    const parts = String(cq.data).split(":"); // b:<account>:<satang> | n:<satang>
    const satang = Number(kind === "b" ? parts[2] : parts[1]);
    if (!Number.isSafeInteger(satang) || satang < 0) return finish("⚠️ Not recorded: bad amount.");
    let account = kind === "b" ? parts[1] : null;
    if (kind === "n") {
      const made = await handle("POST", "/api/accounts", { name: "Cash", kind: "cash" });
      if (made.status === 201) account = made.body.id;
      else if (made.status === 409) account = ((await handle("GET", "/api/accounts")).body?.accounts || []).find((a) => a.name === "Cash")?.id;
      if (!account) return finish("⚠️ Couldn't create the account. Add it in the app.");
    }
    const r = await handle("POST", `/api/accounts/${encodeURIComponent(account)}/snapshots`, { amount_thb: (satang / 100).toFixed(2), confirm: true, idempotency_key: `telegram-balance-${cq.id}` });
    if (r.status === 201 || r.status === 200) return finish(`✅ Recorded ${baht(satang / 100)} as your balance.`);
    return finish(`⚠️ Not recorded: ${r.body?.message || "error"}`);
  }
  if (kind === "u") {
    const r = await handle("POST", "/api/undo", { record_id: id });
    if (r.status === 200) return finish("↩️ Undone. Nothing was kept.");
    return finish(r.status === 409 ? "Too late to undo here. Open the app and delete it from the list." : `⚠️ Couldn't undo: ${r.body?.message || "error"}`);
  }
  await tg(env, "answerCallbackQuery", { callback_query_id: cq.id }, fetchImpl).catch(() => {});
}

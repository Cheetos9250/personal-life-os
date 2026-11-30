// Daily news bot (send only, separate from the secretary bot).
// Source (owner, 30 Nov 2026): the Apps Script tools/google/news-digest-push.gs reads today's section of the
// Google Doc "News Digest" and POSTs it to /api/news-push (token NEWS_PUSH_TOKEN, can only push news).
// It is kept in digest_cache (kind 'news'). The old Notion source is used only while Notion is not retired.
// From 07:00 the news bot sends the headlines plus a link. Once per day, de-duplicated with notify_log.
// The chat is the same Telegram chat as the secretary bot: a private chat id equals the user's id for every bot.
import { linkedChat, bkkClock } from "./telegram.js";

const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const NOTION = "https://api.notion.com";
const VERSION = "2025-09-03";

const notionToken = (env) => env.NOTION_TOKEN || env.NOTION_READ_TOKEN;
const PUSH_RE = /^[A-Za-z0-9_-]{32,200}$/;
const notionNews = (env) => String(env.NOTION_RETIRED) !== "true" && !!notionToken(env) && !!env.NEWS_DATA_SOURCE;
export const newsPushConfigured = (env) => typeof env.NEWS_PUSH_TOKEN === "string" && PUSH_RE.test(env.NEWS_PUSH_TOKEN);
export const newsConfigured = (env) => typeof env.TELEGRAM_NEWS_BOT_TOKEN === "string" && TOKEN_RE.test(env.TELEGRAM_NEWS_BOT_TOKEN)
  && (newsPushConfigured(env) || notionNews(env));

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const str = (v, n) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").trim().slice(0, n);
const sameToken = (a, b) => { a = String(a || ""); b = String(b || ""); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

/** POST /api/news-push {date, title, headlines, count?, url?}: stores that day's digest. Token can only do this. */
export async function handleNewsPush(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed" }, 405);
  if (!newsPushConfigured(env) || !env.DB) return J({ error: "not_configured", message: "News push is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.NEWS_PUSH_TOKEN)) return J({ error: "unauthorized" }, 401);
  const raw = await request.text();
  if (raw.length > 40000) return J({ error: "too_big" }, 413);
  let b; try { b = JSON.parse(raw); } catch { return J({ error: "invalid_json" }, 400); }
  const day = String(b?.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return J({ error: "invalid_date", message: "date must be YYYY-MM-DD." }, 400);
  const headlines = str(b.headlines, 3000);
  if (!headlines) return J({ error: "empty", message: "headlines is empty." }, 400);
  const url = /^https:\/\/[^\s]+$/.test(String(b.url || "")) ? String(b.url).slice(0, 500) : null;
  const count = Number.isInteger(b.count) && b.count >= 0 && b.count < 1000 ? b.count : null;
  const news = { title: str(b.title, 120) || `News ${day}`, headlines, count, url };
  await env.DB.prepare(`INSERT INTO digest_cache (user_email,kind,day,text,created_at) VALUES (?,'news',?,?,?)
    ON CONFLICT(user_email,kind,day) DO UPDATE SET text=excluded.text, created_at=excluded.created_at`).bind(email, day, JSON.stringify(news), new Date().toISOString()).run();
  return J({ ok: true, day });
}

async function pushedNews(db, email, day) {
  const r = await db.prepare("SELECT text FROM digest_cache WHERE user_email=? AND kind='news' AND day=?").bind(email, day).first();
  try { return r ? JSON.parse(r.text) : null; } catch { return null; }
}

const plain = (prop) => (prop?.[prop?.type] || []).map?.((x) => x.plain_text || "").join("") ?? "";

/** Today's digest page from Notion, or null if the scheduled task has not written it yet. */
export async function todayNews(env, day, fetchImpl = fetch) {
  const res = await fetchImpl(`${NOTION}/v1/data_sources/${env.NEWS_DATA_SOURCE}/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${notionToken(env)}`, "notion-version": VERSION, "content-type": "application/json" },
    body: JSON.stringify({ page_size: 1, filter: { property: "Date", date: { equals: day } } }),
  });
  if (!res.ok) throw new Error(`notion_http_${res.status}`);
  const page = (await res.json())?.results?.find((p) => !p.in_trash && !p.archived);
  if (!page) return null;
  const p = page.properties || {};
  return {
    title: plain(p.Name).trim() || `News ${day}`,
    headlines: plain(p.Headlines).trim(),
    count: typeof p["Article count"]?.number === "number" ? p["Article count"].number : null,
    url: page.url || `https://www.notion.so/${String(page.id).replace(/-/g, "")}`,
  };
}

/** Plain text, no Markdown, so nothing in a headline can break the message. */
export function newsText(n) {
  const more = n.count ? ` (ทั้งหมด ${n.count} ข่าว)` : "";
  const link = n.url ? `\n\n👉 อ่านต่อ${more}\n${n.url}` : more ? `\n\n${more.trim()}` : "";
  return `📰 ${n.title}\n\n${n.headlines || "วันนี้ยังไม่มีหัวข้อข่าว"}${link}`.slice(0, 3900);
}

async function sendNews(env, chatId, text, fetchImpl) {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_NEWS_BOT_TOKEN}/sendMessage`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.ok) throw Object.assign(new Error(`telegram_${res.status}`), { reason: body.description || `http_${res.status}` });
}

/** Called every 15 minutes. Sends today's news once, between 07:00 and 11:59 Bangkok time. */
export async function runNews(env, email, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!newsConfigured(env) || !env.DB) return { skipped: "not_configured" };
  const c = bkkClock(now);
  if (c.hour < 7 || c.hour >= 12) return { skipped: "outside_hours" };
  const db = env.DB, key = `news:${c.day}`;
  if (await db.prepare("SELECT 1 AS x FROM notify_log WHERE user_email=? AND key=?").bind(email, key).first()) return { skipped: "already_sent" };
  const chat = await linkedChat(db, email);
  if (!chat) return { skipped: "not_linked" };
  const news = (await pushedNews(db, email, c.day)) || (notionNews(env) ? await todayNews(env, c.day, fetchImpl) : null);
  if (!news) return { skipped: "no_page_yet" };
  const claimed = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, key, new Date(now).toISOString()).run();
  if (claimed.meta.changes !== 1) return { skipped: "already_sent" };
  try { await sendNews(env, chat, newsText(news), fetchImpl); }
  catch (e) { await db.prepare("DELETE FROM notify_log WHERE user_email=? AND key=?").bind(email, key).run().catch(() => {}); throw e; }
  return { sent: 1 };
}

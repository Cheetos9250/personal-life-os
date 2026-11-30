// Daily news bot (send only, separate from the secretary bot).
// A Claude scheduled task writes one page per day into the Notion "📰 News Digest" database (~06:12).
// From 07:00 this Worker reads today's page (READ ONLY: only the data-source query endpoint) and the
// news bot sends its Headlines plus a link to the page. Once per day, de-duplicated with notify_log.
// The chat is the same Telegram chat as the secretary bot: a private chat id equals the user's id for every bot.
import { linkedChat, bkkClock } from "./telegram.js";

const TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{30,}$/;
const NOTION = "https://api.notion.com";
const VERSION = "2025-09-03";

const notionToken = (env) => env.NOTION_TOKEN || env.NOTION_READ_TOKEN;
export const newsConfigured = (env) => String(env.NOTION_RETIRED) !== "true" && typeof env.TELEGRAM_NEWS_BOT_TOKEN === "string" && TOKEN_RE.test(env.TELEGRAM_NEWS_BOT_TOKEN)
  && !!notionToken(env) && !!env.NEWS_DATA_SOURCE;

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
  return `📰 ${n.title}\n\n${n.headlines || "วันนี้มีสรุปข่าวใน Notion"}\n\n👉 อ่านต่อใน Notion${more}\n${n.url}`.slice(0, 3900);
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
  const news = await todayNews(env, c.day, fetchImpl);
  if (!news) return { skipped: "no_page_yet" };
  const claimed = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, key, new Date(now).toISOString()).run();
  if (claimed.meta.changes !== 1) return { skipped: "already_sent" };
  try { await sendNews(env, chat, newsText(news), fetchImpl); }
  catch (e) { await db.prepare("DELETE FROM notify_log WHERE user_email=? AND key=?").bind(email, key).run().catch(() => {}); throw e; }
  return { sent: 1 };
}

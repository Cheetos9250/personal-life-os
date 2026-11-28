// Chances captured from a pasted or forwarded announcement (Telegram). Input is ONLY what the owner sends: this never
// follows or scrapes Facebook / Instagram / X accounts. If the message has a normal public web link, that one page is
// read once (robots.txt respected, 6 s, 300 KB, no login-walled social sites); if that fails the link and text are saved anyway.
import { addDays } from "./life.js";
import { extractDeadline, cleanUrl, titleKey, hashId, decode } from "./opps.js";

const nowIso = () => new Date().toISOString();
const UA = "personal-life-os/chances (+read-only, one page per link you send)";
const MAX_BYTES = 300_000;
export const SOURCE = "Telegram";

// ---------- Is this message an announcement? ----------
const KEYWORDS = /ทุน|scholarship|fellowship|bursary|\bgrants?\b|รับสมัคร|เปิดรับสมัคร|ปิดรับสมัคร|สมัครได้ถึง|สมัครภายใน|application deadline|apply (?:now|by|before)|call for (?:applications|entries)|deadline|แข่งขัน|ประกวด|competition|contest|intern(?:ship)?|ฝึกงาน/i;
const LOAN = /กู้ยืม|กยศ|student loan/i;
export const URL_RE = /https?:\/\/[^\s<>"'()\[\]{}]+/gi;
export const urlsIn = (t) => [...String(t || "").matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?…]+$/, ""));

/** Strict on purpose: a short note like "lunch 65" or a plain link must keep going to the normal capture. */
export function looksLikeChance(text) {
  const t = String(text || "").trim();
  if (t.length < 40 || LOAN.test(t) && !/ทุน|scholarship/i.test(t)) return false;
  return KEYWORDS.test(t);
}

// ---------- Deadline (Thai + English, Buddhist era, ranges, dd/mm/yyyy) ----------
const MON_NAMES = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.)";
const M = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  "ม.ค.": 1, "มกราคม": 1, "ก.พ.": 2, "กุมภาพันธ์": 2, "มี.ค.": 3, "มีนาคม": 3, "เม.ย.": 4, "เมษายน": 4, "พ.ค.": 5, "พฤษภาคม": 5, "มิ.ย.": 6, "มิถุนายน": 6, "ก.ค.": 7, "กรกฎาคม": 7, "ส.ค.": 8, "สิงหาคม": 8, "ก.ย.": 9, "กันยายน": 9, "ต.ค.": 10, "ตุลาคม": 10, "พ.ย.": 11, "พฤศจิกายน": 11, "ธ.ค.": 12, "ธันวาคม": 12 };
const YEAR = "(\\d{4}|\\d{2})";
// "1-15 ธ.ค. 2569", "20 Nov – 15 Dec 2026", "15 ธันวาคม 2569", "Dec 15, 2026"
const DMY = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:${MON_NAMES})?\\s*(?:-|–|—|ถึง|to|until|till)?\\s*(\\d{1,2})?(?:st|nd|rd|th)?\\s*(${MON_NAMES})\\s*,?\\s*${YEAR}?`, "gi");
const MDY = new RegExp(`(${MON_NAMES})\\s*(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?\\s*,?\\s*${YEAR}?`, "gi");
const NUM = /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})/g;
const KEYW = /deadline|apply by|applications? (?:close|due)|closes?|due|until|by|before|ภายใน|ปิดรับ|รับสมัครถึง|สมัครได้ถึง|สมัครภายใน|ถึงวันที่|วันสุดท้าย|หมดเขต|ส่งผลงานภายใน|ลงทะเบียนภายใน/i;

function fullYear(y, today) {
  if (y == null || y === "") return null;
  let n = +y;
  if (n < 100) n += n >= 55 ? 2500 : 2000; // 68 = พ.ศ. 2568, 26 = 2026
  if (n > 2400) n -= 543;
  return n >= 2000 && n <= 2100 ? n : NaN;
}
function toIso(d, mo, y, today) {
  if (!mo || !d || d < 1 || d > 31) return null;
  let yy = fullYear(y, today);
  if (Number.isNaN(yy)) return null;
  const mk = (a) => `${a}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const ok = (s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).getUTCDate() === d;
  if (yy == null) { yy = +today.slice(0, 4); let s = mk(yy); if (ok(s) && s < addDays(today, -60)) s = mk(yy + 1); return ok(s) ? s : null; }
  const s = mk(yy);
  return ok(s) ? s : null;
}

/** All dates in the text with the 60 chars before them, so we can prefer the one next to a deadline word. */
function datesIn(text, today) {
  const out = [];
  const push = (index, iso) => { if (iso) out.push({ index, iso }); };
  const spans = [];
  for (const m of text.matchAll(DMY)) { spans.push([m.index, m.index + m[0].length]); push(m.index, toIso(+(m[2] || m[1]), M[m[3].toLowerCase()], m[4], today)); }
  for (const m of text.matchAll(MDY)) if (!spans.some(([a, b]) => m.index >= a && m.index < b)) push(m.index, toIso(+m[2], M[m[1].toLowerCase()], m[3], today)); // "Dec 2026" inside "15 Dec 2026" is not a date
  for (const m of text.matchAll(NUM)) push(m.index, toIso(+m[1], +m[2], m[3], today));
  return out.sort((a, b) => a.index - b.index);
}

/** Returns YYYY-MM-DD or null. A date next to a deadline word wins; otherwise the latest upcoming date; null if unsure. */
export function findDeadline(text, today) {
  const t = String(text || "");
  const ds = datesIn(t, today);
  const near = ds.filter((d) => KEYW.test(t.slice(Math.max(0, d.index - 45), d.index + 4)));
  if (near.length) return near[near.length - 1].iso; // "ปิดรับสมัคร 1-15 ธ.ค." : the range end is the last one matched
  const old = extractDeadline(t, today);
  if (old) return old;
  const upcoming = ds.filter((d) => d.iso >= today);
  return upcoming.length === 1 ? upcoming[0].iso : null;
}

// ---------- Title / organizer from the pasted text ----------
const EMOJI = /[\u{1F000}-\u{1FFFF}\u{2190}-\u{2BFF}\u{FE0F}‍]/gu;
const clean = (s) => String(s || "").replace(URL_RE, " ").replace(EMOJI, " ").replace(/[#@]\S+/g, " ").replace(/[*_~`]+/g, "").replace(/\s+/g, " ").trim();

export function titleFrom(text) {
  const lines = String(text || "").split(/\n+/).map(clean).filter((l) => l.length >= 6 && /[a-zก-๙]/i.test(l));
  const generic = /^(ประกาศ|ข่าวประชาสัมพันธ์|ประชาสัมพันธ์|announcement|news|update|แจ้งข่าว)\W*$/i;
  const line = lines.find((l) => !generic.test(l) && !/^(deadline|วันที่|ปิดรับ|link|ลิงก์|สมัคร)\b/i.test(l)) || lines[0] || "";
  return line.replace(/^(?:(?:ประกาศ(?:รับสมัคร)?|ข่าว|new!?|ด่วน!?)\s*[:\-–]\s*|(?:ประกาศ|ข่าว|ด่วน!?|new!?)\s+)/i, "").slice(0, 160).trim();
}

const ORG_PATTERNS = [
  /(?:จัดโดย|ผู้จัด|ผู้ให้ทุน|ทุนจาก|ให้ทุนโดย|โดย|ร่วมกับ)\s*[:：]?\s*([^\n,;|()]{3,70})/i,
  /(?:organi[sz]ed by|hosted by|offered by|funded by|sponsored by|presented by|provided by)\s*[:：]?\s*([^\n,;|()]{3,70})/i,
  /(?:^|\n)\s*(?:organi[sz]er|organization|host|provider|ผู้จัดงาน|หน่วยงาน)\s*[:：]\s*([^\n]{3,70})/i,
];
export function organizerFrom(text, { forwardedFrom = "", pageSite = "", url = "" } = {}) {
  const t = String(text || "").replace(URL_RE, " ");
  for (const re of ORG_PATTERNS) {
    const m = re.exec(t);
    if (m) { const v = clean(m[1]).replace(/\s*(สมัคร|ปิดรับ|deadline|apply).*$/i, "").trim(); if (v.length >= 3) return v.slice(0, 80); }
  }
  const named = clean(forwardedFrom) || clean(pageSite);
  if (named) return named.slice(0, 80);
  try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; }
}

// ---------- Safe page fetch ----------
const SOCIAL = /(^|\.)(facebook\.com|fb\.com|fb\.me|fb\.watch|instagram\.com|instagr\.am|x\.com|twitter\.com|t\.co|threads\.net|tiktok\.com|linkedin\.com|lnkd\.in|line\.me|lin\.ee|discord\.com|t\.me|telegram\.me|wa\.me|whatsapp\.com|youtube\.com|youtu\.be|bit\.ly|tinyurl\.com)$/i;
/** True only for a normal public https/http page address: no social/login sites, no IP literals, no localhost/internal names, no odd ports. */
export function isPublicPage(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password || (x.port && !["80", "443"].includes(x.port))) return false;
  const h = x.hostname.toLowerCase();
  if (!h.includes(".") || /^\d+(\.\d+){3}$/.test(h) || h.includes(":") || /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example)$/.test(h) || h === "localhost") return false;
  return !SOCIAL.test(h);
}
export const isSocial = (u) => { try { return SOCIAL.test(new URL(u).hostname); } catch { return false; } };

async function robotsAllow(u, fetchImpl) {
  try {
    const x = new URL(u);
    const res = await fetchImpl(`${x.origin}/robots.txt`, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(3000), redirect: "manual" });
    if (!res.ok) return true;
    const lines = (await res.text()).slice(0, 50_000).split(/\r?\n/);
    let applies = false, rules = [];
    for (const raw of lines) {
      const l = raw.replace(/#.*/, "").trim(), i = l.indexOf(":");
      if (i < 0) continue;
      const k = l.slice(0, i).trim().toLowerCase(), v = l.slice(i + 1).trim();
      if (k === "user-agent") applies = v === "*" || /personal-life-os/i.test(v);
      else if (applies && k === "disallow" && v) rules.push(v);
      else if (applies && k === "allow" && v === "/") rules = [];
    }
    return !rules.some((r) => { const pre = r.replace(/\*.*$/, "").replace(/\$$/, ""); return pre.length > 0 && x.pathname.startsWith(pre); });
  } catch { return true; }
}

const meta = (html, re) => { const m = html.match(re); return m ? decode(m[1]).replace(/\s+/g, " ").trim() : ""; };
const prop = (html, name) => meta(html, new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i")) || meta(html, new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, "i"));

export function readHtml(html) {
  const h = String(html || "");
  const body = decode(h.replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  return {
    title: prop(h, "og:title") || meta(h, /<title[^>]*>([\s\S]*?)<\/title>/i),
    site: prop(h, "og:site_name"),
    description: prop(h, "og:description") || prop(h, "description"),
    text: body.slice(0, 6000),
  };
}

/** One GET, up to 3 redirects (each re-checked), never throws. Returns null when the page can't be used. */
export async function fetchPage(url, fetchImpl = fetch) {
  try {
    let u = url;
    if (!isPublicPage(u) || !(await robotsAllow(u, fetchImpl))) return null;
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetchImpl(u, { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" }, redirect: "manual", signal: AbortSignal.timeout(6000) });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get("location"); if (!next) return null;
        u = new URL(next, u).toString();
        if (!isPublicPage(u)) return null; // e.g. a redirect to a login-walled social page
        continue;
      }
      if (!res.ok || !/html|text\/plain/i.test(res.headers.get("content-type") || "")) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_BYTES) return readHtml(new TextDecoder().decode(buf.subarray(0, MAX_BYTES)));
      return readHtml(new TextDecoder().decode(buf));
    }
    return null;
  } catch { return null; }
}

// ---------- Build + save ----------
const KIND_SCHOLAR = /ทุน|scholarship|fellowship|bursary|\bgrants?\b/i;
const short = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

/** Pure: pasted text (+ optional page) → the fields we store. */
export function buildChance(text, { today, forwardedFrom = "", page = null } = {}) {
  const urls = urlsIn(text);
  const link = urls.map(cleanUrl).find(Boolean) || null;
  const body = String(text || "");
  const title = titleFrom(body) || short(clean(page?.title), 160) || (link ? new URL(link).hostname : "");
  const deadline = findDeadline(body, today) || (page ? findDeadline(`${page.title}\n${page.description}\n${page.text}`, today) : null);
  const organizer = organizerFrom(body, { forwardedFrom, pageSite: page?.site, url: link });
  const kind = KIND_SCHOLAR.test(`${title} ${body} ${page?.title || ""}`) ? "scholarship" : "other";
  const rest = clean(body.split(/\n+/).filter((l) => clean(l) !== title).join(" "));
  const note = short(rest || page?.description, 240);
  return { title, url: link, deadline, organizer, kind, note, hasPage: !!page };
}

/**
 * Save one captured chance. Status is always "new" (reminders start when you mark it Interested). Deduped by link and by title.
 * Returns { added, item } or { added:false, existing }.
 */
export async function saveChance(db, email, text, { today, forwardedFrom = "", fetchImpl = fetch, kind = null, deadline = null, noteTag = "" } = {}) {
  const link = urlsIn(text).map(cleanUrl).find(Boolean) || null;
  const page = link && isPublicPage(link) ? await fetchPage(link, fetchImpl) : null;
  const c = buildChance(text, { today, forwardedFrom, page });
  if (kind) c.kind = kind; // chosen by you on a Telegram card (scholarship | deal | other)
  if (deadline && !c.deadline) c.deadline = deadline;
  if (noteTag) c.note = short(`${noteTag} ${c.note || ""}`, 240);
  if (!c.title) return { added: false, empty: true };
  const tk = titleKey(c.title), stamp = nowIso();
  const id = await hashId(c.url || `${tk}`);
  const dup = await db.prepare("SELECT id,title,status,deadline FROM opportunities WHERE user_email=? AND (id=? OR title_key=?)").bind(email, id, tk).first();
  if (dup) return { added: false, existing: dup };
  const r = await db.prepare("INSERT OR IGNORE INTO opportunities (id,user_email,kind,title,title_key,url,source,summary,deadline,score,status,note,found_at,notified_at,updated_at,organizer) VALUES (?,?,?,?,?,?,?,?,?,?,'new',?,?,?,?,?)")
    .bind(id, email, c.kind, c.title, tk, c.url, SOURCE, null, c.deadline, 50, c.note || null, stamp, stamp, stamp, c.organizer || null).run();
  if (r.meta.changes !== 1) return { added: false, existing: { id, title: c.title, status: "new", deadline: c.deadline } };
  return { added: true, item: { id, ...c } };
}

export async function undoChance(db, email, id) {
  // Only a chance that is still untouched ("new", unchanged source) can be undone, so nothing you acted on is lost.
  const r = await db.prepare("DELETE FROM opportunities WHERE id=? AND user_email=? AND source=? AND status='new'").bind(id, email, SOURCE).run();
  return r.meta.changes === 1;
}
export async function markInterested(db, email, id) {
  const r = await db.prepare("UPDATE opportunities SET status='interested', updated_at=? WHERE id=? AND user_email=? AND status IN ('new','skip')").bind(nowIso(), id, email).run();
  return r.meta.changes === 1;
}

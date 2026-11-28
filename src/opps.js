// Opportunity tracker: scholarships (Thailand + abroad, bachelor, free grants, accounting-related), deals and other chances.
// Once a day (from 07:00 Bangkok) a scan reads free public RSS feeds, keeps only items that pass the filter, drops
// repeats, stores them in D1 and sends ONE Telegram digest of the new ones. Interested items also get deadline
// reminders. Read-only toward the outside world: it only GETs public feeds and only writes this app's own D1.
import { addDays } from "./life.js";
import { tgConfigured, tgSend, linkedChat, bkkClock } from "./telegram.js";

const nowIso = () => new Date().toISOString();
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);

export const OPP_STATUSES = ["new", "interested", "applied", "skip"];
export const OPP_KINDS = ["scholarship", "deal", "other"];
const MIN_SCORE = { scholarship: 3, deal: 3, other: 3 };
const MAX_AGE_DAYS = { scholarship: 45, deal: 14, other: 30 };
const DIGEST_MAX = 8;
const REMIND_DAYS = [7, 3, 1, 0];

// ---------- Sources (free, no key). Add more with the OPP_FEEDS variable: [{ "kind": "scholarship", "label": "x", "url": "https://…rss" }] ----------
// Every default source has a stable id so it can be switched on/off per user (table opp_source_off).
// "official" feeds are Google News RSS searches limited to one official site (site:domain). Not one of these sites was
// shown to offer its own RSS, so we read only the public Google News feed and never fetch the official site itself.
const gnews = (q, lang) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${lang === "th" ? "hl=th&gl=TH&ceid=TH:th" : "hl=en-US&gl=US&ceid=US:en"}`;
const site = (domain, terms, lang = "th") => gnews(`site:${domain} ${terms} when:60d`, lang);
export const DEFAULT_FEEDS = [
  { id: "news-th-acc", kind: "scholarship", label: "News: ทุน ป.ตรี บัญชี", url: gnews("ทุนการศึกษา ปริญญาตรี บัญชี when:30d", "th") },
  { id: "news-th-full-abroad", kind: "scholarship", label: "News: ทุนเต็มจำนวน ต่างประเทศ", url: gnews("ทุนเต็มจำนวน ปริญญาตรี ต่างประเทศ ให้เปล่า when:30d", "th") },
  { id: "news-th-gov-abroad", kind: "scholarship", label: "News: ทุนรัฐบาลต่างประเทศ", url: gnews("ทุนรัฐบาล ปริญญาตรี นักเรียนไทย เรียนต่อต่างประเทศ when:30d", "th") },
  { id: "news-en-acc", kind: "scholarship", label: "News: fully funded bachelor accounting", url: gnews("fully funded scholarship bachelor accounting when:30d", "en") },
  { id: "news-en-thai", kind: "scholarship", label: "News: undergraduate scholarship Thai students", url: gnews("undergraduate scholarship international students Thailand fully funded when:30d", "en") },
  { id: "news-th-deal", kind: "deal", label: "News: โปรนักศึกษา", url: gnews("โปรโมชั่น นักศึกษา ส่วนลด when:7d", "th") },
  { id: "news-en-deal", kind: "deal", label: "News: student discount", url: gnews("student discount free for students when:7d", "en") },
  // Official sites (see docs/opportunities-sources-th.md). Items from these get a small trust bonus in scoreItem.
  { id: "off-jp-mext", official: true, kind: "scholarship", label: "ทูตญี่ปุ่น (MEXT)", url: site("th.emb-japan.go.jp", "ทุน OR scholarship OR MEXT") },
  { id: "off-kr-gks", official: true, kind: "scholarship", label: "Study in Korea (GKS)", url: site("studyinkorea.go.kr", "scholarship OR GKS", "en") },
  { id: "off-moe-bic", official: true, kind: "scholarship", label: "กระทรวงศึกษาฯ กองวิเทศสหการ (ทุนต่างประเทศ)", url: site("bic.moe.go.th", "ทุน OR scholarship") },
  { id: "off-th-ocsc", official: true, kind: "scholarship", label: "ก.พ. ทุนรัฐบาล (stscholar)", url: site("stscholar.nstda.or.th", "ทุน OR scholarship") },
  { id: "off-th-mfa", official: true, kind: "scholarship", label: "กระทรวงการต่างประเทศ (ทุนจากต่างประเทศ)", url: site("mfa.go.th", "ทุน OR scholarship") },
  { id: "off-chula-oia", official: true, kind: "scholarship", label: "จุฬาฯ สำนักการระหว่างประเทศ", url: site("inter.chula.ac.th", "ทุน OR scholarship") },
  { id: "off-mfu", official: true, kind: "scholarship", label: "มฟล. ข่าวทุน (English site)", url: site("en.mfu.ac.th", "scholarship", "en") },
  { id: "off-bot", official: true, kind: "scholarship", label: "ธนาคารแห่งประเทศไทย (ทุนการศึกษา)", url: site("bot.or.th", "ทุน OR scholarship") },
  { id: "off-kpmg-th", official: true, kind: "scholarship", label: "KPMG Thailand scholarship", url: site("kpmg.com", "Thailand scholarship", "en") },
  { id: "off-tw-teco", official: true, kind: "scholarship", label: "สถานทูตไต้หวัน (TECO) Taiwan scholarship", url: site("roc-taiwan.org", "scholarship Thai students", "en") },
  { id: "off-tr-burslari", official: true, kind: "scholarship", label: "Türkiye Burslari", url: site("turkiyeburslari.gov.tr", "scholarship", "en") },
  { id: "off-sut-cia", official: true, kind: "scholarship", label: "มทส. งานต่างประเทศ (CSC, DAAD ฯลฯ)", url: site("cia.sut.ac.th", "scholarship OR ทุน") },
  { id: "off-eef", official: true, kind: "scholarship", label: "กสศ. (EEF) ทุนเพื่อความเสมอภาค", url: site("eef.or.th", "ทุน OR scholarship") },
];

// Manual links: official pages worth opening by hand. Never fetched by the scanner, shown in Chances → Sources.
// Only addresses seen on the live web (search results or a successful fetch) are listed.
export const MANUAL_LINKS = [
  { id: "man-jp-mext", label: "MEXT ป.ตรี (ทูตญี่ปุ่นประจำไทย)", url: "https://www.th.emb-japan.go.jp/", why: "ทุนรัฐบาลญี่ปุ่นระดับ ป.ตรี ให้เปล่า ประกาศผ่านสถานทูต" },
  { id: "man-kr-gks", label: "Study in Korea: GKS scholarship", url: "https://www.studyinkorea.go.kr/ko/plan/scholarship.do", why: "GKS-U ทุนรัฐบาลเกาหลี ป.ตรี" },
  { id: "man-moe-bic", label: "กองวิเทศสหการ กระทรวงศึกษาธิการ", url: "https://www.bic.moe.go.th/", why: "รวมประกาศทุนรัฐบาลต่างประเทศที่ผ่านกระทรวง (ไฟล์ ANNEX รายปี)" },
  { id: "man-th-ocsc", label: "สำนักงาน ก.พ.", url: "https://www.ocsc.go.th/", why: "ทุนรัฐบาลไทย (ก.พ.) ดูเงื่อนไขระดับปริญญาในแต่ละประกาศ" },
  { id: "man-th-stscholar", label: "ทุนรัฐบาล ก.พ. (stscholar.nstda.or.th)", url: "https://stscholar.nstda.or.th/", why: "ประกาศรับสมัครทุน ก.พ. ทุนทั่วไป" },
  { id: "man-th-mfa", label: "กระทรวงการต่างประเทศ", url: "https://www.mfa.go.th/", why: "ประกาศทุนที่รัฐบาลต่างประเทศเสนอให้นักเรียนไทย" },
  { id: "man-chula-oia", label: "จุฬาฯ สำนักการระหว่างประเทศ", url: "https://www.inter.chula.ac.th/", why: "ข่าวทุนแลกเปลี่ยน/ทุนต่างประเทศ (ดูว่าเปิดระดับ ป.ตรีหรือไม่)" },
  // Added 28 Nov 2026. Each URL was returned by a public web search; dates were NOT confirmed from the page (opens/closes null = ไม่ทราบ, open the page).
  { id: "man-mfu-scholar", label: "มฟล. Scholarship FAQs", url: "https://en.mfu.ac.th/admission/faqs/scholarship-faqs.html", why: "ทุนของมหาวิทยาลัยตัวเอง ดูเงื่อนไขและช่องทางสมัคร", region: "ไทย (มฟล.)", level: "ป.ตรี", opens: null, closes: null },
  { id: "man-bot-scholar", label: "ธนาคารแห่งประเทศไทย: ประกาศทุน ป.ตรี ปี 2-4 (2569)", url: "https://www.bot.or.th/content/dam/bot/documents/th/about-us/recruitment/scholarship/Announcement-Scholarship-Y2-Y4-2569.pdf", why: "ประกาศทุนสำหรับนักศึกษา ป.ตรี ชั้นปี 2-4 (ไฟล์ปี 2569) ตรวจสาขา/เกรดที่รับในไฟล์", region: "ไทย", level: "ป.ตรี ปี 2-4", opens: null, closes: null },
  { id: "man-kpmg-th", label: "KPMG Thailand Scholarship", url: "https://www.kpmg.com/th/en/home/careers/kpmg-scholarship-program.html", why: "ทุนจากบริษัทบัญชีใหญ่ ดูเกณฑ์ผู้สมัครในหน้า Eligibility", region: "ไทย (บริษัทบัญชี)", level: "ดูเกณฑ์ในหน้า", opens: null, closes: null },
  { id: "man-eef", label: "กสศ. (EEF) ทุนการศึกษา", url: "https://www.eef.or.th/", why: "ทุนเพื่อความเสมอภาคทางการศึกษา เหมาะถ้าเข้าเกณฑ์ขาดแคลนทุนทรัพย์", region: "ไทย", level: "ดูในประกาศ", opens: null, closes: null },
  { id: "man-tw-moe", label: "Taiwan Scholarship for Thai Students (TECO ไทย)", url: "https://roc-taiwan.org/th_en/post/6398.html", why: "ทุนกระทรวงศึกษาธิการไต้หวันสำหรับนักเรียนไทย (โพสต์ปี 2024 ใช้ดูขั้นตอน รอบใหม่ดูหน้าสถานทูต)", region: "ไต้หวัน", level: "ดูในประกาศ (มีหลายระดับ)", opens: null, closes: null },
  { id: "man-sg-moe-asean", label: "Singapore MOE ASEAN Scholarship (Thailand)", url: "https://www.moe.gov.sg/financial-matters/awards-scholarships/asean-scholarships/thailand", why: "ทุนรัฐบาลสิงคโปร์สำหรับนักเรียนอาเซียน (ระดับรับสมัครตามหน้า MOE)", region: "สิงคโปร์", level: "ดูในหน้า MOE", opens: null, closes: null },
  { id: "man-sg-ntu-asean", label: "NTU ASEAN Undergraduate Scholarship", url: "https://www.ntu.edu.sg/admissions/undergraduate/scholarships/asean-scholarship", why: "ทุน ป.ตรี มหาวิทยาลัยเทคโนโลยีนันยาง สำหรับผู้สมัครอาเซียน", region: "สิงคโปร์", level: "ป.ตรี", opens: null, closes: null },
  { id: "man-sg-smu-asean", label: "SMU ASEAN Undergraduate Scholarship", url: "https://admissions.smu.edu.sg/financial-matters/financial-aid/asean-undergraduate-scholarship", why: "ทุน ป.ตรี SMU (มีคณะบัญชี/ธุรกิจ) สำหรับผู้สมัครอาเซียน", region: "สิงคโปร์", level: "ป.ตรี", opens: null, closes: null },
  { id: "man-tr-asean", label: "Türkiye Burslari: ASEAN Joint Scholarship", url: "https://turkiyeburslari.gov.tr/duyurular/turkiye-burslari-asean-ortak-burs-programi-56", why: "ทุนรัฐบาลตุรกีโครงการร่วมอาเซียน ตรวจว่ารอบนี้เปิดระดับใดในประกาศ", region: "ตุรกี", level: "ดูในประกาศ", opens: null, closes: null },
  { id: "man-cn-csc-sut", label: "CSC (ทุนรัฐบาลจีน) ประกาศผ่าน มทส.", url: "https://cia.sut.ac.th/?p=19468", why: "ตัวอย่างประกาศรอบ 2026/2027 (Type A) ปิดรับ 9 ก.พ. 2026 ผ่านไปแล้ว ใช้ดูขั้นตอน รอบ 2027 ตามดูหน้าเดียวกัน", region: "จีน", level: "ดูในประกาศ", opens: null, closes: "2026-02-09" },
];

/** Default feeds that are switched on, plus OPP_FEEDS extras. `off` = Set of source ids the user turned off. */
export function feedsOf(env, off = new Set()) {
  let extra = [];
  try { const j = JSON.parse(env.OPP_FEEDS || "[]"); if (Array.isArray(j)) extra = j.filter((f) => f && /^https:\/\//.test(f.url) && OPP_KINDS.includes(f.kind)).slice(0, 10).map((f, i) => ({ id: `x${i}`, kind: f.kind, label: String(f.label || f.url).slice(0, 60), url: f.url })); } catch { /* ignore bad config */ }
  return [...DEFAULT_FEEDS.filter((f) => !off.has(f.id)), ...extra];
}
export const SOURCE_IDS = new Set([...DEFAULT_FEEDS.map((f) => f.id)]);
async function offSet(db, email) {
  try { return new Set((await db.prepare("SELECT source_id FROM opp_source_off WHERE user_email=?").bind(email).all()).results.map((r) => r.source_id)); } catch { return new Set(); }
}

// ---------- RSS / Atom parsing (small, tolerant) ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decode = (s) => String(s ?? "")
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : m; }
    return ENT[e.toLowerCase()] ?? m;
  });
const stripTags = (s) => decode(decode(s).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const tagOf = (block, name) => { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i")); return m ? m[1] : ""; };

export function parseFeed(xml) {
  const out = [];
  const blocks = String(xml || "").match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  for (const b of blocks.slice(0, 60)) {
    let title = stripTags(tagOf(b, "title"));
    let link = stripTags(tagOf(b, "link")) || (b.match(/<link[^>]*\shref="([^"]+)"/i) || [])[1] || "";
    link = decode(link).trim();
    const source = stripTags(tagOf(b, "source"));
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3)); // Google News adds " - Outlet"
    const date = stripTags(tagOf(b, "pubDate") || tagOf(b, "published") || tagOf(b, "updated"));
    const ms = Date.parse(date);
    const summary = stripTags(tagOf(b, "description") || tagOf(b, "summary") || tagOf(b, "content")).slice(0, 400);
    if (title && /^https?:\/\//.test(link)) out.push({ title: title.slice(0, 200), url: link, source, summary, published: Number.isNaN(ms) ? null : new Date(ms).toISOString() });
  }
  return out;
}

// ---------- Deadline extraction (Thai + English) ----------
const MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  "ม.ค.": 1, "มกราคม": 1, "ก.พ.": 2, "กุมภาพันธ์": 2, "มี.ค.": 3, "มีนาคม": 3, "เม.ย.": 4, "เมษายน": 4, "พ.ค.": 5, "พฤษภาคม": 5, "มิ.ย.": 6, "มิถุนายน": 6,
  "ก.ค.": 7, "กรกฎาคม": 7, "ส.ค.": 8, "สิงหาคม": 8, "ก.ย.": 9, "กันยายน": 9, "ต.ค.": 10, "ตุลาคม": 10, "พ.ย.": 11, "พฤศจิกายน": 11, "ธ.ค.": 12, "ธันวาคม": 12 };
const MON = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\\.ค\\.|ก\\.พ\\.|มี\\.ค\\.|เม\\.ย\\.|พ\\.ค\\.|มิ\\.ย\\.|ก\\.ค\\.|ส\\.ค\\.|ก\\.ย\\.|ต\\.ค\\.|พ\\.ย\\.|ธ\\.ค\\.)";
const KEY = "(?:deadline|apply by|applications? (?:close|due)|closes?|due|until|by|ภายใน|ปิดรับสมัคร|รับสมัครถึง|สมัครได้ถึง|สมัครภายใน|ถึงวันที่|วันสุดท้าย|หมดเขต)";
const DATE_DMY = new RegExp(`${KEY}[^0-9]{0,25}(\\d{1,2})(?:st|nd|rd|th)?\\s*${MON}?\\s*(${MON})\\s*,?\\s*(\\d{4})?`, "i");
const DATE_MDY = new RegExp(`${KEY}[^0-9a-zก-๙]{0,25}(${MON})\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})?`, "i");

/** First deadline-like date in the text, as YYYY-MM-DD, or null. A missing year means the next time that date comes round. */
export function extractDeadline(text, today) {
  const t = String(text || "");
  let day, mon, year;
  let m = t.match(DATE_DMY);
  if (m) { day = +m[1]; mon = MONTHS[m[2].toLowerCase()]; year = m[3]; }
  else if ((m = t.match(DATE_MDY))) { mon = MONTHS[m[1].toLowerCase()]; day = +m[2]; year = m[3]; }
  if (!mon || !day || day < 1 || day > 31) return null;
  let y = year ? +year : +today.slice(0, 4);
  if (y > 2400) y -= 543; // Buddhist era
  if (y < 2000 || y > 2100) return null;
  const iso = (yy) => `${yy}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const ok = (s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).getUTCDate() === day;
  let out = iso(y);
  if (!year && ok(out) && out < addDays(today, -60)) out = iso(y + 1);
  return ok(out) ? out : null;
}

// ---------- Filter + score ----------
const has = (re, s) => re.test(s);
const RE = {
  scholarship: /ทุน|scholarship|fellowship|bursary|\bgrants?\b/i,
  loan: /กู้ยืม|กยศ|กรอ\.|student loan|\bloans?\b/i,
  post: /master|\bphd\b|doctora|postgrad|ปริญญาโท|ปริญญาเอก|ป\.โท|ป\.เอก/i,
  bachelor: /bachelor|undergrad|ปริญญาตรี|ป\.ตรี/i,
  full: /ทุนเต็มจำนวน|เต็มจำนวน|ให้เปล่า|ไม่ต้องใช้ทุน|ไม่ผูกพัน|fully[- ]funded|full[- ](?:tuition|scholarship|ride|funding)|full scholarship/i,
  field: /บัญชี|accounting|accountancy|การเงิน|finance|บริหารธุรกิจ|business|เศรษฐศาสตร์|economics/i,
  thai: /ไทย|thai/i,
  intl: /ต่างประเทศ|international|abroad|นักเรียนต่างชาติ/i,
  deal: /โปรโมชั่น|โปรโมชัน|promotion|ส่วนลด|discount|ฟรี|\bfree\b|\bdeal\b|แจก/i,
  student: /นักศึกษา|นักเรียน|student|campus/i,
};

/** Returns { keep, score }. Pure: the same item always gets the same answer. */
export function scoreItem(kind, item, bonus = 0) {
  const s = `${item.title} ${item.summary || ""}`;
  if (kind === "scholarship") {
    if (!has(RE.scholarship, s) || has(RE.loan, s)) return { keep: false, score: 0 };
    if (has(RE.post, s) && !has(RE.bachelor, s)) return { keep: false, score: 0 }; // master/PhD-only
    const score = 1 + (has(RE.full, s) ? 3 : 0) + (has(RE.field, s) ? 3 : 0) + (has(RE.bachelor, s) ? 2 : 0) + (has(RE.thai, s) ? 1 : 0) + (has(RE.intl, s) ? 1 : 0) + bonus;
    return { keep: score >= MIN_SCORE.scholarship, score };
  }
  if (kind === "deal") {
    if (!has(RE.deal, s)) return { keep: false, score: 0 };
    const score = 1 + (has(RE.student, s) ? 2 : 0) + (/ฟรี|\bfree\b/i.test(s) ? 1 : 0);
    return { keep: score >= MIN_SCORE.deal, score };
  }
  return { keep: true, score: 3 };
}

// ---------- Dedupe keys ----------
export function cleanUrl(u) {
  try { const x = new URL(u); x.hash = ""; for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref$)/i.test(k)) x.searchParams.delete(k); return x.toString(); } catch { return null; }
}
export const titleKey = (t) => String(t).toLowerCase().replace(/[^a-z0-9ก-๙]+/g, "").slice(0, 80);
async function hashId(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return "opp_" + [...new Uint8Array(d)].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- Scan ----------
async function readFeed(feed, fetchImpl) {
  const res = await fetchImpl(feed.url, { headers: { "user-agent": "personal-life-os/opps (+read-only)", accept: "application/rss+xml, application/atom+xml, text/xml, */*" }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return parseFeed(await res.text());
}

/** Fetch all feeds, keep what passes the filter and is fresh, store the new ones. Returns counts; never throws on one bad feed. */
export async function scanOpportunities(env, db, email, { now = Date.now(), fetchImpl = fetch } = {}) {
  const today = bkkClock(now).day, stamp = new Date(now).toISOString();
  const feeds = feedsOf(env, await offSet(db, email));
  const results = await Promise.allSettled(feeds.map((f) => readFeed(f, fetchImpl)));
  let fetched = 0, kept = 0, added = 0, failed = 0;
  const seen = new Set();
  for (let i = 0; i < feeds.length; i++) {
    if (results[i].status !== "fulfilled") { failed++; console.error("opps_feed_failed", feeds[i].label, results[i].reason?.message); continue; }
    fetched++;
    for (const it of results[i].value) {
      const url = cleanUrl(it.url), tk = titleKey(it.title);
      const kind = feeds[i].kind;
      if (!url || !tk || seen.has(`${kind}:${tk}`)) continue;
      seen.add(`${kind}:${tk}`); // per kind: a deal headline must not be hidden by the scholarship feeds that also returned it
      if (it.published && now - Date.parse(it.published) > MAX_AGE_DAYS[kind] * 86400000) continue;
      const { keep, score } = scoreItem(kind, it, feeds[i].official ? 2 : 0);
      if (!keep) continue;
      const deadline = extractDeadline(`${it.title}. ${it.summary}`, today);
      if (deadline && deadline < today) continue; // already closed
      kept++;
      const r = await db.prepare("INSERT OR IGNORE INTO opportunities (id,user_email,kind,title,title_key,url,source,summary,deadline,score,status,found_at,published_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'new',?,?,?)")
        .bind(await hashId(url), email, kind, it.title, tk, url, it.source || feeds[i].label, it.summary || null, deadline, score, stamp, it.published, stamp).run();
      added += r.meta.changes;
    }
  }
  // Old, untouched items are dropped after 120 days (their title key goes with them); anything you marked stays.
  await db.prepare("DELETE FROM opportunities WHERE user_email=? AND status='new' AND found_at < ?").bind(email, new Date(now - 120 * 86400000).toISOString()).run().catch(() => {});
  return { feeds: feeds.length, fetched, failed, kept, added };
}

// ---------- Messages ----------
const when = (d, today) => { if (!d) return "no deadline found"; const n = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5); return `${d} (${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`})`; };
const ICON = { scholarship: "🎓", deal: "🏷️", other: "✨" };

export async function newItems(db, email, today) {
  return (await db.prepare("SELECT id,kind,title,url,deadline,score FROM opportunities WHERE user_email=? AND status='new' AND notified_at IS NULL AND (deadline IS NULL OR deadline>=?) ORDER BY score DESC, deadline IS NULL, deadline LIMIT ?")
    .bind(email, today, DIGEST_MAX).all()).results;
}
export function digestText(items, today) {
  return `🔎 New opportunities (${items.length})\n` + items.map((o) => `${ICON[o.kind] || "✨"} ${o.title}\n   ⏳ ${when(o.deadline, today)}\n   ${o.url}`).join("\n") + "\nMark interested / skip in Life OS › Opportunities.";
}
export async function reminderRows(db, email, today) {
  const out = [];
  const rows = (await db.prepare("SELECT id,title,url,deadline FROM opportunities WHERE user_email=? AND status='interested' AND deadline IS NOT NULL AND deadline>=? AND deadline<=?").bind(email, today, addDays(today, 7)).all()).results;
  for (const o of rows) {
    const n = Math.round((Date.parse(`${o.deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
    const stage = REMIND_DAYS.filter((d) => n <= d).pop();
    if (stage !== undefined) out.push({ key: `opp:${o.id}:${o.deadline}:d${stage}`, text: `🎓 ${o.title} — deadline ${when(o.deadline, today)}\n   ${o.url}` });
  }
  return out;
}

const claim = async (db, email, key) => (await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, key, nowIso()).run()).meta.changes === 1;
const release = (db, email, key) => db.prepare("DELETE FROM notify_log WHERE user_email=? AND key=?").bind(email, key).run().catch(() => {});

/**
 * Called from the 15-minute cron. Does nothing before 07:00 Bangkok or after the day's scan has run.
 * Scan failures (every feed down) release the day's key so the next tick retries; a failed Telegram send leaves items unannounced.
 */
export async function runOpportunities(env, email, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!env.DB) return { skipped: "no_db" };
  const db = env.DB, c = bkkClock(now);
  if (c.hour < 7) return { skipped: "too_early" };
  const out = {};
  const chat = tgConfigured(env) ? await linkedChat(db, email).catch(() => null) : null;
  const scanKey = `oppscan:${c.day}`;
  if (await claim(db, email, scanKey)) {
    try {
      out.scan = await scanOpportunities(env, db, email, { now, fetchImpl });
      if (out.scan.fetched === 0) { await release(db, email, scanKey); out.scan.retry = true; }
    } catch (e) { await release(db, email, scanKey); console.error("opps_scan_failed", e?.message); out.error = "scan_failed"; }
  }
  if (chat) {
    const digestKey = `oppdigest:${c.day}`;
    const items = await newItems(db, email, c.day);
    if (items.length && await claim(db, email, digestKey)) {
      try {
        await tgSend(env, chat, digestText(items, c.day), fetchImpl);
        const mark = db.prepare("UPDATE opportunities SET notified_at=? WHERE user_email=? AND id=?");
        await db.batch(items.map((o) => mark.bind(nowIso(), email, o.id)));
        out.digest = items.length;
      } catch (e) { await release(db, email, digestKey); console.error("opps_digest_failed", e?.reason || e?.message); }
    }
    const fresh = [];
    for (const r of await reminderRows(db, email, c.day)) if (await claim(db, email, r.key)) fresh.push(r);
    if (fresh.length) {
      try { await tgSend(env, chat, `⏰ Opportunity deadlines\n${fresh.map((r) => r.text).join("\n")}`, fetchImpl); out.reminders = fresh.length; }
      catch (e) { for (const r of fresh) await release(db, email, r.key); console.error("opps_reminder_failed", e?.reason || e?.message); }
    }
  }
  return out;
}

// ---------- API: GET /api/opps, POST /api/opps (add by hand), POST /api/opps/scan, PATCH /api/opps/:id ----------
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d) => typeof d === "string" && ISO_DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01";
const text = (v, n) => String(v ?? "").trim().slice(0, n);
const list = async (db, email, today) => {
  const rows = (await db.prepare("SELECT id,kind,title,url,source,summary,deadline,score,status,note,found_at FROM opportunities WHERE user_email=? ORDER BY CASE status WHEN 'interested' THEN 0 WHEN 'applied' THEN 1 WHEN 'new' THEN 2 ELSE 3 END, deadline IS NULL, deadline, score DESC, found_at DESC LIMIT 300").bind(email).all()).results;
  const off = await offSet(db, email);
  const sources = DEFAULT_FEEDS.map((f) => ({ id: f.id, kind: f.kind, label: f.label, official: !!f.official, on: !off.has(f.id) }));
  return { today, statuses: OPP_STATUSES, kinds: OPP_KINDS, items: rows, sources, links: MANUAL_LINKS };
};

export async function handleOppsApi(db, email, env, method, p, body, deps = {}) {
  const today = bkkClock().day;
  if (!p[2] && method === "GET") return J(await list(db, email, today));
  if (!p[2] && method === "POST") {
    const title = text(body?.title, 200), url = body?.url ? cleanUrl(text(body.url, 500)) : null;
    if (!title) return err(400, "title_required", "Give it a title.");
    if (body?.url && (!url || !/^https?:\/\//.test(url))) return err(400, "bad_url", "Use a full web link starting with http or https.");
    if (body?.deadline && !validDay(body.deadline)) return err(400, "bad_deadline", "Deadline must be a date.");
    const kind = OPP_KINDS.includes(body?.kind) ? body.kind : "other", stamp = nowIso();
    const r = await db.prepare("INSERT OR IGNORE INTO opportunities (id,user_email,kind,title,title_key,url,source,summary,deadline,score,status,note,found_at,notified_at,updated_at) VALUES (?,?,?,?,?,?,'Added by me',NULL,?,99,'interested',?,?,?,?)")
      .bind(await hashId(url || title + stamp), email, kind, title, titleKey(title), url, body?.deadline || null, text(body?.note, 500) || null, stamp, stamp, stamp).run();
    if (!r.meta.changes) return err(409, "duplicate", "That one is already in the list.");
    return J(await list(db, email, today), 201);
  }
  if (p[2] === "sources" && p[3] && !p[4] && method === "PATCH") {
    if (!SOURCE_IDS.has(p[3])) return err(404, "not_found", "Unknown source.");
    if (typeof body?.on !== "boolean") return err(400, "bad_on", "Send on: true or false.");
    if (body.on) await db.prepare("DELETE FROM opp_source_off WHERE user_email=? AND source_id=?").bind(email, p[3]).run();
    else await db.prepare("INSERT OR REPLACE INTO opp_source_off (user_email,source_id,updated_at) VALUES (?,?,?)").bind(email, p[3], nowIso()).run();
    return J(await list(db, email, today));
  }
  if (p[2] === "scan" && !p[3] && method === "POST") {
    const scan = await scanOpportunities(env, db, email, { fetchImpl: deps.fetch || fetch });
    return J({ scan, ...(await list(db, email, today)) });
  }
  if (p[2] && p[2] !== "scan" && p[2] !== "sources" && !p[3] && method === "PATCH") {
    const cur = await db.prepare("SELECT id FROM opportunities WHERE user_email=? AND id=?").bind(email, p[2]).first();
    if (!cur) return err(404, "not_found", "Not found.");
    const sets = [], vals = [];
    if (body?.status !== undefined) { if (!OPP_STATUSES.includes(body.status)) return err(400, "bad_status", "Status must be new, interested, applied or skip."); sets.push("status=?"); vals.push(body.status); }
    if (body?.deadline !== undefined) { if (body.deadline !== null && body.deadline !== "" && !validDay(body.deadline)) return err(400, "bad_deadline", "Deadline must be a date."); sets.push("deadline=?"); vals.push(body.deadline || null); }
    if (body?.note !== undefined) { sets.push("note=?"); vals.push(text(body.note, 500) || null); }
    if (!sets.length) return err(400, "nothing_to_change", "Send status, deadline or note.");
    await db.prepare(`UPDATE opportunities SET ${sets.join(",")}, updated_at=? WHERE user_email=? AND id=?`).bind(...vals, nowIso(), email, p[2]).run();
    return J(await list(db, email, today));
  }
  return err(404, "not_found", "Endpoint not found.");
}

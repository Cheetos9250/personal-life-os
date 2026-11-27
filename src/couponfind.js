// Finds discount codes in text you already have (promo email, a message you forward to the Telegram bot, a Chances item)
// and saves them to the wallet. Pure text parsing: nothing here calls Shopee, TikTok or any shop, and nothing logs a code value.
import { googleConfigured, sameToken } from "./googlefeed.js";
const uid = () => `cpn_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const MAX_COUPONS = 300;
const KEYWORD = String.raw`(?:promo(?:\s*code)?|coupon(?:\s*code)?|voucher(?:\s*code)?|discount\s*code|code|โค้ด(?:ส่วนลด)?|โปรโมโค้ด|คูปอง|รหัส(?:ส่วนลด|คูปอง)?)`;
const CODE_RE = new RegExp(String.raw`(?:^|[^A-Za-z0-9])${KEYWORD}\s*(?:is|คือ)?\s*[:：=\-–—]?\s*["'“‘\[(<]?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,19})(?![A-Za-z0-9_-])`, "gi");
const STOP = new Set(["CODE", "CODES", "COUPON", "PROMO", "VOUCHER", "BELOW", "HERE", "TODAY", "NOW", "ONLY", "FROM", "WITH", "YOUR", "THIS", "THAT", "HTTP", "HTTPS", "WWW", "FREE", "SAVE", "SALE", "COPY", "CLICK", "ENTER", "USE", "APPLY", "EMAIL", "ONLINE", "ORDER", "SHOP", "STORE", "PROMOTION", "DISCOUNT", "EXPIRES", "VALID", "UNTIL", "LINK", "APP", "AND", "THE", "FOR", "OFF", "NEW"]);
const BRANDS = ["shopee", "lazada", "tiktok", "grab", "lineman", "foodpanda", "robinhood", "agoda", "booking", "klook", "traveloka", "starbucks", "7-eleven", "seven eleven", "uniqlo", "nike", "adidas", "shein", "jd central", "central", "lotus", "big c", "makro", "watsons", "boots", "kfc", "mcdonald", "pizza", "swensen", "mk restaurant", "ikea", "apple", "spotify", "netflix", "canva", "notion", "udemy", "coursera", "amazon", "temu", "aliexpress", "banana it", "advice", "jib", "powerbuy", "homepro", "thaiwatsadu", "ais", "true", "dtac"];
const BRAND_NAME = { "7-eleven": "7-Eleven", "seven eleven": "7-Eleven", "jd central": "JD Central", "big c": "Big C", "mk restaurant": "MK", "lineman": "LINE MAN", "kfc": "KFC", "ais": "AIS", "jib": "JIB", "tiktok": "TikTok", "ikea": "IKEA" };
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12, "ม.ค.": 1, "ก.พ.": 2, "มี.ค.": 3, "เม.ย.": 4, "พ.ค.": 5, "มิ.ย.": 6, "ก.ค.": 7, "ส.ค.": 8, "ก.ย.": 9, "ต.ค.": 10, "พ.ย.": 11, "ธ.ค.": 12,
  "มกราคม": 1, "กุมภาพันธ์": 2, "มีนาคม": 3, "เมษายน": 4, "พฤษภาคม": 5, "มิถุนายน": 6, "กรกฎาคม": 7, "สิงหาคม": 8, "กันยายน": 9, "ตุลาคม": 10, "พฤศจิกายน": 11, "ธันวาคม": 12 };
const EXP_KEY = String.raw`(?:expires?(?:\s*on)?|expiry|valid\s*(?:until|till|through|to|thru)|until|ends?|ใช้ได้ถึง|หมดเขต|หมดอายุ|หมดวันที่|ถึงวันที่|ภายใน|ถึง|หมด)`;
const MON_RE = String.raw`(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|[ก-๙]+\.?[ก-๙]*\.?)`;

const validIso = (y, m, d) => { const s = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; const dt = new Date(`${s}T00:00:00Z`); return !Number.isNaN(+dt) && dt.getUTCDate() === d && y >= 2000 && y <= 2100 ? s : null; };
const fixYear = (y) => (y > 2400 ? y - 543 : y < 100 ? 2000 + y : y);

/** First expiry-like date after a keyword, as YYYY-MM-DD, or null. Missing year means the next time that date comes round. */
export function findExpiry(text, today) {
  const t = String(text || "");
  const near = (re) => { const m = re.exec(t); return m; };
  let m = near(new RegExp(`${EXP_KEY}[^0-9]{0,20}(\\d{4})-(\\d{1,2})-(\\d{1,2})`, "i"));
  if (m) return validIso(+m[1], +m[2], +m[3]);
  m = near(new RegExp(`${EXP_KEY}[^0-9]{0,20}(\\d{1,2})[/.](\\d{1,2})[/.](\\d{2,4})`, "i"));
  if (m) return validIso(fixYear(+m[3]), +m[2], +m[1]);
  m = near(new RegExp(`${EXP_KEY}[^0-9]{0,20}(\\d{1,2})[/.](\\d{1,2})(?![/.\\d])`, "i")); // 30/11, no year: next time it comes round
  if (m) { const y0 = +today.slice(0, 4); const o = validIso(y0, +m[2], +m[1]); return o && o < today ? validIso(y0 + 1, +m[2], +m[1]) : o; }
  const monthOf = (w) => { const k = String(w).toLowerCase(); return MONTHS[k] ?? MONTHS[k.replace(/\.$/, "")] ?? MONTHS[k.slice(0, 3)]; };
  let day, mon, year;
  m = near(new RegExp(`${EXP_KEY}[^0-9]{0,20}(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MON_RE})\\s*,?\\s*(\\d{4})?`, "i"));
  if (m && monthOf(m[2])) { day = +m[1]; mon = monthOf(m[2]); year = m[3]; }
  else {
    m = near(new RegExp(`${EXP_KEY}[^0-9a-zก-๙]{0,20}(${MON_RE})\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})?`, "i"));
    if (m && monthOf(m[1])) { mon = monthOf(m[1]); day = +m[2]; year = m[3]; }
  }
  if (!mon || !day) return null;
  const y = year ? fixYear(+year) : +today.slice(0, 4);
  let out = validIso(y, mon, day);
  if (out && !year && out < today) out = validIso(y + 1, mon, day);
  return out;
}

const findDiscount = (t) => {
  const m = /(\d{1,3}\s?%\s*(?:off|discount)?|(?:฿|THB\s?)\s?\d{1,5}(?:\s*off)?|\d{1,5}\s?(?:baht|บาท)\s*off|ลด(?:ราคา)?\s*(?:สูงสุด\s*)?(?:฿\s?)?\d{1,5}\s?(?:%|บาท)?|free\s+shipping|ส่งฟรี)/i.exec(t);
  return m ? m[1].replace(/\s+/g, " ").trim().slice(0, 60) : null;
};
const findLink = (t) => { const m = /https?:\/\/[^\s<>"'”)]+/i.exec(t); const l = m ? m[0].replace(/[.,;:!?)\]]+$/, "") : null; return l && l.length <= 300 ? l : null; };
const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

function findStore(text, from, link) {
  const hay = `${from || ""} ${link || ""} ${text}`.toLowerCase();
  for (const b of BRANDS) if (new RegExp(`(?:^|[^a-z0-9])${b.replace(/[-]/g, "[- ]?")}(?:[^a-z0-9]|$)`).test(hay)) return BRAND_NAME[b] || b.replace(/\b\w/g, (c) => c.toUpperCase());
  const name = clean(String(from || "").replace(/<.*>/, "").replace(/["']/g, ""));
  if (name && !/@/.test(name)) return name.slice(0, 60);
  if (link) { try { return new URL(link).hostname.replace(/^www\./, "").split(".").slice(0, -1).join(".").slice(0, 60) || null; } catch { /* no host */ } }
  return null;
}

const PLATFORM_WORDS = [["shopee", /shopee|ช้อปปี้|ช็อปปี้|ชอปปี้/i], ["tiktok", /tik\s?tok|ติ๊กต๊อก|ติ๊กต็อก|ติ๊กตอก|ติ๊กต๊อค/i], ["lazada", /lazada|ลาซาด้า/i]];
const VOUCHER_WORD = /voucher|วอเชอร์|วอยเชอร์|คูปอง|coupon/i;
const findDiscounts = (t) => {
  const out = [], seen = new Set();
  for (const m of t.matchAll(/(\d{1,3}\s?%\s*(?:off|discount)?|(?:฿|THB\s?)\s?\d{1,5}(?:\s*off)?|\d{1,5}\s?(?:baht|บาท)\s*off|ลด(?:ราคา)?\s*(?:สูงสุด\s*)?(?:฿\s?)?\d{1,5}\s?(?:%|บาท)?|free\s+shipping|ส่งฟรี)/gi)) {
    const d = m[1].replace(/\s+/g, " ").trim(); const k = d.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(d); }
  }
  return out;
};
const findMinSpend = (t) => { const m = /(?:ขั้นต่ำ|ซื้อครบ|ครบ|min(?:imum)?(?:\s*spend)?|spend)\s*[:：]?\s*(?:฿|THB\s?)?\s?(\d{1,3}(?:,\d{3})+|\d{1,6})/i.exec(t); return m ? Number(m[1].replace(/,/g, "")) : null; };

/**
 * An in-app voucher (Shopee / TikTok / Lazada wallet voucher: nothing to copy) described in text the owner typed or forwarded,
 * e.g. "shopee ส่งฟรี ลด 40 หมด 30/11". Returns one candidate or null. Needs a platform name and a discount or minimum spend.
 * Without `explicit` it also needs an expiry (or the word voucher/คูปอง), so an ordinary note such as "shopee 250" stays a note.
 * Never contacts the shop: it only reads the text.
 */
export function findVoucher(text, { today, explicit = false } = {}) {
  const t = clean(String(text || "").slice(0, 2000));
  const day = today || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const platform = PLATFORM_WORDS.find(([, re]) => re.test(t))?.[0];
  if (!platform) return null;
  const discounts = findDiscounts(t), min_spend = findMinSpend(t), expires_on = findExpiry(t, day);
  if (!discounts.length && min_spend == null) return null;
  if (!explicit && !expires_on && !VOUCHER_WORD.test(t)) return null;
  if (expires_on && expires_on < day) return null; // already expired
  const label = { shopee: "Shopee", tiktok: "TikTok", lazada: "Lazada" }[platform];
  return { platform, store: label, code: "", discount: discounts.join(" + ").slice(0, 60) || null, min_spend, expires_on, link: findLink(t) };
}

/** Candidate codes in `text`. `from` (sender name) and `url` only help to guess the store. Returns up to 5, newest-first order of appearance. */
export function findCodes(text, { from = "", url = "", today } = {}) {
  const t = clean(String(text || "").slice(0, 6000));
  const day = today || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const seen = new Set(), codes = [];
  for (const m of t.matchAll(CODE_RE)) {
    const code = m[1];
    const up = code.toUpperCase();
    if (STOP.has(up) || seen.has(up)) continue;
    if (!/\d/.test(code) && !(code === up && code.length >= 5)) continue; // plain words after "code" are not codes
    if (/^\d{4}$/.test(code) && Number(code) >= 2000 && Number(code) <= 2100) continue; // a year
    seen.add(up); codes.push(code);
    if (codes.length >= 5) break;
  }
  if (!codes.length) return [];
  const link = findLink(t) || (/^https?:\/\//i.test(url) ? clean(url).slice(0, 300) : null);
  const expires_on = findExpiry(t, day);
  if (expires_on && expires_on < day) return []; // already expired
  const store = findStore(t, from, link) || "Other";
  const description = findDiscount(t);
  return codes.map((code) => ({ store, code, description, expires_on, link }));
}

/**
 * Saves candidates to the wallet. A code already in the wallet (same code, any case, even a deleted one) is skipped, so
 * re-scanning the same mail or forwarding twice never makes copies. Returns { added: [{id, store, description, expires_on}], skipped }.
 */
export async function ingestCodes(db, email, cands, log = async () => {}) {
  const added = []; let skipped = 0;
  const total = (await db.prepare("SELECT COUNT(*) AS n FROM coupons WHERE user_email=? AND deleted_at IS NULL").bind(email).first()).n;
  for (const c of cands) {
    if (!c?.code || !c.store) { skipped++; continue; }
    if (total + added.length >= MAX_COUPONS) { skipped++; continue; }
    const dup = await db.prepare("SELECT id FROM coupons WHERE user_email=? AND lower(code)=lower(?) LIMIT 1").bind(email, c.code).first();
    if (dup) { skipped++; continue; }
    const id = uid(), t = new Date().toISOString();
    await db.prepare("INSERT INTO coupons (id,user_email,store,code,description,expires_on,link,note,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,'unused',?,?)")
      .bind(id, email, clean(c.store).slice(0, 60), String(c.code).slice(0, 80), c.description ? clean(c.description).slice(0, 120) : null, c.expires_on || null, c.link || null, "Added automatically", t, t).run();
    await log("auto", "coupon_auto_add", "coupon", id);
    added.push({ id, store: clean(c.store).slice(0, 60), description: c.description || null, expires_on: c.expires_on || null });
  }
  return { added, skipped };
}

/**
 * Saves an in-app voucher found by findVoucher. The same voucher (platform, discount, minimum spend, expiry) is never added twice,
 * also not after it was deleted from the wallet. Returns { added: [{id, store, discount, min_spend, expires_on}], skipped }.
 */
export async function ingestVouchers(db, email, cands, log = async () => {}) {
  const added = []; let skipped = 0;
  const total = (await db.prepare("SELECT COUNT(*) AS n FROM coupons WHERE user_email=? AND deleted_at IS NULL").bind(email).first()).n;
  for (const c of cands) {
    if (!c?.platform || !c.store || (!c.discount && c.min_spend == null)) { skipped++; continue; }
    if (total + added.length >= MAX_COUPONS) { skipped++; continue; }
    const dup = await db.prepare("SELECT id FROM coupons WHERE user_email=? AND code='' AND platform=? AND COALESCE(discount,'')=? AND COALESCE(min_spend,-1)=? AND COALESCE(expires_on,'')=? LIMIT 1")
      .bind(email, c.platform, c.discount || "", c.min_spend ?? -1, c.expires_on || "").first();
    if (dup) { skipped++; continue; }
    const id = uid(), t = new Date().toISOString();
    await db.prepare("INSERT INTO coupons (id,user_email,store,code,description,expires_on,link,note,platform,discount,min_spend,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'unused',?,?)")
      .bind(id, email, clean(c.store).slice(0, 60), "", null, c.expires_on || null, c.link || null, "Added automatically", c.platform, c.discount || null, c.min_spend ?? null, t, t).run();
    await log("auto", "coupon_auto_add", "coupon", id);
    added.push({ id, store: clean(c.store).slice(0, 60), discount: c.discount || null, min_spend: c.min_spend ?? null, expires_on: c.expires_on || null });
  }
  return { added, skipped };
}

/** Promo mail pushed by the Apps Script: `messages: [{ id, from, subject, body, date }]`. Mail text is parsed and thrown away. */
export async function ingestMail(db, email, messages, today) {
  let scanned = 0, skipped = 0; const added = [];
  for (const m of (Array.isArray(messages) ? messages : []).slice(0, 40)) {
    const id = clean(m?.id).slice(0, 80);
    if (!id) continue;
    const claim = await db.prepare("INSERT OR IGNORE INTO notify_log (user_email,key,sent_at) VALUES (?,?,?)").bind(email, `cpnmail:${id}`, new Date().toISOString()).run();
    if (claim.meta.changes !== 1) continue; // this mail was read before
    scanned++;
    const r = await ingestCodes(db, email, findCodes(`${m.subject || ""}\n${String(m.body || "").slice(0, 4000)}`, { from: m.from, today }));
    added.push(...r.added); skipped += r.skipped;
  }
  return { scanned, added: added.length, skipped };
}

const J = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
/** POST /api/coupon-ingest, Bearer = the same token as the Google feed (GOOGLE_SYNC_TOKEN). Answers with counts only, never codes. */
export async function handleCouponIngest(request, env, email) {
  if (request.method !== "POST") return J({ error: "method_not_allowed", message: "Use POST." }, 405);
  if (!googleConfigured(env) || !env.DB) return J({ error: "not_configured", message: "Google sync is not set up yet." }, 503);
  const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") || "");
  if (!m || !sameToken(m[1], env.GOOGLE_SYNC_TOKEN)) return J({ error: "unauthorized", message: "Wrong or missing token." }, 401);
  const raw = await request.text();
  if (raw.length > 400000) return J({ error: "too_big", message: "Payload too large." }, 413);
  let body; try { body = JSON.parse(raw); } catch { return J({ error: "invalid_json", message: "Send JSON: { messages: [...] }." }, 400); }
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  return J({ ok: true, ...(await ingestMail(env.DB, email, body?.messages, today)) });
}

/** For the Chances scan: `items` = [{ title, summary, url, source }] of promo/deal items. Call it once per scan; repeats are skipped. */
export async function ingestFromItems(db, email, items, today) {
  const cands = [];
  for (const it of (Array.isArray(items) ? items : []).slice(0, 100))
    cands.push(...findCodes(`${it.title || ""}\n${it.summary || ""}`, { from: it.source || "", url: it.url || "", today }));
  return ingestCodes(db, email, cands);
}

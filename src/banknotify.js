// Bank / e-wallet notifications from the owner's Android phone (Termux script tools/android/lifeos-bank.py)
// → one income/expense row. Rules only, no AI: a notification is short and its words are fixed by the bank.
// The phone already strips balances and account numbers; this file strips them again and never stores the text.
// Only direction, amount, day, category and a short counterparty name are kept.
//
// Duplicates, in this order:
//  1. same notification again (phone retry, second poll): `reference` = "notif:<key>" is unique → "duplicate".
//  2. the same money already typed by hand / imported / read from a slip that day (same day + direction + amount,
//     not yet linked to a notification): that row is LINKED (its empty `reference` gets this key) → "matched",
//     nothing new is added. A later identical purchase finds no unlinked row and is saved normally.
//  3. the CSV importer counts every row of the same day + direction + amount, so a bank file imported later skips
//     what notifications already saved.
// Wording of real bank notifications is not verified yet; unclear ones are refused ("unclear"), never guessed.
import { toUserCategory } from "./core/categories.js";

const nowIso = () => new Date().toISOString();
const bangkokDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const uid = () => `txn_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const KEY_RE = /^[a-f0-9]{16,64}$/;

/** Known apps (Android package → short label). Package names are best-known values; the phone script can add more. */
export const BANK_APPS = Object.freeze({
  "com.kasikorn.retail.mbanking.wap": "K PLUS",
  "com.scb.phone": "SCB EASY",
  "ktbcs.netbank": "Krungthai NEXT",
  "com.bbl.mobilebanking": "Bangkok Bank",
  "com.TMBTOUCH.PRODUCTION": "ttb touch",
  "com.krungsri.kma": "Krungsri",
  "th.co.truemoney.wallet": "TrueMoney",
});
const appLabel = (app) => BANK_APPS[app] || String(app || "").split(".").pop().slice(0, 20) || "Bank";

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
const CUR = String.raw`บาท|THB|฿|baht`;
const BALANCE_RE = new RegExp(String.raw`(?:ยอด(?:เงิน)?คงเหลือ|คงเหลือ|ยอด(?:เงิน)?ที่ใช้ได้|เงินในบัญชี|available\s*balance|avail(?:able)?\.?\s*bal\w*|balance|bal\.?)\s*(?:[:：=]|คือ|เป็น)?\s*(?:${CUR})?\s*(?:${NUM})\s*(?:${CUR})?`, "gi");

/** Removes balances, masked account numbers and long digit runs (phone, account, reference numbers). */
export function redact(s) {
  return String(s ?? "")
    .replace(BALANCE_RE, " ")
    .replace(/(?:บัญชี|บ\/ช|a\/c|acct?\.?|account)\s*(?:no\.?|เลขที่)?\s*[:：]?\s*[\dxX*•\-]{3,}/gi, " ")
    .replace(/[xX*•]+[\dxX*•\-]*\d[\dxX*•\-]*/g, " ")
    .replace(/(?<![\d.,])\d[\d\- ]{7,}\d(?![\d.,])/g, (m) => (m.replace(/\D/g, "").length >= 8 ? " " : m))
    .replace(/\s+/g, " ").trim();
}

const SKIP_RE = /\bOTP\b|รหัส\s*(?:OTP|ยืนยัน|ผ่าน)|verification code|โปรโมชั่น|โปรฯ|แคมเปญ|ส่วนลดพิเศษ|รับสิทธิ์|คะแนนสะสม|\bpoints?\b|เติมเงิน|top[\s-]?up|ระหว่างบัญชีตนเอง|own account/i;
const IN_RE = /เงินเข้า|เงินโอนเข้า|โอนเข้า|รับเงิน|ได้รับ|เข้าบัญชี|ฝากเงิน|คืนเงิน|เงินคืน|refund|received|receive|deposit|incoming|money in|credited|transfer in|you got/gi;
const OUT_RE = /เงินออก|โอนออก|โอนเงิน|ชำระ|จ่าย|ถอนเงิน|ถอน|หักบัญชี|ตัดบัญชี|ซื้อ|payment|paid|\bpay\b|purchase|spent|withdraw\w*|debited|transfer(?:red)? out|transfer(?:red)? to|money out|\bsent\b/gi;

function firstIndex(re, s) { re.lastIndex = 0; const m = re.exec(s); return m ? m.index : -1; }

function findAmount(s) {
  // Prefer an amount next to a currency word; otherwise one right after a money keyword.
  const withCur = new RegExp(String.raw`(?:(?:${CUR})\s*([+-]?)\s*(${NUM}))|(?:([+-]?)\s*(${NUM})\s*(?:${CUR}))`, "i").exec(s);
  if (withCur) return { amount: Number((withCur[2] || withCur[4]).replace(/,/g, "")), sign: withCur[1] || withCur[3] || "" };
  const kw = new RegExp(String.raw`(?:จำนวน(?:เงิน)?|amount|เงินเข้า|เงินออก|โอน|ชำระ|รับ|จ่าย)\s*[:：]?\s*([+-]?)\s*(${NUM})`, "i").exec(s);
  if (kw) return { amount: Number(kw[2].replace(/,/g, "")), sign: kw[1] || "" };
  return null;
}

function counterparty(s, direction) {
  const stop = String.raw`(?=\s*(?:สำเร็จ|เรียบร้อย)|\s+(?:เข้า|ไป|บัญชี|เวลา|วันที่|ยอด|จำนวน|เมื่อ|ผ่าน|via|on|at\s+\d|ref|successful\w*|success|completed)|\s*[,.|(\n]\s|[,|(\n]|\s*$)`;
  const pats = direction === "income"
    ? [String.raw`(?:จาก|\bfrom\b)\s*[:：]?\s*(.+?)${stop}`]
    : [String.raw`(?:ร้าน|ที่|ให้|ไปยัง|ไปที่|ถึง|ไป|\bto\b|\bat\b|\bmerchant\b)\s*[:：]?\s*(.+?)${stop}`];
  for (const p of pats) {
    const m = new RegExp(p, "i").exec(s);
    if (!m) continue;
    const v = m[1].replace(new RegExp(String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{1,2})\s*(?:${CUR})?|\d+\s*(?:${CUR})`, "gi"), " ").replace(/\b(?:THB|บาท)\b/gi, " ")
      .replace(/^(?:นาย|นางสาว|นาง|น\.ส\.|mr\.?|ms\.?|mrs\.?)\s*/i, (x) => x).replace(/\s+/g, " ").trim();
    if (v && /[\p{L}]/u.test(v)) return v.slice(0, 40);
  }
  return null;
}

function guessCategory(direction, s) {
  if (direction === "income") return /เงินเดือน|salary|payroll/i.test(s) ? "Salary" : "Other";
  return /ปตท|PTT|บางจาก|Bangchak|เชลล์|Shell|Caltex|คาลเท็กซ์|น้ำมัน|fuel/i.test(s) ? "Fuel"
    : /7-?eleven|เซเว่น|ร้านอาหาร|food|กาแฟ|coffee|cafe|คาเฟ่|amazon|starbucks|kfc|mcdonald|mk\b|lineman|foodpanda|grabfood|robinhood/i.test(s) ? "Food"
    : /grab|bolt|\bBTS\b|\bMRT\b|taxi|แท็กซี่|รถไฟ|SRT|ทางด่วน|easy pass|m-?flow/i.test(s) ? "Transport"
    : /watsons|boots|ร้านยา|pharmacy|โรงพยาบาล|hospital|คลินิก|clinic/i.test(s) ? "Medicine"
    : /ais|true\s*move|dtac|\b3bb\b|การไฟฟ้า|การประปา|netflix|spotify|youtube|icloud|apple\.com/i.test(s) ? "Bills"
    : "Other";
}

/**
 * Pure parser. Input `{app, title, text, posted_at}`. Returns
 * `{ok:true, direction, amount, occurred_at, counterparty, category, label}` or `{ok:false, reason}`
 * with reason "ignored" (OTP, promo, top-up, no money in it) or "unclear" (money but direction unknown).
 */
export function parseBankNotification(n, { now = Date.now() } = {}) {
  const raw = `${String(n?.title ?? "").slice(0, 200)} ${String(n?.text ?? "").slice(0, 600)}`;
  if (SKIP_RE.test(raw)) return { ok: false, reason: "ignored" };
  const s = redact(raw);
  const a = findAmount(s);
  if (!a || !(a.amount > 0) || a.amount >= 1e6) return { ok: false, reason: "ignored" };
  let direction = a.sign === "+" ? "income" : a.sign === "-" ? "expense" : null;
  if (!direction) {
    const i = firstIndex(IN_RE, s), o = firstIndex(OUT_RE, s);
    direction = i < 0 && o < 0 ? null : i < 0 ? "expense" : o < 0 ? "income" : i < o ? "income" : "expense";
  }
  if (!direction) return { ok: false, reason: "unclear" };
  const amount = Math.round(a.amount * 100) / 100;
  // Day of the notification (Bangkok). A missing, future or older-than-14-days time falls back to today.
  const t = Date.parse(String(n?.posted_at || ""));
  const occurred_at = Number.isFinite(t) && t <= now + 3600000 && t >= now - 14 * 86400000 ? bangkokDay(t) : bangkokDay(now);
  const who = counterparty(s, direction);
  return { ok: true, direction, amount, occurred_at, counterparty: who, category: guessCategory(direction, s), label: appLabel(n?.app) };
}

/** Saves one parsed notification for `email`. Returns `{status, http, ...}`; never logs text or amounts. */
export async function saveBankNotification(db, email, n, categories, store) {
  if (!n || typeof n !== "object") return { http: 400, status: "invalid", message: "Send a notification object." };
  const key = String(n.key || "").toLowerCase();
  if (!KEY_RE.test(key)) return { http: 400, status: "invalid", message: "Notification key must be 16–64 hex characters." };
  const ref = `notif:${key}`;
  const seen = await db.prepare("SELECT id FROM transactions WHERE user_email=? AND reference=? AND deleted_at IS NULL").bind(email, ref).first();
  if (seen) return { http: 200, status: "duplicate", record_id: seen.id, message: "↩️ Already saved earlier. Skipped." };

  const p = parseBankNotification(n);
  if (!p.ok) return p.reason === "unclear"
    ? { http: 422, status: "unclear", message: "Money notification, but I can't tell if it is in or out. Add it by hand." }
    : { http: 200, status: "ignored", message: "Not a money in/out notification. Ignored." };

  const satang = Math.round(p.amount * 100);
  const match = await db.prepare("SELECT id FROM transactions WHERE user_email=? AND deleted_at IS NULL AND reference IS NULL AND created_by <> 'ai_bank' AND direction=? AND amount_satang=? AND substr(occurred_at,1,10)=? ORDER BY created_at LIMIT 1")
    .bind(email, p.direction, satang, p.occurred_at).first();
  if (match) {
    const r = await db.prepare("UPDATE transactions SET reference=?, updated_at=? WHERE id=? AND user_email=? AND reference IS NULL").bind(ref, nowIso(), match.id, email).run();
    if (r?.meta?.changes) return { http: 200, status: "matched", record_id: match.id, message: "🔗 Already in Life OS (added by hand or imported). Linked, not added twice." };
  }

  const id = uid(); const t = nowIso();
  const description = [p.counterparty, p.label].filter(Boolean).join(" · ").slice(0, 200);
  try {
    await db.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,currency,category,description,occurred_at,reference,source_capture_id,created_by,inferred_fields,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(id, email, p.direction, satang, "THB", toUserCategory(p.category, categories), description || null, p.occurred_at, ref, null, "ai_bank", JSON.stringify(["category"]), t, t).run();
  } catch (e) {
    // Two copies racing: the unique (user_email, reference) index lets only one in.
    if (/UNIQUE|constraint/i.test(String(e?.message))) return { http: 200, status: "duplicate", message: "↩️ Already saved earlier. Skipped." };
    throw e;
  }
  await store.logActivity("ai", "create", "transaction", id, null, { source: "bank_notify" });
  return { http: 201, status: "saved", record_id: id, direction: p.direction, amount: p.amount, category: toUserCategory(p.category, categories), occurred_at: p.occurred_at, description: description || null,
    message: `✅ Saved: ${p.direction === "income" ? "Income" : "Expense"} ฿${p.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}${description ? ` · ${description}` : ""}` };
}

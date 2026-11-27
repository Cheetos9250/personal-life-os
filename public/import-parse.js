// Reads a bank statement / spreadsheet (CSV or XLSX) into income/expense rows, entirely in the browser.
// Pure functions, no dependencies, no network. Nothing here ever logs or sends file contents anywhere.
// Supports Thai and English headers, Buddhist-era dates, single signed amount, withdrawal/deposit
// columns, or amount + type column. Dates are day-first (Thai) unless the data proves month-first.

// ---------- file → table ----------

/** Bytes → text. UTF-8 first, then Windows-874 (TIS-620), which older Thai bank exports use. */
export function decodeText(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(u8); }
  catch { text = new TextDecoder("windows-874").decode(u8); }
  return text.replace(/^﻿/, "");
}

/** RFC 4180 CSV with delimiter detection (, ; tab |). Returns an array of string arrays. */
export function parseCSV(text) {
  const delim = detectDelimiter(text);
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = ""; rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ""));
}
function detectDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 8);
  let best = ",", bestScore = -1;
  for (const d of [",", "\t", ";", "|"]) {
    let score = 0;
    for (const l of lines) { let inQ = false, n = 0; for (const ch of l) { if (ch === '"') inQ = !inQ; else if (ch === d && !inQ) n++; } score += n; }
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

// Minimal XLSX reader (zip + XML via regex): first worksheet only, shared + inline strings, numbers.
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
async function inflateRaw(data) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function unzip(b) {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("This file is not a valid .xlsx.");
  const count = u16(b, eocd + 10); let p = u32(b, eocd + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10), csize = u32(b, p + 20), usize = u32(b, p + 24);
    const nl = u16(b, p + 28), el = u16(b, p + 30), cl = u16(b, p + 32), lho = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + el + cl;
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    if (usize > 40e6) throw new Error("This spreadsheet is too large.");
    const ds = lho + 30 + u16(b, lho + 26) + u16(b, lho + 28);
    const raw = b.subarray(ds, ds + csize);
    files[name] = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
  }
  return files;
}
const xmlText = (u8) => new TextDecoder().decode(u8);
const unxml = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

export async function readXlsx(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const files = await unzip(u8);
  const shared = [];
  if (files["xl/sharedStrings.xml"]) {
    for (const si of xmlText(files["xl/sharedStrings.xml"]).match(/<si[ >][\s\S]*?<\/si>|<si\/>/g) || [])
      shared.push(unxml([...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join("")));
  }
  // First sheet in workbook order → its file; fall back to the lowest-numbered worksheet.
  let sheetPath = null;
  if (files["xl/workbook.xml"] && files["xl/_rels/workbook.xml.rels"]) {
    const rid = /<sheet\b[^>]*r:id="([^"]+)"/.exec(xmlText(files["xl/workbook.xml"]))?.[1];
    const rels = xmlText(files["xl/_rels/workbook.xml.rels"]);
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      if (rid && new RegExp(`Id="${rid}"`).test(m[0])) { const t = /Target="([^"]+)"/.exec(m[0])?.[1]; if (t) sheetPath = t.startsWith("/") ? t.slice(1) : `xl/${t}`; }
    }
  }
  if (!sheetPath || !files[sheetPath]) sheetPath = Object.keys(files).filter((k) => k.startsWith("xl/worksheets/")).sort()[0];
  if (!sheetPath || !files[sheetPath]) throw new Error("No worksheet found in this file.");
  const rows = [];
  for (const r of xmlText(files[sheetPath]).match(/<row\b[\s\S]*?<\/row>/g) || []) {
    const out = [];
    for (const c of r.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1]; if (!ref) continue;
      const t = /\bt="(\w+)"/.exec(c[1])?.[1]; const inner = c[2] || "";
      let v = "";
      if (t === "s") v = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1])] ?? "";
      else if (t === "inlineStr") v = unxml([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(""));
      else v = unxml(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? "");
      out[colIndex(ref)] = v;
    }
    for (let i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = "";
    if (out.some((x) => String(x).trim() !== "")) rows.push(out);
  }
  return rows;
}

/** File name + bytes → table of strings. */
export async function readTable(name, bytes) {
  const lower = String(name).toLowerCase();
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (lower.endsWith(".xlsx") || (u8[0] === 0x50 && u8[1] === 0x4b)) return readXlsx(u8);
  if (lower.endsWith(".xls")) throw new Error("Old .xls files are not supported. Save it as .xlsx or .csv and try again.");
  return parseCSV(decodeText(u8));
}

// ---------- dates ----------

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  "มค": 1, "มกราคม": 1, "กพ": 2, "กุมภาพันธ์": 2, "มีค": 3, "มีนาคม": 3, "เมย": 4, "เมษายน": 4, "พค": 5, "พฤษภาคม": 5, "มิย": 6, "มิถุนายน": 6,
  "กค": 7, "กรกฎาคม": 7, "สค": 8, "สิงหาคม": 8, "กย": 9, "กันยายน": 9, "ตค": 10, "ตุลาคม": 10, "พย": 11, "พฤศจิกายน": 11, "ธค": 12, "ธันวาคม": 12,
};
const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";
const toAsciiDigits = (s) => String(s).replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)));
const pad = (n) => String(n).padStart(2, "0");

function fixYear(y, raw) {
  if (raw.length <= 2) return y < 50 ? 2000 + y : 1957 + y; // 2-digit: 00–49 = 20yy, 50–99 = Buddhist 25yy
  return y >= 2400 ? y - 543 : y;
}
function valid(y, m, d, now) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 2000 || dt.getTime() > now + 366 * 86400e3) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Parses one date cell. order: "dmy" (default) or "mdy" for all-numeric dates. Returns YYYY-MM-DD or null. */
export function parseDate(value, { order = "dmy", now = Date.now() } = {}) {
  let s = toAsciiDigits(String(value ?? "")).trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) { // Excel serial day
    const dt = new Date(Math.round((+s - 25569) * 86400e3));
    return valid(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), now);
  }
  s = s.replace(/[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2}|[AaPp][Mm])?\s*(น\.)?$/, "").trim();
  let m;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) return valid(fixYear(+m[1], m[1]), +m[2], +m[3], now);
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return valid(fixYear(+m[1], m[1]), +m[2], +m[3], now);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s))) {
    const [a, b] = order === "mdy" ? [+m[2], +m[1]] : [+m[1], +m[2]];
    return valid(fixYear(+m[3], m[3]), b, a, now);
  }
  if ((m = /^(\d{1,2})[\s\-./]*([A-Za-z฀-๿.]+?)[\s\-./,]*(\d{2}|\d{4})$/.exec(s))) {
    const mon = MONTHS[m[2].toLowerCase().replace(/[.\s]/g, "")];
    if (mon) return valid(fixYear(+m[3], m[3]), mon, +m[1], now);
  }
  if ((m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{2}|\d{4})$/.exec(s))) {
    const mon = MONTHS[m[1].toLowerCase()];
    if (mon) return valid(fixYear(+m[3], m[3]), mon, +m[2], now);
  }
  return null;
}

/** Looks at sample cells: "mdy" only if some first part is ≤12 and some second part is >12 and none the other way. */
export function detectDateOrder(cells) {
  let first13 = false, second13 = false;
  for (const c of cells) {
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}/.exec(toAsciiDigits(String(c ?? "")).trim());
    if (!m) continue;
    if (+m[1] > 12) first13 = true;
    if (+m[2] > 12) second13 = true;
  }
  return second13 && !first13 ? "mdy" : "dmy";
}

// ---------- amounts ----------

/** "1,234.50", "(500.00)", "-500", "฿ 20", "500-" → signed number, or null when it is not an amount. */
export function parseAmount(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  let t = toAsciiDigits(String(value ?? "")).trim();
  if (!t) return null;
  const neg = /^\(.*\)$/.test(t) || /^[-−–]/.test(t) || /[-−–]$/.test(t);
  t = t.replace(/(thb|baht|บาท|฿)/gi, "").replace(/[\s,()+\-−–]/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  return neg ? -v : v;
}

// ---------- columns ----------

const norm = (s) => String(s ?? "").toLowerCase().replace(/[\s._\-/\\()[\]:*]+/g, "");
const FIELD_RULES = [
  ["date", (h) => /date|วันที่|วันเวลา|วันทำรายการ|^วัน$/.test(h) && !/balance/.test(h)],
  ["balance", (h) => /balance|คงเหลือ|ยอดเงิน/.test(h)],
  ["debit", (h) => /withdraw|debit|ถอน|รายจ่าย|เดบิต|ยอดจ่าย|จ่ายออก|moneyout|^dr$|^out$/.test(h)],
  ["credit", (h) => /deposit|credit|ฝาก|รายรับ|เครดิต|ยอดรับ|รับเข้า|moneyin|^cr$|^in$/.test(h) && !/ผู้รับ/.test(h)],
  ["type", (h) => /^type$|transactiontype|ประเภท|ชนิด|drcr|^dc$|^สถานะ$/.test(h)],
  ["amount", (h) => /amount|จำนวนเงิน|จำนวน|^ยอด$|^value$|^เงิน$/.test(h)],
  ["desc", (h) => /desc|detail|รายละเอียด|รายการ|memo|note|narrat|particular|หมายเหตุ|payee|merchant|ร้านค้า|ผู้รับ|ผู้โอน|ปลายทาง|ต้นทาง/.test(h)],
];
const FIELDS = ["date", "desc", "desc2", "amount", "debit", "credit", "type"];

function mapHeader(cells) {
  const map = { date: -1, desc: -1, desc2: -1, amount: -1, debit: -1, credit: -1, type: -1, balance: -1 };
  const used = new Set(); const descs = [];
  const hs = cells.map(norm);
  for (const [field, test] of FIELD_RULES) {
    hs.forEach((h, i) => {
      if (!h || used.has(i) || !test(h)) return;
      if (field === "desc") { descs.push(i); used.add(i); }
      else if (map[field] < 0) { map[field] = i; used.add(i); }
    });
  }
  // Prefer a "detail/รายละเอียด" column first, the generic "รายการ" second.
  descs.sort((a, b) => (/รายละเอียด|detail|desc/.test(hs[b]) ? 1 : 0) - (/รายละเอียด|detail|desc/.test(hs[a]) ? 1 : 0) || a - b);
  map.desc = descs[0] ?? -1; map.desc2 = descs[1] ?? -1;
  return map;
}
const usable = (m) => m.date >= 0 && (m.amount >= 0 || m.debit >= 0 || m.credit >= 0);

/** Finds the header row (statements often start with account info lines) and maps the columns. */
export function detectLayout(table) {
  let best = null;
  for (let i = 0; i < Math.min(table.length, 40); i++) {
    const m = mapHeader(table[i]);
    if (!usable(m)) continue;
    const score = FIELDS.reduce((n, f) => n + (m[f] >= 0 ? 1 : 0), 0);
    if (!best || score > best.score) best = { score, headerIndex: i, mapping: m };
  }
  if (best) return { hasHeader: true, headerIndex: best.headerIndex, mapping: best.mapping, detected: true };
  return { hasHeader: false, headerIndex: -1, mapping: { date: -1, desc: -1, desc2: -1, amount: -1, debit: -1, credit: -1, type: -1, balance: -1 }, detected: false };
}

// ---------- rows ----------

const EXPENSE_WORDS = /^(dr|debit|withdraw\w*|expense|out|ถอน.*|จ่าย.*|รายจ่าย|โอนออก|หัก.*|ชำระ.*)$/i;
const INCOME_WORDS = /^(cr|credit|deposit\w*|income|in|ฝาก.*|รับ.*|รายรับ|โอนเข้า|เข้า)$/i;
const NOT_A_TXN = /ยอดยกมา|ยอดยกไป|ยอดรวม|รวมทั้งสิ้น|balance\s*(forward|b\/f|c\/f)|opening balance|closing balance|brought forward|carried forward|^total\b|^subtotal/i;
export const SKIP_REASONS = {
  date: "date not readable", amount: "no amount", zero: "zero amount", balance: "balance / total line", both: "both withdrawal and deposit", big: "amount too large",
};
export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_AMOUNT = 1e7;

/** Turns a table + column mapping into transactions. Returns {rows, skipped:{reason:n}, total, dataRows, order}. */
export function buildRows(table, layout, { now = Date.now() } = {}) {
  const m = layout.mapping;
  const data = table.slice(layout.hasHeader ? layout.headerIndex + 1 : 0);
  const order = m.date >= 0 ? detectDateOrder(data.map((r) => r[m.date])) : "dmy";
  const rows = [], skipped = {}; let dataRows = 0;
  const skip = (k) => { skipped[k] = (skipped[k] || 0) + 1; };
  for (const r of data) {
    if (!r.some((x) => String(x ?? "").trim() !== "")) continue;
    dataRows++;
    const get = (i) => (i >= 0 ? r[i] ?? "" : "");
    const desc = [get(m.desc), get(m.desc2)].map((x) => String(x).replace(/\s+/g, " ").trim()).filter(Boolean).join(" · ").slice(0, 200);
    if (NOT_A_TXN.test(desc)) { skip("balance"); continue; }
    const date = parseDate(get(m.date), { order, now });
    if (!date) { skip(NOT_A_TXN.test(String(get(m.date))) ? "balance" : "date"); continue; }
    let amount, direction;
    if (m.debit >= 0 || m.credit >= 0) {
      const d = parseAmount(get(m.debit)), c = parseAmount(get(m.credit));
      const dv = d ? Math.abs(d) : 0, cv = c ? Math.abs(c) : 0;
      if (dv && cv) { skip("both"); continue; }
      if (!dv && !cv) { skip(d === 0 || c === 0 ? "zero" : "amount"); continue; }
      [amount, direction] = dv ? [dv, "expense"] : [cv, "income"];
    } else {
      const v = parseAmount(get(m.amount));
      if (v === null) { skip("amount"); continue; }
      if (v === 0) { skip("zero"); continue; }
      const t = String(get(m.type)).trim();
      direction = EXPENSE_WORDS.test(t) ? "expense" : INCOME_WORDS.test(t) ? "income" : v < 0 ? "expense" : "income";
      amount = Math.abs(v);
    }
    amount = Math.round(amount * 100) / 100;
    if (amount >= IMPORT_MAX_AMOUNT) { skip("big"); continue; }
    rows.push({ date, amount, direction, description: desc });
  }
  return { rows, skipped, total: dataRows, order };
}

// ---------- categories ----------

/** Same text → same key, ignoring digits/punctuation (reference numbers differ per transfer). */
export const normDesc = (s) => String(s ?? "").toLowerCase().replace(/[\d\s.,:;_\-/\\()[\]*#@]+/g, " ").trim().slice(0, 40);

const RULES = [
  ["Food", /grab\s*food|grabfood|line\s*man|lineman|foodpanda|robinhood|shopeefood|ร้านอาหาร|อาหาร|ข้าว|ก๋วยเตี๋ยว|กาแฟ|ชานม|ชาไข่มุก|เบเกอรี่|หมูกระทะ|ชาบู|cafe|café|coffee|starbucks|kfc|mcdonald|burger|pizza|sushi|shabu|mk\s*(restaurant|gold)|swensen|after you|bonchon|amazon\s*café|7[-\s]?eleven|เซเว่น|cj\s*(express|more)|ซีเจ|tops|lotus|โลตัส|big\s*c|บิ๊กซี|makro|แม็คโคร|ตลาด|food|restaurant|kitchen|bakery|mini\s*big/i],
  ["Fuel", /ptt\b|ปตท|shell|bangchak|บางจาก|esso|caltex|pt\s*station|susco|น้ำมัน|fuel|petrol|gas\s*station/i],
  ["Transport", /grab(?!\s*food)|bolt|taxi|แท็กซี่|วิน|bts|mrt|airport\s*link|รถไฟ|รถเมล์|รถทัวร์|ค่ารถ|ค่าโดยสาร|airasia|nok\s*air|thai\s*lion|ไลอ้อน|ทางด่วน|easy\s*pass|m-?flow|ที่จอดรถ|parking|transport|bus\b|ferry|เรือ/i],
  ["Skincare", /watsons|วัตสัน|sephora|beautrium|eveandboy|eve\s*&\s*boy|skin|สกินแคร์|เซรั่ม|ครีม|เครื่องสำอาง|cosmetic|ipsy/i],
  ["Medicine", /โรงพยาบาล|รพ\.|hospital|clinic|คลินิก|ร้านยา|pharmacy|boots|ยา\b|หมอ|ทันตก|dental|แพทย์|ตรวจสุขภาพ/i],
  ["Education", /ค่าเทอม|ค่าเรียน|tuition|มหาวิทยาลัย|university|หนังสือ|book|kinokuniya|se-?ed|ซีเอ็ด|coursera|udemy|เรียนพิเศษ|สมัครสอบ|ค่าสอบ|exam\s*fee|school/i],
  ["Bills", /ไฟฟ้า|การไฟฟ้า|\bpea\b|\bmea\b|ประปา|ค่าน้ำ|ค่าไฟ|\bais\b|true\s*(move|online|money)?|dtac|ทรู|เอไอเอส|ดีแทค|ค่าโทรศัพท์|internet|3bb|ค่าเน็ต|netflix|spotify|youtube|icloud|apple\.com\/bill|google\s*(one|storage|play)|disney|subscription|ค่าเช่า|ค่าห้อง|\brent\b|ประกัน|insurance|ผ่อน|ค่างวด|เงินกู้|loan|บัตรเครดิต|credit\s*card/i],
  ["Shopping", /shopee|lazada|tiktok\s*shop|central|เซ็นทรัล|robinson|โรบินสัน|uniqlo|h&m|zara|ikea|power\s*buy|banana|jib\b|advice|amazon|ช้อป|shop|mall|ห้างสรรพสินค้า|watson/i],
];
const SALARY = /เงินเดือน|salary|payroll|bonus|โบนัส|ค่าจ้าง|เบี้ยเลี้ยง|ทุนการศึกษา|scholarship|allowance/i;

/** Keyword guess in the user's own category names; falls back to Other (or the last category). */
export function guessCategory(description, direction, categories) {
  const d = String(description || "");
  let g = null;
  if (direction === "income") g = SALARY.test(d) ? "Salary" : null;
  else for (const [name, re] of RULES) if (re.test(d)) { g = name; break; }
  const list = Array.isArray(categories) && categories.length ? categories : ["Other"];
  if (g && list.includes(g)) return g;
  return list.includes("Other") ? "Other" : list[list.length - 1];
}

// ---------- sending ----------

export const IMPORT_MAX_TOTAL = 10000;
/** Splits rows into requests of at most `max` rows without ever splitting one day across two requests. */
export function chunkByDate(rows, max = 1500) {
  const chunks = []; let cur = [];
  const byDay = new Map();
  rows.forEach((r, i) => { if (!byDay.has(r.date)) byDay.set(r.date, []); byDay.get(r.date).push(i); });
  for (const idx of byDay.values()) {
    if (cur.length && cur.length + idx.length > max) { chunks.push(cur); cur = []; }
    cur.push(...idx);
  }
  if (cur.length) chunks.push(cur);
  return chunks; // arrays of indexes into `rows`
}

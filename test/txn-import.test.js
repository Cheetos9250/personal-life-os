// Import of past transactions. All data here is synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { parseCSV, decodeText, readTable, parseDate, parseAmount, detectLayout, buildRows, guessCategory, chunkByDate, normDesc } from "../public/import-parse.js";

const NOW = Date.UTC(2026, 10, 27);
const parseFile = (text) => { const t = parseCSV(text); const l = detectLayout(t); return { t, l, ...buildRows(t, l, { now: NOW }) }; };

// ---- tiny zip writer for XLSX fixtures ----
function crc32(b) { let c, crc = ~0; for (const x of b) { c = (crc ^ x) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function zip(files) {
  const parts = [], central = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nm = Buffer.from(name), raw = Buffer.from(text), def = deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(def.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(def.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, def); central.push(c, nm); off += 30 + nm.length + def.length;
  }
  const cd = Buffer.concat(central);
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, e]));
}
const xlsx = (rows, strings = true) => {
  const shared = []; const sidx = (s) => { let i = shared.indexOf(s); if (i < 0) { shared.push(s); i = shared.length - 1; } return i; };
  const L = "ABCDEFGH";
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => typeof v === "number" ? `<c r="${L[ci]}${ri + 1}"><v>${v}</v></c>` : v === "" ? "" : `<c r="${L[ci]}${ri + 1}" t="s"><v>${sidx(v)}</v></c>`).join("")}</row>`).join("");
  return zip({
    "xl/workbook.xml": `<workbook xmlns:r="x"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst>${shared.map((s) => `<si><t>${s.replace(/&/g, "&amp;")}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  });
};

test("CSV: quotes, delimiters, BOM, Windows-874", () => {
  assert.deepEqual(parseCSV('a,b\n"x,1","he said ""hi"""\r\n'), [["a", "b"], ["x,1", 'he said "hi"']]);
  assert.deepEqual(parseCSV("a;b\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCSV("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  assert.equal(decodeText(Buffer.from("﻿วันที่")), "วันที่");
  // "วันที่" in TIS-620 / Windows-874
  assert.equal(decodeText(Uint8Array.from([0xc7, 0xd1, 0xb9, 0xb7, 0xd5, 0xe8])), "วันที่");
});

test("dates: ISO, day-first, Buddhist era, Thai/English months, serials, bad input", () => {
  const d = (s, o) => parseDate(s, { now: NOW, ...o });
  assert.equal(d("2026-11-05"), "2026-11-05");
  assert.equal(d("05/11/2026"), "2026-11-05");
  assert.equal(d("05/11/2569"), "2026-11-05");
  assert.equal(d("๐๕/๑๑/๒๕๖๙"), "2026-11-05");
  assert.equal(d("05/11/69"), "2026-11-05");
  assert.equal(d("05/11/26"), "2026-11-05");
  assert.equal(d("5 พ.ย. 2569"), "2026-11-05");
  assert.equal(d("5 พฤศจิกายน 2569"), "2026-11-05");
  assert.equal(d("5 Nov 2026"), "2026-11-05");
  assert.equal(d("Nov 5, 2026"), "2026-11-05");
  assert.equal(d("05/11/2569 13:45"), "2026-11-05");
  assert.equal(d("2026-11-05T13:45:00+07:00"), "2026-11-05");
  assert.equal(d("20261105"), "2026-11-05");
  assert.equal(d("46331"), "2026-11-05"); // Excel serial
  assert.equal(d("03/04/2026"), "2026-04-03");
  assert.equal(d("03/04/2026", { order: "mdy" }), "2026-03-04");
  assert.equal(d("31/02/2026"), null);
  assert.equal(d("hello"), null);
  assert.equal(d("05/11/2030"), null); // far future
  assert.equal(d("05/11/1990"), null);
});

test("amounts", () => {
  assert.equal(parseAmount("1,234.50"), 1234.5);
  assert.equal(parseAmount("(500.00)"), -500);
  assert.equal(parseAmount("-20"), -20);
  assert.equal(parseAmount("฿ 20"), 20);
  assert.equal(parseAmount("๑๒๐.๕๐"), 120.5);
  assert.equal(parseAmount("abc"), null);
  assert.equal(parseAmount(""), null);
});

test("English statement with withdrawal/deposit columns and lines above the header", () => {
  const f = parseFile(`Account statement,,,,
Period,01/10/2026 - 31/10/2026,,,
Date,Time,Description,Withdrawal,Deposit,Balance
01/10/2026,09:10,Opening balance,,,10000.00
02/10/2026,12:30,Transfer to SHOP A,"1,250.00",,8750.00
03/10/2026,08:00,Salary ACME,,"15,000.00",23750.00
04/10/2026,17:00,Bad row,x,y,1
,,Total,1250,15000,
05/10/2026,10:00,Zero,0.00,,23750.00`);
  assert.equal(f.l.headerIndex, 2);
  assert.deepEqual(f.rows.map((r) => [r.date, r.direction, r.amount]), [["2026-10-02", "expense", 1250], ["2026-10-03", "income", 15000]]);
  assert.equal(f.rows[1].description, "Salary ACME");
  assert.ok(f.skipped.balance >= 1 && f.skipped.amount === 1 && f.skipped.zero === 1);
});

test("Thai headers, Buddhist-era dates, signed amount", () => {
  const f = parseFile(`วันที่ทำรายการ,รายการ,จำนวนเงิน,ยอดคงเหลือ
05/10/2569,ซื้อกาแฟ,-65.00,1000
06/10/2569,รับเงินเดือน,"20,000.00",21000`);
  assert.equal(f.l.detected, true);
  assert.deepEqual(f.rows.map((r) => [r.date, r.direction, r.amount, r.description]), [["2026-10-05", "expense", 65, "ซื้อกาแฟ"], ["2026-10-06", "income", 20000, "รับเงินเดือน"]]);
});

test("Thai bank style: ถอนเงิน / ฝากเงิน columns, two description columns", () => {
  const f = parseFile(`วันที่,เวลา,รายการ,ถอนเงิน,ฝากเงิน,ยอดคงเหลือ,ช่องทาง,รายละเอียด
01/10/2569,10:00,โอนเงิน,500.00,,9500.00,K PLUS,ไปยัง ร้านก๋วยเตี๋ยว
02/10/2569,11:00,รับโอนเงิน,,1200.00,10700.00,K PLUS,จาก เพื่อน`);
  assert.deepEqual(f.rows.map((r) => [r.direction, r.amount]), [["expense", 500], ["income", 1200]]);
  assert.ok(f.rows[0].description.includes("ไปยัง ร้านก๋วยเตี๋ยว") && f.rows[0].description.includes("โอนเงิน"));
});

test("amount + type column (DR/CR, ฝาก/ถอน) and month-first dates are detected", () => {
  const f = parseFile(`Date,Details,Amount,Type
10/25/2026,Shop,100.00,DR
10/26/2026,Refund,50.00,CR`);
  assert.equal(f.order, "mdy");
  assert.deepEqual(f.rows.map((r) => [r.date, r.direction]), [["2026-10-25", "expense"], ["2026-10-26", "income"]]);
});

test("no header row → not detected, user maps columns", () => {
  const t = parseCSV("05/10/2026,lunch,-50\n06/10/2026,pay,100");
  const l = detectLayout(t);
  assert.equal(l.detected, false);
  const r = buildRows(t, { ...l, mapping: { ...l.mapping, date: 0, desc: 1, amount: 2 } }, { now: NOW });
  assert.equal(r.rows.length, 2);
});

test("XLSX is read without any library (shared strings, numbers, Excel date serial)", async () => {
  const bytes = xlsx([["Date", "Description", "Amount"], [46331, "Lunch & coffee", -120.5], ["05/11/2569", "Pay", 500]]);
  const t = await readTable("stmt.xlsx", bytes);
  assert.deepEqual(t[1], ["46331", "Lunch & coffee", "-120.5"]);
  const l = detectLayout(t); const r = buildRows(t, l, { now: NOW });
  assert.deepEqual(r.rows.map((x) => [x.date, x.direction, x.amount]), [["2026-11-05", "expense", 120.5], ["2026-11-05", "income", 500]]);
  await assert.rejects(readTable("x.xls", new Uint8Array([1, 2, 3])), /xlsx or \.csv/);
  await assert.rejects(readTable("x.xlsx", new Uint8Array(40)), /not a valid/);
});

test("category guess uses the user's own list; income only guesses Salary", () => {
  const list = ["Food", "Transport", "Fuel", "Skincare", "Medicine", "Salary", "Other"];
  assert.equal(guessCategory("STARBUCKS 0123", "expense", list), "Food");
  assert.equal(guessCategory("Grab Food 55", "expense", list), "Food");
  assert.equal(guessCategory("Grab ride", "expense", list), "Transport");
  assert.equal(guessCategory("เติมน้ำมัน PTT", "expense", list), "Fuel");
  assert.equal(guessCategory("Netflix", "expense", list), "Other"); // Bills not in this list
  assert.equal(guessCategory("Netflix", "expense", [...list, "Bills"]), "Bills");
  assert.equal(guessCategory("เงินเดือน", "income", list), "Salary");
  assert.equal(guessCategory("เงินเดือน", "expense", list), "Other");
  assert.equal(guessCategory("???", "expense", ["A", "B"]), "B");
  assert.equal(normDesc("PromptPay x1234 STARBUCKS 0123"), normDesc("PromptPay x9999 starbucks 55"));
});

test("chunkByDate never splits a day", () => {
  const rows = [{ date: "a" }, { date: "a" }, { date: "b" }, { date: "b" }, { date: "c" }];
  assert.deepEqual(chunkByDate(rows, 3), [[0, 1], [2, 3, 4]]);
  assert.deepEqual(chunkByDate(rows, 100), [[0, 1, 2, 3, 4]]);
});

// ---- server ----
const ME = "me@example.com";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const row = (date, amount, direction = "expense", description = "x", extra = {}) => ({ date, amount, direction, description, category: "Food", ...extra });

test("dry run saves nothing and counts new / duplicate / invalid", async () => {
  const db = makeD1(); const e = env(db);
  await call(e, "POST", "/api/transactions", { amount: 50, occurred_at: "2026-10-02", direction: "expense", category: "Food", description: "lunch" });
  const rows = [row("2026-10-02", 50), row("2026-10-02", 75), row("2026-10-03", 20, "income"), { date: "nope", amount: 1, direction: "expense" }, row("2026-10-04", -5)];
  const r = await call(e, "POST", "/api/transactions/import", { dry_run: true, rows });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.total, r.body.new, r.body.duplicate, r.body.invalid], [5, 2, 1, 2]);
  assert.deepEqual(r.body.rows.map((x) => x.status), ["duplicate", "new", "new", "invalid", "invalid"]);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 1);
});

test("a missing dry_run flag is a dry run (nothing saved by accident)", async () => {
  const db = makeD1(); const e = env(db);
  const r = await call(e, "POST", "/api/transactions/import", { rows: [row("2026-10-02", 50)] });
  assert.equal(r.body.dry_run, true);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 0);
});

test("commit inserts only new rows, in satang, marked import; re-importing adds nothing", async () => {
  const db = makeD1(); const e = env(db);
  const rows = [row("2026-10-02", 50.25, "expense", "Coffee"), row("2026-10-02", 50.25, "expense", "Coffee again"), row("2026-10-05", 15000, "income", "Pay", { category: "Salary" })];
  const r1 = await call(e, "POST", "/api/transactions/import", { dry_run: false, rows });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.inserted, 3);
  assert.deepEqual(r1.body.months, ["2026-10"]);
  const saved = db.raw.prepare("SELECT amount_satang, direction, created_by, category, reference FROM transactions ORDER BY occurred_at, amount_satang").all();
  assert.deepEqual(saved.map((s) => s.amount_satang), [5025, 5025, 1500000]);
  assert.ok(saved.every((s) => s.created_by === "import" && s.reference === null));
  const r2 = await call(e, "POST", "/api/transactions/import", { dry_run: false, rows });
  assert.equal(r2.body.inserted, 0);
  assert.equal(r2.body.duplicate, 3);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 3);
  // The month view now shows the history (feeds the month-over-month comparison).
  const m = await call(e, "GET", "/api/transactions?month=2026-10");
  assert.equal(m.body.income_thb, 15000);
  assert.equal(m.body.expense_thb, 100.5);
});

test("same amount twice on one day is kept when the file has two and the database has one", async () => {
  const db = makeD1(); const e = env(db);
  await call(e, "POST", "/api/transactions", { amount: 50, occurred_at: "2026-10-02", direction: "expense", category: "Food" });
  const r = await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-10-02", 50), row("2026-10-02", 50)] });
  assert.equal(r.body.inserted, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 2);
});

test("unticked rows keep their place in the count; forced duplicates are inserted", async () => {
  const db = makeD1(); const e = env(db);
  await call(e, "POST", "/api/transactions", { amount: 50, occurred_at: "2026-10-02", direction: "expense", category: "Food" });
  // Row 1 is the duplicate and unticked, row 2 is new. Sending only row 2 must not turn it into a duplicate.
  const r = await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-10-02", 50, "expense", "x", { skip: true }), row("2026-10-02", 50)] });
  assert.deepEqual([r.body.inserted, r.body.skipped], [1, 1]);
  const f = await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-10-02", 50, "expense", "x", { force: true })] });
  assert.equal(f.body.inserted, 1);
});

test("unknown categories fall back into the user's list; history category suggested on dry run", async () => {
  const db = makeD1(); const e = env(db);
  await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-09-01", 99, "expense", "STARBUCKS 1234", { category: "Nonsense" })] });
  assert.equal(db.raw.prepare("SELECT category FROM transactions").get().category, "Other");
  await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-09-02", 60, "expense", "Tesco 1", { category: "Fuel" })] });
  const d = await call(e, "POST", "/api/transactions/import", { dry_run: true, rows: [row("2026-09-09", 70, "expense", "TESCO 22")] });
  assert.equal(d.body.rows[0].history_category, "Fuel");
});

test("limits and privacy: too many rows rejected; activity log has counts only", async () => {
  const db = makeD1(); const e = env(db);
  const big = Array.from({ length: 2001 }, (_, i) => row("2026-10-02", i + 1));
  assert.equal((await call(e, "POST", "/api/transactions/import", { dry_run: true, rows: big })).status, 400);
  assert.equal((await call(e, "POST", "/api/transactions/import", { dry_run: true })).status, 400);
  await call(e, "POST", "/api/transactions/import", { dry_run: false, rows: [row("2026-10-02", 123.45, "expense", "SECRET MERCHANT")] });
  const log = db.raw.prepare("SELECT detail_json FROM activity_log WHERE action='transactions_import'").get().detail_json;
  assert.ok(!/SECRET|123/.test(log));
  assert.equal(JSON.parse(log).inserted, 1);
});

test("import needs the CSRF header like every other write", async () => {
  const db = makeD1(); const e = env(db);
  const url = new URL("http://localhost/api/transactions/import");
  const res = await handleApi(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: [] }) }), e, url);
  assert.equal(res.status, 403);
});

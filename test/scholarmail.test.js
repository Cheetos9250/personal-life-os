// Scholarship mail -> Chances: parsing, label vs fallback, dedupe, auth, bodies discarded, script stays read-only and off by default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { parseScholarshipMail, titleOf, linkOf, organizerOf } from "../src/scholarmail.js";

const ME = "me@example.com", SYNC = "s".repeat(40), TODAY = "2026-11-27";
const mkEnv = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", GOOGLE_SYNC_TOKEN: SYNC });
const post = (db, body, token = SYNC) => worker.fetch(new Request("http://localhost/api/scholarship-ingest", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) }), mkEnv(db));
const opps = (db) => db.prepare("SELECT * FROM opportunities").all().then((r) => r.results);

const BODY = "จัดโดย: มูลนิธิตัวอย่าง\nทุนการศึกษาเต็มจำนวน ปริญญาตรี สาขาบัญชี\nอ่านรายละเอียดและสมัคร https://example.org/apply?id=7&utm_source=nl\nยกเลิกการรับข่าว https://example.org/unsubscribe?u=1\nปิดรับสมัคร 15 ธ.ค. 2569";
const MAIL = { id: "m1", via: "label", from: "Example Foundation", subject: "Re: [ข่าวทุน] ทุนการศึกษาเต็มจำนวน สาขาบัญชี", body: BODY, date: "2026-11-27T01:00:00Z" };

test("helpers: title, organizer, link", () => {
  assert.equal(titleOf("Fwd: RE: [News] Fully funded scholarship"), "Fully funded scholarship");
  assert.equal(organizerOf("Organized by: Example Foundation\nx", "Sender"), "Example Foundation");
  assert.equal(organizerOf("nothing", "Sender"), "Sender");
  assert.equal(linkOf(BODY), "https://example.org/apply?id=7");
  assert.equal(linkOf("only http://insecure.test/a and https://x.com/me"), null);
});

test("parse: label mail becomes one item with title, organizer, deadline, link", () => {
  const it = parseScholarshipMail(MAIL, TODAY);
  assert.deepEqual([it.title, it.organizer, it.deadline, it.url], ["ทุนการศึกษาเต็มจำนวน สาขาบัญชี", "มูลนิธิตัวอย่าง", "2026-12-15", "https://example.org/apply?id=7"]);
});

test("parse: fallback mail must look like a scholarship; labelled mail is trusted; closed deadline skipped", () => {
  assert.equal(parseScholarshipMail({ id: "a", via: "query", from: "Shop", subject: "Big sale this weekend", body: "grant yourself a discount" }, TODAY), null);
  assert.equal(parseScholarshipMail({ id: "b", via: "query", from: "Loan", subject: "ทุนกู้ยืม กยศ. ปริญญาตรี", body: "" }, TODAY), null);
  assert.ok(parseScholarshipMail({ id: "c", via: "label", from: "X", subject: "Newsletter November", body: "hello" }, TODAY));
  assert.equal(parseScholarshipMail({ ...MAIL, body: "ปิดรับสมัคร 1 พ.ย. 2569" }, TODAY), null);
});

test("endpoint: needs the token, 405 on GET, 400 on bad JSON", async () => {
  const db = makeD1();
  assert.equal((await post(db, { messages: [] }, "wrong")).status, 401);
  assert.equal((await worker.fetch(new Request("http://localhost/api/scholarship-ingest"), mkEnv(db))).status, 405);
  assert.equal((await worker.fetch(new Request("http://localhost/api/scholarship-ingest", { method: "POST", headers: { authorization: `Bearer ${SYNC}` }, body: "{" }), mkEnv(db))).status, 400);
  assert.equal((await worker.fetch(new Request("http://localhost/api/scholarship-ingest", { method: "POST", body: "{}" }), { ...mkEnv(db), GOOGLE_SYNC_TOKEN: undefined })).status, 503);
});

test("ingest: creates a Chances item, reads each mail once, dedupes by title, stores no mail text, logs nothing", async () => {
  const db = makeD1();
  const logs = []; const orig = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(" "));
  let r1, r2, r3;
  try {
    r1 = await (await post(db, { messages: [MAIL] })).json();
    r2 = await (await post(db, { messages: [MAIL] })).json();
    r3 = await (await post(db, { messages: [{ ...MAIL, id: "m2" }] })).json(); // another mail, same title
  } finally { Object.assign(console, orig); }
  assert.deepEqual(r1, { ok: true, scanned: 1, added: 1, skipped: 0 });
  assert.deepEqual(r2, { ok: true, scanned: 0, added: 0, skipped: 0 });
  assert.deepEqual(r3, { ok: true, scanned: 1, added: 0, skipped: 1 });
  const [row] = await opps(db);
  assert.deepEqual([row.kind, row.status, row.source, row.deadline, row.url, row.summary], ["scholarship", "new", "มูลนิธิตัวอย่าง", "2026-12-15", "https://example.org/apply?id=7", null]);
  assert.ok(!JSON.stringify(row).includes("unsubscribe"));
  assert.ok(!logs.join("\n").includes("ทุนการศึกษา"), "no mail content in logs");
});

test("ingest: bodies are cut at 4,000 characters and caps apply", async () => {
  const db = makeD1();
  const late = "x".repeat(4100) + " ปิดรับสมัคร 20 ธ.ค. 2569"; // deadline after the cut is not read
  const r = await (await post(db, { messages: [{ id: "z", via: "label", from: "F", subject: "ทุน A", body: late }] })).json();
  assert.equal(r.added, 1);
  assert.equal((await opps(db))[0].deadline, null);
  const many = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, via: "label", from: "F", subject: `ทุน ${i}`, body: "" }));
  assert.equal((await (await post(db, { messages: many })).json()).scanned, 40);
});

test("Apps Script: off by default, preview exists, read-only, label + fallback, body cut at 4,000", () => {
  const gs = readFileSync(new URL("../tools/google/life-os-google-sync.gs", import.meta.url), "utf8");
  assert.match(gs, /const SCHOLARSHIPS_FROM_MAIL = false;/);
  assert.match(gs, /const SCHOLAR_LABEL = "ทุน";/);
  assert.match(gs, /function previewScholarships\(/);
  assert.match(gs, /if \(!SCHOLARSHIPS_FROM_MAIL\) return;/);
  assert.match(gs, /getPlainBody\(\)\.slice\(0, 4000\)/);
  assert.ok(!/getAttachments|sendEmail|moveToTrash|markRead|addLabel|createLabel/.test(gs), "script must stay read-only");
  const preview = gs.slice(gs.indexOf("function previewScholarships"), gs.indexOf("function previewScholarships") + 700);
  assert.ok(!/UrlFetchApp|getPlainBody/.test(preview), "preview sends and reads nothing");
});

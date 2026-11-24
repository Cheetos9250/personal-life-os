// V1: Thai categories, manual/slip transactions, where-money-goes view, clip library.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { toUserCategory, cleanCategories, englishCategories } from "../src/core/categories.js";
import { slipDate, parseDataUrl, readSlip } from "../src/slip.js";
import { cleanUrl, platformOf, firstUrl } from "../src/clips.js";
import { extractWithRules } from "../src/extract.js";

const ME = "me@example.com";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
async function call(e, method, path, body, deps) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, deps);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const aiReturning = (obj) => ({ run: async () => ({ response: JSON.stringify(obj) }) });
const noNet = async () => { throw new Error("offline"); };

test("categories: legacy and old Thai names map onto the user's list; unknown falls back to Other", () => {
  const list = ["Food", "Transport", "Fuel", "Skincare", "Medicine", "Other"];
  assert.equal(toUserCategory("Food", list), "Food");
  assert.equal(toUserCategory("น้ำมัน", list), "Fuel");
  assert.equal(toUserCategory("Health", list), "Medicine");
  assert.equal(toUserCategory("Bills", list), "Other");
  assert.equal(toUserCategory("สกินแคร์", list), "Skincare");
  assert.equal(cleanCategories(["  Food ", "Food", "Bubble tea"]).join(), "Food,Bubble tea");
  assert.deepEqual(englishCategories(["อาหาร", "ชานม", "อื่นๆ"]), ["Food", "ชานม", "Other"]);
  assert.equal(cleanCategories([]), null);
  assert.equal(cleanCategories(["x".repeat(21)]), null);
});

test("rules: fuel and skincare are not mistaken for food", () => {
  const cat = (t) => extractWithRules({ text: t, client_time: "2026-11-24T10:00:00+07:00" }).items[0].data.category;
  assert.equal(cat("เติมน้ำมัน 500"), "Fuel");
  assert.equal(cat("ซื้อกันแดด 390"), "Skincare");
});

test("quick entry 'เติมน้ำมัน 500' is saved under Fuel", async () => {
  const db = makeD1(); const e = env(db);
  const r = await call(e, "POST", "/api/captures", { text: "เติมน้ำมัน 500", idempotency_key: "key-fuel-0001" });
  assert.equal(r.body.items[0].status, "saved");
  assert.equal(db.raw.prepare("SELECT category FROM transactions").get().category, "Fuel");
});

test("settings: categories are editable and validated; AI prompt uses them", async () => {
  const db = makeD1(); const e = env(db);
  const bad = await call(e, "PUT", "/api/settings", { categories: [] });
  assert.equal(bad.status, 400);
  const ok = await call(e, "PUT", "/api/settings", { categories: ["Food", "Bubble tea", "Other"] });
  assert.deepEqual(ok.body.categories, ["Food", "Bubble tea", "Other"]);
  let seen = null;
  await call(e, "POST", "/api/captures", { text: "ชานม 45", idempotency_key: "key-tea-00001" },
    { extract: async (req) => { seen = req.categories; return { schema_version: "cap.v1", items: [] }; } });
  assert.deepEqual(seen, ["Food", "Bubble tea", "Other"]);
});

test("manual transaction + slip reference dedupe + month summary with trend", async () => {
  const db = makeD1(); const e = env(db);
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const a = await call(e, "POST", "/api/transactions", { amount: 120, category: "สกินแคร์", description: "โทนเนอร์", occurred_at: day });
  assert.equal(a.status, 201); assert.equal(a.body.amount_satang, 12000);
  const s1 = await call(e, "POST", "/api/transactions", { amount: "1,250.50", category: "Food", reference: "REF 001", source: "slip", occurred_at: day });
  assert.equal(s1.status, 201); assert.equal(s1.body.category, "Food"); assert.equal(s1.body.created_by, "ai_confirmed");
  const s2 = await call(e, "POST", "/api/transactions", { amount: 1250.5, reference: "REF001", source: "slip", occurred_at: day });
  assert.equal(s2.status, 409);
  await call(e, "POST", "/api/transactions", { amount: 15000, direction: "income", category: "เงินเดือน", occurred_at: day });
  assert.equal((await call(e, "POST", "/api/transactions", { amount: -5 })).status, 400);
  assert.equal((await call(e, "POST", "/api/transactions", { amount: 5, occurred_at: "2026-02-31x" })).status, 400);
  const m = await call(e, "GET", `/api/transactions?month=${day.slice(0, 7)}`);
  assert.equal(m.body.expense_thb, 1370.5);
  assert.equal(m.body.income_thb, 15000);
  assert.equal(m.body.net_thb, 13629.5);
  assert.deepEqual(Object.keys(m.body.by_category_thb), ["Food", "Skincare"], "sorted, largest first");
  assert.equal(m.body.trend.length, 6);
  assert.equal(m.body.trend[5].expense_thb, 1370.5);
  const edit = await call(e, "PATCH", `/api/transactions/${a.body.id}`, { category: "Medicine" });
  assert.equal(edit.body.category, "Medicine");
});

test("old Thai v1 categories are shown in English and merged", async () => {
  const db = makeD1(); const e = env(db);
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  db.raw.prepare("INSERT INTO transactions (id,user_email,direction,amount_satang,category,occurred_at,created_by,created_at,updated_at) VALUES ('txn_old',?, 'expense', 5000, 'อาหาร', ?, 'user', ?, ?)").run(ME, day, day, day);
  await call(e, "POST", "/api/transactions", { amount: 20, category: "Food", occurred_at: day });
  const m = await call(e, "GET", `/api/transactions?month=${day.slice(0, 7)}`);
  assert.deepEqual(m.body.by_category_thb, { "Food": 70 });
});

test("slip: Buddhist-era dates, image validation, proposal never saves", async () => {
  assert.equal(slipDate({ day: 24, month: 11, year: 2569 }), "2026-11-24");
  assert.equal(slipDate({ day: 24, month: 11, year: 69 }), "2026-11-24");
  assert.equal(slipDate({ day: 31, month: 2, year: 2026 }), null);
  assert.equal(parseDataUrl("data:image/gif;base64,AAAA"), null);
  assert.ok(parseDataUrl("data:image/jpeg;base64,/9j/AAAA"));
  const e = { AI: aiReturning({ is_slip: true, amount: "1,250.00", day: 24, month: 11, year: 69, time: "13:05", to_name: "ร้านข้าวมันไก่", reference: "0123 ABC", category: "Food" }) };
  const p = await readSlip(e, { mediaType: "image/jpeg", data: "AAAA" }, ["Food", "Other"]);
  assert.equal(p.amount, 1250); assert.equal(p.occurred_at, "2026-11-24"); assert.equal(p.category, "Food");
  assert.equal(p.reference, "0123ABC"); assert.deepEqual(p.missing, []);
  const db = makeD1();
  const r = await call(env(db, { AI: e.AI }), "POST", "/api/slips/read", { image: "data:image/jpeg;base64,/9j/AAAA" });
  assert.equal(r.status, 200); assert.equal(r.body.amount, 1250);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 0, "reading a slip never writes a transaction");
  const unreadable = await call(env(db, { AI: aiReturning({ is_slip: false, amount: null }) }), "POST", "/api/slips/read", { image: "data:image/png;base64,iVBO" });
  assert.deepEqual(unreadable.body.missing, ["amount", "occurred_at"]);
  assert.equal((await call(env(db), "POST", "/api/slips/read", { image: "data:image/png;base64,iVBO" })).status, 503);
});

test("clip urls: platform detection, tracking params stripped, local hosts rejected", () => {
  assert.equal(platformOf("vt.tiktok.com"), "tiktok");
  assert.equal(platformOf("youtu.be"), "youtube");
  assert.equal(platformOf("m.facebook.com"), "facebook");
  assert.equal(cleanUrl("http://www.youtube.com/watch?v=abc&si=XYZ&utm_source=x#t"), "https://www.youtube.com/watch?v=abc");
  assert.equal(cleanUrl("https://localhost/x"), null);
  assert.equal(cleanUrl("https://10.0.0.1/x"), null);
  assert.equal(cleanUrl("javascript:alert(1)"), null);
  assert.equal(firstUrl("ดูคลิปนี้ https://vt.tiktok.com/ZS123/ สนุกมาก"), "https://vt.tiktok.com/ZS123/");
});

test("clips: save summarises immediately; duplicate, search, mark done, retry, delete", async () => {
  const db = makeD1();
  const fetchImpl = async (u) => {
    if (String(u).startsWith("https://www.tiktok.com/oembed")) return new Response(JSON.stringify({ title: "3 วิธีทาเซรั่มให้ซึม #skincare", author_name: "nana" }), { headers: { "content-type": "application/json" } });
    throw new Error("offline");
  };
  const e = env(db, { AI: aiReturning({ summary: "สอนทาเซรั่ม 3 ขั้นตอน", key_points: ["ล้างหน้า", "ตบเบาๆ"], tags: ["#skincare"], topic: "Skincare" }) });
  const r = await call(e, "POST", "/api/clips", { url: "แชร์ https://www.tiktok.com/@nana/video/1?is_from_webapp=1", note: "ลองทำคืนนี้" }, { fetch: fetchImpl });
  assert.equal(r.status, 201);
  assert.equal(r.body.clip.platform, "tiktok");
  assert.equal(r.body.clip.url, "https://www.tiktok.com/@nana/video/1");
  assert.equal(r.body.clip.caption, "3 วิธีทาเซรั่มให้ซึม #skincare");
  assert.equal(r.body.clip.ai_status, "ok");
  assert.deepEqual(r.body.clip.tags, ["skincare"]);
  assert.equal(r.body.clip.topic, "Skincare");
  const dup = await call(e, "POST", "/api/clips", { url: "https://www.tiktok.com/@nana/video/1" }, { fetch: fetchImpl });
  assert.equal(dup.status, 409); assert.equal(dup.body.duplicate, true);
  assert.equal((await call(e, "POST", "/api/clips", { url: "not a link" })).status, 400);
  assert.equal((await call(e, "GET", "/api/clips?q=เซรั่ม")).body.clips.length, 1);
  assert.equal((await call(e, "GET", "/api/clips?q=100%")).body.clips.length, 0);
  const id = r.body.clip.id;
  assert.equal((await call(e, "PATCH", `/api/clips/${id}`, { status: "done" })).body.clip.status, "done");
  assert.equal((await call(e, "GET", "/api/clips?status=new")).body.clips.length, 0);

  // AI down → saved anyway, marked failed, retry works later.
  const down = env(db, { AI: { run: async () => { throw new Error("quota"); } } });
  const f = await call(down, "POST", "/api/clips", { url: "https://youtu.be/xyz" }, { fetch: noNet });
  assert.equal(f.status, 201); assert.equal(f.body.clip.ai_status, "failed");
  const retry = await call(e, "POST", `/api/clips/${f.body.clip.id}/summarize`, {}, { fetch: noNet });
  assert.equal(retry.body.clip.ai_status, "ok");

  assert.equal((await call(e, "DELETE", `/api/clips/${id}`, {})).status, 428);
  assert.equal((await call(e, "DELETE", `/api/clips/${id}`, { confirm: true })).status, 200);
  assert.equal((await call(e, "GET", "/api/clips")).body.clips.length, 1);
  const exp = await handleApi(new Request("http://localhost/api/export"), e, new URL("http://localhost/api/export"));
  assert.equal(JSON.parse(await exp.text()).clips.length, 2, "export includes clips (soft-deleted kept)");
});

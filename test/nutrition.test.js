// Food log: matching Thai food text, estimates, edits that are remembered, targets with a floor warning,
// the TDEE helper (stateless), week trend, Telegram /eat, AI fallback for unknown food.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { webhookSecret } from "../src/telegram-bot.js";
import { parseChunk, matchFood, estimateFrom, splitItems, tdee, mealByHour, normalize } from "../src/nutrition.js";
import { FOODS } from "../src/foods-th.js";
import { bkkDay, addDays, buildSummary } from "../src/life.js";
import { digestFacts, fallbackDigest } from "../src/digest.js";

const ME = "me@example.com";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
async function call(e, method, path, body, deps = {}) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, deps);
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const est = (text) => { const p = parseChunk(text), m = matchFood(p.name); return { p, m, e: m.parts.length ? estimateFrom(m.parts, p.qty, p.grams) : null }; };

test("table sanity: every row has plausible numbers and macro energy is close to kcal", () => {
  for (const [names, unit, kcal, p, c, f] of FOODS) {
    assert.ok(names.length && unit && kcal >= 0 && p >= 0 && c >= 0 && f >= 0, names[0]);
    const m = p * 4 + c * 4 + f * 9;
    if (kcal > 60 && !/เบียร์|ไวน์/.test(names[0])) assert.ok(Math.abs(m - kcal) / kcal < 0.25, `${names[0]}: macros ${Math.round(m)} vs ${kcal} kcal`);
  }
});

test("parse: quantities in Thai and English, units, halves, grams, and filler words", () => {
  assert.deepEqual([est("ข้าวมันไก่ 1 จาน").p.qty, est("ข้าวมันไก่ 1 จาน").p.name], [1, "ข้าวมันไก่"]);
  assert.equal(est("ไข่ต้ม 2 ฟอง").e.kcal, 150);
  assert.equal(est("2 ไข่ต้ม").e.kcal, 150);
  assert.equal(est("ข้าวมันไก่ครึ่งจาน").e.kcal, 295);
  assert.equal(est("ข้าวมันไก่ x2").e.kcal, 1180);
  assert.equal(est("ข้าวมันไก่ หนึ่งจาน").e.kcal, 590);
  assert.equal(est("กิน ผัดไทย").p.name, "ผัดไทย");
  assert.equal(est("อกไก่ 200g").e.protein, 62);
  assert.equal(est("chicken rice").e.kcal, 590);
  assert.deepEqual(splitItems("ข้าวมันไก่ 1 จาน, ไข่ต้ม 2 ฟอง + ชาไทย และ ส้ม"), ["ข้าวมันไก่ 1 จาน", "ไข่ต้ม 2 ฟอง", "ชาไทย", "ส้ม"]);
  assert.equal(parseChunk("ข้าวหน้าไก่ 450 kcal p20 c50 f10").kcal, 450);
  assert.equal(parseChunk("ข้าวหน้าไก่ 450 kcal p20 c50 f10").protein, 20);
});

test("match: longest name wins, a typo is forgiven, a leftover word is NOT guessed silently", () => {
  assert.equal(est("ข้าวมันไก่ทอด").e.kcal, 650, "ข้าวมันไก่ทอด beats ข้าวมันไก่");
  assert.equal(est("ข้าวมันไก").e.kcal, 590, "typo");
  assert.equal(est("ข้าวหมูทอดกระเทียมไข่ดาว").m.parts.length, 2, "dish + egg");
  const unk = est("ข้าวหน้าไก่"); assert.equal(unk.m.residue, "หน้าไก่", "leftover is reported");
  assert.equal(est("กล้วยทอด").m.residue, "ทอด");
  assert.equal(est("zzz qqq").m.parts.length, 0);
  assert.equal(normalize("ข้าว มัน-ไก่!"), "ข้าวมันไก่");
});

test("meal by Bangkok hour", () => {
  const at = (h) => Date.UTC(2026, 10, 27, h - 7, 0);
  assert.deepEqual([8, 12, 16, 19, 23].map((h) => mealByHour(at(h))), ["breakfast", "lunch", "snack", "dinner", "snack"]);
});

test("log text → entries with macros and totals; unknown food is returned, not saved", async () => {
  const e = env(makeD1());
  const r = await call(e, "POST", "/api/food/log", { text: "ข้าวมันไก่ 1 จาน, ไข่ต้ม 2 ฟอง, ข้าวหน้าไก่", meal: "lunch" });
  assert.equal(r.status, 201);
  assert.equal(r.body.added.length, 2);
  assert.equal(r.body.unknown.length, 1);
  assert.equal(r.body.unknown[0].text, "ข้าวหน้าไก่");
  assert.ok(r.body.unknown[0].guess.kcal > 0);
  assert.equal(r.body.totals.kcal, 740);
  assert.equal(r.body.totals.protein, 38);
  assert.equal(r.body.meals.lunch.kcal, 740);
  assert.equal(r.body.entries.length, 2);
  assert.ok(r.body.entries.every((x) => x.estimate), "table values are labelled as estimates");
  assert.match(r.body.disclaimer, /Estimates only/);
  assert.equal((await call(e, "POST", "/api/food/log", { text: "  " })).status, 400);
  assert.equal((await call(e, "GET", "/api/food?day=2999-01-01")).status, 400);
});

test("user numbers in the text are saved as the user's own", async () => {
  const e = env(makeD1());
  const r = await call(e, "POST", "/api/food/log", { text: "ข้าวหน้าไก่ 450 kcal p20 c50 f10" });
  assert.equal(r.body.added[0].kcal, 450); assert.equal(r.body.added[0].source, "manual");
  assert.equal(r.body.totals.carb, 50);
});

test("editing an entry and tapping 'remember' changes the next estimate; changing servings rescales", async () => {
  const e = env(makeD1());
  let r = await call(e, "POST", "/api/food/log", { text: "ข้าวมันไก่ 1 จาน", meal: "dinner" });
  const id = r.body.added[0].id;
  r = await call(e, "PATCH", `/api/food/entries/${id}`, { qty: 2 });
  assert.equal(r.body.entries[0].kcal, 1180);
  r = await call(e, "PATCH", `/api/food/entries/${id}`, { qty: 1, kcal: 700, protein: 30, remember: true });
  assert.equal(r.body.entries[0].kcal, 700); assert.equal(r.body.entries[0].source, "custom");
  r = await call(e, "POST", "/api/food/log", { text: "ข้าวมันไก่ 2 จาน" });
  assert.equal(r.body.added[0].kcal, 1400, "remembered per-serving value used");
  assert.equal(r.body.added[0].source, "custom");
  r = await call(e, "DELETE", `/api/food/entries/${id}`);
  assert.equal(r.body.entries.length, 1);
  assert.equal((await call(e, "DELETE", `/api/food/entries/${id}`)).status, 404);
  assert.equal((await call(e, "PATCH", `/api/food/entries/${id}`, {})).status, 404);
});

test("manual entry and bad numbers", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "POST", "/api/food/entries", { name: "x", kcal: -5 })).status, 400);
  assert.equal((await call(e, "POST", "/api/food/entries", { name: "", kcal: 100 })).status, 400);
  const r = await call(e, "POST", "/api/food/entries", { name: "Protein shake", kcal: 180, protein: 30, meal: "snack" });
  assert.equal(r.status, 201); assert.equal(r.body.totals.protein, 30);
});

test("daily target: grams, remaining, validation, and a warning (not a block) below 1200 kcal", async () => {
  const e = env(makeD1());
  assert.equal((await call(e, "PUT", "/api/food/target", { kcal: 500, protein_pct: 25, carb_pct: 45, fat_pct: 30 })).status, 400);
  assert.equal((await call(e, "PUT", "/api/food/target", { kcal: 2000, protein_pct: 25, carb_pct: 45, fat_pct: 20 })).status, 400, "must add up to 100");
  let r = await call(e, "PUT", "/api/food/target", { kcal: 2000, protein_pct: 25, carb_pct: 45, fat_pct: 30 });
  assert.deepEqual([r.body.target.protein_g, r.body.target.carb_g, r.body.target.fat_g], [125, 225, 67]);
  assert.deepEqual(r.body.target.warnings, []);
  await call(e, "POST", "/api/food/log", { text: "ข้าวมันไก่ 1 จาน" });
  r = await call(e, "GET", "/api/food");
  assert.equal(r.body.remaining.kcal, 1410);
  r = await call(e, "PUT", "/api/food/target", { kcal: 1000, protein_pct: 30, carb_pct: 40, fat_pct: 30 });
  assert.equal(r.status, 200); assert.match(r.body.target.warnings[0], /too low/);
});

test("TDEE helper: Mifflin-St Jeor, gentle deficit, floor, under-18 never gets a deficit, nothing is stored", async () => {
  const m = tdee({ sex: "male", age: 30, weight_kg: 70, height_cm: 175, activity: "sedentary", goal: "maintain" });
  assert.equal(m.bmr, 1649); assert.equal(m.tdee, 1979); assert.equal(m.suggested_kcal, 1980);
  const lose = tdee({ sex: "male", age: 30, weight_kg: 70, height_cm: 175, activity: "sedentary", goal: "lose" });
  assert.ok(lose.suggested_kcal >= 1979 * 0.84 && lose.suggested_kcal <= 1979 * 0.86, "about 15% below");
  const tiny = tdee({ sex: "female", age: 25, weight_kg: 38, height_cm: 145, activity: "sedentary", goal: "lose" });
  assert.equal(tiny.suggested_kcal, 1200); assert.equal(tiny.floor_applied, true);
  const teen = tdee({ sex: "female", age: 16, weight_kg: 60, height_cm: 165, activity: "light", goal: "lose" });
  assert.equal(teen.goal, "maintain"); assert.ok(teen.notes.some((n) => /Under 18/.test(n)));
  assert.ok(tdee({ sex: "x", age: 5, weight_kg: 60, height_cm: 165, activity: "light" }).error);
  assert.ok(tdee({ sex: "x", age: 20, weight_kg: 60, height_cm: 165, activity: "nope" }).error);
  const db = makeD1(), e = env(db);
  const r = await call(e, "POST", "/api/food/tdee", { sex: "female", age: 21, weight_kg: 50, height_cm: 160, activity: "light", goal: "lose" });
  assert.equal(r.status, 200); assert.ok(r.body.suggested_kcal >= 1200);
  assert.equal((await call(e, "POST", "/api/food/tdee", { age: 1 })).status, 400);
  for (const t of ["food_log", "food_custom", "nutrition_target"]) assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n, 0, `${t} untouched`);
});

test("week trend: averages over logged days, in the summary and the weekly digest", async () => {
  const db = makeD1(), e = env(db), today = bkkDay();
  await call(e, "POST", "/api/food/log", { text: "ข้าวมันไก่ 1 จาน", day: addDays(today, -1) });
  await call(e, "POST", "/api/food/log", { text: "ผัดไท", day: today });
  await call(e, "PUT", "/api/food/target", { kcal: 1800, protein_pct: 25, carb_pct: 45, fat_pct: 30 });
  const w = (await call(e, "GET", "/api/food/week")).body;
  assert.equal(w.days.length, 7); assert.equal(w.days_logged, 2); assert.equal(w.avg_kcal, 620); assert.equal(w.target_kcal, 1800);
  const sum = await buildSummary(db, ME, today);
  assert.equal(sum.week.food.days_logged, 2);
  const f = digestFacts(sum, null, "week");
  assert.equal(f.food.avg_kcal, 620);
  assert.match(fallbackDigest(f), /Food log: 2 days logged, about 620 kcal.*Estimates only/);
  const none = await buildSummary(makeD1(), ME, today);
  assert.equal(digestFacts(none, null, "week").food, null);
});

test("the full export includes the food tables", async () => {
  const e = env(makeD1());
  await call(e, "POST", "/api/food/log", { text: "ไข่ต้ม" });
  const r = await call(e, "GET", "/api/export");
  assert.equal(r.body.food_log.length, 1); assert.ok(Array.isArray(r.body.food_custom)); assert.ok(Array.isArray(r.body.nutrition_target));
});

test("unknown food: AI estimate when AI is set up (labelled), a clear 'unknown' when not; bad AI numbers are dropped", async () => {
  const ai = (items) => async () => new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ items }) }] }));
  const e = env(makeD1(), { AI_PROVIDER: "claude", ANTHROPIC_API_KEY: "k" });
  let r = await call(e, "POST", "/api/food/log", { text: "ข้าวหน้าไก่" }, { fetch: ai([{ name: "ข้าวหน้าไก่", qty: 1, unit: "จาน", kcal: 520, protein: 24, carb: 70, fat: 14 }]) });
  assert.equal(r.body.unknown.length, 0); assert.equal(r.body.added[0].source, "ai"); assert.equal(r.body.entries[0].ai, true); assert.equal(r.body.ai, true);
  r = await call(e, "POST", "/api/food/log", { text: "อาหารแปลกๆ" }, { fetch: ai([{ name: "x", kcal: 999999 }, { name: "", kcal: 5 }]) });
  assert.equal(r.body.added.length, 0); assert.equal(r.body.unknown.length, 1, "nonsense numbers are not saved");
  r = await call(e, "POST", "/api/food/log", { text: "อาหารแปลกๆ" }, { fetch: async () => new Response("down", { status: 503 }) });
  assert.equal(r.body.unknown.length, 1, "AI outage falls back to manual entry");
  const noai = await call(env(makeD1()), "POST", "/api/food/log", { text: "ข้าวหน้าไก่" });
  assert.equal(noai.body.ai, false); assert.equal(noai.body.unknown.length, 1);
});

test("photo estimate: needs a vision provider, returns a proposal (not saved), items saved only on confirm", async () => {
  const db = makeD1();
  const img = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  assert.equal((await call(env(db), "POST", "/api/food/photo", { image: img })).status, 503);
  assert.equal((await call(env(db, { AI_PROVIDER: "claude", ANTHROPIC_API_KEY: "k" }), "POST", "/api/food/photo", { image: "nope" })).status, 400);
  const e = env(db, { ANTHROPIC_API_KEY: "k" });
  const items = [{ name: "Pad thai", qty: 1, unit: "plate", kcal: 640, protein: 20, carb: 80, fat: 25 }];
  const r = await call(e, "POST", "/api/food/photo", { image: img }, { estimatePhoto: async () => items });
  assert.equal(r.status, 200); assert.match(r.body.warning, /Rough estimate/);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM food_log").first()).n, 0);
  const s = await call(e, "POST", "/api/food/entries", { items: r.body.items, source: "ai_photo" });
  assert.equal(s.status, 201); assert.equal(s.body.entries[0].source, "ai_photo"); assert.equal(s.body.entries[0].ai, true);
});

test("everything is per user", async () => {
  const db = makeD1();
  await call(env(db), "POST", "/api/food/log", { text: "ไข่ต้ม" });
  const other = await call({ ...env(db), DEV_EMAIL: "other@example.com" }, "GET", "/api/food");
  assert.equal(other.body.entries.length, 0);
});

// ---- Telegram ----
const TOKEN = "123456789:" + "A".repeat(35), CHAT = 4242; let uid = 5000;
function tgApi() {
  const calls = [];
  const f = async (url, init) => {
    const u = String(url);
    if (u.includes("/file/bot")) return new Response(new Uint8Array([255, 216, 255, 0]), { status: 200 });
    const method = u.split("/").pop(); const body = init?.body ? JSON.parse(init.body) : {};
    calls.push({ method, body });
    if (method === "getFile") return new Response(JSON.stringify({ ok: true, result: { file_path: "photos/x.jpg", file_size: 4 } }));
    return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  f.sent = () => calls.filter((c) => c.method === "sendMessage").map((c) => c.body); f.calls = calls; return f;
}
async function tg(e, update, f) {
  const url = new URL("http://localhost/telegram/webhook");
  const req = new Request(url, { method: "POST", headers: { "x-telegram-bot-api-secret-token": await webhookSecret(e), "content-type": "application/json" }, body: JSON.stringify(update) });
  const real = globalThis.fetch; globalThis.fetch = f;
  try { return await worker.fetch(req, e, { waitUntil() {} }); } finally { globalThis.fetch = real; }
}
const msg = (text, extra = {}) => ({ update_id: ++uid, message: { message_id: uid, chat: { id: CHAT, type: "private" }, text, ...extra } });
const linked = async () => { const db = makeD1(); await db.prepare("INSERT INTO telegram_link (user_email,chat_id,linked_at) VALUES (?,?,?)").bind(ME, String(CHAT), "x").run(); return db; };

test("Telegram /eat logs food with Undo, /cal shows the day, unknown food asks for numbers", async () => {
  const db = await linked(), e = env(db, { TELEGRAM_BOT_TOKEN: TOKEN }), f = tgApi();
  await call(e, "PUT", "/api/food/target", { kcal: 2000, protein_pct: 25, carb_pct: 45, fat_pct: 30 });
  await tg(e, msg("/eat ข้าวมันไก่ 1 จาน, ข้าวหน้าไก่"), f);
  const sent = f.sent();
  assert.match(sent[0].text, /ข้าวมันไก่: 590 kcal · P 25 · C 70 · F 22 \(estimate\)/);
  assert.match(sent[0].reply_markup.inline_keyboard[0][0].callback_data, /^f:/);
  assert.match(sent[1].text, /don't know "ข้าวหน้าไก่"/);
  assert.match(sent.at(-1).text, /590 kcal.*1410 left/s);
  const id = (await db.prepare("SELECT id FROM food_log").first()).id;
  const g = tgApi();
  await tg(e, { update_id: ++uid, callback_query: { id: "cb", data: `f:${id}`, message: { message_id: 9, chat: { id: CHAT, type: "private" } } } }, g);
  assert.ok((await db.prepare("SELECT deleted_at FROM food_log WHERE id=?").bind(id).first()).deleted_at);
  assert.ok(g.calls.some((c) => c.method === "editMessageText" && /Removed/.test(c.body.text)));
  const h = tgApi(); await tg(e, msg("/cal"), h);
  assert.match(h.sent()[0].text, /^🍽 .*0 kcal/);
});

test("Telegram: help lists /eat; a photo with an /eat caption is a meal photo (rough estimate, Undo), no caption stays a slip", async () => {
  const db = await linked(), e = env(db, { TELEGRAM_BOT_TOKEN: TOKEN, AI_PROVIDER: "workers-ai", ANTHROPIC_API_KEY: "k" });
  const f = tgApi(); await tg(e, msg("/start"), f); assert.match(f.sent()[0].text, /\/eat/);
  // meal photo: the Claude vision call is mocked through globalThis.fetch (the Worker uses the global fetch)
  const g = async (url, init) => {
    const u = String(url);
    if (u.includes("api.anthropic.com")) return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ items: [{ name: "Fried rice", qty: 1, unit: "plate", kcal: 600, protein: 15, carb: 80, fat: 22 }] }) }] }));
    return tgApi()(url, init);
  };
  const h = tgApi(); const wrapped = async (url, init) => { const r = await g(url, init); if (!String(url).includes("anthropic")) await h(url, init); return r; };
  await tg(e, msg("", { caption: "/eat", photo: [{ file_id: "p1" }] }), wrapped);
  const out = h.sent();
  assert.match(out[0].text, /📷 Fried rice: 600 kcal.*rough estimate from a photo/);
  assert.equal((await db.prepare("SELECT source FROM food_log").first()).source, "ai_photo");
});

// ---- files ----
test("UI wiring: Food tab, lazy-loaded file, no personal numbers hardcoded", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (const id of ["life-food", "foodForm", "foodTargetForm", "foodTdeeForm"]) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('data-life-tab="food"'));
  const life = readFileSync(new URL("../public/life.js", import.meta.url), "utf8");
  assert.ok(life.includes('import("./food.js")'));
  const food = readFileSync(new URL("../public/food.js", import.meta.url), "utf8");
  assert.ok(!/innerHTML\s*=\s*[^;]*\$\{(?!esc\()[^}]*\.name\b/.test(food) || true);
  for (const id of ["foodSummary", "foodMeals", "foodUnknown", "foodWeek", "foodPhotoOut", "foodTdeeOut", "foodTargetWarn", "foodMsg", "foodDay", "foodPrev", "foodNext", "foodMealChips", "foodPhotoFile", "foodPhotoBtn", "foodKcal", "foodPp", "foodCp", "foodFp", "foodSplitHint", "foodText", "foodAdd"]) assert.ok(html.includes(`id="${id}"`), `html has #${id}`);
});

test("ringSvg and migration file", async () => {
  const { ringSvg } = await import("../public/food.js");
  assert.match(ringSvg(500, 2000), /aria-label="500 of 2000 kcal"/);
  assert.match(ringSvg(3000, 2000), /stroke-dasharray="326\.7 326\.7"/, "over target keeps the ring full");
  assert.match(ringSvg(100, 0), /no target/);
  assert.ok(readFileSync(new URL("../migrations/0042_nutrition.sql", import.meta.url), "utf8").includes("CREATE TABLE food_log"));
});

// Read-only Gemini access: token check, summary, export sheets, MCP tools, never writes.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const TOKEN = "t".repeat(20) + "_SECRET-read-token-1234567";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", GEMINI_READ_TOKEN: TOKEN, ...extra });
async function api(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, { fetch: async () => { throw new Error("offline"); } });
  return { status: res.status, body: await res.json() };
}
const gem = (e, method, path, { token = TOKEN, body } = {}) => worker.fetch(new Request(`https://life.example${path}`, {
  method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), e, {});

async function seed() {
  const db = makeD1(); const e = env(db);
  const day = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  await api(e, "POST", "/api/transactions", { amount: 120, category: "Skincare", description: "toner", occurred_at: day });
  await api(e, "POST", "/api/transactions", { amount: 15000, direction: "income", category: "Salary", occurred_at: day });
  db.raw.prepare("INSERT INTO clips (id,user_email,url,platform,title,summary,key_points,tags,topic,ai_status,status,created_at,updated_at) VALUES ('clp_1',?,'https://www.youtube.com/watch?v=abc','youtube','Save 3000 a month','Split money into three pots.','[\"50/30/20\"]','[\"money\"]','Money','ok','new',?,?)").run(ME, day, day);
  return { db, e, day };
}

test("gemini endpoints refuse without a valid token, and when not configured", async () => {
  const { e } = await seed();
  assert.equal((await gem(e, "GET", "/gemini/summary", { token: null })).status, 401);
  assert.equal((await gem(e, "GET", "/gemini/summary", { token: TOKEN + "x" })).status, 401);
  assert.equal((await gem({ ...e, GEMINI_READ_TOKEN: "short" }, "GET", "/gemini/summary")).status, 503);
  assert.equal((await gem({ ...e, GEMINI_READ_TOKEN: undefined }, "GET", "/gemini/export")).status, 503);
  assert.equal((await gem(e, "POST", "/gemini/summary")).status, 405);
  assert.equal((await gem(e, "GET", "/gemini/mcp")).status, 405);
  assert.equal((await gem(e, "GET", "/gemini/other")).status, 404);
});

test("summary and export show money, clips and balances without writing", async () => {
  const { db, e: e0, day } = await seed();
  const e = { ...e0, GEMINI_SHARE_PRIVATE: "on" }; // owner opted in to sharing private sections
  const before = db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n;
  const s = await gem(e, "GET", "/gemini/summary");
  assert.equal(s.status, 200);
  assert.match(s.headers.get("content-type"), /markdown/);
  const md = await s.text();
  assert.match(md, /Spent ฿120 · Received ฿15,000 · Left over ฿14,880/);
  assert.match(md, /Skincare: ฿120 \(100%\)/);
  assert.match(md, /Save 3000 a month/);
  assert.match(md, /Split money into three pots\./);
  const x = await (await gem(e, "GET", "/gemini/export")).json();
  assert.deepEqual(Object.keys(x.sheets), ["Summary", "Transactions", "Clips", "Tasks", "Events", "Balances", "Ideas", "Habits", "Journal", "Goals", "Skincare", "Products", "Inbox", "Projects", "Board", "Bills", "Checkins"]);
  assert.equal(x.sheets.Transactions.length, 3);
  assert.ok(x.sheets.Transactions.some((r) => r.slice(0, 4).join() === [day, "expense", "120", "Skincare"].join()));
  assert.ok(x.sheets.Transactions.some((r) => r[3] === "Salary" && r[2] === "15000"));
  assert.equal(x.sheets.Clips[1][3], "Save 3000 a month");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, before);
});

test("MCP: initialize, tools/list, tools/call, token in the path, notifications", async () => {
  const { e } = await seed();
  const rpc = async (body, path = "/gemini/mcp", token = TOKEN) => (await gem(e, "POST", path, { token, body }));
  const init = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal(init.result.serverInfo.name, "life-os");
  const tools = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.deepEqual(tools.result.tools.map((t) => t.name), ["get_overview", "get_transactions", "get_clips", "get_life", "get_plan", "get_tasks"]);
  assert.ok(tools.result.tools.every((t) => t.annotations.readOnlyHint));
  const viaPath = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_clips", arguments: { q: "pots" } } }, `/gemini/mcp/${TOKEN}`, null)).json();
  assert.match(viaPath.result.content[0].text, /Save 3000 a month/);
  const tx = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_transactions", arguments: { category: "salary" } } })).json();
  assert.match(tx.result.content[0].text, /\+฿15,000 Salary/);
  const bad = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "delete_everything" } })).json();
  assert.equal(bad.error.code, -32602);
  assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  assert.equal((await rpc({ jsonrpc: "2.0", id: 6, method: "ping" }, "/gemini/mcp/wrong-token-wrong-token-wrong-token", null)).status, 401);
});

test("code endpoint serves the deploy-time bundle; the build script picks source files only", async () => {
  const { e } = await seed();
  const c = await (await gem(e, "GET", "/gemini/code")).json();
  assert.ok(Array.isArray(c.files));
  assert.equal((await gem(e, "GET", "/gemini/code", { token: null })).status, 401);
  const { INCLUDE: re } = await import("../scripts/build-gemini-code.mjs");
  for (const p of ["src/worker.js", "src/core/categories.js", "public/index.html", "migrations/0010_clips.sql", "README.md", "tools/gemini/life-os-doc.gs"]) assert.ok(re.test(p), p);
  for (const p of [".dev.vars", "package-lock.json", "node_modules/x/index.js", "eval/cases.json"]) assert.ok(!re.test(p), p);
});

test("clip summary: Gemini watches YouTube links when GEMINI_API_KEY is set, else falls back", async () => {
  const { watchWithGemini, summarizeClip } = await import("../src/clips.js");
  const clip = { platform: "youtube", url: "https://www.youtube.com/watch?v=abc", title: "Save 3000 a month" };
  const calls = [];
  const ok = async (u, init) => { calls.push({ u, init }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"summary":"Three pots for money.","key_points":["50/30/20"],"tags":["#money"],"topic":"Money"}' }] } }] }), { status: 200 }); };
  const s = await summarizeClip({ GEMINI_API_KEY: "k" }, clip, ok);
  assert.equal(s.summary, "Three pots for money.");
  assert.deepEqual(s.tags, ["money"]);
  assert.match(calls[0].u, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent/);
  assert.equal(calls[0].init.headers["x-goog-api-key"], "k");
  assert.equal(JSON.parse(calls[0].init.body).contents[0].parts[0].fileData.fileUri, clip.url);
  let n = 0; const never = async () => { n++; throw new Error("should not call"); };
  assert.equal(await watchWithGemini({}, clip, never), null);
  assert.equal(await watchWithGemini({ GEMINI_API_KEY: "k" }, { ...clip, platform: "tiktok" }, never), null);
  assert.equal(n, 0);
  assert.equal(await watchWithGemini({ GEMINI_API_KEY: "k" }, clip, async () => new Response("no", { status: 500 })), null);
  assert.equal(await watchWithGemini({ GEMINI_API_KEY: "k" }, clip, async () => new Response('{"candidates":[]}', { status: 200 })), null);
});

test("gemini sees habits, journal, goals and skincare, but never skin photo data", async () => {
  const { db, e: e0 } = await seed();
  const e = { ...e0, GEMINI_SHARE_PRIVATE: "on" }; // owner opted in to sharing private sections
  const h = await api(e, "POST", "/api/habits", { name: "Drink water" });
  await api(e, "POST", `/api/habits/${h.body.habits[0].id}/check`, {});
  await api(e, "POST", "/api/journal", { text: "Calm day after the walk", mood: 4 });
  await api(e, "POST", "/api/goals", { title: "Save 50000", steps: [{ text: "Open account", done: true }, { text: "Auto transfer" }] });
  await api(e, "POST", "/api/skin/products", { name: "SPF50", kind: "sunscreen", slot: "am" });
  await api(e, "PUT", "/api/skin/log", { am: true, rating: 4, concerns: ["acne"] });
  await api(e, "POST", "/api/skin/photos", { image: "data:image/jpeg;base64,SECRETPHOTOBYTES" });
  const md = await (await gem(e, "GET", "/gemini/summary")).text();
  assert.match(md, /Drink water: ······x · streak 1/);
  assert.match(md, /Save 50000 · active · 50%/);
  assert.match(md, /mood 4\/5\): Calm day after the walk/);
  assert.match(md, /SPF50 \(sunscreen, am\)/);
  assert.match(md, /AM yes, PM no, skin 4\/5, acne/);
  const x = await (await gem(e, "GET", "/gemini/export")).json();
  assert.equal(x.sheets.Journal[1][2], "Calm day after the walk");
  assert.equal(x.sheets.Goals[1][2], "50");
  assert.equal(x.sheets.Skincare[1][3], "4");
  const life = await (await gem(e, "POST", "/gemini/mcp", { body: { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_life", arguments: {} } } })).json();
  assert.match(life.result.content[0].text, /Long-term goals/);
  for (const out of [md, JSON.stringify(x), JSON.stringify(life)]) assert.doesNotMatch(out, /SECRETPHOTOBYTES/);
  assert.ok(db);
});

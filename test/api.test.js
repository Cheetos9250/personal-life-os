import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { authenticate, verifyAccessJwt, _resetJwksCache } from "../src/auth.js";
import { normalize } from "../src/core/normalize.js";

const ME = "me@example.com";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", ...extra });
let n = 0;
async function call(e, method, path, body, { host = "localhost", headers = {}, deps } = {}) {
  const url = new URL(`http://${host}${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, deps);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const capture = (e, text, key = `key-${++n}-xxxxxxxx`, deps) => call(e, "POST", "/api/captures", { text, idempotency_key: key, client_time: new Date().toISOString() }, { deps });

test("AC-05 end-to-end: multi-intent text → expense in DB (satang), event in inbox with default end", async () => {
  const db = makeD1(); const e = env(db);
  const r = await capture(e, "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
  assert.equal(r.status, 200);
  assert.equal(r.body.overall, "partial_success");
  const [tx, ev] = r.body.items;
  assert.equal(tx.status, "saved");
  const row = db.raw.prepare("SELECT * FROM transactions WHERE id=?").get(tx.record_id);
  assert.equal(row.amount_satang, 6500);
  assert.equal(row.category, "Food"); // mapped onto the default categories
  assert.equal(row.user_email, ME);
  assert.equal(ev.status, "needs_confirmation");
  assert.match(ev.proposed.start, /T13:00:00\+07:00$/);
  assert.match(ev.proposed.end, /T14:00:00\+07:00$/);
  const inbox = await call(e, "GET", "/api/inbox");
  assert.equal(inbox.body.items.length, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM captures").get().n, 1, "raw capture stored");
  assert.ok(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='capture_processed'").get().n >= 1, "audit log written");
});

test("confirm pending event → event appears in Today; second confirm refused", async () => {
  const db = makeD1(); const e = env(db);
  const r = await capture(e, "วันนี้มีประชุมตอน 13:00");
  const pid = r.body.items[0].pending_id;
  const c = await call(e, "POST", `/api/inbox/${pid}`, { action: "confirm" });
  assert.equal(c.status, 200);
  const today = await call(e, "GET", "/api/today");
  assert.equal(today.body.events.length, 1);
  assert.equal(today.body.events[0].title, "ประชุม");
  assert.equal((await call(e, "POST", `/api/inbox/${pid}`, { action: "confirm" })).status, 409);
});

test("AC-07: same idempotency key twice → one transaction", async () => {
  const db = makeD1(); const e = env(db);
  const a = await capture(e, "กาแฟ 55", "same-key-123456");
  const b = await capture(e, "กาแฟ 55", "same-key-123456");
  assert.deepEqual(a.body, b.body);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 1);
});

test("possible duplicate within 10 minutes → needs confirmation, not auto-saved", async () => {
  const db = makeD1(); const e = env(db);
  await capture(e, "กาแฟ 55");
  const r = await capture(e, "กาแฟ 55");
  assert.equal(r.body.items[0].status, "needs_confirmation");
  assert.ok(r.body.items[0].reasons.includes("possible_duplicate"));
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 1);
});

test("AC-09: undo inside window deletes; outside window refused", async () => {
  const db = makeD1(); const e = env(db);
  const r = await capture(e, "ข้าวมันไก่ 50");
  const id = r.body.items[0].record_id;
  assert.equal((await call(e, "POST", "/api/undo", { record_id: id })).status, 200);
  assert.equal((await call(e, "GET", "/api/today")).body.spend_today_thb, 0);
  assert.ok(db.raw.prepare("SELECT deleted_at FROM transactions WHERE id=?").get(id).deleted_at, "soft-deleted, kept for audit");
  const r2 = await capture(e, "ชาไข่มุก 45");
  const id2 = r2.body.items[0].record_id;
  db.raw.prepare("UPDATE transactions SET created_at=? WHERE id=?").run(new Date(Date.now() - 60000).toISOString(), id2);
  const u = await call(e, "POST", "/api/undo", { record_id: id2 });
  assert.equal(u.status, 409);
  assert.equal(u.body.error, "undo_window_passed");
});

test("AC-06: DB write failure is never reported as saved; raw text survives", async () => {
  const db = makeD1({ failOn: /INSERT INTO transactions/ }); const e = env(db);
  const r = await capture(e, "ข้าวผัด 60");
  assert.equal(r.body.items[0].status, "failed");
  assert.equal(r.body.overall, "failed");
  assert.equal(db.raw.prepare("SELECT text FROM captures").get().text, "ข้าวผัด 60");
});

test("expense over limit and emergency stop → confirmation instead of auto-save", async () => {
  const db = makeD1(); const e = env(db);
  assert.equal((await capture(e, "ค่าหอ 3500")).body.items[0].status, "needs_confirmation");
  await call(e, "PUT", "/api/settings", { emergencyStop: true });
  assert.equal((await capture(e, "น้ำ 10")).body.items[0].status, "needs_confirmation");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 0);
});

test("fixed-event conflict → flagged, nothing moved", async () => {
  const db = makeD1(); const e = env(db);
  const a = await capture(e, "วันนี้มีเรียนตอน 13:00");
  await call(e, "POST", `/api/inbox/${a.body.items[0].pending_id}`, { action: "confirm" });
  const b = await capture(e, "วันนี้มีประชุมตอน 13:30");
  assert.ok(b.body.items[0].reasons.includes("conflict"));
  assert.equal(b.body.items[0].conflicts.length, 1);
  const ev = db.raw.prepare("SELECT start FROM events").all();
  assert.equal(ev.length, 1);
  assert.match(ev[0].start, /T13:00/);
});

test("tasks: create, start, complete; priority order puts overdue first with reasons", async () => {
  const db = makeD1(); const e = env(db);
  const late = (await call(e, "POST", "/api/tasks", { title: "ส่งรายงาน", due: "2020-01-01T23:59:00+07:00" })).body;
  const t = (await call(e, "POST", "/api/tasks", { title: "อ่านบท 3", priority: "high" })).body;
  const today = await call(e, "GET", "/api/today");
  assert.equal(today.body.next_action.id, late.id);
  assert.match(today.body.next_action.reason, /Overdue/);
  assert.equal((await call(e, "POST", `/api/tasks/${t.id}/action`, { action: "start" })).body.status, "in_progress");
  assert.equal((await call(e, "POST", `/api/tasks/${t.id}/action`, { action: "complete" })).body.status, "done");
  const t2 = await call(e, "GET", "/api/today");
  assert.equal(t2.body.done_today.length, 1);
  assert.ok(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='task_complete' AND actor='user'").get().n === 1);
});

test("delete requires explicit confirmation", async () => {
  const db = makeD1(); const e = env(db);
  const t = (await call(e, "POST", "/api/tasks", { title: "x" })).body;
  assert.equal((await call(e, "DELETE", `/api/records/${t.id}`, {})).status, 428);
  assert.equal((await call(e, "DELETE", `/api/records/${t.id}`, { confirm: true })).status, 200);
});

test("data isolation: another account sees nothing and cannot confirm my items", async () => {
  const db = makeD1(); const mine = env(db); const theirs = env(db, { DEV_EMAIL: "other@example.com" });
  const r = await capture(mine, "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
  const pid = r.body.items[1].pending_id;
  assert.equal((await call(theirs, "GET", "/api/today")).body.spend_today_thb, 0);
  assert.equal((await call(theirs, "GET", "/api/inbox")).body.items.length, 0);
  assert.equal((await call(theirs, "POST", `/api/inbox/${pid}`, { action: "confirm" })).status, 404);
  assert.equal((await call(theirs, "POST", "/api/undo", { record_id: r.body.items[0].record_id })).status, 404);
  const ex = await call(theirs, "GET", "/api/export");
  assert.equal(ex.body.transactions.length, 0);
});

test("auth: fail closed", async () => {
  const db = makeD1();
  assert.equal((await call(env(db), "GET", "/api/today", null, { host: "plos.example.com" })).status, 403, "dev mode refused off localhost");
  assert.equal((await call({ DB: db }, "GET", "/api/today")).status, 503, "no Access config → refused");
  const prod = { DB: db, ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com", ACCESS_AUD: "aud1", ALLOWED_EMAIL: ME };
  assert.equal((await call(prod, "GET", "/api/today")).status, 401, "no token → refused");
  assert.equal((await call(env(db), "POST", "/api/tasks", { title: "x" }, { headers: { "x-requested-with": "" } })).status, 403, "csrf header required");
});

test("Access JWT verification: valid, wrong email, wrong audience, expired, tampered", async () => {
  _resetJwksCache();
  const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1" };
  const fetchMock = async () => new Response(JSON.stringify({ keys: [jwk] }));
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const sign = async (payload, header = { alg: "RS256", kid: "k1" }) => {
    const h = b64(header), p = b64(payload);
    const s = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(`${h}.${p}`))).toString("base64url");
    return `${h}.${p}.${s}`;
  };
  const e = { ACCESS_TEAM_DOMAIN: "t.cloudflareaccess.com", ACCESS_AUD: "aud1", ALLOWED_EMAIL: ME };
  const exp = Math.floor(Date.now() / 1000) + 600;
  assert.equal((await verifyAccessJwt(await sign({ aud: ["aud1"], email: ME, exp }), e, fetchMock)).ok, true);
  assert.equal((await verifyAccessJwt(await sign({ aud: ["aud1"], email: "x@y.z", exp }), e, fetchMock)).why, "email");
  assert.equal((await verifyAccessJwt(await sign({ aud: ["other"], email: ME, exp }), e, fetchMock)).why, "audience");
  assert.equal((await verifyAccessJwt(await sign({ aud: ["aud1"], email: ME, exp: 1 }), e, fetchMock)).why, "expired");
  const at = 1_800_000_000;
  const claims = (overrides = {}) => ({ aud: ["aud1"], email: ME, exp: at + 30, ...overrides });
  assert.equal((await verifyAccessJwt(await sign(claims({ exp: at })), e, fetchMock, at)).why, "expired", "exp is exclusive");
  assert.equal((await verifyAccessJwt(await sign(claims({ exp: at + 1 })), e, fetchMock, at)).ok, true);
  for (const malformed of ["1800000030", null, 1800000030.5, -1]) {
    assert.equal((await verifyAccessJwt(await sign(claims({ exp: malformed })), e, fetchMock, at)).why, "expired");
  }
  assert.equal((await verifyAccessJwt(await sign(claims({ nbf: at + 1 })), e, fetchMock, at)).why, "not_yet_valid");
  assert.equal((await verifyAccessJwt(await sign(claims({ nbf: at })), e, fetchMock, at)).ok, true);
  assert.equal((await verifyAccessJwt(await sign(claims({ nbf: "1800000000" })), e, fetchMock, at)).why, "not_yet_valid");
  for (const malformed of [null, [], "not-a-claims-object", 17]) {
    assert.equal((await verifyAccessJwt(await sign(malformed), e, fetchMock, at)).why, "malformed");
  }
  for (const malformed of [null, [], "not-a-header", 17]) {
    assert.equal((await verifyAccessJwt(await sign(claims(), malformed), e, fetchMock, at)).why, "malformed");
  }
  assert.equal((await verifyAccessJwt(await sign(claims({ email: 123 })), e, fetchMock, at)).why, "email");
  // A malformed but correctly signed assertion is a client rejection (403),
  // never a server outage (503) or authenticated session.
  const malformedAssertion = await sign(null);
  const denied = await authenticate(new Request("https://app.example/api/today", {
    headers: { "Cf-Access-Jwt-Assertion": malformedAssertion }
  }),e,fetchMock);
  assert.equal(denied.status,403);
  assert.equal(denied.why,"malformed");
  const good = await sign({ aud: ["aud1"], email: ME, exp });
  const [h, , s] = good.split(".");
  const forged = `${h}.${b64({ aud: ["aud1"], email: ME, exp: exp + 99999 })}.${s}`;
  assert.equal((await verifyAccessJwt(forged, e, fetchMock)).why, "signature");
});

test("Claude path: model output is normalized; dates computed in code; model failure keeps raw", async () => {
  const db = makeD1(); const e = env(db, { EXTRACT_MODE: "claude", ANTHROPIC_API_KEY: "test" });
  const modelJson = { items: [
    { type: "transaction", confidence: 0.95, evidence_span: "ค่าวิน 40", data: { direction: "expense", amount: 40, category: "Transport", description: "ค่าวิน", date_phrase: null } },
    { type: "task", confidence: 0.92, evidence_span: "ส่งการบ้านเลขก่อนวันศุกร์", data: { title: "ส่งการบ้านเลข", due_phrase: "ก่อนวันศุกร์", priority: null } },
  ] };
  let sent;
  const fetchOk = async (u, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(modelJson) }] })); };
  // Deterministic Wednesday in Bangkok: avoid an ambiguous Friday deadline in CI.
  const r = await call(e, "POST", "/api/captures", {
    text: "ค่าวิน 40 ส่งการบ้านเลขก่อนวันศุกร์",
    idempotency_key: "claude-date-fixture-001",
    client_time: "2026-11-11T11:13:00+07:00",
  }, { deps: { fetch: fetchOk } });
  assert.equal(sent.model, "claude-haiku-5-5");
  assert.equal(r.body.overall, "success");
  const task = db.raw.prepare("SELECT * FROM tasks").get();
  assert.match(task.due, /T23:59:00\+07:00$/);
  const fetchFail = async () => new Response("overloaded", { status: 529 });
  const f = await capture(e, "อะไรก็ได้ 99", undefined, { fetch: fetchFail });
  assert.equal(f.body.fallback, "ai_error", "AI failure → fallback mode");
  assert.ok(f.body.items.every((i) => i.status !== "saved"), "fallback never auto-saves");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM captures WHERE text='อะไรก็ได้ 99'").get().n, 1);
});

test("normalize: ambiguous weekday asks with options; routine log kept as idea", () => {
  const n = normalize({ items: [
    { type: "event", confidence: 0.9, data: { title: "สอบ", date_phrase: "ศุกร์หน้า", time_phrase: "9.00" } },
    { type: "routine_log", confidence: 0.9, evidence_span: "ตีแบดสองชั่วโมง", data: { text: "ตีแบดสองชั่วโมง" } },
  ] }, { client_time: "2026-11-11T11:13:00+07:00" });
  assert.deepEqual(n.items[0].missing_fields, ["start"]);
  assert.deepEqual(n.items[0].options.start, ["2026-11-13", "2026-11-20"]);
  assert.equal(n.items[1].type, "idea");
  assert.deepEqual(n.items[1].data.tags, ["routine_log"]);
});

test("Workers AI path (free tier): binding used, JSON parsed, response_format fallback works", async () => {
  const db = makeD1();
  const modelJson = { items: [{ type: "transaction", confidence: 0.95, evidence_span: "ข้าวมันไก่ 50", data: { direction: "expense", amount: 50, category: "Food", description: "ข้าวมันไก่" } }] };
  const calls = [];
  const AI = { run: async (model, input) => {
    calls.push({ model, hasFormat: !!input.response_format });
    if (input.response_format) throw new Error("response_format not supported");
    return { response: JSON.stringify(modelJson) };
  } };
  const e = env(db, { EXTRACT_MODE: "ai", AI });
  const r = await capture(e, "ข้าวมันไก่ 50");
  assert.equal(r.body.items[0].status, "saved");
  assert.equal(calls[0].model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.deepEqual(calls.map((c) => c.hasFormat), [true, false]);
  assert.match(db.raw.prepare("SELECT model FROM captures").get().model, /^workers-ai:/);
  const AIobj = { run: async () => ({ response: modelJson }) }; // some models return an object
  const r2 = await capture(env(db, { EXTRACT_MODE: "ai", AI: AIobj }), "ข้าวมันไก่ 50 อีกจาน");
  assert.ok(["saved", "needs_confirmation"].includes(r2.body.items[0].status));
  const AIdown = { run: async () => { throw new Error("capacity"); } };
  const r3 = await capture(env(db, { EXTRACT_MODE: "ai", AI: AIdown }), "กาแฟ 40");
  assert.equal(r3.body.fallback, "ai_error");
  assert.equal(r3.body.items[0].status, "needs_confirmation");
});

test("parser recovers items from malformed model JSON; numeric strings become numbers", async () => {
  const { parseJsonLoose } = await import("../src/extract.js");
  const broken = `{"items':[{":{"type":"transaction","confidence":0.8,"evidence_span":"กินข้าว 65","data":{"direction":"expense","amount":"65","category":"Food"}}}`;
  const p = parseJsonLoose(broken);
  assert.equal(p.items.length, 1);
  const n = normalize(p, { client_time: "2026-11-11T11:13:00+07:00" });
  assert.equal(n.items[0].data.amount, 65);
  const two = parseJsonLoose(`garbage {"type":"task","data":{"title":"a {b}"}} more {"type":"idea","data":{"text":"x \\"q\\""}}`);
  assert.deepEqual(two.items.map((i) => i.type), ["task", "idea"]);
  assert.equal(normalize({ items: [{ type: "transaction", confidence: 1, data: { amount: "สามสิบ" } }] }, { client_time: "2026-11-11T11:13:00+07:00" }).items[0].data.amount, undefined);
});

test("passphrase login: wrong → 401, rate limit, success cookie works, tampered/expired rejected", async () => {
  const { makeSession } = await import("../src/session.js");
  const db = makeD1();
  const e = { DB: db, APP_PASSPHRASE: "correct horse battery staple" };
  const login = (p, ip = "1.1.1.1") => handleApi(new Request("https://app.example/api/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "plos", "cf-connecting-ip": ip }, body: JSON.stringify({ passphrase: p }) }), e, new URL("https://app.example/api/login"));
  const today = (cookie) => handleApi(new Request("https://app.example/api/today", { headers: cookie ? { cookie } : {} }), e, new URL("https://app.example/api/today"));
  assert.equal((await today()).status, 401);
  assert.equal((await login("wrong")).status, 401);
  const ok = await login("correct horse battery staple");
  assert.equal(ok.status, 200);
  const sc = ok.headers.get("set-cookie");
  assert.match(sc, /HttpOnly; Secure; SameSite=Strict/);
  const cookie = sc.split(";")[0];
  assert.equal((await today(cookie)).status, 200);
  const [name, val] = cookie.split("=");
  const tampered = `${name}=${val.slice(0, -3)}abc`;
  assert.equal((await today(tampered)).status, 401);
  const old = await makeSession(e, Math.floor(Date.now() / 1000) - 40 * 86400);
  assert.equal((await today(`plos_session=${old.value}`)).status, 401, "expired");
  const otherKey = await makeSession({ APP_PASSPHRASE: "a different passphrase!!" });
  assert.equal((await today(`plos_session=${otherKey.value}`)).status, 401, "changing passphrase logs everyone out");
  for (let i = 0; i < 5; i++) await login("nope", "9.9.9.9");
  assert.equal((await login("correct horse battery staple", "9.9.9.9")).status, 429, "IP locked after 5 failures");
  assert.equal((await login("correct horse battery staple", "2.2.2.2")).status, 200, "other IP still fine");
  assert.equal((await handleApi(new Request("https://app.example/api/today"), { DB: db, APP_PASSPHRASE: "short" }, new URL("https://app.example/api/today"))).status, 503, "too-short passphrase = not configured");
});

test("fallback mode: AI down → rules extract, nothing auto-saved, everything waits for confirmation", async () => {
  const db = makeD1();
  const AIdown = { run: async () => { throw new Error("daily free allocation exceeded"); } };
  const e = env(db, { EXTRACT_MODE: "ai", AI: AIdown });
  const r = await capture(e, "กินข้าว 65 วันนี้มีประชุมตอน 13:00");
  assert.equal(r.body.fallback, "ai_error");
  assert.equal(r.body.items.length, 2);
  assert.ok(r.body.items.every((i) => i.status === "needs_confirmation" && i.reasons.includes("ai_fallback")));
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 0, "nothing saved without confirmation");
  const pid = r.body.items.find((i) => i.type === "transaction").pending_id;
  assert.equal((await call(e, "POST", `/api/inbox/${pid}`, { action: "confirm" })).status, 200);
  assert.equal(db.raw.prepare("SELECT amount_satang FROM transactions").get().amount_satang, 6500);
});

test("AI re-read: fallback capture is re-read when AI is back; superseded proposals discarded; original send time used", async () => {
  const { reprocessAll } = await import("../src/reprocess.js");
  const db = makeD1();
  const down = env(db, { EXTRACT_MODE: "ai", AI: { run: async () => { throw new Error("quota"); } } });
  const sentAt = "2026-11-11T20:00:00+07:00";
  const r = await call(down, "POST", "/api/captures", { text: "กาแฟ 55 ส่งรายงานพรุ่งนี้", idempotency_key: "reread-key-0001", client_time: sentAt });
  assert.equal(r.body.fallback, "ai_error");
  assert.equal(db.raw.prepare("SELECT ai_status FROM captures").get().ai_status, "fallback");
  assert.equal((await call(down, "GET", "/api/captures/unread")).body.unread, 1);

  const modelJson = { items: [
    { type: "transaction", confidence: 0.95, evidence_span: "กาแฟ 55", data: { direction: "expense", amount: 55, category: "Food", description: "กาแฟ" } },
    { type: "task", confidence: 0.92, evidence_span: "ส่งรายงานพรุ่งนี้", data: { title: "ส่งรายงาน", due_phrase: "พรุ่งนี้" } } ] };
  const up = { ...down, AI: { run: async () => ({ response: JSON.stringify(modelJson) }) } };
  const out = await reprocessAll(up);
  assert.equal(out[ME].reread, 1);
  assert.equal(out[ME].saved, 2);
  assert.equal(db.raw.prepare("SELECT amount_satang FROM transactions").get().amount_satang, 5500);
  assert.match(db.raw.prepare("SELECT due FROM tasks").get().due, /^2026-11-12T23:59/, "พรุ่งนี้ relative to the original send time");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM capture_items WHERE status IN ('needs_confirmation','needs_info')").get().n, 0, "old proposals superseded");
  assert.equal(db.raw.prepare("SELECT ai_status FROM captures").get().ai_status, "ok");
  assert.equal((await reprocessAll(up))[ME], undefined, "nothing left to re-read");
  assert.ok(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='capture_reread'").get().n === 1);
});

test("AI re-read skips captures the user already handled, and counts retries while AI stays down", async () => {
  const { reprocessForUser } = await import("../src/reprocess.js");
  const db = makeD1();
  const down = env(db, { EXTRACT_MODE: "ai", AI: { run: async () => { throw new Error("quota"); } } });
  const a = await call(down, "POST", "/api/captures", { text: "ข้าว 50", idempotency_key: "reread-key-000a", client_time: new Date().toISOString() });
  await call(down, "POST", `/api/inbox/${a.body.items[0].pending_id}`, { action: "confirm" });
  await call(down, "POST", "/api/captures", { text: "น้ำ 10", idempotency_key: "reread-key-000b", client_time: new Date().toISOString() });
  const s1 = await reprocessForUser(down, ME);
  assert.equal(s1.skipped_user_handled, 1);
  assert.equal(s1.still_failing, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n, 1, "confirmed one kept, no duplicate");
  const b = db.raw.prepare("SELECT ai_status, retry_count FROM captures WHERE text='น้ำ 10'").get();
  assert.deepEqual([b.ai_status, b.retry_count], ["fallback", 1]);
  const btn = await call(down, "POST", "/api/captures/reprocess", {});
  assert.equal(btn.status, 200);
  assert.equal(btn.body.still_failing, 1);
});

test("Notion sync is read-only, paginates, maps fields, closes finished tasks, and shows in Today", async () => {
  const { syncNotionTasks, mapPage } = await import("../src/notion.js");
  const db = makeD1();
  const calls = [];
  const page = (id, name, date, prio = "High") => ({ id, url: `https://www.notion.so/${id}`, last_edited_time: "2026-11-11T05:00:00.000Z",
    properties: { Name: { type: "title", title: [{ plain_text: name }] }, Date: { type: "date", date: date ? { start: date } : null },
      Priority: { type: "select", select: { name: prio } }, Done: { type: "checkbox", checkbox: false }, "Task Source": { type: "select", select: { name: "Google Classroom" } } } });
  let round = 1;
  const fetchMock = async (url, init) => {
    calls.push({ url, method: init.method, body: JSON.parse(init.body) });
    const b = JSON.parse(init.body);
    if (round === 1 && !b.start_cursor) return new Response(JSON.stringify({ results: [page("p1", "ส่งการบ้านบัญชี", "2020-01-01"), page("p2", "อ่าน Eco", null, "Low")], has_more: true, next_cursor: "c2" }));
    if (round === 1) return new Response(JSON.stringify({ results: [page("p3", "Quiz Math", "2026-11-12T09:00:00.000+07:00")], has_more: false }));
    return new Response(JSON.stringify({ results: [page("p2", "อ่าน Eco บท 4", null, "Low")], has_more: false }));
  };
  const e = env(db, { NOTION_READ_TOKEN: "secret_x", NOTION_TASK_DATA_SOURCE: "ds-123" });
  const r1 = await syncNotionTasks(e, ME, fetchMock);
  assert.equal(r1.ok,true); assert.equal(r1.open,3); assert.equal(r1.updated,3);
  assert.ok(calls.every((c) => c.method === "POST" && /\/v1\/data_sources\/ds-123\/query$/.test(c.url)), "only the query endpoint is called");
  assert.deepEqual(calls[0].body.filter, { property: "Done", checkbox: { equals: false } });
  assert.equal(calls[1].body.start_cursor, "c2");
  const rows = db.raw.prepare("SELECT source_id,title,due,priority,status FROM external_tasks ORDER BY source_id").all();
  assert.equal(rows[0].due, "2020-01-01T23:59:00+07:00");
  assert.equal(rows[2].due, "2026-11-12T09:00:00+07:00");
  assert.equal(rows[1].priority, "low");

  const today = await call(e, "GET", "/api/today");
  const nt = today.body.tasks.find((t) => t.title === "ส่งการบ้านบัญชี");
  assert.equal(nt.source, "notion");
  assert.equal(nt.read_only, true);
  assert.equal(today.body.next_action.title, "ส่งการบ้านบัญชี", "overdue Notion task ranks first");
  assert.equal((await call(e, "POST", `/api/tasks/${nt.id}/action`, { action: "complete" })).status, 404, "app cannot complete Notion tasks");

  round = 2;
  const r2 = await syncNotionTasks(e, ME, fetchMock);
  assert.equal(r2.ok,true); assert.equal(r2.open,1); assert.equal(r2.missing,2); assert.equal(r2.closed,0);
  assert.equal(db.raw.prepare("SELECT title FROM external_tasks WHERE source_id='p2'").get().title, "อ่าน Eco บท 4", "title updated");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM external_tasks WHERE status='open'").get().n, 3, "first missing round cannot close tasks");
  const r3 = await syncNotionTasks(e, ME, fetchMock);
  assert.equal(r3.ok,true);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM external_tasks WHERE status='open'").get().n, 1);

  const bad = await syncNotionTasks(e, ME, async () => new Response("unauthorized", { status: 401 }));
  assert.equal(bad.ok, false);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM external_tasks WHERE status='open'").get().n, 1, "failed sync closes nothing");
  assert.match((await call(e, "GET", "/api/notion/status")).body.last_error, /401/);
  const staleToday = await call(e, "GET", "/api/today");
  assert.match(staleToday.body.notion_sync.last_error, /401/);
  assert.equal(mapPage(page("p9", "", null)).title, "(untitled)");
});

test("R3/R5: Today exposes fresh import and 24-hour local-hidden audit, without raw error leaks",async()=>{
  const db=makeD1(), e=env(db,{NOTION_READ_TOKEN:"fixture",NOTION_TASK_DATA_SOURCE:"fixture"});
  const ts=new Date().toISOString();
  db.raw.prepare("INSERT INTO sync_state (user_email,source,last_ok_at,last_import_at,last_error,open_count) VALUES (?,'notion',?,?,?,?)")
    .run(ME,ts,ts,"notion_suspicious_drop",6);
  db.raw.prepare("INSERT INTO activity_log (id,user_email,at,actor,action,entity_type,detail_json) VALUES (?,?,?,?,?,?,?)")
    .run("audit-1",ME,ts,"system","notion_tasks_hidden","external_tasks",JSON.stringify({count:4,titles:["Old A"]}));
  const result=await call(e,"GET","/api/today");
  assert.equal(result.status,200);
  assert.equal(result.body.notion_sync.last_import_at,ts);
  assert.equal(result.body.notion_sync.stale,false);
  assert.equal(result.body.notion_sync.recent_hidden_count,4);
  const other=await call(env(db,{DEV_EMAIL:"another@example.com",NOTION_READ_TOKEN:"fixture",NOTION_TASK_DATA_SOURCE:"fixture"}),"GET","/api/today");
  assert.equal(other.body.notion_sync.recent_hidden_count,0);
});

test("BALANCE: standalone Thai balance is NOT a cash-flow transaction and is not recorded",async()=>{
  const db=makeD1(); const e=env(db);
  const r=await capture(e,"เงินคงเหลือ 321.45 บาท");
  assert.equal(r.status,200);
  assert.equal(r.body.items[0].type,"balance_snapshot");
  assert.equal(r.body.items[0].status,"not_recorded");
  assert.equal(r.body.items[0].data.amount,321.45);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM capture_items").get().n,0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM captures").get().n,1,"raw text is retained for audit");
  const finance=await call(e,"GET","/api/transactions");
  assert.equal(finance.status,200);
  assert.equal(finance.body.income_thb,0);
  assert.equal(finance.body.transactions.length,0);
});

test("BALANCE: model mislabels balance as income but deterministic guard prevents save",async()=>{
  const db=makeD1();const e=env(db);
  const fake=async()=>({schema_version:"cap.v1",items:[{
    type:"transaction",confidence:0.99,evidence_span:"ยอดเงินคงเหลือ 452.10 บาท",
    data:{direction:"income",amount:452.10,category:"Other",description:"ยอดเงินคงเหลือ",occurred_at:"2026-11-12"},missing_fields:[],
  }]});
  const r=await capture(e,"ยอดเงินคงเหลือ 452.10 บาท",undefined,{extract:fake});
  assert.equal(r.body.items[0].status,"not_recorded");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
});

test("BALANCE: income/expense messages still work and mixed balance stays excluded",async()=>{
  const db=makeD1();const e=env(db);
  const fake=async()=>({schema_version:"cap.v1",items:[
    {type:"transaction",confidence:0.98,evidence_span:"ได้รับเงิน 120 บาท",data:{direction:"income",amount:120,category:"Other",description:"ได้รับเงิน",occurred_at:"2026-11-12"},missing_fields:[]},
    {type:"transaction",confidence:0.98,evidence_span:"เงินคงเหลือ 452.10 บาท",data:{direction:"income",amount:452.10,category:"Other",description:"เงินคงเหลือ",occurred_at:"2026-11-12"},missing_fields:[]},
  ]});
  const r=await capture(e,"ได้รับเงิน 120 บาท เงินคงเหลือ 452.10 บาท",undefined,{extract:fake});
  assert.equal(r.body.items[0].type,"transaction");
  assert.equal(r.body.items[0].status,"needs_confirmation","actual income still requires user confirmation");
  assert.equal(r.body.items[1].type,"balance_snapshot");
  assert.equal(r.body.items[1].status,"not_recorded");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM capture_items").get().n,1);
  const expense=await capture(e,"ซื้อข้าว 50 บาท");
  assert.equal(expense.body.items[0].status,"saved");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,1);
});

test("FINANCE CORRECTION: wrong historical income requires explicit confirmation to delete",async()=>{
  const db=makeD1();const e=env(db);
  const wrong=await capture(e,"ได้รับเงิน 399 บาท");
  assert.equal(wrong.body.items[0].status,"needs_confirmation");
  const id=wrong.body.items[0].pending_id;
  const confirmed=await call(e,"POST",`/api/inbox/${id}`,{action:"confirm"});
  assert.equal(confirmed.status,200);
  const transactionId=confirmed.body.record_id;
  let finance=await call(e,"GET","/api/transactions");
  assert.equal(finance.body.income_thb,399);
  assert.equal(finance.body.transactions.length,1);
  const without=await call(e,"DELETE",`/api/records/${transactionId}`,{confirm:false});
  assert.equal(without.status,428,"no deletion without explicit boolean confirmation");
  finance=await call(e,"GET","/api/transactions");
  assert.equal(finance.body.income_thb,399);
  const removed=await call(e,"DELETE",`/api/records/${transactionId}`,{confirm:true});
  assert.equal(removed.status,200);
  finance=await call(e,"GET","/api/transactions");
  assert.equal(finance.body.income_thb,0);
  assert.equal(finance.body.transactions.length,0);
  assert.ok(db.raw.prepare("SELECT deleted_at FROM transactions WHERE id=?").get(transactionId).deleted_at);
  assert.ok(db.raw.prepare("SELECT COUNT(*) n FROM activity_log WHERE action='delete' AND entity_id=?").get(transactionId).n>=1);
});

test("BALANCE: rule extractor separates a real scholarship from a cash balance in one message",async()=>{
  const db=makeD1();const e=env(db);
  const r=await capture(e,"เงินคงเหลือ 749.11 บาท และ ได้ทุน 200 บาท");
  assert.equal(r.status,200);
  assert.equal(r.body.items.length,2);
  assert.equal(r.body.items[0].type,"balance_snapshot");
  assert.equal(r.body.items[0].status,"not_recorded");
  assert.equal(r.body.items[1].type,"transaction");
  assert.equal(r.body.items[1].status,"needs_confirmation");
  assert.equal(r.body.items[1].proposed.amount,200);
  assert.equal(r.body.items[1].proposed.direction,"income");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
});

test("BALANCE: AI model with a truncated quote cannot book the exact balance as income",async()=>{
  const db=makeD1();const e=env(db);
  const fake=async()=>({schema_version:"cap.v1",items:[
    {type:"transaction",confidence:0.99,evidence_span:"749.11",
      data:{direction:"income",amount:749.11,category:"Other",description:"รายรับ",occurred_at:"2026-11-12"},missing_fields:[]},
    {type:"transaction",confidence:0.99,evidence_span:"ได้รับเงิน 200 บาท",
      data:{direction:"income",amount:200,category:"Other",description:"ได้รับเงิน",occurred_at:"2026-11-12"},missing_fields:[]},
  ]});
  const r=await capture(e,"เงินคงเหลือ 749.11 บาท และ ได้รับเงิน 200 บาท",undefined,{extract:fake});
  assert.equal(r.body.items[0].status,"not_recorded");
  assert.equal(r.body.items[1].status,"needs_confirmation");
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM transactions").get().n,0);
});

test("BALANCE: full mixed AI quote with a separate real income does not lose the income",async()=>{
  const db=makeD1();const e=env(db);
  const fake=async()=>({schema_version:"cap.v1",items:[
    {type:"transaction",confidence:0.99,evidence_span:"เงินคงเหลือ 749.11 บาท และ ได้ทุน 200 บาท",
      data:{direction:"income",amount:200,category:"Other",description:"ได้ทุน",occurred_at:"2026-11-12"},missing_fields:[]},
  ]});
  const r=await capture(e,"เงินคงเหลือ 749.11 บาท และ ได้ทุน 200 บาท",undefined,{extract:fake});
  assert.equal(r.body.items[0].type,"transaction");
  assert.equal(r.body.items[0].status,"needs_confirmation");
  assert.equal(r.body.items[0].proposed.amount,200);
});

test("BALANCE: mixed cash balance and coffee cost do not suppress the real expense",async()=>{
  const db=makeD1();const envObj=env(db);
  const r=await capture(envObj,"เงินคงเหลือ 749.11 บาท และค่ากาแฟ 50 บาท");
  assert.equal(r.status,200);
  assert.equal(r.body.items.length,2);
  assert.equal(r.body.items[0].status,"not_recorded");
  assert.equal(r.body.items[1].status,"saved");
  assert.equal(r.body.items[1].type,"transaction");
  const rows=db.raw.prepare("SELECT direction,amount_satang FROM transactions").all().map(row=>({...row}));
  assert.deepEqual(rows,[{direction:"expense",amount_satang:5000}]);
});

test("BALANCE: expense before remaining cash amount saves expense only",async()=>{
  const db=makeD1();const e=env(db);
  const r=await capture(e,"ซื้อข้าว 65 บาท แล้วเงินเหลือ 500 บาท");
  assert.equal(r.status,200);
  assert.equal(r.body.items.length,2);
  assert.equal(r.body.items[0].status,"saved");
  assert.equal(r.body.items[1].status,"not_recorded");
  const rows=db.raw.prepare("SELECT direction,amount_satang FROM transactions").all().map(row=>({...row}));
  assert.deepEqual(rows,[{direction:"expense",amount_satang:6500}]);
});

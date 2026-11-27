// Global search: terms, snippets, per-user scope, soft-deleted rows, missing tables, LIKE wildcards, no secrets in results.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { searchAll, terms, snippet, SOURCES } from "../src/search.js";

const ME = "me@example.com", OTHER = "other@example.com", NOW = "2030-01-02T03:00:00.000Z";
const run = (db, sql, ...a) => db.prepare(sql).bind(...a).run();
async function seed(db) {
  for (const [id, who, dir, amt, cat, desc, del] of [
    ["t1", ME, "expense", 12000, "Food", "Bubble tea with friends", null], ["t2", ME, "income", 500000, "Salary", "November pay", null],
    ["t3", OTHER, "expense", 9900, "Food", "Bubble tea (other user)", null], ["t4", ME, "expense", 100, "Food", "bubble deleted", NOW]])
    await run(db, "INSERT INTO transactions (id,user_email,direction,amount_satang,category,description,occurred_at,created_by,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", id, who, dir, amt, cat, desc, NOW, "user", NOW, NOW, del);
  await run(db, "INSERT INTO habits (id,user_email,name,created_at,updated_at) VALUES ('h1',?,'Read 20 pages',?,?)", ME, NOW, NOW);
  await run(db, "INSERT INTO journal_entries (id,user_email,day,text,created_at,updated_at) VALUES ('j1',?,'2030-01-01',?,?,?)", ME, `${"long ".repeat(40)}felt proud after the accounting exam ${"end ".repeat(30)}`, NOW, NOW);
  await run(db, "INSERT INTO goals (id,user_email,title,why,created_at,updated_at) VALUES ('g1',?,'Pass accounting','Scholarship needs a high GPA',?,?)", ME, NOW, NOW);
  await run(db, "INSERT INTO tasks (id,user_email,title,created_by,created_at,updated_at) VALUES ('k1',?,'Buy accounting textbook','user',?,?)", ME, NOW, NOW);
  await run(db, "INSERT INTO inbox_notes (id,user_email,text,created_at) VALUES ('n1',?,'idea: 100% club for 5_000 baht',?)", ME, NOW);
  await run(db, "INSERT INTO ideas (id,user_email,text,tags,created_by,created_at,updated_at) VALUES ('i1',?,'App for scholarship deadlines','study',?,?,?)", ME, "user", NOW, NOW);
  await run(db, "INSERT INTO clips (id,user_email,url,platform,title,summary,created_at,updated_at) VALUES ('c1',?,'https://x.test/a','youtube','Accounting basics','Explains debit and credit',?,?)", ME, NOW, NOW);
}

test("terms: lower-case, unique, max 5, trimmed to 80 chars", () => {
  assert.deepEqual(terms("  Bubble   TEA bubble "), ["bubble", "tea"]);
  assert.equal(terms("a b c d e f g").length, 5); assert.deepEqual(terms(null), []); assert.ok(terms("x".repeat(500))[0].length <= 80);
});

test("snippet centres on the hit in long text and is short", () => {
  const long = `${"a ".repeat(100)}needle ${"b ".repeat(100)}`;
  const s = snippet(long, ["needle"]); assert.ok(s.includes("needle")); assert.ok(s.length <= 125); assert.ok(s.startsWith("…"));
  assert.equal(snippet("short needle", ["needle"]), "short needle");
});

test("finds across tables, own rows only, no deleted rows, every term must match", async () => {
  const db = makeD1(); await seed(db);
  const r = await searchAll(db, ME, "bubble tea");
  assert.deepEqual(r.results.map((x) => x.id), ["t1"]);
  assert.equal(r.results[0].type, "transaction"); assert.equal(r.results[0].view, "finance"); assert.match(r.results[0].sub, /−฿120 · Food/);
  const acc = (await searchAll(db, ME, "accounting")).results.map((x) => `${x.type}:${x.id}`).sort();
  assert.deepEqual(acc, ["clip:c1", "goal:g1", "journal:j1", "task:k1"]);
  assert.ok((await searchAll(db, ME, "scholarship")).results.some((x) => x.type === "idea"));
  assert.equal((await searchAll(db, ME, "bubble salary")).results.length, 0);
  assert.equal((await searchAll(db, OTHER, "reading")).results.length, 0);
});

test("journal result carries a snippet around the hit, not the whole entry", async () => {
  const db = makeD1(); await seed(db);
  const j = (await searchAll(db, ME, "proud")).results.find((x) => x.type === "journal");
  assert.ok(j.sub.includes("proud")); assert.ok(j.sub.length < 130); assert.equal(j.tab, "journal"); assert.equal(j.view, "life");
});

test("LIKE wildcards are literal", async () => {
  const db = makeD1(); await seed(db);
  assert.equal((await searchAll(db, ME, "100%")).results.length, 1);
  assert.equal((await searchAll(db, ME, "5_000")).results.length, 1);
  assert.equal((await searchAll(db, ME, "5x000")).results.length, 0);
  assert.equal((await searchAll(db, ME, "%%")).results.length, 0);
});

test("too short / empty query searches nothing", async () => {
  const db = makeD1(); await seed(db);
  for (const q of ["", " ", "a", null]) assert.equal((await searchAll(db, ME, q)).results.length, 0, String(q));
});

test("tables that do not exist yet (Chances, coupons) are skipped, not an error; once they exist they are found without the code in the result", async () => {
  const db = makeD1(); await seed(db);
  const r = await searchAll(db, ME, "accounting");
  assert.ok(r.skipped >= 0 && r.results.length === 4);
  await run(db, `CREATE TABLE coupons (id TEXT PRIMARY KEY, user_email TEXT, store TEXT, code TEXT, description TEXT, expires_on TEXT, link TEXT, note TEXT, status TEXT DEFAULT 'unused', used_at TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT)`);
  await run(db, "INSERT INTO coupons (id,user_email,store,code,description,created_at,updated_at) VALUES ('p1',?,'Shopee','SECRETCODE99','10% off',?,?)", ME, NOW, NOW);
  const byCode = (await searchAll(db, ME, "secretcode99")).results;
  assert.equal(byCode.length, 1); assert.equal(byCode[0].type, "coupon");
  assert.ok(!JSON.stringify(byCode).includes("SECRETCODE99"));
  await run(db, `CREATE TABLE opportunities (id TEXT PRIMARY KEY, user_email TEXT, kind TEXT, title TEXT, title_key TEXT, url TEXT, source TEXT, summary TEXT, deadline TEXT, score INT, status TEXT DEFAULT 'new', note TEXT, found_at TEXT, published_at TEXT, notified_at TEXT, updated_at TEXT)`);
  await run(db, "INSERT INTO opportunities (id,user_email,kind,title,title_key,summary,deadline,found_at,updated_at) VALUES ('o1',?,'scholarship','Full grant accounting scholarship','k1','Open to year 1','2030-03-01',?,?)", ME, NOW, NOW);
  const o = (await searchAll(db, ME, "full grant")).results; assert.equal(o[0].view, "opps"); assert.match(o[0].sub, /deadline 2030-03-01/);
});

test("every source SQL runs against the real schema (guards against a column typo)", async () => {
  const db = makeD1(); await seed(db);
  for (const s of SOURCES) {
    try { await db.prepare(`SELECT * FROM ${s.table} LIMIT 1`).all(); } catch { continue; } // table from a not-yet-merged migration
    const r = await db.prepare(`SELECT ${s.match.join(",")} FROM ${s.table} WHERE ${s.where} ORDER BY ${s.order} LIMIT 1`).all();
    assert.ok(Array.isArray(r.results), s.type);
  }
});

test("GET /api/search: JSON, no-store, authorised user only, GET only", async () => {
  const db = makeD1(); await seed(db);
  const e = { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" };
  const url = new URL("http://localhost/api/search?q=bubble%20tea");
  const res = await handleApi(new Request(url), e, url, {});
  assert.equal(res.status, 200); assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(JSON.parse(await res.text()).results[0].id, "t1");
  const post = await handleApi(new Request(url, { method: "POST", headers: { "x-requested-with": "plos" }, body: "{}" }), e, url, {});
  assert.notEqual(post.status, 200);
});

test("search never writes to the activity log and does not log the query", async () => {
  const db = makeD1(); await seed(db);
  const before = (await db.prepare("SELECT COUNT(*) n FROM activity_log").first()).n;
  const logs = []; const orig = console.log; const origE = console.error; console.log = (...a) => logs.push(a.join(" ")); console.error = (...a) => logs.push(a.join(" "));
  try { await searchAll(db, ME, "bubble tea"); } finally { console.log = orig; console.error = origE; }
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM activity_log").first()).n, before); assert.equal(logs.length, 0);
});

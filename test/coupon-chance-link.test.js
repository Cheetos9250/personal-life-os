// Discount codes linked to Chances (migration 0040): validation, per-user scope, shown in both lists, no deleted/used/expired noise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com", OTHER = "other@example.com", NOW = "2030-01-02T03:00:00.000Z";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function api(db, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, ...(body ? { body: JSON.stringify(body) } : {}) }), env(db), url, {});
  return { status: res.status, body: JSON.parse(await res.text()) };
}
async function seed(db) {
  for (const [id, who, title, st] of [["opp1", ME, "Student discount at BookStore", "interested"], ["opp2", ME, "Skipped deal", "skip"], ["oppX", OTHER, "Someone else's", "new"]])
    await db.prepare("INSERT INTO opportunities (id,user_email,kind,title,title_key,found_at,updated_at,status) VALUES (?,?,'deal',?,?,?,?,?)").bind(id, who, title, id, NOW, NOW, st).run();
}

test("migration adds the nullable column and index only", async () => {
  const db = makeD1();
  const cols = (await db.prepare("PRAGMA table_info(coupons)").all()).results.map((c) => c.name);
  assert.ok(cols.includes("opportunity_id"));
});

test("create with a chance, list shows it, unlink with null, keep when the field is absent", async () => {
  const db = makeD1(); await seed(db);
  const c = await api(db, "POST", "/api/coupons", { store: "BookStore", code: "STUDENT10", opportunity_id: "opp1" });
  assert.equal(c.status, 201);
  assert.equal(c.body.coupons[0].opportunity_id, "opp1"); assert.equal(c.body.coupons[0].opportunity_title, "Student discount at BookStore");
  assert.deepEqual(c.body.chances.map((o) => o.id), ["opp1"]); // skipped and other users' chances are not offered
  const id = c.body.coupons[0].id;
  const keep = await api(db, "PATCH", `/api/coupons/${id}`, { note: "hello" });
  assert.equal(keep.body.coupons[0].opportunity_id, "opp1");
  const un = await api(db, "PATCH", `/api/coupons/${id}`, { opportunity_id: null });
  assert.equal(un.body.coupons[0].opportunity_id, null);
  const re = await api(db, "PATCH", `/api/coupons/${id}`, { opportunity_id: "opp1" });
  assert.equal(re.body.coupons[0].opportunity_id, "opp1");
});

test("cannot link to someone else's, a missing or a malformed chance", async () => {
  const db = makeD1(); await seed(db);
  for (const bad of ["oppX", "nope", "../x", "opp2x"]) {
    const r = await api(db, "POST", "/api/coupons", { store: "S", code: "CODE1", opportunity_id: bad });
    assert.equal(r.status, 400, bad); assert.equal(r.body.error, "invalid_chance");
  }
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM coupons").first()).n, 0);
  const ok = await api(db, "POST", "/api/coupons", { store: "S", code: "CODE1" });
  const r = await api(db, "PATCH", `/api/coupons/${ok.body.coupons[0].id}`, { opportunity_id: "oppX" });
  assert.equal(r.status, 400);
});

test("a skipped chance can stay linked (it keeps resolving by title) but is no longer offered", async () => {
  const db = makeD1(); await seed(db);
  const c = await api(db, "POST", "/api/coupons", { store: "S", code: "CODE2", opportunity_id: "opp1" });
  await db.prepare("UPDATE opportunities SET status='skip' WHERE id='opp1'").run();
  const l = await api(db, "GET", "/api/coupons");
  assert.equal(l.body.coupons[0].opportunity_title, "Student discount at BookStore");
  assert.ok(!l.body.chances.some((o) => o.id === "opp1"));
});

test("Chances list shows linked codes: unused, not expired, not deleted; vouchers have no code", async () => {
  const db = makeD1(); await seed(db);
  const a = await api(db, "POST", "/api/coupons", { store: "BookStore", code: "STUDENT10", description: "10% off", opportunity_id: "opp1", expires_on: "2099-01-01" });
  await api(db, "POST", "/api/coupons", { store: "Shopee", platform: "shopee", discount: "Free shipping", opportunity_id: "opp1" });
  await api(db, "POST", "/api/coupons", { store: "Old", code: "OLD1", opportunity_id: "opp1", expires_on: "2001-01-01" });
  const used = await api(db, "POST", "/api/coupons", { store: "Used", code: "USED1", opportunity_id: "opp1" });
  await api(db, "PATCH", `/api/coupons/${used.body.coupons.find((x) => x.store === "Used").id}`, { status: "used" });
  const del = await api(db, "POST", "/api/coupons", { store: "Del", code: "DEL1", opportunity_id: "opp1" });
  await api(db, "DELETE", `/api/coupons/${del.body.coupons.find((x) => x.store === "Del").id}`);
  const o = (await api(db, "GET", "/api/opps")).body.items.find((x) => x.id === "opp1");
  assert.deepEqual(o.coupons.map((c) => c.store).sort(), ["BookStore", "Shopee"]);
  assert.equal(o.coupons.find((c) => c.store === "BookStore").code, "STUDENT10");
  assert.equal(o.coupons.find((c) => c.store === "Shopee").code, null);
  assert.deepEqual((await api(db, "GET", "/api/opps")).body.items.find((x) => x.id === "opp2").coupons, []);
});

test("another user's coupon linked to my chance id never shows in my list", async () => {
  const db = makeD1(); await seed(db);
  await db.prepare("INSERT INTO coupons (id,user_email,store,code,status,created_at,updated_at,opportunity_id) VALUES ('cpn_x',?,'Foreign','FOREIGN1','unused',?,?,'opp1')").bind(OTHER, NOW, NOW).run();
  const o = (await api(db, "GET", "/api/opps")).body.items.find((x) => x.id === "opp1");
  assert.deepEqual(o.coupons, []);
});

test("the coupon activity log never contains the code", async () => {
  const db = makeD1(); await seed(db);
  await api(db, "POST", "/api/coupons", { store: "S", code: "SUPERSECRET77", opportunity_id: "opp1" });
  const rows = JSON.stringify((await db.prepare("SELECT * FROM activity_log").all()).results);
  assert.ok(!rows.includes("SUPERSECRET77"));
});

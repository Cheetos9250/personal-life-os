// Quick add: coupons and in-app vouchers through the Shortcut endpoint. Money lines must be unaffected.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com", TOKEN = "a".repeat(40);
const mk = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", QUICK_ADD_TOKEN: TOKEN });
const say = async (env, text, extra = {}) => {
  const res = await worker.fetch(new Request("http://localhost/api/quick-add", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ text, ...extra }) }), env, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
};
const rows = async (db, t = "coupons") => (await db.prepare(`SELECT * FROM ${t}`).all()).results;
const future = () => { const d = new Date(Date.now() + 7 * 3600000 + 20 * 86400000); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`; };

test("'voucher shopee …' saves an in-app voucher (no code), nothing as an expense", async () => {
  const db = makeD1(), env = mk(db);
  const r = await say(env, `voucher shopee ส่งฟรี ลด 40 หมด ${future()}`);
  assert.equal(r.status, 201); assert.equal(r.body.status, "voucher"); assert.match(r.body.message, /Shopee voucher/);
  const c = await rows(db); assert.equal(c.length, 1);
  assert.equal(c[0].code, ""); assert.equal(c[0].platform, "shopee"); assert.equal(c[0].user_email, ME);
  assert.equal((await rows(db, "transactions")).length, 0); assert.equal((await rows(db, "capture_items")).length, 0);
});

test("a Thai prefix and a bare descriptive line also work; the same voucher twice is skipped", async () => {
  const db = makeD1(), env = mk(db);
  assert.equal((await say(env, `คูปอง tiktok ลด 10% ขั้นต่ำ 200 หมด ${future()}`)).status, 201);
  const again = await say(env, `คูปอง tiktok ลด 10% ขั้นต่ำ 200 หมด ${future()}`);
  assert.equal(again.status, 200); assert.equal(again.body.status, "duplicate");
  assert.equal((await say(env, `lazada voucher ลด 50 บาท หมด ${future()}`)).status, 201);
  assert.equal((await rows(db)).length, 2);
});

test("'code SAVE10 lazada 10% off' saves a code; the answer never contains the code", async () => {
  const db = makeD1(), env = mk(db);
  const r = await say(env, "code SAVE10 lazada 10% off");
  assert.equal(r.status, 201); assert.equal(r.body.status, "coupon"); assert.ok(!JSON.stringify(r.body).includes("SAVE10"));
  assert.equal((await rows(db))[0].code, "SAVE10");
});

test("money and task lines are unaffected (also ones that mention a shop)", async () => {
  const db = makeD1(), env = mk(db);
  for (const t of ["coffee 65", "shopee 250", "taxi 90"]) assert.equal((await say(env, t)).status, 201, t);
  assert.equal((await rows(db)).length, 0); assert.equal((await rows(db, "transactions")).length, 3);
});

test("prefix with nothing readable → 422, nothing saved anywhere", async () => {
  const db = makeD1(), env = mk(db);
  const r = await say(env, "voucher hello there");
  assert.equal(r.status, 422); assert.equal(r.body.error, "nothing_found");
  assert.equal((await rows(db)).length, 0); assert.equal((await rows(db, "transactions")).length, 0);
});

test("undo removes a voucher it just added; an edited or foreign row cannot be undone here", async () => {
  const db = makeD1(), env = mk(db);
  const a = await say(env, `voucher shopee ส่งฟรี ลด 40 หมด ${future()}`);
  assert.match(a.body.undo_id, /^cpn_/);
  assert.equal((await say(env, "", { undo: a.body.undo_id })).status, 200);
  assert.equal((await rows(db)).length, 0);
  const b = await say(env, `voucher shopee ลด 30 หมด ${future()}`);
  await db.prepare("UPDATE coupons SET note='mine' WHERE id=?").bind(b.body.undo_id).run();
  assert.equal((await say(env, "", { undo: b.body.undo_id })).status, 409);
  await db.prepare("INSERT INTO coupons (id,user_email,store,code,note,status,created_at,updated_at) VALUES ('cpn_other','other@example.com','S','X1','Added automatically','unused','x','x')").run();
  assert.equal((await say(env, "", { undo: "cpn_other" })).status, 409);
  assert.equal((await rows(db)).length, 2);
});

test("voucher text is not written to the console", async () => {
  const db = makeD1(), env = mk(db), logs = [];
  const orig = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a) => logs.push(a.join(" "));
  try { await say(env, `voucher shopee ส่งฟรี ลด 40 หมด ${future()}`); await say(env, "code SECRETCODE55 lazada"); } finally { [console.log, console.error, console.warn] = orig; }
  assert.ok(!logs.join("\n").match(/SECRETCODE55|ส่งฟรี/));
});

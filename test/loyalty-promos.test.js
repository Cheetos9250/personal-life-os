// Sign-up / card promotions: API, states, reminders (names only), link validation, isolation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { promoReminders } from "../src/loyalty.js";

const ME = "me@example.com";
const env = (db, who = ME) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: who, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined }), e, url, {});
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const today = bkkDay();

test("promotions: validation, program or brand, states, sorting", async () => {
  const db = makeD1(), e = env(db);
  assert.equal((await call(e, "POST", "/api/loyalty/promos", { title: "" })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/promos", { title: "Free bag" })).status, 400); // no brand, no program
  assert.equal((await call(e, "POST", "/api/loyalty/promos", { brand: "Cafe", title: "x", link: "javascript:alert(1)" })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/promos", { brand: "Cafe", title: "x", expires_on: "2026-13-40" })).status, 400);
  assert.equal((await call(e, "POST", "/api/loyalty/promos", { program_id: "nope", title: "x" })).status, 400);
  const p = (await call(e, "POST", "/api/loyalty/programs", { name: "The 1" })).body.programs[0];
  await call(e, "POST", "/api/loyalty/promos", { brand: "Cafe Amazon", title: "Free drink on sign-up", conditions: "new members", expires_on: addDays(today, 20), link: "https://example.com/p" });
  await call(e, "POST", "/api/loyalty/promos", { program_id: p.id, title: "Double points", expires_on: addDays(today, 3) });
  await call(e, "POST", "/api/loyalty/promos", { brand: "Old Shop", title: "Gone", expires_on: addDays(today, -2) });
  let d = (await call(e, "GET", "/api/loyalty")).body;
  assert.deepEqual(d.promos.map((x) => [x.brand, x.state]), [["The 1", "ending"], ["Cafe Amazon", "open"], ["Old Shop", "expired"]]);
  assert.equal(d.promos[0].program, "The 1");
  const id = d.promos[0].id;
  d = (await call(e, "PATCH", `/api/loyalty/promos/${id}`, { status: "claimed" })).body;
  assert.equal(d.promos.at(-2).state === "claimed" || d.promos.find((x) => x.id === id).state === "claimed", true);
  assert.equal((await call(e, "PATCH", `/api/loyalty/promos/${id}`, { status: "weird" })).status, 400);
  d = (await call(e, "DELETE", `/api/loyalty/promos/${id}`)).body;
  assert.equal(d.promos.length, 2);
  // deleting the program keeps its promos (as brand-only)
  const p2 = (await call(e, "POST", "/api/loyalty/promos", { program_id: p.id, title: "Bonus" })).body.promos.find((x) => x.title === "Bonus");
  await call(e, "DELETE", `/api/loyalty/programs/${p.id}`);
  const after = (await call(e, "GET", "/api/loyalty")).body.promos.find((x) => x.id === p2.id);
  assert.equal(after.program, null); assert.equal(after.brand, "The 1");
});

test("promo reminders: stages 7/3/1/0, names only, not for claimed/expired", async () => {
  const db = makeD1(), e = env(db);
  await call(e, "POST", "/api/loyalty/promos", { brand: "Cafe", title: "Free drink", expires_on: addDays(today, 5), link: "https://secret.example/abc" });
  const claimed = (await call(e, "POST", "/api/loyalty/promos", { brand: "Done", title: "Done one", expires_on: addDays(today, 5) })).body.promos.find((x) => x.brand === "Done");
  await call(e, "PATCH", `/api/loyalty/promos/${claimed.id}`, { status: "claimed" });
  await call(e, "POST", "/api/loyalty/promos", { brand: "Far", title: "Later", expires_on: addDays(today, 30) });
  const r = await promoReminders(db, ME, today);
  assert.equal(r.length, 1);
  assert.match(r[0].key, /:7$/); assert.match(r[0].text, /Cafe: "Free drink" ends in 5 days/);
  assert.ok(!r[0].text.includes("secret.example"));
  assert.match((await promoReminders(db, ME, addDays(today, 5)))[0].text, /ends today/);
  assert.equal((await promoReminders(db, ME, addDays(today, 6))).length, 0);
});

test("promotions are private to the user and exported", async () => {
  const db = makeD1(), e = env(db);
  const id = (await call(e, "POST", "/api/loyalty/promos", { brand: "Cafe", title: "x" })).body.promos[0].id;
  const o = env(db, "other@example.com");
  assert.equal((await call(o, "GET", "/api/loyalty")).body.promos.length, 0);
  assert.equal((await call(o, "DELETE", `/api/loyalty/promos/${id}`)).status, 404);
  assert.equal((await call(e, "GET", "/api/export")).body.loyalty_promos.length, 1);
});

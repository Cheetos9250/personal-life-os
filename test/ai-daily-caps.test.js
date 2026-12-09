// Daily caps keep a paid AI key from running up a bill: slips and messages both stop at the limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const AI = { run: async () => ({ response: JSON.stringify({ is_slip: true, amount: "50", day: 1, month: 11, year: 69 }) }) };
async function call(e, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: JSON.stringify(body) }), e, url, {});
  return { status: res.status, body: await res.json() };
}

test("slip reading stops at DAILY_SLIP_LIMIT", async () => {
  const db = makeD1(), e = { DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", AI, DAILY_SLIP_LIMIT: "2" };
  const img = { image: "data:image/jpeg;base64,/9j/AAAA" };
  assert.equal((await call(e, "/api/slips/read", img)).status, 200);
  assert.equal((await call(e, "/api/slips/read", img)).status, 200);
  const third = await call(e, "/api/slips/read", img);
  assert.equal(third.status, 429); assert.equal(third.body.error, "daily_limit");
});

test("production config caps messages and slips at modest numbers", () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8").split("[env.staging]")[0];
  const cap = (name) => Number(new RegExp(`^${name} = "(\\d+)"`, "m").exec(toml)?.[1]);
  assert.ok(cap("DAILY_CAPTURE_LIMIT") > 0 && cap("DAILY_CAPTURE_LIMIT") <= 100);
  assert.ok(cap("DAILY_SLIP_LIMIT") > 0 && cap("DAILY_SLIP_LIMIT") <= 50);
});

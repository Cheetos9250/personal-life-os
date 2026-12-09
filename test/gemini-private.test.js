// Journal, check-ins, skincare and balances stay out of Gemini outputs unless GEMINI_SHARE_PRIVATE=on.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const TOKEN = "p".repeat(20) + "_private-read-token-98765";
const env = (db, extra = {}) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules", GEMINI_READ_TOKEN: TOKEN, ...extra });
async function api(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, { fetch: async () => { throw new Error("offline"); } });
  return { status: res.status, body: await res.json() };
}
const gem = (e, method, path, body) => worker.fetch(new Request(`https://life.example${path}`, {
  method, headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), e, {});

async function seed() {
  const db = makeD1(); const e = env(db);
  await api(e, "POST", "/api/transactions", { amount: 99, category: "Food", description: "noodles" });
  await api(e, "POST", "/api/journal", { text: "PRIVATEJOURNALTEXT", mood: 2 });
  await api(e, "POST", "/api/skin/products", { name: "PRIVATESKINPRODUCT", kind: "serum", slot: "pm" });
  await api(e, "PUT", "/api/skin/log", { pm: true, rating: 3 });
  return { db, e };
}

test("by default Gemini gets money and tasks but not journal, skincare, check-ins or balances", async () => {
  const { e } = await seed();
  const md = await (await gem(e, "GET", "/gemini/summary")).text();
  assert.match(md, /noodles/);
  assert.doesNotMatch(md, /journal on \d\/7|mood \d|skin [\d–]/, "no mood or skin scores in the 7-day line");
  assert.match(md, /## Journal\n- Hidden \(private\)/);
  assert.match(md, /## Account balances\n- Hidden \(private\)/);
  const x = await (await gem(e, "GET", "/gemini/export")).json();
  for (const name of ["Journal", "Checkins", "Skincare", "Products", "Balances"]) assert.equal(x.sheets[name], undefined, name);
  assert.ok(x.sheets.Transactions.length > 1);
  const life = await (await gem(e, "POST", "/gemini/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_life", arguments: {} } })).json();
  const plan = await (await gem(e, "POST", "/gemini/mcp", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_plan", arguments: {} } })).json();
  for (const out of [md, JSON.stringify(x), JSON.stringify(life), JSON.stringify(plan)]) {
    assert.doesNotMatch(out, /PRIVATEJOURNALTEXT|PRIVATESKINPRODUCT/);
    assert.doesNotMatch(out, /Daily check-ins \(last 14 days\)/);
  }
});

test("GEMINI_SHARE_PRIVATE=on brings the private sections back", async () => {
  const { e } = await seed();
  const on = { ...e, GEMINI_SHARE_PRIVATE: "on" };
  const md = await (await gem(on, "GET", "/gemini/summary")).text();
  assert.match(md, /PRIVATEJOURNALTEXT/);
  assert.match(md, /PRIVATESKINPRODUCT/);
  const x = await (await gem(on, "GET", "/gemini/export")).json();
  assert.ok(x.sheets.Journal && x.sheets.Skincare && x.sheets.Checkins && x.sheets.Balances);
  const off = await (await gem({ ...e, GEMINI_SHARE_PRIVATE: "yes please" }, "GET", "/gemini/summary")).text();
  assert.doesNotMatch(off, /PRIVATEJOURNALTEXT/);
});

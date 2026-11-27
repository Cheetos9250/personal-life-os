// Habit heatmap: 12 weeks of "how many habits were done each day".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { heatmap, bkkDay, addDays } from "../src/life.js";

const ME = "me@example.com";
const env = (db) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const res = await handleApi(req, e, url, {});
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

test("heatmap: 84 days ending today, counts habits per day, ignores duplicates and old days", () => {
  const t = "2026-11-27";
  const h = heatmap([["2026-11-27", "2026-11-27", "2026-11-26"], ["2026-11-27"], ["2020-01-01"]], t);
  assert.equal(h.days.length, 84);
  assert.equal(h.days[83], t);
  assert.equal(h.days[0], addDays(t, -83));
  assert.equal(h.counts[83], 2);
  assert.equal(h.counts[82], 1);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 3);
  assert.equal(h.total, 3);
  assert.deepEqual(heatmap([], t).counts.filter(Boolean), []);
});

test("GET /api/habits returns the heatmap with today's tick counted", async () => {
  const e = env(makeD1());
  const c = await call(e, "POST", "/api/habits", { name: "Drink water" });
  const id = c.body.habits[0].id;
  const d = await call(e, "POST", `/api/habits/${id}/check`, { day: bkkDay(), done: true });
  assert.equal(d.status, 200);
  const g = (await call(e, "GET", "/api/habits")).body;
  assert.equal(g.heat.total, 1);
  assert.equal(g.heat.days.at(-1), g.today);
  assert.equal(g.heat.counts.at(-1), 1);
});

test("the Life page has the heatmap box, renderer and styles", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const js = readFileSync(new URL("../public/life.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
  assert.match(html, /id="habitHeat"/);
  assert.match(js, /renderHeat\(d\.heat\)/);
  assert.match(css, /\.heat i\.h4/);
});

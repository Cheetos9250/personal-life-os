// Chances official sources: default list, trust bonus, per-source on/off, manual links. No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { DEFAULT_FEEDS, MANUAL_LINKS, feedsOf, scoreItem, scanOpportunities, handleOppsApi } from "../src/opps.js";

const ME = "me@example.com";
const NOW = Date.parse("2026-11-27T02:00:00Z");
const rss = (t, l) => `<rss><channel><item><title>${t}</title><link>${l}</link><pubDate>Thu, 26 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>`;

test("default sources: unique ids, https only, official ones are scholarships from named sites, manual links are https", () => {
  const ids = DEFAULT_FEEDS.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of DEFAULT_FEEDS) { assert.match(f.url, /^https:\/\//); assert.ok(f.id && f.label); }
  const off = DEFAULT_FEEDS.filter((f) => f.official);
  assert.ok(off.length >= 5);
  for (const f of off) assert.match(decodeURIComponent(f.url), /site:[a-z.-]+\./);
  for (const m of MANUAL_LINKS) assert.match(m.url, /^https:\/\//);
  assert.equal(new Set(MANUAL_LINKS.map((m) => m.id)).size, MANUAL_LINKS.length);
});

test("OPP_FEEDS still adds extras and switched-off defaults are skipped", () => {
  const env = { OPP_FEEDS: JSON.stringify([{ kind: "scholarship", url: "https://ok.test/rss" }]) };
  assert.equal(feedsOf(env).length, DEFAULT_FEEDS.length + 1);
  assert.equal(feedsOf(env, new Set(["off-jp-mext"])).length, DEFAULT_FEEDS.length);
});

test("official bonus lets a plain official headline pass; loans and master-only still dropped", () => {
  const t = { title: "ประกาศรับสมัครทุนรัฐบาลญี่ปุ่น ปริญญาตรี" };
  assert.ok(!scoreItem("scholarship", { title: "ประกาศทุนรัฐบาล" }).keep);
  assert.ok(scoreItem("scholarship", { title: "ประกาศทุน ปริญญาตรี" }, 2).keep);
  assert.ok(scoreItem("scholarship", t, 2).keep);
  assert.ok(!scoreItem("scholarship", { title: "ทุนกู้ยืม ปริญญาตรี" }, 2).keep);
  assert.ok(!scoreItem("scholarship", { title: "Scholarship master degree" }, 2).keep);
});

test("API: sources listed, toggle off removes it from the scan, back on restores it; unknown/bad input rejected", async () => {
  const db = makeD1(), env = { DB: db };
  const run = async (method, p, body) => { const r = await handleOppsApi(db, ME, env, method, p, body); return { status: r.status, json: await r.json() }; };
  let r = await run("GET", ["api", "opps"]);
  assert.equal(r.json.sources.length, DEFAULT_FEEDS.length);
  assert.ok(r.json.sources.every((s) => s.on));
  assert.ok(r.json.links.length >= 5);
  r = await run("PATCH", ["api", "opps", "sources", "off-jp-mext"], { on: false });
  assert.equal(r.json.sources.find((s) => s.id === "off-jp-mext").on, false);
  const urls = [];
  const f = async (u) => { urls.push(String(u)); return new Response(rss("ทุนเต็มจำนวน ปริญญาตรี บัญชี", "https://n.test/" + urls.length)); };
  await scanOpportunities(env, db, ME, { now: NOW, fetchImpl: f });
  assert.ok(!urls.some((u) => decodeURIComponent(u).includes("th.emb-japan.go.jp")));
  assert.equal(urls.length, DEFAULT_FEEDS.length - 1);
  await run("PATCH", ["api", "opps", "sources", "off-jp-mext"], { on: true });
  urls.length = 0;
  await scanOpportunities(env, db, ME, { now: NOW, fetchImpl: f });
  assert.equal(urls.length, DEFAULT_FEEDS.length);
  assert.equal((await run("PATCH", ["api", "opps", "sources", "nope"], { on: false })).status, 404);
  assert.equal((await run("PATCH", ["api", "opps", "sources", "off-jp-mext"], { on: "no" })).status, 400);
});

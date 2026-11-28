// Chances: extra official sources (28 Nov 2026). Data shape only, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_FEEDS, MANUAL_LINKS } from "../src/opps.js";

test("extra manual links carry region/level and never guess dates", () => {
  const extra = MANUAL_LINKS.filter((m) => m.region);
  assert.ok(extra.length >= 10);
  for (const m of extra) {
    assert.match(m.url, /^https:\/\//);
    assert.ok(m.level && m.why);
    for (const k of ["opens", "closes"]) assert.ok(m[k] === null || /^\d{4}-\d{2}-\d{2}$/.test(m[k]));
  }
  assert.equal(new Set(MANUAL_LINKS.map((m) => m.id)).size, MANUAL_LINKS.length);
});

test("new official feeds are site-limited and have unique ids", () => {
  const ids = DEFAULT_FEEDS.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  const off = DEFAULT_FEEDS.filter((f) => f.official);
  assert.ok(off.length >= 13);
  for (const f of off) assert.match(decodeURIComponent(f.url), /site:[a-z.-]+\./);
});

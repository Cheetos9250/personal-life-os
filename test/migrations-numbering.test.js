// Two migrations with the same number (e.g. 0017_coupons + 0017_news from different PRs) make the apply order
// depend on file names. Fail fast so the later PR renumbers its file before it merges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";

const files = readdirSync(new URL("../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();

test("every migration has a unique 4-digit number", () => {
  const seen = new Map();
  for (const f of files) {
    const m = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(f);
    assert.ok(m, `bad migration file name: ${f} (use 0001_name.sql)`);
    assert.ok(!seen.has(m[1]), `migration number ${m[1]} is used twice: ${seen.get(m[1])} and ${f}. Renumber the newer one.`);
    seen.set(m[1], f);
  }
});


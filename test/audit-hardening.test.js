import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("eval workflow passes free-text inputs through quoted environment variables", () => {
  const workflow = read(".github/workflows/eval.yml");
  assert.match(workflow, /MODEL: \$\{\{ inputs\.model \}\}/);
  assert.match(workflow, /JSON_MODE: \$\{\{ inputs\.json_mode \}\}/);
  assert.match(workflow, /--model="\$MODEL" --json="\$JSON_MODE"/);
  assert.doesNotMatch(workflow, /run:.*\$\{\{ inputs\.(?:model|json_mode) \}\}/);
});

test("static headers set the app CSP and same-origin referrer policy", () => {
  const headers = read("public/_headers");
  const csp = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1];
  assert.ok(csp);
  assert.match(csp, /(?:^|;\s*)default-src 'self'/);
  assert.match(csp, /(?:^|;\s*)frame-ancestors 'none'/);
  assert.match(csp, /(?:^|;\s*)script-src 'self' https:\/\/accounts\.google\.com/);
  assert.match(csp, /(?:^|;\s*)style-src 'self' https:\/\/accounts\.google\.com 'unsafe-inline'/);
  assert.match(headers, /^\s*Referrer-Policy:\s*same-origin\s*$/m);
});

test("local migration checker asserts schema additions for every migration", () => {
  const result = spawnSync("python3", ["-B", "scripts/check-migrations.py"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /schema additions asserted for 18 migrations/);
});

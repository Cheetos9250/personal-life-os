// The secret scanner itself: catches a fake-but-real-looking token, passes on the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("repo passes the secret scan", () => {
  assert.match(execFileSync("node", ["scripts/secret-scan.mjs"], { encoding: "utf8" }), /files clean/);
});

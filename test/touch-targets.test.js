import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
test("coarse-pointer rule keeps buttons at 44px and date label is guarded", () => {
  assert.match(fs.readFileSync("public/styles.css", "utf8"), /pointer: coarse[\s\S]*min-height: 44px/);
  assert.match(fs.readFileSync("public/app.js", "utf8"), /Number\.isNaN\(dt\.getTime\(\)\)/);
});

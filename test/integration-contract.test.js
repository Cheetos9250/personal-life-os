import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("integration: capture, Study and Routines coexist in authenticated Worker", () => {
  const worker = read("src/worker.js");
  assert.match(worker, /studyOverview\(env, auth\.email\)/);
  assert.match(worker, /handleRoutinesApi/);
  assert.match(worker, /resolveDate/);
  assert.match(worker, /\/\/ ---- Capture/);
});
test("integration: both Study and Routine views are mounted and cleared on logout", () => {
  const html = read("public/index.html");
  const app = read("public/app.js");
  assert.match(html, /id="view-study"/);
  assert.match(html, /id="view-life"/);
  assert.match(app, /async function loadStudy\(/);
  assert.match(app, /routineUI\.clear\(\)/);
  assert.match(app, /studyRequest\+\+;/);
  assert.match(app, /routineUI\.load\(\)/);
});
test("integration: routine shell and Study page are included without caching API data", () => {
  const sw = read("public/sw.js");
  assert.match(sw, /"\/routines\.js"/);
  assert.match(sw, /plos-shell-v10/);
  assert.doesNotMatch(sw, /SHELL\s*=\s*\[[^\]]*"\/api\//);
});

// The app is served at "/" on its own address and at "/life/" behind the Home address: nothing may point at the root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL("../public/" + f, import.meta.url), "utf8");

test("pages, scripts and the manifest use paths relative to the app folder", () => {
  for (const f of readdirSync(new URL("../public/", import.meta.url)).filter((f) => /\.(js|html|json)$/.test(f))) {
    assert.doesNotMatch(read(f), /["'`]\/api\/|(?:href|src)="\/|register\("\//, f);
  }
  const m = JSON.parse(read("manifest.json"));
  assert.equal(m.start_url, "./");
  assert.equal(m.share_target.action, "./");
});

for (const folder of ["/", "/life/"]) {
  test(`the service worker caches its shell under ${folder}`, async () => {
    const handlers = {};
    let cached, done;
    const self = { location: { origin: "https://x.test", pathname: folder + "sw.js" }, skipWaiting: async () => {}, addEventListener: (n, f) => (handlers[n] = f) };
    runInNewContext(read("sw.js"), { self, URL, caches: { open: async () => ({ addAll: async (list) => (cached = list) }) } });
    handlers.install({ waitUntil: (p) => (done = p) });
    await done;
    assert.equal(cached[0], folder);
    assert.ok(cached.includes(folder + "app.js") && cached.every((p) => p.startsWith(folder)));
  });
}

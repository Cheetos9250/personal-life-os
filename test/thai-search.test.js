// Searching a long Thai phrase (journal and clips), and clip titles written as number codes. Fake data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { fetchClipMeta } from "../src/clips.js";
import { makeD1 } from "./d1shim.js";

const env = () => ({ DB: makeD1(), AUTH_MODE: "dev", DEV_EMAIL: "me@example.com", EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const res = await handleApi(new Request(url, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined }), e, url, { fetch: async () => { throw new Error("offline"); } });
  return res.json();
}
const phrase = "วันนี้อ่านหนังสือบัญชีจบสองบทแล้ว";

test("journal and clip search find a long Thai phrase without a LIKE pattern", async () => {
  const e = env();
  await call(e, "POST", "/api/journal", { text: phrase + " At HOME 100%" });
  await call(e, "POST", "/api/clips", { url: "https://youtu.be/abc", note: phrase + " At HOME 100%" });
  const seen = [];
  const prepare = e.DB.prepare.bind(e.DB);
  e.DB.prepare = (sql) => (seen.push(sql), prepare(sql));
  for (const [path, list] of [["/api/journal", "entries"], ["/api/clips", "clips"]]) {
    for (const [q, n] of [[phrase, 1], ["at home 100%", 1], ["_", 0]])
      assert.equal((await call(e, "GET", `${path}?q=${encodeURIComponent(q)}`))[list].length, n, `${path} ${q}`);
  }
  assert.ok(!seen.some((s) => /(text|title|summary) LIKE/.test(s)));
});

test("clip titles written as number codes are read, and a broken code does not crash", async () => {
  const html = '<meta property="og:title" content="&#xe02;&#xe49;&#xe32;&#xe27; &#39;ok&#39; &#99999999;">';
  const m = await fetchClipMeta("https://www.instagram.com/p/x", "instagram", async () => new Response(html, { headers: { "content-type": "text/html" } }));
  assert.equal(m.title, "ข้าว 'ok' &#99999999;");
});

// The Termux script (public/android/lifeos-bank.py) strips the same things as the server and builds stable keys.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { redact } from "../src/banknotify.js";

const FX = JSON.parse(readFileSync(new URL("./fixtures/bank-notifications.json", import.meta.url), "utf8"));
const SCRIPT = new URL("../public/android/lifeos-bank.py", import.meta.url).pathname;
const hasPy = spawnSync("python3", ["--version"]).status === 0;
const py = (code, input) => {
  const r = spawnSync("python3", ["-I", "-B", "-c", `import importlib.util,json,sys\ns=importlib.util.spec_from_file_location('m',${JSON.stringify(SCRIPT)});m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\n${code}`], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
};

test("script redact() gives the same result as the server's redact()", { skip: !hasPy && "python3 missing" }, () => {
  const inputs = [...FX.redact.map((r) => r.in), ...FX.cases.map((c) => c.text)];
  const out = py("print(json.dumps([m.redact(x) for x in json.load(sys.stdin)], ensure_ascii=False))", inputs);
  assert.deepEqual(out, inputs.map(redact));
});

test("script sends only known apps, redacted text, stable keys; other apps are never read", { skip: !hasPy && "python3 missing" }, () => {
  const list = [
    { packageName: "com.scb.phone", title: "SCB EASY", content: "เงินออก 120.00 บาท จากบัญชี x9876 คงเหลือ 4,880.00 บาท", when: "2026-11-27 10:00:00" },
    { packageName: "com.whatsapp", title: "Mum", content: "secret chat 500 บาท", when: "2026-11-27 10:01:00" },
    { packageName: "com.kasikorn.retail.mbanking.wap", title: "K PLUS", lines: ["เงินเข้า 10.00 บาท", "เงินเข้า 20.00 บาท"], when: "2026-11-27 10:02:00" },
  ];
  const out = py("apps=m.watched_apps()\nprint(json.dumps([[i for i in m.items_from(n,apps)] for n in json.load(sys.stdin)], ensure_ascii=False))", list);
  assert.equal(out[1].length, 0);
  assert.equal(out[0].length, 1); assert.equal(out[2].length, 2);
  const it = out[0][0];
  assert.deepEqual(Object.keys(it).sort(), ["app", "key", "posted_at", "text", "title"]);
  assert.match(it.key, /^[a-f0-9]{32}$/);
  assert.doesNotMatch(it.text, /4,880|9876/);
  assert.match(it.posted_at, /^2026-11-27T10:00:00[+-]\d\d:\d\d$/);
  const again = py("apps=m.watched_apps()\nprint(json.dumps(m.items_from(json.load(sys.stdin),apps)))", list[0]);
  assert.equal(again[0].key, it.key);
  assert.notEqual(out[2][0].key, out[2][1].key);
});

test("the script and installer hold no token or personal data", () => {
  for (const f of ["../public/android/lifeos-bank.py", "../public/android/install.sh"]) {
    const s = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.doesNotMatch(s, /[A-Za-z0-9_-]{40,}/, f);
    assert.doesNotMatch(s, /@gmail\.com/, f);
  }
});

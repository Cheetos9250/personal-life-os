import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";
import { bkkDay, addDays } from "../src/life.js";
import { handleGemini, TOOLS } from "../src/gemini.js";

const ME = "me@example.com";
const env = (db = makeD1()) => ({ DB: db, AUTH_MODE: "dev", DEV_EMAIL: ME, EXTRACT_MODE: "rules" });
async function call(e, method, path, body) {
  const url = new URL(`http://localhost${path}`);
  const req = new Request(url, { method, headers: { "content-type": "application/json", ...(method !== "GET" ? { "x-requested-with": "plos" } : {}) }, body: JSON.stringify(body) });
  const res = await handleApi(req, e, url, {});
  return { status: res.status, body: await res.json() };
}
const api = "/api/vitals", today = bkkDay(), ago = (n) => addDays(today, -n);
const food = { day: today, slot: "noon", text: "sample meal" };
const samples = {
  weight: { kg: 72.46 }, waist: { cm: 81.24 }, bp: { sys: 120, dia: 80, pulse: 70 },
  sugar: { mgdl: 90, context: "fasting" }, exercise: { type: "Walk", minutes: 20 },
  visit: { place: "Clinic", reason: "Check" }, lab: { name: "Test", value: "Negative", unit: "", ref: "Negative" }
};
const post = (e, kind, extra = {}) => call(e, "POST", api, { kind, data: samples[kind], time: "08:00", ...extra });
const list = async (e, days = 30) => (await call(e, "GET", api + "?days=" + days)).body;
const submit = (e, rows, confirm = true) => call(e, "PUT", api + "/food", { rows, confirm });

test("create, list, edit and soft delete every kind", async () => {
  const e = env();
  for (const [kind, data] of Object.entries(samples)) {
    const result = await post(e, kind, { data: { ...data, extra: "ignore" }, note: "sample" });
    assert.equal(result.status, 201);
    const { entry } = result.body, path = api + "/" + entry.id;
    const group = kind === "visit" ? "visits" : kind === "lab" ? "labs" : "entries";
    assert.deepEqual(entry, { id: entry.id, kind, day: today, time: "08:00", note: "sample",
      data: { ...data, ...({ weight: { kg: 72.5 }, waist: { cm: 81.2 } }[kind]) } });
    assert.deepEqual((await list(e))[group], [entry]);
    const changed = await call(e, "PATCH", path, { kind: "other", day: ago(1), time: "23:59", note: null });
    assert.deepEqual(changed.body.entry, { ...entry, day: ago(1), time: "23:59", note: null });
    const next = { ...data, ...({ weight: { kg: 80 }, waist: { cm: 90 }, bp: { pulse: null }, sugar: { context: "bedtime" },
      exercise: { minutes: 45 }, visit: { reason: "Review" }, lab: { value: "Positive" } }[kind]) };
    const edited = await call(e, "PATCH", path, { data: next });
    assert.deepEqual(edited.body.entry, { ...changed.body.entry, data: next });
    assert.deepEqual((await list(e))[group], [edited.body.entry]);
    assert.equal((await call(e, "PATCH", path, { day: "2025-02-31" })).status, 400);
    const refused = await call(e, "DELETE", path, {});
    assert.equal(refused.status, 428);
    assert.equal(refused.body.error, "confirmation_required");
    assert.deepEqual((await call(e, "DELETE", path, { confirm: true })).body, { ok: true });
    assert.deepEqual((await list(e))[group], []);
    assert.equal((await call(e, "PATCH", path, { note: "again" })).status, 404);
  }
  assert.equal(e.DB.raw.prepare("SELECT count(*) n FROM health_entries WHERE deleted_at IS NOT NULL").get().n, 7);
});

test("field limits, types and redacted errors", async () => {
  const e = env(), long = (n) => "x".repeat(n + 1);
  const limits = [
    ["weight","kg",20,400], ["waist","cm",30,250], ["bp","sys",50,300], ["bp","dia",30,200],
    ["bp","pulse",25,250], ["sugar","mgdl",20,800], ["exercise","minutes",1,1440]
  ];
  for (const [kind, field, min, max] of limits) {
    const data = { ...samples[kind], ...(field === "sys" ? { dia: 30 } : field === "dia" ? { sys: 300 } : {}) };
    for (const value of [min, max]) assert.equal((await post(e, kind, { data: { ...data, [field]: value } })).status, 201);
    for (const value of [min - 1, max + 1, String(min), null, true, ...(field === "kg" || field === "cm" ? [] : [min + 0.5])]) {
      if (field === "pulse" && value === null) continue;
      const r = await post(e, kind, { data: { ...data, [field]: value } });
      assert.equal(r.status, 400, field);
      assert.ok(r.body.message.includes(field));
    }
  }
  for (const [kind, field, max, required] of [
    ["exercise","type",40,true], ["visit","place",80,true], ["visit","reason",120],
    ["lab","name",60,true], ["lab","value",40,true], ["lab","unit",20], ["lab","ref",40]
  ]) {
    for (const value of [long(max), 5, null, ...(required ? ["", "  "] : [])]) {
      const r = await post(e, kind, { data: { ...samples[kind], [field]: value } });
      assert.equal(r.status, 400, field);
      assert.ok(r.body.message.includes(field));
    }
  }
  for (const sys of [79, 80]) assert.equal((await post(e, "bp", { data: { sys, dia: 80 } })).status, 400);
  for (const pulse of [null, undefined]) assert.equal((await post(e, "bp", { data: { sys: 120, dia: 80, pulse } })).status, 201);
  for (const context of ["fasting","before_meal","after_meal","bedtime","other"])
    assert.equal((await post(e, "sugar", { data: { mgdl: 80, context } })).status, 201);
  const bad = await post(e, "sugar", { data: { mgdl: 80, context: "PRIVATE_MARKER" } });
  assert.equal(bad.status, 400);
  assert.doesNotMatch(JSON.stringify(bad.body), /PRIVATE_MARKER/);
  for (const note of [long(300), false]) assert.equal((await post(e, "weight", { note })).status, 400);
  for (const data of [null, [], {}, { kg: "70" }]) assert.equal((await post(e, "weight", { data })).status, 400);
  assert.equal((await post(e, "unknown")).status, 400);
});

test("trim text before checking limits and storing labs and notes", async () => {
  const e = env(), value = "x".repeat(40), note = "y".repeat(300);
  const { status, body } = await post(e, "lab", { data: { name: " LDL ", value: " " + value + " " }, note: " " + note + " " });
  assert.equal(status, 201);
  const [lab] = (await list(e)).labs;
  assert.equal(lab.data.name, "LDL");
  assert.equal(lab.data.value, value);
  assert.equal(lab.note, note);
  await call(e, "PATCH", api + "/" + body.entry.id, { note: " \t " });
  assert.equal((await list(e)).labs[0].note, null);
});

test("calendar, time and range boundaries", async () => {
  const e = env();
  for (const day of ["1999-12-31","2024-02-31","2023-02-29","2024-13-01","2024-1-01",null,ago(-1)])
    assert.equal((await post(e, "weight", { day })).status, 400);
  for (const day of ["2000-01-01","2024-02-29"]) assert.equal((await post(e, "weight", { day })).status, 201);
  const limit = (Number(today.slice(0, 4)) + 5) + today.slice(4).replace("-02-29", "-02-28");
  for (const day of [ago(-1), limit]) assert.equal((await post(e, "visit", { day })).status, 201);
  assert.equal((await post(e, "visit", { day: addDays(limit, 1) })).status, 400);
  for (const kind of ["bp","sugar"]) for (const time of [undefined,null,"24:00","00:60","9:00","12:01:00",123])
    assert.equal((await post(e, kind, { time })).status, 400);
  assert.equal((await post(e, "weight", { time: null })).body.entry.time, null);
  for (const days of ["","0","31","030","90.0","all","30&days=90"]) assert.equal((await call(e, "GET", api + "?days=" + days)).status, 400);
  for (const n of [30,29,90,89,365,364]) await post(e, "weight", { day: ago(n) });
  for (const n of [365,364,0]) await post(e, "visit", { day: ago(n) });
  await post(e, "lab", { day: ago(500) });
  const first = (await call(e, "GET", api)).body;
  assert.equal(first.days, 30);
  for (const days of [30,90,365]) {
    const r = await list(e, days);
    assert.equal(r.from, ago(days - 1));
    assert.equal(r.today, today);
    assert.deepEqual(r.entries.map(x => x.day), [364,90,89,30,29,0].filter(n => n < days).map(ago));
    assert.deepEqual(r.visits.map(x => x.day), [ago(364),today,ago(-1),limit]);
    assert.equal(r.labs[0].day, ago(500));
  }
});

test("only the newest 200 labs, regardless of the selected range", async () => {
  const e = env();
  const insert = e.DB.raw.prepare("INSERT INTO health_entries (id,user_email,kind,day,data,created_at,updated_at) VALUES (?,?,'lab',?,?,?,?)");
  for (let n = 0; n <= 200; n++) insert.run("lab_" + n, ME, ago(500 + n), JSON.stringify(samples.lab), today, today);
  assert.deepEqual((await list(e)).labs.map(x => x.day), Array.from({ length: 200 }, (_, n) => ago(500 + n)));
});

test("food replacement, rollback, limits and water from checkins", async () => {
  const e = env(), rows = [food, { ...food, day: ago(1), slot: "order", text: "  sample meal  " }, { ...food, day: ago(31), slot: "morning" }];
  assert.equal((await submit(e, rows, false)).status, 428);
  for (let i = 0; i < 2; i++) assert.deepEqual((await submit(e, rows)).body, { total: 3 });
  for (const bad of [[], [null], Array(3001).fill(food), ...[
    { slot: "night" }, { text: "" }, { text: "a".repeat(301) }, { text: 7 }, { day: "2024-02-31" }, { day: ago(-1) }
  ].map(x => [food, { ...food, ...x }])]) assert.equal((await submit(e, bad)).status, 400);
  e.DB.raw.exec("CREATE TRIGGER fail_food BEFORE INSERT ON food_log BEGIN SELECT RAISE(ABORT,'failed'); END");
  await assert.rejects(submit(e, [food]));
  e.DB.raw.exec("DROP TRIGGER fail_food");
  assert.deepEqual((await list(e)).food, { total: 3, rows: [food, { ...rows[1], text: "sample meal" }] });
  for (const [n, water] of [[0,0],[1,5],[2,null]])
    assert.equal((await call(e, "PUT", "/api/checkin", { day: ago(n), water })).status, 200);
  // The check-in API only accepts the last seven days.
  e.DB.raw.prepare("INSERT INTO checkins (user_email,day,water,created_at,updated_at) VALUES (?,?,8,?,?)").run(ME, ago(30), today, today);
  assert.deepEqual((await list(e)).water, [{ day: ago(1), glasses: 5 }, { day: today, glasses: 0 }]);
  assert.equal((await list(e, 90)).water[0].glasses, 8);
  assert.equal((await submit(e, Array(3000).fill({ ...food, slot: "evening" }))).body.total, 3000);
  assert.equal((await list(e)).food.rows.length, 400);
});

test("3000 long Thai meals fit D1 bindings and keep their order in one batch", async () => {
  const db = makeD1();
  const rows = Array.from({ length: 3000 }, (_, i) => ({
    ...food, text: "ก".repeat(296) + String(i).padStart(4, "0").replace(/\d/g, d => "๐๑๒๓๔๕๖๗๘๙"[d])
  }));
  const { prepare, batch } = db;
  const sizes = [], batches = [];
  db.prepare = sql => {
    const statement = prepare(sql);
    const { bind } = statement;
    statement.bind = (...args) => {
      for (const arg of args) if (typeof arg === "string") sizes.push(Buffer.byteLength(arg));
      return bind(...args);
    };
    return statement;
  };
  db.batch = statements => {
    batches.push(statements.length);
    return batch(statements);
  };
  assert.equal((await submit(env(db), rows)).body.total, 3000);
  assert.deepEqual(batches, [7]);
  assert.ok(Math.max(...sizes) <= 2_000_000);
  const stored = db.raw.prepare("SELECT text FROM food_log ORDER BY rowid").all();
  assert.deepEqual(stored.map(r => r.text), rows.map(r => r.text));
});

test("user isolation, personal export and value-free activity", async () => {
  const e = env(), other = { ...e, DEV_EMAIL: "other@example.com" };
  const { entry } = (await post(e, "exercise", { note: "PRIVATE_MARKER" })).body;
  await submit(e, [food]);
  const path = api + "/" + entry.id;
  assert.deepEqual((await list(other)).entries, []);
  assert.deepEqual((await list(other)).food, { total: 0, rows: [] });
  assert.equal((await call(other, "PATCH", path, { note: "changed" })).status, 404);
  assert.equal((await call(other, "DELETE", path, { confirm: true })).status, 404);
  await submit(other, [{ ...food, text: "other" }]);
  assert.deepEqual((await list(e)).entries, [entry]);
  const out = (await call(e, "GET", "/api/export")).body;
  assert.equal(out.health_entries.length, 1);
  assert.equal(out.health_entries[0].note, entry.note);
  assert.deepEqual(out.food_log, [{ user_email: ME, ...food }]);
  const logs = out.activity_log;
  assert.ok(logs.some(x => x.entity_id === entry.id));
  assert.ok(logs.every(x => x.detail_json === null));
  assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_MARKER|sample meal|Walk|08:00/);
});

test("no health or food markers in Gemini tools, sheets, summaries or digests even with private sharing on", async () => {
  const e = { ...env(), GEMINI_SHARE_PRIVATE: "on", GEMINI_READ_TOKEN: "test-only-".repeat(5) };
  for (const kind of Object.keys(samples))
    assert.equal((await post(e, kind, { note: "PRIVATE_MARKER_" + kind })).status, 201);
  await submit(e, [{ ...food, text: "PRIVATE_MARKER_food" }]);
  const stored = JSON.stringify(await list(e));
  for (const kind of [...Object.keys(samples), "food"]) assert.ok(stored.includes("PRIVATE_MARKER_" + kind));
  for (const path of ["/api/summary", ...["morning","evening","week"].map(k => "/api/digest?kind=" + k)]) {
    const r = await call(e, "GET", path);
    assert.equal(r.status, 200);
    assert.doesNotMatch(JSON.stringify(r.body), /PRIVATE_MARKER/, path);
  }
  async function gem(path, body) {
    const url = new URL("http://localhost/gemini/" + path);
    const req = new Request(url, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + e.GEMINI_READ_TOKEN }, body: JSON.stringify(body) });
    const res = await handleGemini(req, e, url, ME);
    assert.equal(res.status, 200);
    const output = await res.text();
    assert.doesNotMatch(output, /PRIVATE_MARKER/, path);
    return output;
  }
  await gem("summary");
  await gem("export");
  for (const { name } of TOOLS) {
    const output = await gem("mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } });
    assert.ok(JSON.parse(output).result?.content, name);
  }
});

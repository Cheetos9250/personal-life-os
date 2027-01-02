import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseFoodLog, stats, splitSugar, splitBP, weeklyExercise, chartGeometry, doctorSheet, initHealthUI } from "../public/health.js";

test("food tables, aliases, escaped pipes, dates and deduplication", () => {
  const text = [
    "| วันที่ | เช้า | กลางวัน | เย็น |",
    "| --- | --- | --- | --- |",
    "| 2026-02-01 | [[a|Toast]] | | Rice \\| soup |",
    "| 2026-02-01 | Toast | | |",
    "| 2026-02-31 | Skip | | |",
    "| 01/02/2026 | Skip | | |",
    "",
    "วันที่ | ร้าน | รายการ",
    "2026-02-02 | [[Cafe]] | Tea",
    "2026-02-03 | Cafe | ",
    "2026-02-04 | Cafe | " + "a".repeat(310)
  ].join("\r\n");
  assert.deepEqual(parseFoodLog(text), [
    { day: "2026-02-01", slot: "morning", text: "Toast" },
    { day: "2026-02-01", slot: "evening", text: "Rice | soup" },
    { day: "2026-02-02", slot: "order", text: "Tea (Cafe)" },
    { day: "2026-02-04", slot: "order", text: "a".repeat(300) }
  ]);
  assert.deepEqual(parseFoodLog("2026-02-01 | A | B"), []);
  assert.deepEqual(parseFoodLog("วันที่|เช้า|กลางวัน|เย็น\n2026-02-01|A\\|B||C\\|"), [
    { day: "2026-02-01", slot: "morning", text: "A|B" },
    { day: "2026-02-01", slot: "evening", text: "C|" }
  ]);
});

test("statistics use the last reading and include zeros", () => {
  assert.equal(stats([]), null);
  assert.deepEqual(stats([0, 6, 3]), { latest: 3, average: 3, min: 0, max: 6, count: 3 });
});

test("sugar contexts stay separate and noon belongs to the afternoon", () => {
  const a = { kind: "sugar", data: { context: "fasting" } };
  const b = { kind: "sugar", data: { context: "bedtime" } };
  const c = { kind: "bp", time: "11:59" }, d = { kind: "bp", time: "12:00" };
  assert.deepEqual(splitSugar([a, c, b, a]), { fasting: [a, a], bedtime: [b] });
  assert.deepEqual(splitBP([a, c, b, d]), { morning: [c], evening: [d] });
});

test("weekly minutes use Monday and include multiple sessions", () => {
  const exercise = (day, minutes) => ({ kind: "exercise", day, data: { minutes } });
  assert.deepEqual(weeklyExercise([exercise("2026-12-27", 10), exercise("2026-12-28", 20), exercise("2027-01-01", 15)]),
    [{ day: "2026-12-21", value: 10 }, { day: "2026-12-28", value: 35 }]);
});

test("chart geometry handles empty, single and equal points and uses time gaps", () => {
  const point = (time, value = 5) => ({ day: "2026-01-01", time, value });
  assert.deepEqual(chartGeometry([[]], 300).series, []);
  const one = chartGeometry([[point("08:00")]], 300);
  assert.equal(one.ticks.length, 3);
  assert.ok(Number.isFinite(one.series[0][0].y));
  const { series: [[a, b, c]], ticks } = chartGeometry([[point("08:00"), point("09:00"), point("12:00")]], 300);
  assert.equal(a.y, c.y);
  assert.equal(c.x - b.x, 3 * (b.x - a.x));
  assert.ok(ticks[0].value > 0);
  const bars = chartGeometry([[point("08:00", 0), point("09:00", 3)]], 300, true);
  assert.equal(bars.ticks[0].value, 0);
  assert.ok(bars.barWidth <= 24);
  assert.equal(bars.series[0][0].x - bars.barWidth / 2, bars.left);
  assert.equal(bars.series[0][1].x + bars.barWidth / 2, bars.right);
});

test("the sheet rounds a weight average at the half-tenth boundary", () => {
  const day = "2026-01-01";
  const sheet = weights => {
    const entries = weights.map(kg => ({ kind: "weight", day, data: { kg } }));
    return doctorSheet({ entries, water: [], labs: [], visits: [], days: 30, today: day, from: "2025-12-03" }, String);
  };
  assert.match(sheet([64.1, 64.1, 64.1, 64.3]), /<td>64.3<\/td><td>64.2<\/td>/);
  assert.match(sheet(Array.from({ length: 44 }, (_, i) => i % 2 ? 70.1 : 70)), /<td>70.1<\/td><td>70.1<\/td>/);
});

test("weekly charts describe the plotted weeks in the visible text and SVG", async t => {
  const days = ["2026-12-28", "2026-12-29", "2027-01-04"];
  const data = {
    days: 365, visits: [], labs: [], food: { rows: [], total: 0 },
    entries: days.map((day, i) => ({ day, kind: "exercise", data: { minutes: [10, 20, 40][i] } })),
    water: days.map((day, i) => ({ day, glasses: [2, 6, 8][i] }))
  };
  const charts = [{ dataset: { chart: 0 } }, { dataset: { chart: 1 } }];
  const root = {
    querySelector: () => ({ insertAdjacentHTML() {}, querySelector() {} }),
    querySelectorAll: () => charts,
    addEventListener() {},
    contains: () => true
  };
  globalThis.document = { querySelector: () => root, body: { classList: { remove() {} } } };
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    disconnect() {}
    observe(target) { this.callback([{ target, contentRect: { width: 300 } }]); }
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  });
  const ui = initHealthUI({ api: async () => data, esc: String, isLocked: () => false });
  await ui.load();
  assert.ok(root.innerHTML.includes("Latest 8 · Average 6 · 4–8 glasses · 2 weeks"));
  assert.ok(root.innerHTML.includes("Latest 40 · Average 35 · 30–40 min · 2 weeks"));
  assert.ok(charts[0].innerHTML.includes('aria-label="Water · Weekly average · Latest 8 · Average 6 · Range 4–8 · glasses · 2 weeks"'));
  assert.ok(charts[1].innerHTML.includes('aria-label="Exercise · Weekly total · Latest 40 · Average 35 · Range 30–40 · min · 2 weeks"'));
  data.entries.pop();
  await ui.load();
  assert.ok(root.innerHTML.includes("30–30 min · 1 week<"));
  assert.ok(charts[1].innerHTML.includes('min · 1 week"'));
});

test("the sheet escapes text, groups tests and limits the latest results to eight", () => {
  const day = "2026-01-01";
  const labs = Array.from({ length: 9 }, (_, i) => ({ day, data: { name: "Test " + i, value: "A", unit: "", ref: "" } }));
  labs.push({ day, data: { ...labs[0].data, name: "TEST 0", value: "B" } });
  const sheet = doctorSheet({ entries: [], water: [], labs, days: 30, today: day, from: "2025-12-03",
    visits: [{ day, note: "<b>?", data: { place: "X", reason: "" } }] }, s => String(s ?? "").replaceAll("<", "&lt;"));
  assert.match(sheet, /และอีก 1 รายการ/);
  assert.match(sheet, /B · 1 ม.ค. 2026/);
  assert.match(sheet, /&lt;b>\?/);
});

test("the sheet labels only the two blood pressure lines in colour order", () => {
  const day = "2026-01-01";
  const entries = [{ kind: "bp", day, time: "08:00", data: { sys: 120, dia: 80 } }, { kind: "weight", day, data: { kg: 60 } }];
  const sheet = doctorSheet({ entries, water: [], labs: [], visits: [], days: 30, today: day, from: "2025-12-03" }, String);
  assert.match(sheet, /<b>ความดัน<\/b><span class="health-key"><span>ตัวบน<\/span> <span>ตัวล่าง<\/span>/);
  assert.equal(sheet.split("health-key").length, 2);
  assert.match(sheet, /stroke="var\(--c2\)".*stroke="var\(--c1\)"/);
});

test("health.js avoids regex lookbehind on older Safari", () => {
  assert.ok(!readFileSync(new URL("../public/health.js", import.meta.url), "utf8").includes("(?<"));
});

test("all imports and API paths are relative", () => {
  for (const file of ["health.js", "app.js"]) {
    const source = readFileSync(new URL("../public/" + file, import.meta.url), "utf8");
    for (const [, path] of source.matchAll(/^\s*import\s+(?:[^;]*?\sfrom\s+)?["']([^"']+)["']/gm))
      assert.match(path, /^\.\//);
    assert.doesNotMatch(source, /["'`]\/api\//);
  }
});

// Health — keep all readings, drafts and report data in memory.
const DAY = 86400000;
const stamp = ({ day, time }) => Date.parse(day + "T" + (time || "00:00") + "Z");
const clock = () => new Date(Date.now() + 7 * 3600000).toISOString();
const date = (day, options = { day: "numeric", month: "short", year: "numeric" }) =>
  new Date(day).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
const thaiDate = (day, year = true) => new Date(day).toLocaleDateString("th-TH-u-ca-gregory",
  { day: "numeric", month: "short", year: year ? "numeric" : undefined, timeZone: "UTC" });
const labels = { weight: "Weight", waist: "Waist", bp: "Blood pressure", sugar: "Sugar", water: "Water", exercise: "Exercise", visit: "Doctor visit", lab: "Lab result" };
const contexts = { fasting: "Fasting", before_meal: "Before meal", after_meal: "After meal", bedtime: "Bedtime", other: "Other" };
const thai = { fasting: "ก่อนอาหารเช้า", before_meal: "ก่อนอาหาร", after_meal: "หลังอาหาร", bedtime: "ก่อนนอน", other: "อื่น ๆ" };
const slots = { morning: "Morning", noon: "Noon", evening: "Evening", order: "Order" };

export function parseFoodLog(text) {
  const rows = [], seen = new Set();
  let table;
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("|")) { table = null; continue; }
    const row = line.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1")
      .replace(/\[\[([^\]]+)\]\]/g, (_, link) => link.split(/\\?\|/).pop());
    const cells = [];
    let start = 0;
    for (let i = 0; i <= row.length; i++) {
      if (i === row.length || (row[i] === "|" && row[i - 1] !== "\\")) {
        cells.push(row.slice(start, i).replace(/\\\|/g, "|").trim());
        start = i + 1;
      }
    }
    const header = cells.join("|");
    if (header === "วันที่|เช้า|กลางวัน|เย็น" || header === "วันที่|ร้าน|รายการ") {
      table = cells.length;
      continue;
    }
    const [day, a, b, c] = cells;
    if (!table || cells.length !== table || !/^\d{4}-\d\d-\d\d$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) continue;
    const meals = table === 4 ? { morning: a, noon: b, evening: c } : { order: b && (a ? `${b} (${a})` : b) };
    for (const [slot, meal] of Object.entries(meals)) {
      if (!meal) continue;
      const row = { day, slot, text: meal.slice(0, 300) };
      const key = JSON.stringify(row);
      if (!seen.has(key)) { seen.add(key); rows.push(row); }
    }
  }
  return rows;
}

export function stats(values) {
  if (!values.length) return null;
  return { latest: values.at(-1), average: values.reduce((a, b) => a + b, 0) / values.length,
    min: Math.min(...values), max: Math.max(...values), count: values.length };
}

export function splitSugar(entries) {
  const groups = {};
  for (const e of entries) if (e.kind === "sugar") (groups[e.data.context] ??= []).push(e);
  return groups;
}

export function splitBP(entries) {
  const morning = [], evening = [];
  for (const e of entries) if (e.kind === "bp") (e.time < "12:00" ? morning : evening).push(e);
  return { morning, evening };
}

function weeks(rows, value, average) {
  const groups = new Map();
  for (const row of rows) {
    const d = new Date(row.day);
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    const day = d.toISOString().slice(0, 10);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day).push(value(row));
  }
  return Array.from(groups, ([day, values]) => ({ day, value: values.reduce((a, b) => a + b, 0) / (average ? values.length : 1) }));
}

export const weeklyExercise = entries => weeks(entries.filter(e => e.kind === "exercise"), e => e.data.minutes, false);

const round = n => Math.round(n * 10 + 1e-6) / 10;
const points = (rows, key) => rows.map(({ day, time, data }) => ({ day, time, value: data[key] }));
const bpLines = rows => [points(rows, "sys"), points(rows, "dia")];
const describe = lines => {
  const summaries = lines.map(line => stats(line.map(p => p.value)));
  const pair = key => summaries.map(s => round(s[key])).join("/");
  return { latest: pair("latest"), average: pair("average"), range: pair("min") + "–" + pair("max"), count: summaries[0].count };
};

export function chartGeometry(lines, width, bars = false, height = 144) {
  const all = lines.flat();
  if (!all.length) return { ticks: [], series: [], barWidth: 0 };
  const values = all.map(p => p.value), times = all.map(stamp);
  const first = Math.min(...times), span = Math.max(...times) - first;
  const low = bars ? 0 : Math.min(...values), high = Math.max(...values);
  const raw = (high - low || 2) / 2;
  const scale = 10 ** Math.floor(Math.log10(raw));
  let step = Math.max(.1, [1, 2, 2.5, 5, 10].map(n => n * scale).find(n => n >= raw));
  let base = Math.floor(low / step) * step;
  if (base + 2 * step < high) { step *= 2; base = Math.floor(low / step) * step; }
  if (!bars && low === high) base = low - step;
  const left = 42, right = width - 14, bottom = height - 22, top = 10;
  const y = n => bottom - (n - base) * (bottom - top) / (2 * step);
  const position = p => span ? (stamp(p) - first) / span : .5;
  const gaps = lines[0].slice(1).map((p, i) => (position(p) - position(lines[0][i])) * (right - left));
  const barWidth = Math.max(.5, Math.min(24, ...gaps.map(g => g - 2)));
  const inset = bars ? barWidth / 2 : 0;
  const x = p => left + inset + (right - left - 2 * inset) * position(p);
  const series = lines.map(line => line.map(p => ({ ...p, x: x(p), y: y(p.value) })));
  return { ticks: [0, 1, 2].map(i => ({ value: round(base + step * i), y: y(base + step * i) })),
    series, left, right, bottom, barWidth };
}

function trends({ entries, water, days }) {
  const charts = [];
  const add = (title, unit, lines, bars = false, weekly = false) => {
    if (lines[0].length) charts.push({ title, unit, lines, bars, weekly, summary: describe(lines) });
  };
  for (const [kind, key] of [["weight", "kg"], ["waist", "cm"]])
    add(labels[kind], key, [points(entries.filter(e => e.kind === kind), key)]);
  add(labels.bp, "mmHg", bpLines(entries.filter(e => e.kind === "bp")));
  for (const [key, rows] of Object.entries(splitSugar(entries))) add("Sugar · " + contexts[key], "mg/dL", [points(rows, "mgdl")]);
  const glasses = water.map(({ day, glasses }) => ({ day, value: glasses }));
  add(days === 365 ? "Water · Weekly average" : "Water", "glasses", [days === 365 ? weeks(water, w => w.glasses, true) : glasses], true, days === 365);
  add("Exercise · Weekly total", "min", [weeklyExercise(entries)], true, true);
  return charts;
}

const countLabel = ({ weekly, summary: { count } }) => `${count} ${weekly ? "week" : "reading"}${count === 1 ? "" : "s"}`;

function chartSVG(chart, width, esc, paper = false) {
  const height = paper ? 90 : 144;
  const { ticks, series, left, right, bottom, barWidth } = chartGeometry(chart.lines, width, chart.bars, height);
  const { latest, average, range } = chart.summary;
  const summary = paper ? `${chart.title} ${latest} ${chart.unit}` :
    `${chart.title} · Latest ${latest} · Average ${average} · Range ${range} · ${chart.unit} · ${countLabel(chart)}`;
  const grid = ticks.map(t => `<path d="M${left} ${t.y}H${right}" stroke="var(--line-soft)"/><text x="${left - 6}" y="${t.y + 4}" text-anchor="end">${t.value}</text>`).join("");
  const line = series[0], first = line[0], last = line.at(-1);
  const axis = (p, anchor) => `<text x="${p.x}" y="${height - 3}" text-anchor="${anchor}">${paper ? thaiDate(p.day, false) : date(p.day, { day: "numeric", month: "short" })}</text>`;
  const marks = series.map((items, i) => {
    const color = i === 0 && series.length > 1 ? "var(--c2)" : "var(--c1)";
    if (chart.bars) return items.map(p => {
      const x = p.x - barWidth / 2, r = Math.min(4, barWidth / 2, bottom - p.y);
      return `<path fill="${color}" d="M${x} ${bottom}V${p.y + r}q0 -${r} ${r} -${r}h${barWidth - 2*r}q${r} 0 ${r} ${r}V${bottom}Z"/>`;
    }).join("");
    const path = items.map(p => p.x + "," + p.y).join(" ");
    const dots = (items.length > 40 ? [items.at(-1)] : items).map(p =>
      `<circle cx="${p.x}" cy="${p.y}" r="4" stroke="var(--panel)" stroke-width="2" fill="${color}"/>`).join("");
    return `<polyline points="${path}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${dots}`;
  }).join("");
  const targets = paper ? "" : line.map((p, i) => {
    const value = series.map(items => round(items[i].value)).join("/");
    const label = esc(`${date(p.day)} ${p.time || ""} · ${value} ${chart.unit}`);
    const start = i ? (line[i-1].x + p.x) / 2 : 0, end = i + 1 < line.length ? (line[i+1].x + p.x) / 2 : width;
    return `<rect tabindex="${i ? -1 : 0}" data-point="${label}" aria-label="${label}" x="${start}" width="${Math.max(1, end - start)}" height="${bottom}" fill="transparent"/>`;
  }).join("");
  return `<svg width="${width}" height="${height}" role="img" aria-label="${esc(summary)}">${grid}${marks}
    ${first.x === last.x ? axis(first, "middle") : axis(first, "start") + axis(last, "end")}${targets}</svg>`;
}

function latestLabs(labs) {
  const tests = new Map();
  for (const lab of labs) {
    const name = lab.data.name.toLowerCase();
    if (!tests.has(name)) tests.set(name, { latest: lab });
    else tests.get(name).previous ??= lab;
  }
  return [...tests.values()];
}

function labTable(labs, esc, paper) {
  const tests = latestLabs(labs);
  const showDate = paper ? thaiDate : date;
  const value = e => esc((e.data.value + " " + e.data.unit).trim());
  const rows = tests.slice(0, paper ? 8 : tests.length).map(({ latest, previous }) =>
    `<tr><th scope="row">${esc(latest.data.name)}</th><td>${value(latest)}</td><td>${esc(latest.data.ref)}</td><td>${showDate(latest.day)}</td>
    <td>${previous ? value(previous) + " · " + showDate(previous.day) : "–"}</td></tr>`).join("");
  return `<table class="health-labs"><thead><tr>${paper ? "<th>รายการ</th><th>ล่าสุด</th><th>ช่วงอ้างอิง</th><th>วันที่</th><th>ครั้งก่อน</th>" :
    '<th>Test</th><th>Latest</th><th>Report range</th><th>Date</th><th>Previous</th>'}</tr></thead><tbody>${rows}</tbody></table>
    ${paper && tests.length > 8 ? "และอีก " + (tests.length - 8) + " รายการ" : ""}`;
}

const nextVisit = ({ visits, today }) => visits.find(v => v.day >= today);

export function doctorSheet(data, esc) {
  const { entries, water, labs, days, from, today } = data;
  const { morning, evening } = splitBP(entries), sugars = splitSugar(entries);
  const bp = entries.filter(e => e.kind === "bp");
  const get = (kind, key) => points(entries.filter(e => e.kind === kind), key);
  const weight = get("weight", "kg"), fasting = points(sugars.fasting || [], "mgdl");
  const row = (name, lines) => {
    if (!lines[0].length) return "";
    const s = describe(lines);
    return `<tr><th scope="row">${name}</th><td>${s.latest}</td><td>${s.average}</td><td>${s.range}</td><td>${s.count}</td></tr>`;
  };
  const readings = row("น้ำหนัก (kg)", [weight]) + row("รอบเอว (cm)", [get("waist", "cm")]) +
    row("ความดัน ช่วงเช้า (mmHg)", bpLines(morning)) + row("ความดัน ช่วงเย็น (mmHg)", bpLines(evening)) +
    row("ชีพจร (ครั้ง/นาที)", [get("bp", "pulse").filter(p => p.value != null)]) +
    Object.entries(sugars).map(([key, rows]) => row("น้ำตาล" + thai[key] + " (mg/dL)", [points(rows, "mgdl")])).join("");
  const exercise = entries.filter(e => e.kind === "exercise");
  const total = exercise.reduce((n, e) => n + e.data.minutes, 0);
  const types = new Map();
  for (const { data: { type, minutes } } of exercise) types.set(type, (types.get(type) || 0) + minutes);
  const main = [...types].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([type]) => esc(type)).join(", ");
  const graphs = [["ความดัน", "mmHg", bpLines(bp)], ["น้ำหนัก", "kg", [weight]], ["น้ำตาลก่อนอาหารเช้า", "mg/dL", [fasting]]]
    .filter(([, , lines]) => lines[0].length).map(([title, unit, lines]) =>
      `<div><b>${title}</b>${lines.length === 2 ? '<span class="health-key"><span>ตัวบน</span> <span>ตัวล่าง</span></span>' : ""}
      ${chartSVG({ title, unit, lines, summary: describe(lines) }, 212, esc, true)}</div>`).join("");
  const visit = nextVisit(data);
  return `<article id="healthReport" lang="th">
    <h2>สรุปสุขภาพจากการจดที่บ้าน</h2>
    <div>ชื่อ ____________________________　ช่วง ${thaiDate(from)} – ${thaiDate(today)} (${days} วัน)　พิมพ์วันที่ ${thaiDate(clock().slice(0, 10))}</div>
    ${readings ? `<table><thead><tr><th>รายการ</th><th>ล่าสุด</th><th>เฉลี่ย</th><th>ต่ำสุด–สูงสุด</th><th>จำนวนครั้ง</th></tr></thead><tbody>${readings}</tbody></table>` : ""}
    ${exercise.length ? `<div><b>ออกกำลังกาย</b> ${exercise.length} ครั้ง รวม ${total} นาที · ${round(total * 7 / days)} นาทีต่อสัปดาห์ · ${main}</div>` : ""}
    ${water.length ? `<div><b>ดื่มน้ำ</b> เฉลี่ย ${round(stats(water.map(w => w.glasses)).average)} แก้วต่อวัน จาก ${water.length} วันที่จด</div>` : ""}
    ${graphs ? `<div class="health-graphs">${graphs}</div>` : ""}
    ${labs.length ? "<b>ผลแล็บล่าสุด</b>" + labTable(labs, esc, true) : ""}
    ${visit ? `<div><b>นัดครั้งถัดไป</b> ${thaiDate(visit.day)} ${esc(visit.time)} · ${esc(visit.data.place)} ${esc(visit.data.reason)}
      ${visit.note ? `<div><b>คำถามที่อยากถามหมอ</b> ${esc(visit.note)}</div>` : ""}</div>` : ""}
    <footer>จดเองที่บ้าน ไม่ใช่การวินิจฉัย</footer></article>`;
}

function form(kind, entry, today, glasses, esc) {
  if (kind === "water") return `<div class="ck-row"><span class="why">Today</span><div class="stepper">
    <button type="button" class="icon-btn" data-water="-1" aria-label="One glass less" ${glasses ? "" : "disabled"}>−</button>
    <strong>${glasses}</strong><span class="why">glass${glasses === 1 ? "" : "es"}</span>
    <button type="button" class="icon-btn" data-water="1" aria-label="One more glass" ${glasses >= 30 ? "disabled" : ""}>+</button></div></div>`;
  const data = entry?.data || {};
  const field = (key, label, attrs, value = data[key]) =>
    `<label>${label}<input name="${key}" ${attrs} value="${esc(value)}"></label>`;
  const number = (key, label, min, max, step = 1, required = true) => field(key, label,
    `type="number" min="${min}" max="${max}" step="${step}" inputmode="${step === 1 ? "numeric" : "decimal"}" ${required ? "required" : ""}`);
  const text = (key, label, max, required = false, value) => field(key, label, `maxlength="${max}" ${required ? "required" : ""}`, value);
  const fields = {
    weight: () => number("kg", "Weight (kg)", 20, 400, .1),
    waist: () => number("cm", "Waist (cm)", 30, 250, .1),
    bp: () => number("sys", "Systolic (mmHg)", 50, 300) + number("dia", "Diastolic (mmHg)", 30, 200) + number("pulse", "Pulse (bpm)", 25, 250, 1, false),
    sugar: () => number("mgdl", "Sugar (mg/dL)", 20, 800) + `<label>Context<select name="context">${Object.entries(contexts).map(([key, label]) =>
      `<option value="${key}" ${data.context === key ? "selected" : ""}>${label}</option>`).join("")}</select></label>`,
    exercise: () => field("type", "Type", 'list="exerciseTypes" required maxlength="40"', data.type ?? "Badminton") +
      '<datalist id="exerciseTypes"><option>Badminton</option><option>Walking</option><option>Running</option><option>Gym</option></datalist>' + number("minutes", "Duration (min)", 1, 1440),
    visit: () => text("place", "Place", 80, true) + text("reason", "Reason", 120),
    lab: () => text("name", "Test", 60, true) + text("value", "Result", 40, true) + text("unit", "Unit", 20) + text("ref", "Report range", 40)
  };
  return `<form class="calm" autocomplete="off"><div class="form-line">${fields[kind]()}
    ${field("day", "Day", `type="date" required min="2000-01-01" ${kind === "visit" ? "" : 'max="' + today + '"'}`, entry?.day ?? today)}
    ${field("time", "Time", 'type="time" ' + (["bp", "sugar"].includes(kind) ? "required" : ""), entry ? entry.time : clock().slice(11, 16))}
    </div><label>${kind === "visit" ? "Questions for the doctor" : "Note"} (optional)<textarea name="note" maxlength="300" rows="2">${esc(entry?.note)}</textarea></label>
    <div class="quick-row"><button class="btn primary" type="submit">${entry ? "Save changes" : "Save"}</button>
    ${entry ? '<button class="btn quiet" type="button" data-cancel>Cancel edit</button>' : ""}</div></form>`;
}

function entryText({ kind, data: d }) {
  if (kind === "bp") return `${d.sys}/${d.dia} mmHg${d.pulse ? " · " + d.pulse + " bpm" : ""}`;
  if (kind === "weight") return d.kg + " kg";
  if (kind === "waist") return d.cm + " cm";
  if (kind === "sugar") return d.mgdl + " mg/dL · " + contexts[d.context];
  return d.type + " · " + d.minutes + " min";
}

const chips = (key, choices, selected) => `<div class="chips">${Object.entries(choices).map(([value, label]) =>
  `<button type="button" class="chip ${value == selected ? "active" : ""}" data-${key}="${value}" aria-pressed="${value == selected}">${label}</button>`).join("")}</div>`;
const card = (title, body) => `<section class="card"><h2 class="card-title">${title}</h2>${body}</section>`;

export function initHealthUI({ api, esc, toast, isLocked }) {
  const root = document.querySelector("#view-health"), $ = s => root.querySelector(s);
  let data, edit, draft, kind = "bp", days = 30, limit = 20, ticket = 0, busy = false;
  const focus = selector => $(selector).focus({ preventScroll: true });
  const fresh = () => { const t = ++ticket; return () => t === ticket && !isLocked(); };
  const actions = e => `<details class="more"><summary aria-label="Actions">•••</summary>
    <button class="btn small quiet" data-edit="${esc(e.id)}">Edit</button>
    <button class="btn small quiet" data-delete="${esc(e.id)}">Delete</button></details>`;
  const line = (e, title, extra = "") => `<li><div class="form-line"><b>${esc(title)}</b><span class="why">${esc(e.time)}</span>${actions(e)}</div>
    ${extra}${e.note ? `<div class="health-note">${esc(e.note)}</div>` : ""}</li>`;
  const ranges = { 30: "30 days", 90: "90 days", 365: "1 year" };
  const observer = new ResizeObserver(items => {
    for (const { target, contentRect } of items) {
      const width = Math.floor(contentRect.width);
      if (width && root.contains(target) && target.firstChild?.getAttribute("width") !== String(width))
        target.innerHTML = chartSVG(target.chart, width, esc);
    }
  });

  function renderForm(reset = true) {
    const add = $("#healthAdd");
    add.innerHTML = chips("kind", labels, kind);
    if (!reset && draft) {
      add.append(draft);
      return;
    }
    const today = clock().slice(0, 10);
    const glasses = data.water.find(w => w.day === today)?.glasses ?? 0;
    add.insertAdjacentHTML("beforeend", form(kind, edit, today, glasses, esc));
    draft = add.querySelector("form");
  }
  function renderHistory() {
    let day;
    const rows = data.entries.slice().reverse().slice(0, limit).map(e => {
      const header = day === e.day ? "" : `<li class="why">${date(e.day)}</li>`;
      day = e.day;
      return header + line(e, labels[e.kind] + " · " + entryText(e));
    }).join("");
    $("#healthHistory").innerHTML = rows ? `<ul class="plain">${rows}</ul>` +
      (limit < data.entries.length ? '<button class="btn" data-more>Show more</button>' : "") : '<p class="empty">No entries yet.</p>';
  }
  function render() {
    observer.disconnect();
    const { today, visits, labs, food } = data;
    const visit = nextVisit(data);
    const wait = visit && (Date.parse(visit.day) - Date.parse(today)) / DAY;
    const next = visit ? `Next visit: ${date(visit.day, { weekday: "short", day: "numeric", month: "short" }).replace(",", "")} · ${esc(visit.data.place)} · ${wait ? "in " + wait + (wait === 1 ? " day" : " days") : "today"}` : "";
    const charts = trends(data);
    const graphs = charts.map((chart, i) => {
      const { title, unit, summary: s, lines } = chart;
      return `<div class="health-chart"><b>${title}</b>
      ${lines.length === 2 ? '<div class="health-key"><span>Systolic</span> <span>Diastolic</span></div>' : ""}
      <div class="why">Latest ${s.latest} · Average ${s.average} · ${s.range} ${unit} · ${countLabel(chart)}</div>
      <div data-chart="${i}"></div><output hidden></output></div>`;
    }).join("");
    const results = labs.map(e => line(e, `${e.data.name} · ${e.data.value} ${e.data.unit} · ${date(e.day)}`)).join("");
    const appointments = (title, rows) => rows.length ? `<h3>${title}</h3><ul class="plain">${rows.map(e =>
      line(e, date(e.day) + " · " + e.data.place, `<div>${esc(e.data.reason)}</div>`)).join("")}</ul>` : "";
    const dates = [...new Set(food.rows.map(r => r.day))].slice(0, 7);
    const meals = dates.map(day => `<li><b>${date(day)}</b>${food.rows.filter(r => r.day === day).map(r =>
      `<div>${slots[r.slot]} · ${esc(r.text)}</div>`).join("")}</li>`).join("");
    root.innerHTML = `<div class="form-line health-top"><span>${next}</span><button class="btn" data-report="30">Summary for doctor</button></div>
      ${card("Add", '<div id="healthAdd"></div>')}
      ${card("Trends", chips("days", ranges, days) + (graphs || '<p class="empty">Your trends will appear here as you add readings.</p>'))}
      ${labs.length ? card("Lab results", `<div class="health-scroll">${labTable(labs, esc, false)}</div>
        <details><summary>All results (${labs.length})</summary><ul class="plain">${results}</ul></details>`) : ""}
      ${visits.length ? card("Doctor visits", appointments("Upcoming", visits.filter(e => e.day >= today)) + appointments("Past", visits.filter(e => e.day < today).reverse())) : ""}
      ${card("History", '<div id="healthHistory"></div>')}
      ${card("Food log", `<label>Import Food Log (.md)<input type="file" accept=".md" data-food></label>
        <p class="why">${food.total} saved meals</p><ul class="plain">${meals}</ul>`)}`;
    renderForm(false);
    renderHistory();
    root.querySelectorAll("[data-chart]").forEach(el => { el.chart = charts[el.dataset.chart]; observer.observe(el); });
  }

  async function load() {
    if (busy) return;
    const valid = fresh();
    try {
      const result = await api("api/vitals?days=" + days);
      if (valid()) { data = result; edit = draft = null; back(); }
    } catch (e) { if (valid()) throw e; }
  }
  function showReport(result) {
    observer.disconnect();
    document.body.classList.add("health-print");
    root.innerHTML = `<div class="form-line health-toolbar"><button class="btn" data-back>Back</button>
      ${chips("report", { 30: ranges[30], 90: ranges[90] }, result.days)}<button class="btn primary" data-print>Print or save PDF</button></div>
      <div class="health-scroll">${doctorSheet(result, esc)}</div>`;
    root.scrollIntoView();
  }
  function back() {
    document.body.classList.remove("health-print");
    render();
  }
  function clear() {
    ticket++;
    observer.disconnect();
    root.replaceChildren();
    document.body.classList.remove("health-print");
    data = edit = draft = null;
    limit = 20;
    busy = false;
    root.inert = false;
  }
  async function run(button, task) {
    if (busy || isLocked()) return;
    busy = root.inert = button.disabled = true;
    const valid = fresh();
    let target;
    try { target = await task(valid); }
    catch (e) { if (valid()) toast(e.message); }
    finally {
      if (valid()) {
        busy = root.inert = button.disabled = false;
        if (target) focus(target);
      }
    }
  }
  async function save(valid, path, method, body, message, reset = false) {
    const result = await api(path, { method, body });
    if (!valid()) return;
    if (result?.error) throw new Error(result.message || result.error);
    toast(message);
    if (method === "POST") limit = 20;
    if (reset) {
      edit = null;
      renderForm();
    }
    const updated = await api("api/vitals?days=" + days);
    if (valid()) { data = updated; render(); }
  }

  root.addEventListener("submit", e => {
    e.preventDefault();
    const { day, time, note, ...fields } = Object.fromEntries(new FormData(e.target));
    for (const input of e.target.querySelectorAll('input[type="number"]')) fields[input.name] = input.value ? input.valueAsNumber : null;
    const body = { day, time: time || null, note: note || null, data: fields };
    if (!edit) body.kind = kind;
    run(e.submitter || $('button[type="submit"]'), valid => save(valid,
      edit ? "api/vitals/" + encodeURIComponent(edit.id) : "api/vitals", edit ? "PATCH" : "POST", body, "Saved", true));
  });
  root.addEventListener("change", e => {
    if (!e.target.matches("[data-food]") || !e.target.files.length) return;
    const file = e.target.files[0];
    e.target.value = "";
    run(e.target, async valid => {
      const rows = parseFoodLog(await file.text());
      if (!valid()) return;
      if (!rows.length) return toast("No meals found.");
      if (confirm(`Found ${rows.length} meals. Replace the ${data.food.total} saved now?`))
        await save(valid, "api/vitals/food", "PUT", { rows, confirm: true }, "Food log imported");
    });
  });
  root.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || busy) return;
    const d = b.dataset;
    if (d.kind === kind) return;
    if (d.kind || d.edit || "cancel" in d) {
      edit = d.edit ? [...data.entries, ...data.visits, ...data.labs].find(item => String(item.id) === d.edit) : null;
      kind = edit?.kind || d.kind || kind;
      renderForm();
      if (edit) { $("#healthAdd").scrollIntoView(); $("#healthAdd input").focus(); }
      else if (d.kind) focus(`[data-kind="${kind}"]`);
    } else if (d.days || d.report) {
      const range = Number(d.days || d.report);
      run(b, async valid => {
        const result = await api("api/vitals?days=" + range);
        if (!valid()) return;
        if (d.report) {
          showReport(result);
          return b.classList.contains("chip") ? `[data-report="${range}"]` : "[data-back]";
        }
        data = result;
        days = range;
        limit = 20;
        render();
        return `[data-days="${range}"]`;
      });
    } else if ("back" in d) {
      back();
      focus("[data-report]");
    } else if ("print" in d) window.print();
    else if ("more" in d) {
      const first = limit;
      limit += 20;
      renderHistory();
      root.querySelectorAll("#healthHistory summary")[first].focus({ preventScroll: true });
    }
    else if (d.delete && confirm("Delete this entry?"))
      run(b, valid => save(valid, "api/vitals/" + encodeURIComponent(d.delete), "DELETE", { confirm: true }, "Deleted",
        edit && String(edit.id) === d.delete));
    else if (d.water) run(b, async valid => {
      const day = clock().slice(0, 10);
      if (data.today !== day) {
        const updated = await api("api/vitals?days=" + days);
        if (!valid()) return;
        data = updated;
        render();
      }
      const glasses = data.water.find(w => w.day === day)?.glasses ?? 0;
      const water = glasses + Number(d.water);
      if (water >= 0 && water <= 30) await save(valid, "api/checkin", "PUT", { day, water }, "Saved");
    });
  });

  const tooltip = e => {
    const point = e.target.closest("[data-point]");
    if (!point) return;
    const output = point.closest(".health-chart").querySelector("output");
    output.hidden = e.type === "focusout" || (e.type === "pointerout" && point !== document.activeElement);
    output.textContent = point.dataset.point;
  };
  for (const event of ["pointerover", "pointerout", "focusin", "focusout", "click"]) root.addEventListener(event, tooltip);
  root.addEventListener("keydown", e => {
    if (!e.target.matches("[data-point]")) return;
    const next = e.key === "ArrowRight" ? e.target.nextElementSibling : e.key === "ArrowLeft" ? e.target.previousElementSibling : null;
    if (next?.matches("[data-point]")) { e.preventDefault(); next.focus(); }
  });
  return { load, clear };
}

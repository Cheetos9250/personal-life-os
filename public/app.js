// Personal Life OS — Phase 1 client. No framework; all text inserted via textContent/escape (no HTML injection).
import { createEphemeralQueue, purgeLegacyPersistentQueue } from "./offline-queue.js";
import { initBalanceUI } from "./balances.js";
import { initRoutineUI } from "./routines.js";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const thb = (n) => `฿${Number(n).toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");
// Untrusted imported link fields must never become executable or off-site URLs.
const safeNotionHref = (url) => typeof url === "string" && /^https:\/\/www\.notion\.so\/[a-f0-9]{32}$/i.test(url) ? url : null;
const notionBtn = (task, prominent = false) => {
  const href = safeNotionHref(task?.url);
  return href
    ? `<a class="btn${prominent ? "" : " small quiet"}" href="${href}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">เปิดใน Notion</a>`
    : `<span class="why">ไม่มีลิงก์ Notion ที่ตรวจสอบได้</span>`;
};
const TYPE = { transaction: "รายจ่าย/รายรับ", event: "นัดหมาย", task: "งาน", idea: "ไอเดีย", question: "คำถาม", command: "คำสั่ง", balance_snapshot: "ยอดเงินคงเหลือ", routine_log: "กิจวัตร", study_update: "การเรียน" };
const STATUS = { saved: "บันทึกแล้ว", needs_confirmation: "รอยืนยัน", needs_info: "ข้อมูลไม่ครบ", needs_approval: "ต้องอนุมัติ", unauthorized: "ไม่ได้รับอนุญาต",
  failed: "บันทึกไม่สำเร็จ", discarded: "ซ้ำ — ไม่บันทึก", answer_only: "คำถาม", queued: "รอส่ง (ออฟไลน์)", undone: "ย้อนกลับแล้ว", confirmed: "บันทึกแล้ว", not_recorded: "ยังไม่บันทึกเป็นธุรกรรม" };
const REASON = { default_applied: "ใช้เวลาจบเริ่มต้น", conflict: "ชนกับนัดหมายที่ล็อกไว้", possible_duplicate: "อาจซ้ำกับรายการก่อนหน้า", amount_over_limit: "ยอดเกินเพดานบันทึกอัตโนมัติ",
  income: "รายรับต้องยืนยัน", medium_confidence: "AI ไม่แน่ใจนัก", low_confidence: "AI ไม่แน่ใจ", missing_fields: "ข้อมูลไม่ครบ", validation_issue: "ข้อมูลไม่ผ่านการตรวจ",
  emergency_stop: "Emergency Stop เปิดอยู่", type_not_in_phase1: "ประเภทนี้ต้องยืนยัน", unresolved_command: "คำสั่งแก้/ลบผ่านแชทยังไม่รองรับใน Phase 1", from_file: "มาจากไฟล์", ai_fallback: "โหมดสำรอง: ตรวจก่อนบันทึก" };
const FIELD = { amount: "จำนวนเงิน", start: "วันเวลาเริ่ม", end: "เวลาจบ", due: "กำหนดส่ง", title: "ชื่อ", occurred_at: "วันที่" };

// Ignore responses from prior authenticated views after a logout or expiry.
let authEpoch = 0, loginLocked = false, logoutPending = false, logoutAllPending = false, manualRetryRequired = false;
const staleSession = () => Object.assign(new Error("stale_session"), { code: "stale_session" });
async function api(path, opts = {}) {
  if (loginLocked) throw staleSession();
  const epoch = authEpoch;
  const res = await fetch(path, { ...opts, headers: { "content-type": "application/json", "x-requested-with": "plos", ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  let data = null; try { data = await res.json(); } catch {}
  if (epoch !== authEpoch || loginLocked) throw staleSession();
  if (res.status === 401 && data?.error === "login_required") {
    showLogin("expired");
    throw Object.assign(new Error("ต้องเข้าสู่ระบบ"), { status: 401, data });
  }
  if (!res.ok && res.status !== 409) throw Object.assign(new Error(data?.message || `HTTP ${res.status}`), { status: res.status, data });
  return data;
}
function toast(text, action) {
  const t = $("#toast"); t.textContent = text; t.hidden = false;
  if (action) { const b = document.createElement("button"); b.textContent = action.label; b.onclick = () => { action.fn(); t.hidden = true; }; t.append(b); }
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), action?.ms || 3500);
}

// ---------- Navigation ----------
const TITLES = { today: "Today", study: "Study", finance: "Finance", life: "My Life", progress: "Progress", more: "ตั้งค่า & ข้อมูล" };
const PH = { life: "My Life (กิจวัตร การนอน อาหาร) มาใน Phase 2 — ตอนนี้พิมพ์บอก AI ได้ ระบบเก็บเป็นโน้ตไว้ไม่หาย", progress: "Progress มาใน Phase 3 เมื่อมีข้อมูลจริงพอจะวัดผลโดยไม่เดา" };
let view = "today";
function show(v) {
  if (loginLocked) return;
  view = v;
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("active", b.dataset.view === v));
  document.querySelectorAll(".view").forEach((s) => (s.hidden = true));
  $("#viewTitle").textContent = TITLES[v];
  if (v === "today") { $("#view-today").hidden = false; loadToday(); }
  else if (v === "study") { $("#view-study").hidden = false; loadStudy(); }
  else if (v === "finance") { $("#view-finance").hidden = false; loadFinance().catch(() => {}); balanceUI.load().catch((e) => { if (!loginLocked) $("#balanceMessage").textContent=e.message; }); }
  else if (v === "life") { $("#view-life").hidden = false; routineUI.load(); }
  else if (v === "more") { $("#view-more").hidden = false; loadMore().catch(() => {}); }
  else { $("#view-placeholder").hidden = false; $("#phText").textContent = PH[v]; }
}
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));

// ---------- Today ----------
function notionWarningText(s) {
  if (!s) return "";
  const parts = [];
  if (s.last_error === "notion_suspicious_drop") {
    parts.push("งานใน Notion ลดลงมาก ระบบนำเข้างานใหม่แล้ว แต่กำลังตรวจซ้ำก่อนซ่อนงานเก่า");
  } else if (s.stale) {
    const error = s.last_error;
    const why = error === "notion_http_429" ? "Notion จำกัดการเรียกข้อมูลชั่วคราว"
      : error === "notion_http_401" || error === "notion_http_403" ? "สิทธิ์เชื่อมต่อ Notion มีปัญหา"
      : error === "notion_incomplete_page_limit" ? "มีงานมากกว่าขีดจำกัดการซิงก์"
      : error ? "การเชื่อมต่อ Notion ขัดข้อง" : "ยังไม่เคยซิงก์สำเร็จหรือข้อมูลเกิน 30 นาที";
    parts.push("ข้อมูล Notion อาจไม่ครบ: " + why);
  }
  if (s.recent_hidden_count > 0) {
    parts.push("ระบบซ่อนงานที่ไม่พบใน Notion " + s.recent_hidden_count + " รายการใน 24 ชม.ที่ผ่านมา โปรดตรวจสอบใน Notion");
  }
  return parts.join(" · ");
}
function notionLastImport(s) {
  if (!s?.last_import_at && !s?.last_ok_at) return "ยังไม่เคยนำเข้าข้อมูลสำเร็จ";
  const date = new Date(s.last_import_at || s.last_ok_at);
  return Number.isNaN(date.getTime()) ? "ไม่ทราบเวลานำเข้าล่าสุด"
    : "นำเข้าล่าสุด " + date.toLocaleString("th-TH", { dateStyle:"short", timeStyle:"short" });
}

async function loadToday() {
  let d;
  try { d = await api("/api/today"); } catch (e) {
    if (!loginLocked && e.code !== "stale_session") $("#nextCard").innerHTML = `<div class="why">โหลดไม่สำเร็จ: ${esc(e.message)}</div>`;
    return;
  }
  const dt = new Date(`${d.date}T12:00:00+07:00`);
  $("#dateLabel").textContent = dt.toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long" });
  $("#stopBadge").hidden = !d.emergency_stop;
  const notionWarn = $("#notionWarning");
  if (notionWarn) {
    const message = notionWarningText(d.notion_sync);
    notionWarn.hidden = !message;
    notionWarn.textContent = message ? message + " · " + notionLastImport(d.notion_sync) : "";
  }
  $("#inboxBanner").hidden = !d.inbox_count;
  $("#inboxText").textContent = `${d.inbox_count} รายการรอคุณตรวจ`;
  const n = d.next_action, ev = d.next_event;
  $("#nextCard").innerHTML = n
    ? `<div class="label">ทำอันนี้ก่อน</div><div class="title">${esc(n.title)}</div><div class="why">${esc(n.reason)}</div>
       <div class="actions">${n.read_only ? `${notionBtn(n, true)}<span class="why" style="align-self:center">ติ๊ก Done ใน Notion เมื่อเสร็จ</span>` : n.status === "in_progress" ? `<button class="btn good" data-act="complete" data-id="${esc(n.id)}">เสร็จแล้ว</button><button class="btn quiet" data-act="pause" data-id="${esc(n.id)}">พัก</button>` : `<button class="btn" data-act="start" data-id="${esc(n.id)}">เริ่มทำ</button>`}</div>
       ${ev ? `<div class="why" style="margin-top:10px">ถัดไปในตาราง: ${esc(hhmm(ev.start))} ${esc(ev.title)}</div>` : ""}`
    : ev ? `<div class="label">ถัดไป</div><div class="title">${esc(hhmm(ev.start))} ${esc(ev.title)}</div><div class="why">ไม่มีงานค้าง</div>`
    : `<div class="label">วันนี้</div><div class="title">ยังไม่มีงานหรือนัด</div><div class="why">กด + แล้วพิมพ์สิ่งที่ต้องทำได้เลย</div>`;
  const nowStr = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19);
  $("#timeline").innerHTML = d.events.length ? d.events.map((e) => `<li class="${e.end.slice(0, 19) < nowStr ? "past" : ""}"><span class="t">${esc(hhmm(e.start))}<br>${esc(hhmm(e.end))}</span>
      <span><span class="ev">${esc(e.title)}</span>${e.schedule_type === "fixed" ? '<span class="pill">ล็อก</span>' : '<span class="pill flex">ยืดหยุ่น</span>'}
      ${e.location ? `<div class="meta">${esc(e.location)}</div>` : ""}${(e.inferred_fields || "").includes("end") ? '<div class="meta">เวลาจบตั้งอัตโนมัติ</div>' : ""}</span></li>`).join("")
    : `<li><span class="t">—</span><span class="meta">ไม่มีนัดวันนี้</span></li>`;
  $("#taskCount").textContent = d.tasks.length ? `(${d.tasks.length})` : "";
  $("#tasks").innerHTML = d.tasks.map((t) => `<li class="${esc(t.status)}"><div class="body"><div class="name">${esc(t.title)}${t.source === "notion" ? '<span class="pill ai">Notion</span>' : ""}</div><div class="why">${esc(t.reason)}</div></div>
      ${t.read_only ? notionBtn(t) : t.status === "in_progress" ? `<button class="btn small good" data-act="complete" data-id="${esc(t.id)}">เสร็จ</button>` : `<button class="btn small ghost" data-act="start" data-id="${esc(t.id)}">เริ่ม</button>`}</li>`).join("")
    || `<li><div class="body"><div class="why">ไม่มีงานค้าง</div></div></li>`;
  $("#doneSummary").textContent = `ทำเสร็จวันนี้ (${d.done_today.length})`;
  $("#doneList").innerHTML = d.done_today.map((t) => `<li>✓ ${esc(t.title)}</li>`).join("");
  $("#spendToday").textContent = `${thb(d.spend_today_thb)} · ${d.transactions_today} รายการ`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  b.disabled = true;
  try { await api(`/api/tasks/${b.dataset.id}/action`, { method: "POST", body: { action: b.dataset.act } }); loadToday(); }
  catch (err) { toast(`ทำไม่สำเร็จ: ${err.message}`); b.disabled = false; }
});
$("#inboxBanner").addEventListener("click", (e) => { e.preventDefault(); openCapture(); loadInbox(); });

// ---------- Study Hub (read-only) ----------
let studyRequest = 0;
async function loadStudy() {
  const request = ++studyRequest;
  $("#studyRefresh").disabled = true;
  $("#studyTasks").replaceChildren();
  $("#studyTaskCount").textContent = "";
  $("#studyEmpty").hidden = true;
  $("#studyWarning").hidden = true;
  $("#studyLimit").hidden = true;
  $("#studyStatus").textContent = "กำลังโหลดงานเรียน…";
  try {
    const data = await api("/api/study");
    if (request !== studyRequest || loginLocked) return;
    const sync = data.notion_sync;
    $("#studyStatus").textContent = !sync.configured ? "ยังไม่ได้เชื่อมต่อ Notion" : notionLastImport(sync);
    const warning = notionWarningText(sync) || (sync.last_error ? "การเชื่อมต่อ Notion มีปัญหา ข้อมูลอาจไม่ล่าสุด" : "");
    $("#studyWarning").textContent = warning;
    $("#studyWarning").hidden = !warning;
    $("#studyTaskCount").textContent = data.tasks.length ? `(${data.tasks.length}${data.has_more ? "+" : ""})` : "";
    $("#studyTasks").innerHTML = data.tasks.map(t => `<li><div class="body"><div class="name">${esc(t.title)}</div>
      <div class="why">${esc(t.reason)}${t.study_type ? ` · ${esc(t.study_type)}` : ""}</div></div>
      ${t.url ? `<a class="btn small quiet" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">เปิดใน Notion</a>` : '<span class="why">เปิดรายการนี้ใน Notion</span>'}</li>`).join("");
    $("#studyEmpty").textContent = !sync.configured ? "เปิด Study OS หรือ VocaBloom ด้านบนเพื่อเรียนต่อได้ งานจะปรากฏที่นี่เมื่อเชื่อมต่อ Notion"
      : sync.stale || sync.last_error ? "ยังยืนยันรายการงานเรียนไม่ได้ ตรวจสอบการเชื่อมต่อ Notion แล้วโหลดข้อมูลอีกครั้ง"
      : "ไม่พบงานเรียนที่ยังเปิดอยู่ในข้อมูลนำเข้าล่าสุด เพิ่ม Study Type หรือ Life Area ด้านการเรียนใน Notion เพื่อแสดงงานที่นี่";
    $("#studyEmpty").hidden = data.tasks.length > 0;
    $("#studyLimit").textContent = data.has_more ? `แสดง ${data.limit} รายการแรกตามกำหนดส่ง ดูงานทั้งหมดใน Notion` : "";
    $("#studyLimit").hidden = !data.has_more;
  } catch (error) {
    if (request !== studyRequest || loginLocked || error.code === "stale_session") return;
    $("#studyStatus").textContent = "โหลดงานเรียนไม่สำเร็จ ลองอีกครั้งเมื่อออนไลน์";
    $("#studyWarning").textContent = "ยังแสดงงานเรียนไม่ได้ ข้อมูลใน Notion ไม่ได้ถูกเปลี่ยนแปลง";
    $("#studyWarning").hidden = false;
  } finally {
    if (request === studyRequest) $("#studyRefresh").disabled = false;
  }
}
$("#studyRefresh").addEventListener("click", () => loadStudy());

// ---------- Finance ----------
async function loadFinance() {
  const d = await api("/api/transactions");
  $("#finExpense").textContent = thb(d.expense_thb); $("#finIncome").textContent = thb(d.income_thb);
  const max = Math.max(1, ...Object.values(d.by_category_thb));
  $("#finCats").innerHTML = Object.entries(d.by_category_thb).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
    `<li><span>${esc(k)}</span><span class="bar" style="width:${(v / max) * 100}%"></span><span class="v">${thb(v)}</span></li>`).join("") || "<li><span>ยังไม่มีรายจ่าย</span></li>";
  $("#finList").innerHTML = d.transactions.map((t) => `<li><span>${esc(t.occurred_at.slice(5))} · ${esc(t.description || t.category)} <small>${esc(t.category)}</small></span><b>${t.direction === "income" ? "+" : "−"}${thb(t.amount_thb)}</b><button type="button" class="btn small quiet" data-delete-txn="${esc(t.id)}" aria-label="ลบรายการ ${esc(t.description || t.category)} ${thb(t.amount_thb)}">ลบ</button></li>`).join("");
}
$("#finList").addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-delete-txn]");
  if (!button || button.disabled) return;
  const record = button.closest("li");
  const description = record?.querySelector("span")?.textContent || "รายการนี้";
  if (!confirm(`ยืนยันลบ${description} ออกจากประวัติการเงิน?\nระบบจะเก็บประวัติการลบไว้ และการลบนี้ไม่เกี่ยวกับยอดเงินจริงในธนาคาร`)) return;
  button.disabled = true;
  try {
    await api(`/api/records/${encodeURIComponent(button.dataset.deleteTxn)}`, { method: "DELETE", body: { confirm: true } });
    await loadFinance();
    if (view === "today") loadToday();
    toast("ลบรายการจากบันทึกการเงินแล้ว");
  } catch (e) {
    button.disabled = false;
    toast(e?.message || "ลบไม่สำเร็จ");
  }
});

// ---------- More ----------
async function loadMore() {
  const s = await api("/api/settings");
  $("#setStop").checked = !!s.emergencyStop; $("#setLimit").value = s.autoSaveExpenseLimitTHB; $("#setUndo").value = s.undoSeconds; $("#setEvMin").value = s.defaultEventMinutes;
  const ns = await api("/api/notion/status").catch(() => null);
  $("#notionStatus").textContent = !ns?.configured ? "ยังไม่ได้เชื่อม" :
    notionLastImport(ns) + (ns.last_error === "notion_suspicious_drop" ?
      " · งานลดลงมาก ระบบกำลังตรวจซ้ำก่อนซ่อนงานเก่า" :
      ns.last_error ? " · การซิงก์มีปัญหา กรุณาตรวจสอบสิทธิ์หรือการเชื่อมต่อ" : "") +
      (ns.open_count != null ? " · จำนวนงานอ้างอิงล่าสุด " + ns.open_count : "");
  $("#notionSync").hidden = !ns?.configured;
  const a = await api("/api/activity");
  $("#activity").innerHTML = a.items.slice(0, 40).map((x) => `<li>${esc(new Date(x.at).toLocaleString("th-TH"))} · <b>${esc(x.actor)}</b> ${esc(x.action)} ${esc(x.entity_type || "")}</li>`).join("");
}
$("#saveSettings").addEventListener("click", async () => {
  const s = await api("/api/settings", { method: "PUT", body: { emergencyStop: $("#setStop").checked, autoSaveExpenseLimitTHB: +$("#setLimit").value, undoSeconds: +$("#setUndo").value, defaultEventMinutes: +$("#setEvMin").value } });
  $("#stopBadge").hidden = !s.emergencyStop; toast("บันทึกการตั้งค่าแล้ว"); loadMore();
});

// ---------- Capture ----------
const panel = $("#capturePanel"), feed = $("#feed"), input = $("#input");
function openCapture() { panel.classList.add("open"); $("#scrim").hidden = false; setTimeout(() => input.focus(), 50); }
function closeCapture() { panel.classList.remove("open"); $("#scrim").hidden = true; }
$("#openCapture").addEventListener("click", openCapture);
$("#closeCapture").addEventListener("click", closeCapture);
$("#scrim").addEventListener("click", closeCapture);
document.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCapture(); } if (e.key === "Escape") closeCapture(); });
input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } });

// Pending captures are deliberately TAB-ONLY. Never persist raw personal text.
const pendingQueue = createEphemeralQueue();
let removedLegacyQueue = false;
try { removedLegacyQueue = purgeLegacyPersistentQueue(window.localStorage); }
catch { /* Storage may be disabled by privacy or public-computer browser policies. */ }
function clearCaptureSession({ discardPending = true } = {}) {
  if (discardPending) pendingQueue.clear();
  input.value = "";
  feed.replaceChildren();
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "พิมพ์บันทึกใหม่ได้ที่นี่";
  feed.append(hint);
  for (const id of ["nextCard","timeline","tasks","doneList","finCats","finList",
    "activity","inboxText","spendToday","finExpense","finIncome","notionStatus","notionWarning",
    "balanceAccountList","balanceKnownTotal","balanceKnownCount","balanceHistory","balanceMessage",
    "dateLabel","taskCount","doneSummary","phText"]) {
    const node = document.getElementById(id);
    if (node) node.replaceChildren();
  }
  for (const id of ["setLimit","setUndo","setEvMin"]) {
    const node = document.getElementById(id);
    if (node) node.value = "";
  }
  studyRequest++;
  for (const id of ["studyStatus","studyWarning","studyTasks","studyTaskCount","studyEmpty","studyLimit"]) {
    const node = document.getElementById(id);
    if (node) node.replaceChildren();
  }
  $("#studyRefresh").disabled = false;
  $("#studyWarning").hidden = true;
  $("#studyEmpty").hidden = true;
  $("#studyLimit").hidden = true;
  balanceUI.clear();
  routineUI.clear();
  const stop = document.getElementById("setStop");
  if (stop) stop.checked = false;
  for (const id of ["stopBadge","inboxBanner","notionSync","notionWarning"]) {
    const node = document.getElementById(id);
    if (node) node.hidden = true;
  }
  closeCapture();
  updatePendingUI();
}
function updatePendingUI() {
  const count = pendingQueue.size;
  const banner = document.getElementById("pendingCapture");
  if (banner) banner.hidden = loginLocked || !count;
  const label = document.getElementById("pendingCaptureText");
  if (label) label.textContent = `มีข้อความยังไม่ได้ส่ง ${count} รายการ (ค้างเฉพาะในแท็บนี้)`;
  const loginNotice = document.getElementById("loginPending");
  if (loginNotice) {
    loginNotice.hidden = !loginLocked || !count;
    loginNotice.textContent = count ? `มีข้อความยังไม่ได้ส่ง ${count} รายการ ค้างเฉพาะในแท็บนี้ กรุณาเข้าสู่ระบบแล้วกดส่งอีกครั้ง ปิดแท็บแล้วข้อความจะหาย` : "";
  }
}
let flushingQueue = false;

$("#composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (loginLocked) return;
  const text = input.value.trim(); if (!text) return;
  input.value = "";
  const job = { text, idempotency_key: `${Date.now()}-${crypto.randomUUID()}`, client_time: new Date().toISOString() };
  feed.querySelector(".hint")?.remove();
  const u = document.createElement("div"); u.className = "msg-user"; u.textContent = text; feed.append(u);
  const box = document.createElement("div"); feed.append(box);
  await send(job, box);
});

async function send(job, box) {
  if (!navigator.onLine) {
    const queued = pendingQueue.add(job);
    box.innerHTML = resultCard({ type: "", status: queued ? "queued" : "failed" },
      queued ? "ยังไม่ได้ส่ง — ค้างเฉพาะในแท็บนี้ จะลองส่งเมื่อออนไลน์ (ปิดแท็บแล้วข้อความจะหาย)" :
        "คิวเต็ม — โปรดคัดลอกข้อความไว้และส่งใหม่เมื่อออนไลน์");
    updatePendingUI();
    return false;
  }
  box.innerHTML = `<div class="msg-ai">กำลังอ่านข้อความ…</div>`;
  try {
    const r = await api("/api/captures", { method: "POST", body: job });
    renderResult(r, box);
    pendingQueue.remove(job.idempotency_key);
    updatePendingUI();
    if (!loginLocked && view === "today") loadToday();
  } catch (err) {
    // A response arriving after an explicit logout must NEVER resurrect a discarded
    // private draft. The auth epoch guard in api() marks this as stale_session.
    if (err.code === "stale_session") return false;
    const expired = err.status === 401 && err.data?.error === "login_required";
    const retryable = expired || err.status === undefined || err.status >= 500;
    const queued = retryable && pendingQueue.add(job);
    if (!retryable && err.code !== "stale_session") pendingQueue.remove(job.idempotency_key);
    if (expired) showLogin("expired");
    updatePendingUI();
    if (!loginLocked) box.innerHTML = `<div class="result"><div class="top"><span class="kind">ส่งไม่สำเร็จ</span><span class="status s-failed">ผิดพลาด</span></div><div class="detail">${esc(err.message)}${queued ? " — เก็บในแท็บนี้ กดส่งอีกครั้งเมื่อพร้อม" : ""}</div></div>`;
    return false;
  }
  feed.scrollTop = feed.scrollHeight;
  return true;
}
async function flushPendingQueue() {
  if (!navigator.onLine || loginLocked || flushingQueue || !pendingQueue.size) return;
  flushingQueue = true;
  try {
    const jobs = pendingQueue.list();
    toast(`กำลังลองส่งข้อความที่ค้างในแท็บนี้ ${jobs.length} รายการ`);
    for (const job of jobs) {
      if (!navigator.onLine) break;
      if (!pendingQueue.has(job.idempotency_key)) continue;
      const box = document.createElement("div");
      feed.append(box);
      if (!(await send(job, box))) break; // Keep remaining jobs for the next reconnect.
    }
  } finally { flushingQueue = false; updatePendingUI(); }
}
$("#retryPending").addEventListener("click", () => { manualRetryRequired = false; openCapture(); return flushPendingQueue(); });
async function finishPendingLogout() {
  if (!logoutPending || !navigator.onLine) return;
  try {
    const response = await fetch(logoutAllPending ? "/api/logout-all" : "/api/logout", {
      method: "POST", headers: { "x-requested-with": "plos" },
    });
    if (response.ok) {
      logoutPending = false;
      logoutAllPending = false;
      window.location.reload();
      return;
    }
  } catch { /* Keep warning visible until the server confirms. */ }
  $("#loginErr").textContent = "ยังออกจากระบบฝั่งเซิร์ฟเวอร์ไม่ได้ กรุณาลบข้อมูลเว็บไซต์ก่อนคืนคอมสาธารณะ";
}
window.addEventListener("online", () => {
  $("#netBadge").hidden = true;
  if (logoutPending) finishPendingLogout();
  else if (!loginLocked && !manualRetryRequired) flushPendingQueue();
});
window.addEventListener("offline", () => ($("#netBadge").hidden = false));
$("#netBadge").hidden = navigator.onLine;
if (removedLegacyQueue) toast("เพื่อความปลอดภัย ลบข้อความออฟไลน์แบบเก่าที่เคยค้างในเบราว์เซอร์แล้ว หากยังไม่ได้ส่ง โปรดพิมพ์ใหม่");

function describe(it) {
  const d = it.proposed || it.data || {};
  if (it.type === "balance_snapshot") return `${d.amount != null ? thb(d.amount) : "?"} · ยอดคงเหลือ ไม่ใช่รายรับหรือรายจ่าย`;
  if (it.type === "transaction") return `${d.direction === "income" ? "รายรับ" : "รายจ่าย"} ${d.amount != null ? thb(d.amount) : "?"} · ${d.category || ""}${d.description ? ` · ${d.description}` : ""}`;
  if (it.type === "event") return `${d.title || "?"} · ${d.start ? `${d.start.slice(0, 10)} ${hhmm(d.start)}–${hhmm(d.end)}` : "ยังไม่รู้วันเวลา"}`;
  if (it.type === "task") return `${d.title || "?"}${d.due ? ` · ส่ง ${d.due.slice(0, 10)}` : ""}`;
  if (it.type === "idea") return d.text || "";
  return d.text || "";
}
function resultCard(it, extra = "") {
  return `<div class="result" data-item><div class="top"><span class="kind">${esc(TYPE[it.type] || "")}</span><span class="status s-${esc(it.status)}">${esc(STATUS[it.status] || it.status)}</span></div>
    <div class="detail">${esc(extra || describe(it))}</div>${(it.reasons || []).filter((r) => REASON[r]).length ? `<div class="detail">เหตุผล: ${esc(it.reasons.filter((r) => REASON[r]).map((r) => REASON[r]).join(", "))}</div>` : ""}</div>`;
}
function renderResult(r, box) {
  const balanceOnly = r.items?.length && r.items.every((it) => it.type === "balance_snapshot");
  const head = balanceOnly ? "ตรวจพบยอดคงเหลือ ไม่ได้นับเป็นรายรับหรือรายจ่าย — เลือกบัญชีเพื่อบันทึกยอดได้ใน Finance" : { success: "เรียบร้อย", partial_success: `บันทึก ${r.items.filter((i) => i.status === "saved").length} จาก ${r.items.length} รายการ`, needs_action: "รอคุณตรวจ", failed: "ยังบันทึกไม่ได้", in_progress: "ข้อความนี้กำลังประมวลผลอยู่" }[r.overall] || "";
  const reasonText = { ai_not_configured: "ยังไม่ได้ตั้งค่า AI", ai_unreachable: "ติดต่อ AI ไม่ได้", ai_error: "AI ขัดข้องชั่วคราว", schema_invalid: "AI ตอบรูปแบบผิด", nothing_extracted: "ไม่พบสิ่งที่ต้องบันทึก" }[r.reason];
  const fb = r.fallback ? `<div class="msg-ai">AI ใช้ไม่ได้ชั่วคราว${r.fallback === "ai_error" ? " (อาจหมดโควตาฟรีวันนี้ — รีเซ็ต 07:00 น.)" : ""} จึงใช้โหมดสำรองอ่านแบบง่าย ตรวจแล้วกดยืนยันได้เลย หรือรอให้ AI อ่านใหม่อัตโนมัติ 07:15 น. (รายการที่คุณกดยืนยัน/ทิ้งแล้วจะไม่ถูกอ่านซ้ำ)</div>` : "";
  box.innerHTML = fb + `<div class="msg-ai">${esc(head)}${reasonText ? ` — ${esc(reasonText)} (ข้อความถูกเก็บไว้แล้ว)` : ""}</div>` +
    (r.answer ? `<div class="msg-ai">${esc(r.answer)}</div>` : "");
  for (const it of r.items.filter((i) => i.type !== "question")) {
    const el = document.createElement("div"); el.innerHTML = resultCard(it); const card = el.firstElementChild; box.append(card);
    if (it.status === "saved" && it.undo_until) addUndo(card, it);
    if (it.pending_id) addPendingControls(card, { id: it.pending_id, type: it.type, status: it.status, data: it.proposed, missing: it.missing_fields || [], options: it.options });
    if (it.type === "balance_snapshot" && it.status === "not_recorded" && Number.isFinite(it.data?.amount)) {
      const b = document.createElement("button"); b.className = "btn small ghost"; b.type = "button";
      b.textContent = "เลือกบัญชีแล้วบันทึกยอดนี้";
      b.onclick = () => balanceUI.prefill(it.data.amount);
      card.append(b);
    }
  }
}
function addUndo(card, it) {
  const acts = document.createElement("div"); acts.className = "acts";
  const b = document.createElement("button"); b.className = "btn small quiet"; acts.append(b); card.append(acts);
  const tick = () => {
    const left = Math.ceil((new Date(it.undo_until) - Date.now()) / 1000);
    if (left <= 0) { acts.remove(); return; }
    b.textContent = `ย้อนกลับ (${left})`; setTimeout(tick, 500);
  };
  b.onclick = async () => {
    try { await api("/api/undo", { method: "POST", body: { record_id: it.record_id } }); card.querySelector(".status").className = "status s-undone"; card.querySelector(".status").textContent = STATUS.undone; acts.remove(); if (view === "today") loadToday(); }
    catch (e) { toast(e.message); }
  };
  tick();
}
function addPendingControls(card, p) {
  if (p.status === "unauthorized") { card.insertAdjacentHTML("beforeend", `<div class="acts"><button class="btn small quiet" data-go-settings>เปิดการตั้งค่าสิทธิ์</button></div>`); card.querySelector("[data-go-settings]").onclick = () => { closeCapture(); show("more"); }; return; }
  const acts = document.createElement("div");
  const editable = { transaction: ["amount"], event: ["title", "start", "end"], task: ["title", "due"], idea: [] }[p.type] || [];
  const fields = [...new Set([...(p.missing || []), ...editable.filter((f) => p.status === "needs_info" || (p.missing || []).includes(f))])];
  for (const f of fields) {
    const opt = p.options?.[f];
    const row = document.createElement("label"); row.className = "field";
    row.innerHTML = `<span>${esc(FIELD[f] || f)}</span>`;
    const inp = document.createElement("input"); inp.dataset.f = f;
    inp.type = f === "amount" ? "number" : f === "title" ? "text" : f === "occurred_at" ? "date" : "datetime-local";
    const cur = p.data?.[f];
    if (cur != null) inp.value = inp.type === "datetime-local" ? String(cur).slice(0, 16) : cur;
    row.append(inp);
    if (opt) for (const o of opt) { const c = document.createElement("button"); c.type = "button"; c.className = "btn small ghost"; c.textContent = o; c.onclick = () => (inp.value = `${o}T${hhmm(p.data?.start) || "09:00"}`); row.append(c); }
    card.append(row);
    if (p.type === "task" && f === "due") {
      const choice = document.createElement("label");
      choice.className = "field";
      const noDeadline = document.createElement("input");
      noDeadline.type = "checkbox";
      noDeadline.dataset.clearDue = "true";
      noDeadline.setAttribute("aria-label", "ยืนยันว่าไม่กำหนดวันส่ง");
      const caption = document.createElement("span");
      caption.textContent = "ยืนยันว่าไม่กำหนดวันส่ง";
      choice.append(noDeadline, caption);
      noDeadline.addEventListener("change", () => {
        inp.disabled = noDeadline.checked;
        if (noDeadline.checked) inp.value = "";
      });
      card.append(choice);
    }
  }
  acts.className = "acts";
  const ok = document.createElement("button"); ok.className = "btn small"; ok.textContent = p.status === "needs_approval" ? "ยังทำไม่ได้ใน Phase 1" : "ยืนยัน";
  ok.disabled = p.status === "needs_approval" || !["transaction", "task", "event", "idea"].includes(p.type);
  const no = document.createElement("button"); no.className = "btn small quiet"; no.textContent = "ทิ้ง";
  acts.append(ok, no); card.append(acts);
  const finish = (label, cls) => { const s = card.querySelector(".status"); s.textContent = label; s.className = `status ${cls}`; acts.remove(); card.querySelectorAll(".field").forEach((x) => x.remove()); if (view === "today") loadToday(); };
  ok.onclick = async () => {
    const data = {};
    card.querySelectorAll("input[data-f]").forEach((i) => {
      if (i.disabled || !i.value) return;
      data[i.dataset.f] = i.type === "number" ? Number(i.value) : i.type === "datetime-local" ? `${i.value.slice(0, 16)}:00+07:00` : i.value;
    });
    // Explicit user choice; an empty datetime input alone is never a request
    // to erase the originally stated deadline.
    if (p.type === "task" && card.querySelector("input[data-clear-due]")?.checked)
      data.due = null;
    if (p.type === "event" && data.start && !data.end && p.data?.end) {
      const dur = new Date(p.data.end) - new Date(p.data.start || p.data.end);
      if (dur > 0) data.end = new Date(new Date(data.start).getTime() + dur + 7 * 3600e3).toISOString().slice(0, 19) + "+07:00";
    }
    try { await api(`/api/inbox/${p.id}`, { method: "POST", body: { action: "confirm", data } }); finish(STATUS.confirmed, "s-saved"); }
    catch (e) { toast(e.message); }
  };
  no.onclick = async () => { try { await api(`/api/inbox/${p.id}`, { method: "POST", body: { action: "discard" } }); finish("ทิ้งแล้ว", "s-discarded"); } catch (e) { toast(e.message); } };
}
function addRereadButton(anchor, n) {
  const b = document.createElement("button"); b.className = "btn small ghost"; b.style.marginLeft = "8px";
  b.textContent = `ให้ AI อ่านใหม่ (${n} ข้อความ)`;
  b.onclick = async () => {
    b.disabled = true; b.textContent = "AI กำลังอ่านใหม่…";
    try {
      const s = await api("/api/captures/reprocess", { method: "POST", body: {} });
      toast(s.reread ? `AI อ่านใหม่ ${s.reread} ข้อความ: บันทึก ${s.saved}, รอตรวจ ${s.needs_review}` : s.still_failing ? "AI ยังใช้ไม่ได้ ระบบจะลองเองอีกครั้ง 07:15 น." : "ไม่มีข้อความให้อ่านใหม่");
      feed.innerHTML = ""; loadInbox(); if (view === "today") loadToday();
    } catch (e) { toast(e.message); b.disabled = false; }
  };
  anchor.append(b);
}
async function loadInbox() {
  const d = await api("/api/inbox");
  feed.querySelector(".hint")?.remove();
  const h = document.createElement("div"); h.className = "msg-ai"; h.textContent = d.items.length ? `รายการรอตรวจ ${d.items.length} รายการ` : "ไม่มีรายการรอตรวจ"; feed.append(h);
  const u = await api("/api/captures/unread").catch(() => ({ unread: 0 }));
  if (u.unread) addRereadButton(h, u.unread);
  for (const it of d.items) {
    const el = document.createElement("div"); el.innerHTML = resultCard({ type: it.type, status: it.status, reasons: it.reasons, proposed: it.data }, null);
    const card = el.firstElementChild; card.insertAdjacentHTML("afterbegin", `<div class="detail">“${esc(it.capture_text)}”</div>`); feed.append(card);
    addPendingControls(card, { id: it.id, type: it.type, status: it.status, data: it.data, missing: it.missing, options: it.options });
  }
  feed.scrollTop = feed.scrollHeight;
}

$("#notionSync").addEventListener("click", async () => {
  $("#notionSync").disabled = true;
  try {
    const r = await api("/api/notion/sync", { method: "POST", body: {} });
    toast(r.ok ? (r.warning ? "นำเข้างานใหม่แล้ว ระบบกำลังตรวจงานที่หายไปก่อนซ่อน" :
      "ซิงก์ Notion แล้ว: พบงาน " + r.open + " รายการ") :
      r.error === "notion_in_progress" ? "กำลังซิงก์ Notion อยู่" : "ซิงก์ Notion ไม่สำเร็จ โปรดลองใหม่");
    loadMore();
  }
  catch (e) { toast(e.message); } finally { $("#notionSync").disabled = false; }
});

// ---------- Login ----------
function showLogin(reason = "expired") {
  authEpoch++;
  loginLocked = true;
  // Require explicit consent only when expiry interrupts unsent private drafts.
  manualRetryRequired = reason === "expired" && pendingQueue.size > 0;
  clearCaptureSession({ discardPending: reason === "logout" });
  $("#login").hidden = false;
  $("#loginErr").textContent = reason === "expired" && pendingQueue.size ?
    `เซสชันหมดอายุ มีข้อความยังไม่ได้ส่ง ${pendingQueue.size} รายการ กรุณาเข้าสู่ระบบอีกครั้ง` : "";
  updatePendingUI();
  setTimeout(() => $("#pass").focus(), 50);
}
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#loginErr").textContent = "";
  const res = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: JSON.stringify({ passphrase: $("#pass").value, public_device: $("#publicDevice").checked }) });
  const d = await res.json().catch(() => ({}));
  if (res.ok) {
    $("#pass").value = "";
    loginLocked = false;
    logoutPending = false;
    logoutAllPending = false;
    authEpoch++;
    $("#login").hidden = true;
    show(view);
    updatePendingUI();
    if (pendingQueue.size) toast(`มีข้อความยังไม่ส่ง ${pendingQueue.size} รายการ กด 'ลองส่งอีกครั้ง' เพื่อส่งหลังเข้าสู่ระบบ`);
    return;
  }
  $("#loginErr").textContent = d.message || "เข้าสู่ระบบไม่สำเร็จ";
  updatePendingUI();
});
$("#logout").addEventListener("click", async () => {
  showLogin("logout"); // Lock/clear UI before any network round-trip.
  logoutPending = true;
  logoutAllPending = false;
  try {
    const response = await fetch("/api/logout", { method: "POST", headers: { "x-requested-with": "plos" } });
    if (response.ok) {
      logoutPending = false;
      window.location.reload(); // Cancels any stale page work.
      return;
    }
  } catch { /* Offline logout cannot clear an HttpOnly cookie. */ }
  $("#loginErr").textContent =
    "ยังยืนยันการออกจากระบบไม่ได้ ระบบจะลองอีกครั้งเมื่อออนไลน์ กรุณาลบข้อมูลเว็บไซต์ก่อนคืนคอมสาธารณะ";
});

$("#logoutAll").addEventListener("click", async () => {
  if (!confirm("ออกจากระบบทุกเครื่องหรือไม่?")) return;
  showLogin("logout"); logoutPending = true; logoutAllPending = true;
  try {
    const response = await fetch("/api/logout-all", { method: "POST", headers: { "x-requested-with": "plos" } });
    if (response.ok) { logoutPending = false; window.location.reload(); return; }
  } catch { /* Keep UI locked while logout is pending. */ }
  $("#loginErr").textContent = "ยังออกจากระบบทุกเครื่องไม่สำเร็จ กรุณาเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่";
});

const balanceUI = initBalanceUI({ api, thb, esc, show, closeCapture, isLocked: () => loginLocked });
const routineUI = initRoutineUI({ api, isLocked: () => loginLocked });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
show("today");

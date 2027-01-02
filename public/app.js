// Personal Life OS — Phase 1 client. No framework; all text inserted via textContent/escape (no HTML injection).
import { createEphemeralQueue, purgeLegacyPersistentQueue } from "./offline-queue.js";
import { initBalanceUI } from "./balances.js";
import { initMoneyUI } from "./money.js";
import { initClipsUI } from "./clips.js";
import { initLifeUI } from "./life.js";
import { initHealthUI } from "./health.js";
import { initSummaryUI } from "./summary.js";
import { initPlanUI } from "./plan.js";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const thb = (n) => `฿${Number(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const hhmm = (iso) => (iso ? iso.slice(11, 16) : "");
const TYPE = { transaction: "Expense/income", event: "Event", task: "Task", idea: "Idea", question: "Question", command: "Command", balance_snapshot: "Balance", routine_log: "Routine", study_update: "Study" };
const STATUS = { saved: "Saved", needs_confirmation: "Confirm", needs_info: "Needs info", needs_approval: "Needs approval", unauthorized: "Not allowed",
  failed: "Not saved", discarded: "Duplicate, not saved", answer_only: "Question", queued: "Waiting (offline)", undone: "Undone", confirmed: "Saved", not_recorded: "Not saved as a transaction" };
const REASON = { default_applied: "default end time used", conflict: "clashes with a fixed event", possible_duplicate: "may duplicate an earlier item", amount_over_limit: "over the auto-save limit",
  income: "income needs confirming", medium_confidence: "AI is not very sure", low_confidence: "AI is unsure", missing_fields: "missing information", validation_issue: "failed validation",
  emergency_stop: "Emergency Stop is on", type_not_in_phase1: "this type needs confirming", unresolved_command: "edit/delete by chat is not supported yet", from_file: "came from a file", ai_fallback: "backup mode: check before saving" };
const FIELD = { amount: "Amount", start: "Start", end: "End", due: "Due", title: "Title", occurred_at: "Date" };

// Ignore responses from prior authenticated views after a logout or expiry.
let authEpoch = 0, loginLocked = false, logoutPending = false, logoutAllPending = false, manualRetryRequired = false;
const staleSession = () => Object.assign(new Error("stale_session"), { code: "stale_session" });
async function api(path, opts = {}) {
  if (loginLocked) throw staleSession();
  const epoch = authEpoch;
  const res = await fetch(path, { ...opts, headers: { "content-type": "application/json", "x-requested-with": "plos", ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined })
    .catch(() => { throw new Error("No connection. Please try again."); });
  let data = null; try { data = await res.json(); } catch {}
  if (epoch !== authEpoch || loginLocked) throw staleSession();
  if (res.status === 401 && data?.error === "login_required") {
    showLogin("expired");
    throw Object.assign(new Error("Please sign in"), { status: 401, data });
  }
  if (!res.ok && res.status !== 409) throw Object.assign(new Error(data?.message || "Something went wrong. Please try again."), { status: res.status, data });
  return data;
}
function toast(text, action) {
  const t = $("#toast"); t.textContent = text; t.hidden = false;
  if (action) { const b = document.createElement("button"); b.textContent = action.label; b.onclick = () => { action.fn(); t.hidden = true; }; t.append(b); }
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), action?.ms || 3500);
}

// ---------- Add forms ----------
// They show only their first box until you tap it; an untouched one folds back on a tap elsewhere.
// Folds on click, not on leaving the box: the page must not move under a tap that is still on its way.
for (const kind of ["focusin", "click"]) document.addEventListener(kind, (e) => document.querySelectorAll(".calm").forEach((f) => {
  if (e.composedPath().includes(f)) f.classList.add("on"); else if (kind === "click") f.classList.remove("on");
}));

// ---------- Navigation ----------
const TITLES = { today: "Today", plan: "Plan", study: "Study", finance: "Money", clips: "Clips", life: "Life", health: "Health", progress: "Progress", more: "Settings & data" };
const PH = { study: "Study lives in your Study OS app. Life OS keeps money, clips, habits, journal, goals and skincare." };
// A page that could not load says so and offers a retry, instead of staying blank.
const quiet = (e) => {
  if (loginLocked || e?.code === "stale_session") return;
  $("#loadError").hidden = false;
};
$("#retryLoad").addEventListener("click", () => show(view));
let view = "today";
// Set from /api/today when money has moved to Money OS: the Money tab then points there instead.
let moneyOS = null;
// Same for clips once they live in Clips OS.
let clipsOS = null;
const STUDY_LINK = { href: "https://cheetos9250.github.io/study-os/", text: "Open Study OS" };
// Each page has its own address (#plan), so Back, Forward and reload work. Unknown addresses open Today.
const viewFromUrl = () => { const v = location.hash.slice(1); return Object.hasOwn(TITLES, v) ? v : "today"; };
window.addEventListener("popstate", () => { closeCapture(); if (loginLocked) view = viewFromUrl(); else show(viewFromUrl()); });
function show(v, lifeTab) {
  if (loginLocked) return;
  if (v !== viewFromUrl()) history.pushState(null, "", location.pathname + (v === "today" ? "" : `#${v}`));
  if (view === "health" && v !== "health") healthUI.clear();
  view = v;
  const failed = (e) => { if (v === view) quiet(e); }; // a slow failure must not land on the next page
  $("#loadError").hidden = true;
  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === v || (v === "health" && b.dataset.view === "life" && b.classList.contains("tab")));
    if (b.dataset.view === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach((s) => (s.hidden = true));
  $("#viewTitle").textContent = TITLES[v];
  showDate(new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10));
  if (v === "today") { $("#view-today").hidden = false; loadToday(); }
  else if (v === "plan") { $("#view-plan").hidden = false; planUI.load().catch(failed); }
  else if (v === "finance" && moneyOS) {
    $("#view-placeholder").hidden = false;
    $("#phText").textContent = "Money now lives in Money OS: spending, slips, balances and bills. Telegram works as before.";
    Object.assign($("#phLink"), { href: moneyOS.url || "#", textContent: "Open Money OS", hidden: !moneyOS.url });
  }
  else if (v === "finance") { $("#view-finance").hidden = false; planUI.loadBills().catch(failed); loadFinance().catch(failed); balanceUI.load().catch((e) => { if (!loginLocked) $("#balanceMessage").textContent=e.message; }); }
  else if (v === "clips" && clipsOS) {
    $("#view-placeholder").hidden = false;
    $("#phText").textContent = "Clips now live in Clips OS. Send a video link to the Telegram bot, or open Clips OS.";
    Object.assign($("#phLink"), { href: clipsOS.url || "#", textContent: "Open Clips OS", hidden: !clipsOS.url });
  }
  else if (v === "clips") { $("#view-clips").hidden = false; clipsUI.load().catch(failed); }
  else if (v === "life") { $("#view-life").hidden = false; (lifeTab ? lifeUI.setTab(lifeTab) : lifeUI.load()).catch(failed); }
  else if (v === "health") { $("#view-health").hidden = false; healthUI.load().catch(failed); }
  else if (v === "progress") { $("#view-progress").hidden = false; summaryUI.loadWeek().catch(failed); }
  else if (v === "more") { $("#view-more").hidden = false; loadMore().catch(failed); loadTelegram(); loadStatus(); }
  else { $("#view-placeholder").hidden = false; $("#phText").textContent = PH[v]; Object.assign($("#phLink"), { ...STUDY_LINK, hidden: v !== "study" }); }
}
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => { show(b.dataset.view); window.scrollTo(0, 0); }));

// ---------- Today ----------
function notionWarningText(s) {
  if (!s) return "";
  const parts = [];
  if (s.last_error === "notion_suspicious_drop") {
    parts.push("Notion tasks dropped sharply. New tasks are imported; old ones are re-checked before hiding.");
  } else if (s.stale) {
    const error = s.last_error;
    const why = error === "notion_http_429" ? "Notion is rate-limiting requests"
      : error === "notion_http_401" || error === "notion_http_403" ? "Notion access has a permission problem"
      : error === "notion_incomplete_page_limit" ? "More tasks than the sync limit"
      : error ? "Notion connection failed" : "Never synced, or data is over 30 minutes old";
    parts.push("Notion data may be incomplete: " + why);
  }
  if (s.recent_hidden_count > 0) {
    parts.push("Hid " + s.recent_hidden_count + " tasks not found in Notion in the last 24 hours. Please check Notion.");
  }
  return parts.join(" · ");
}
function notionLastImport(s) {
  if (!s?.last_import_at && !s?.last_ok_at) return "Never imported successfully";
  const date = new Date(s.last_import_at || s.last_ok_at);
  return Number.isNaN(date.getTime()) ? "Last import time unknown"
    : "Last import " + date.toLocaleString("en-GB", { dateStyle:"short", timeStyle:"short" });
}

function showDate(day) {
  const dt = new Date(`${day}T12:00:00+07:00`);
  $("#dateLabel").textContent = Number.isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Bangkok" });
}
async function loadToday() {
  let d;
  try { d = await api("api/today"); } catch (e) {
    if (view === "today") quiet(e);
    return;
  }
  if (view === "today") $("#loadError").hidden = true; // a later refresh worked
  showDate(d.date);
  $("#stopBadge").hidden = !d.emergency_stop;
  const notionWarn = $("#notionWarning");
  if (notionWarn) {
    const message = notionWarningText(d.notion_sync);
    notionWarn.hidden = !message;
    notionWarn.textContent = message ? message + " · " + notionLastImport(d.notion_sync) : "";
  }
  const exams = d.study_exams || [];
  const inDays = (x) => Math.round((Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${d.date}T00:00:00Z`)) / 864e5);
  const examText = exams.slice(0, 3).map((x) => { const n = inDays(x); return `${x.title} ${n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`}`; }).join(" · ");
  const sc = d.study_card;
  $("#studyExams").innerHTML = sc ? studyCardHtml(sc, examText) : exams.length ? `<a class="inbox-banner" href="https://cheetos9250.github.io/study-os/" target="_blank" rel="noopener"><span>Exams: ${esc(examText)}</span><span aria-hidden="true">›</span></a>` : "";
  $("#inboxBanner").hidden = !d.inbox_count;
  $("#inboxText").textContent = `${d.inbox_count} item${d.inbox_count === 1 ? "" : "s"} waiting for review`;
  const n = d.next_action, ev = d.next_event;
  // Nothing to do and nothing scheduled: hide the card; the schedule and task boxes below already say so (owner, 1 Dec 2026).
  $("#nextCard").hidden = !n && !ev;
  $("#nextCard").innerHTML = n
    ? `<div class="label">Do this first</div><div class="title">${esc(n.title)}</div><div class="why">${esc(n.reason)}</div>
       <div class="actions">${n.read_only ? `<a class="btn" href="${esc(n.url)}" target="_blank" rel="noopener">Open in ${n.source === "study" ? "Study OS" : "Notion"}</a><span class="why" style="align-self:center">Tick Done in ${n.source === "study" ? "Study OS" : "Notion"} when finished</span>` : n.status === "in_progress" ? `<button class="btn good" data-act="complete" data-id="${esc(n.id)}">Done</button><button class="btn quiet" data-act="pause" data-id="${esc(n.id)}">Pause</button>` : `<button class="btn" data-act="start" data-id="${esc(n.id)}">Start</button>`}</div>
       ${ev ? `<div class="why" style="margin-top:10px">Next on schedule: ${esc(hhmm(ev.start))} ${esc(ev.title)}</div>` : ""}`
    : ev ? `<div class="label">Next</div><div class="title">${esc(hhmm(ev.start))} ${esc(ev.title)}</div><div class="why">No open tasks</div>`
    : "";
  const nowStr = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 19);
  $("#timeline").innerHTML = d.events.length ? d.events.map((e) => `<li class="${e.end.slice(0, 19) < nowStr ? "past" : ""}"><span class="t">${esc(hhmm(e.start))}<br>${esc(hhmm(e.end))}</span>
      <span><span class="ev">${esc(e.title)}</span>${e.schedule_type === "fixed" ? '<span class="pill">Fixed</span>' : '<span class="pill flex">Flexible</span>'}
      ${e.location ? `<div class="meta">${esc(e.location)}</div>` : ""}${(e.inferred_fields || "").includes("end") ? '<div class="meta">End time set automatically</div>' : ""}</span></li>`).join("")
    : `<li><span class="t">—</span><span class="meta">No events today</span></li>`;
  $("#taskCount").textContent = d.tasks.length ? `(${d.tasks.length})` : "";
  const notionBtn = (t) => `<a class="btn small quiet ext-open" href="${esc(t.url)}" target="_blank" rel="noopener" aria-label="Open in ${t.source === "study" ? "Study OS" : t.source === "classroom" ? "Google Classroom" : "Notion"}">Open ›</a>`;
  $("#tasks").innerHTML = d.tasks.map((t) => `<li class="${esc(t.status)}"><div class="body"><div class="name">${esc(t.title)}${t.source === "notion" ? '<span class="pill ai">Notion</span>' : t.source === "classroom" ? '<span class="pill ai">Classroom</span>' : t.source === "study" ? '<span class="pill ai">Study OS</span>' : ""}</div><div class="why">${esc(t.reason)}</div></div>
      ${t.read_only ? notionBtn(t) : t.status === "in_progress" ? `<button class="btn small good" data-act="complete" data-id="${esc(t.id)}">Done</button>` : `<button class="btn small ghost" data-act="start" data-id="${esc(t.id)}">Start</button>`}</li>`).join("")
    || `<li><div class="body"><div class="why">No open tasks</div></div></li>`;
  $("#doneSummary").textContent = `Done today (${d.done_today.length})`;
  $("#doneList").innerHTML = d.done_today.map((t) => `<li>✓ ${esc(t.title)}</li>`).join("");
  moneyOS = d.money_os || null;
  clipsOS = d.clips_os || null;
  $("#spendToday").textContent = d.spend_today_thb == null ? "Money: unavailable" : `${thb(d.spend_today_thb)} · ${d.transactions_today} item${d.transactions_today === 1 ? "" : "s"}`;
  summaryUI.loadToday().catch(() => {});
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]"); if (!b) return;
  b.disabled = true;
  try { await api(`api/tasks/${b.dataset.id}/action`, { method: "POST", body: { action: b.dataset.act } }); loadToday(); }
  catch (err) { toast(`Failed: ${err.message}`); b.disabled = false; }
});
$("#inboxBanner").addEventListener("click", (e) => { e.preventDefault(); openCapture(false); loadInbox().catch((err) => toast(err.message)); });

// ---------- Finance ----------
const loadFinance = () => moneyUI.load();
$("#finList").addEventListener("click", async (event) => {
  const button = event.target.closest?.("[data-delete-txn]");
  if (!button || button.disabled) return;
  const record = button.closest("li");
  const description = record?.querySelector("span")?.textContent || "this item";
  if (!confirm(`Delete ${description} from your money history?\nA record of the delete is kept. This does not touch your real bank balance.`)) return;
  button.disabled = true;
  try {
    await api(`api/records/${encodeURIComponent(button.dataset.deleteTxn)}`, { method: "DELETE", body: { confirm: true } });
    await loadFinance();
    if (view === "today") loadToday();
    toast("Deleted from your money records");
  } catch (e) {
    button.disabled = false;
    toast(e?.message || "Could not delete");
  }
});

// ---------- More ----------
async function loadMore() {
  const s = await api("api/settings");
  moneyUI.renderCategories(s.categories || []);
  $("#setStop").checked = !!s.emergencyStop; $("#setLimit").value = s.autoSaveExpenseLimitTHB; $("#setUndo").value = s.undoSeconds; $("#setEvMin").value = s.defaultEventMinutes;
  const ns = await api("api/notion/status").catch(() => null);
  $("#notionStatus").textContent = !ns?.configured ? "Not connected" :
    notionLastImport(ns) + (ns.last_error === "notion_suspicious_drop" ?
      " · tasks dropped sharply; re-checking before hiding old ones" :
      ns.last_error ? " · sync problem; check permissions or the connection" : "") +
      (ns.open_count != null ? " · latest task count " + ns.open_count : "");
  $("#notionCard").hidden = !ns?.configured;
  const a = await api("api/activity");
  $("#activity").innerHTML = a.items.slice(0, 40).map((x) => `<li>${esc(new Date(x.at).toLocaleString("en-GB"))} · <b>${esc(x.actor)}</b> ${esc(x.action)} ${esc(x.entity_type || "")}</li>`).join("");
}
$("#saveSettings").addEventListener("click", async () => {
  try {
    const s = await api("api/settings", { method: "PUT", body: { emergencyStop: $("#setStop").checked, autoSaveExpenseLimitTHB: +$("#setLimit").value, undoSeconds: +$("#setUndo").value, defaultEventMinutes: +$("#setEvMin").value } });
    $("#stopBadge").hidden = !s.emergencyStop; toast("Settings saved"); loadMore().catch(() => {});
  } catch (e) { toast(`Not saved. ${e.message}`); }
});

// ---------- Capture ----------
const panel = $("#capturePanel"), feed = $("#feed"), input = $("#input");
let captureOpener = null;
// Typing here is only one reason to open the panel: pass false so the phone keyboard does not cover what to review.
function openCapture(typing = true) {
  if (!panel.classList.contains("open")) captureOpener = document.activeElement;
  panel.classList.add("open"); $("#scrim").hidden = false;
  setTimeout(() => (typing ? input : $("#closeCapture")).focus(), 50);
}
function closeCapture() {
  if (panel.contains(document.activeElement)) captureOpener?.focus();
  panel.classList.remove("open"); $("#scrim").hidden = true;
}
$("#openCapture").addEventListener("click", openCapture);
$("#closeCapture").addEventListener("click", closeCapture);
// Quick note bar on Today: same pipeline as "Tell AI" (AI proposes, you confirm), result opens in the panel.
$("#quickNote").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#quickNoteText"), v = q.value.trim(); if (!v || loginLocked) return;
  q.value = ""; input.value = v; openCapture(false); $("#composer").requestSubmit();
});
$("#scrim").addEventListener("click", closeCapture);
document.addEventListener("keydown", (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openCapture(); } if (e.key === "Escape") closeCapture(); });
input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#composer").requestSubmit(); } });

// Pending captures are deliberately TAB-ONLY. Never persist raw personal text.
const pendingQueue = createEphemeralQueue();
let removedLegacyQueue = false;
try { removedLegacyQueue = purgeLegacyPersistentQueue(window.localStorage); }
catch { /* Storage may be disabled by privacy or public-computer browser policies. */ }
// The queue lives only in this tab, so closing the app while offline would drop unsent entries: ask first.
window.addEventListener("beforeunload", (e) => {
  if (!pendingQueue.size) return;
  e.preventDefault();
  e.returnValue = "Some entries have not reached the server yet. Leave anyway?";
});
function clearCaptureSession({ discardPending = true } = {}) {
  if (discardPending) pendingQueue.clear();
  input.value = "";
  feed.replaceChildren();
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "Type a new entry here";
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
  balanceUI.clear();
  moneyUI.clear();
  clipsUI.clear();
  lifeUI.clear();
  healthUI.clear();
  summaryUI.clear();
  planUI.clear();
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
  if (label) label.textContent = `${count} unsent message${count === 1 ? "" : "s"} (kept in this tab only)`;
  const loginNotice = document.getElementById("loginPending");
  if (loginNotice) {
    loginNotice.hidden = !loginLocked || !count;
    loginNotice.textContent = count ? `${count} unsent message${count === 1 ? "" : "s"} kept in this tab only. Sign in and send again. Closing the tab loses them.` : "";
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
      queued ? "Not sent yet. Kept in this tab only and retried when online (closing the tab loses it)." :
        "Queue is full. Copy your message and send it again when online.");
    updatePendingUI();
    return false;
  }
  box.innerHTML = `<div class="msg-ai">Reading your message…</div>`;
  try {
    const r = await api("api/captures", { method: "POST", body: job });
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
    if (!loginLocked) box.innerHTML = `<div class="result"><div class="top"><span class="kind">Not sent</span><span class="status s-failed">Error</span></div><div class="detail">${esc(err.message)}${queued ? " (kept in this tab; send again when ready)" : ""}</div></div>`;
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
    toast(`Retrying ${jobs.length} unsent message${jobs.length === 1 ? "" : "s"} from this tab`);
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
    const response = await fetch(logoutAllPending ? "api/logout-all" : "api/logout", {
      method: "POST", headers: { "x-requested-with": "plos" },
    });
    if (response.ok) {
      logoutPending = false;
      logoutAllPending = false;
      window.location.reload();
      return;
    }
  } catch { /* Keep warning visible until the server confirms. */ }
  $("#loginErr").textContent = "Could not sign out on the server. Clear site data before leaving a public computer.";
}
window.addEventListener("online", () => {
  $("#netBadge").hidden = true;
  if (logoutPending) finishPendingLogout();
  else if (!loginLocked && !manualRetryRequired) flushPendingQueue();
});
window.addEventListener("offline", () => ($("#netBadge").hidden = false));
$("#netBadge").hidden = navigator.onLine;
if (removedLegacyQueue) toast("For safety, old offline messages stored in the browser were removed. If one was unsent, please type it again.");

function describe(it) {
  const d = it.proposed || it.data || {};
  if (it.type === "balance_snapshot") return `${d.amount != null ? thb(d.amount) : "?"} · balance, not income or expense`;
  if (it.type === "transaction") return `${d.direction === "income" ? "Income" : "Expense"} ${d.amount != null ? thb(d.amount) : "?"} · ${d.category || ""}${d.description ? ` · ${d.description}` : ""}`;
  if (it.type === "event") return `${d.title || "?"} · ${d.start ? `${d.start.slice(0, 10)} ${hhmm(d.start)}–${hhmm(d.end)}` : "date/time unknown"}`;
  if (it.type === "task") return `${d.title || "?"}${d.due ? ` · due ${d.due.slice(0, 10)}` : ""}`;
  if (it.type === "idea") return d.text || "";
  return d.text || "";
}
function resultCard(it, extra = "") {
  return `<div class="result" data-item><div class="top"><span class="kind">${esc(TYPE[it.type] || "")}</span><span class="status s-${esc(it.status)}">${esc(STATUS[it.status] || it.status)}</span></div>
    <div class="detail">${esc(extra || describe(it))}</div>${(it.reasons || []).filter((r) => REASON[r]).length ? `<div class="detail">Why: ${esc(it.reasons.filter((r) => REASON[r]).map((r) => REASON[r]).join(", "))}</div>` : ""}</div>`;
}
function renderResult(r, box) {
  const balanceOnly = r.items?.length && r.items.every((it) => it.type === "balance_snapshot");
  const head = balanceOnly ? "Found a balance. It is not counted as income or expense. Pick an account to record it in Money." : { success: "Done", partial_success: `Saved ${r.items.filter((i) => i.status === "saved").length} of ${r.items.length}`, needs_action: "Waiting for your review", failed: "Could not save yet", in_progress: "This message is still being processed" }[r.overall] || "";
  const reasonText = { ai_not_configured: "AI is not set up", ai_unreachable: "AI unreachable", ai_error: "AI is temporarily failing", schema_invalid: "AI replied in the wrong format", nothing_extracted: "nothing to save found" }[r.reason];
  const fb = r.fallback ? `<div class="msg-ai">AI is unavailable for now${r.fallback === "ai_error" ? " (the free daily quota may be used up; it resets at 07:00)" : ""}, so a simple backup reader was used. Check and confirm, or wait for AI to re-read automatically at 07:15 (items you already confirmed or discarded are not re-read).</div>` : "";
  box.innerHTML = fb + `<div class="msg-ai">${esc(head)}${reasonText ? `: ${esc(reasonText)} (your message is saved)` : ""}</div>` +
    (r.answer ? `<div class="msg-ai">${esc(r.answer)}</div>` : "");
  for (const it of r.items.filter((i) => i.type !== "question")) {
    const el = document.createElement("div"); el.innerHTML = resultCard(it); const card = el.firstElementChild; box.append(card);
    if (it.status === "saved" && it.undo_until) addUndo(card, it);
    if (it.pending_id) addPendingControls(card, { id: it.pending_id, type: it.type, status: it.status, data: it.proposed, missing: it.missing_fields || [], options: it.options });
    if (it.type === "balance_snapshot" && it.status === "not_recorded" && Number.isFinite(it.data?.amount)) {
      const b = document.createElement("button"); b.className = "btn small ghost"; b.type = "button";
      b.textContent = "Pick an account and record this balance";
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
    b.textContent = `Undo (${left})`; setTimeout(tick, 500);
  };
  b.onclick = async () => {
    try { await api("api/undo", { method: "POST", body: { record_id: it.record_id } }); card.querySelector(".status").className = "status s-undone"; card.querySelector(".status").textContent = STATUS.undone; acts.remove(); if (view === "today") loadToday(); }
    catch (e) { toast(e.message); }
  };
  tick();
}
function addPendingControls(card, p) {
  if (p.status === "unauthorized") { card.insertAdjacentHTML("beforeend", `<div class="acts"><button class="btn small quiet" data-go-settings>Open permission settings</button></div>`); card.querySelector("[data-go-settings]").onclick = () => { closeCapture(); show("more"); }; return; }
  const acts = document.createElement("div");
  const editable = { transaction: ["amount"], event: ["title", "start", "end"], task: ["title", "due"], idea: [] }[p.type] || [];
  const fields = [...new Set([...(p.missing || []), ...editable.filter((f) => p.status === "needs_info" || (p.missing || []).includes(f))])];
  for (const f of fields) {
    const opt = p.options?.[f];
    const row = document.createElement("label"); row.className = "field";
    row.innerHTML = `<span>${esc(FIELD[f] || f)}</span>`;
    const inp = document.createElement("input"); inp.dataset.f = f;
    inp.type = f === "amount" ? "number" : f === "title" ? "text" : f === "occurred_at" ? "date" : "datetime-local"; // an entry has a day, no time
    const cur = p.data?.[f];
    if (cur != null) inp.value = inp.type === "datetime-local" ? String(cur).slice(0, 16) : cur;
    row.append(inp);
    if (opt) for (const o of opt) { const c = document.createElement("button"); c.type = "button"; c.className = "btn small ghost"; c.textContent = o; c.onclick = () => (inp.value = inp.type === "date" ? o : `${o}T${hhmm(p.data?.start) || "09:00"}`); row.append(c); }
    card.append(row);
  }
  acts.className = "acts";
  const ok = document.createElement("button"); ok.className = "btn small"; ok.textContent = p.status === "needs_approval" ? "Not available yet" : "Confirm";
  ok.disabled = p.status === "needs_approval" || !["transaction", "task", "event", "idea"].includes(p.type);
  const no = document.createElement("button"); no.className = "btn small quiet"; no.textContent = "Discard";
  acts.append(ok, no); card.append(acts);
  const finish = (label, cls) => { const s = card.querySelector(".status"); s.textContent = label; s.className = `status ${cls}`; acts.remove(); card.querySelectorAll(".field").forEach((x) => x.remove()); if (view === "today") loadToday(); };
  ok.onclick = async () => {
    // A date the browser can't read (31 Feb) looks empty to the code below: stop here instead of saving without it.
    const bad = [...card.querySelectorAll("input[data-f]")].find((i) => i.validity.badInput);
    if (bad) return bad.reportValidity();
    const data = {};
    card.querySelectorAll("input[data-f]").forEach((i) => {
      if (!i.value) return;
      data[i.dataset.f] = i.type === "number" ? Number(i.value) : i.type === "datetime-local" ? `${i.value.slice(0, 16)}:00+07:00` : i.value;
    });
    if (p.type === "event" && data.start && !data.end && p.data?.end) {
      const dur = new Date(p.data.end) - new Date(p.data.start || p.data.end);
      if (dur > 0) data.end = new Date(new Date(data.start).getTime() + dur + 7 * 3600e3).toISOString().slice(0, 19) + "+07:00";
    }
    try { await api(`api/inbox/${p.id}`, { method: "POST", body: { action: "confirm", data } }); finish(STATUS.confirmed, "s-saved"); }
    catch (e) { toast(e.message); }
  };
  no.onclick = async () => { try { await api(`api/inbox/${p.id}`, { method: "POST", body: { action: "discard" } }); finish("Discarded", "s-discarded"); } catch (e) { toast(e.message); } };
}
function addRereadButton(anchor, n) {
  const b = document.createElement("button"); b.className = "btn small ghost"; b.style.marginLeft = "8px";
  b.textContent = `Let AI re-read (${n} message${n === 1 ? "" : "s"})`;
  b.onclick = async () => {
    b.disabled = true; b.textContent = "AI is re-reading…";
    try {
      const s = await api("api/captures/reprocess", { method: "POST", body: {} });
      toast(s.reread ? `AI re-read ${s.reread} message${s.reread === 1 ? "" : "s"}: saved ${s.saved}, to review ${s.needs_review}` : s.still_failing ? "AI is still unavailable. It will retry at 07:15." : "Nothing to re-read");
      feed.innerHTML = ""; loadInbox(); if (view === "today") loadToday();
    } catch (e) { toast(e.message); b.disabled = false; }
  };
  anchor.append(b);
}
async function loadInbox() {
  const d = await api("api/inbox");
  feed.querySelector(".hint")?.remove();
  feed.querySelectorAll(".from-inbox").forEach((x) => x.remove()); // opened again: show each item once
  const h = document.createElement("div"); h.className = "msg-ai from-inbox"; h.textContent = d.items.length ? `${d.items.length} item${d.items.length === 1 ? "" : "s"} to review` : "Nothing to review"; feed.append(h);
  const u = await api("api/captures/unread").catch(() => ({ unread: 0 }));
  if (u.unread) addRereadButton(h, u.unread);
  for (const it of d.items) {
    const el = document.createElement("div"); el.innerHTML = resultCard({ type: it.type, status: it.status, reasons: it.reasons, proposed: it.data }, null);
    const card = el.firstElementChild; card.classList.add("from-inbox"); card.insertAdjacentHTML("afterbegin", `<div class="detail">“${esc(it.capture_text)}”</div>`); feed.append(card);
    addPendingControls(card, { id: it.id, type: it.type, status: it.status, data: it.data, missing: it.missing, options: it.options });
  }
  feed.scrollTop = feed.scrollHeight;
}

$("#notionSync").addEventListener("click", async () => {
  $("#notionSync").disabled = true;
  try {
    const r = await api("api/notion/sync", { method: "POST", body: {} });
    toast(r.ok ? (r.warning ? "Imported new tasks; re-checking missing ones before hiding" :
      "Notion synced: " + r.open + " open tasks") :
      r.error === "notion_in_progress" ? "Notion sync already running" : "Notion sync failed. Please try again.");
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
    `Session expired with ${pendingQueue.size} unsent message${pendingQueue.size === 1 ? "" : "s"}. Please sign in again.` : "";
  updatePendingUI();
  setTimeout(() => $("#pass").focus(), 50);
  googleButton();
}
// Google button: shown only when the server has it switched on. Google refuses to run inside the Android app's WebView.
let googleAsked = false;
async function googleButton() {
  if (googleAsked || /; wv\)/.test(navigator.userAgent)) return;
  googleAsked = true;
  const { clientId } = await fetch("api/google-client").then((r) => r.json()).catch(() => ({}));
  if (!clientId) { googleAsked = false; return; }
  const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client?hl=en";
  s.onerror = () => { googleAsked = false; s.remove(); };
  s.onload = () => {
    google.accounts.id.initialize({ client_id: clientId, callback: (r) => signIn({ credential: r.credential }) });
    google.accounts.id.renderButton($("#gbtn"), { theme: matchMedia("(prefers-color-scheme: dark)").matches ? "filled_black" : "outline", size: "large", width: 260, text: "signin_with", locale: "en" });
  };
  document.head.append(s);
}

$("#loginForm").addEventListener("submit", (e) => { e.preventDefault(); return signIn({ passphrase: $("#pass").value }); });
async function signIn(proof) {
  $("#loginErr").textContent = "";
  const res = await fetch("api/login", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: JSON.stringify({ ...proof, public_device: $("#publicDevice").checked }) }).catch(() => null);
  if (!res) { $("#loginErr").textContent = "No connection. Please try again."; return; }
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
    if (pendingQueue.size) toast(`${pendingQueue.size} unsent message${pendingQueue.size === 1 ? "" : "s"}. Tap 'Send again' to send them now that you are signed in.`);
    return;
  }
  $("#loginErr").textContent = d.message || "Could not sign in";
  updatePendingUI();
}
$("#logout").addEventListener("click", async () => {
  showLogin("logout"); // Lock/clear UI before any network round-trip.
  logoutPending = true;
  logoutAllPending = false;
  try {
    const response = await fetch("api/logout", { method: "POST", headers: { "x-requested-with": "plos" } });
    if (response.ok) {
      logoutPending = false;
      window.location.reload(); // Cancels any stale page work.
      return;
    }
  } catch { /* Offline logout cannot clear an HttpOnly cookie. */ }
  $("#loginErr").textContent =
    "Could not confirm sign-out yet. It will retry when online. Clear site data before leaving a public computer.";
});

$("#logoutAll").addEventListener("click", async () => {
  if (!confirm("Sign out on every device?")) return;
  showLogin("logout"); logoutPending = true; logoutAllPending = true;
  try {
    const response = await fetch("api/logout-all", { method: "POST", headers: { "x-requested-with": "plos" } });
    if (response.ok) { logoutPending = false; window.location.reload(); return; }
  } catch { /* Keep UI locked while logout is pending. */ }
  $("#loginErr").textContent = "Could not sign out everywhere. Connect to the internet and try again.";
});

// Telegram settings: connect (after sending one message to the bot), test, disconnect.
async function loadTelegram() {
  if (loginLocked) return;
  try {
    const t = await api("api/telegram");
    $("#tgText").textContent = !t.configured ? "Not set up yet: add the TELEGRAM_BOT_TOKEN secret and deploy."
      : t.linked ? `Connected. Morning plan ~07:00, evening review ~21:00, weekly review on Sundays, and reminders when something is due.${t.replies ? " Bot replies are on: send the bot a note (lunch 65) or a slip photo and it saves it, with an Undo button." : " Turn on bot replies to send notes and slip photos to the bot."}`
      : "Press Connect to get a 6-digit code, send it to your bot in Telegram, then press Connect again.";
    $("#tgConnect").hidden = !t.configured || t.linked; $("#tgTest").hidden = !t.linked; $("#tgReplies").hidden = !t.linked; $("#tgReplies").textContent = t.replies ? "Turn off bot replies" : "Turn on bot replies"; $("#tgReplies").dataset.on = t.replies ? "1" : ""; $("#tgOff").hidden = !t.linked;
  } catch { /* leave the default text */ }
}
$("#tgReplies").addEventListener("click", async () => {
  const on = $("#tgReplies").dataset.on === "1";
  try { await api("api/telegram/webhook", { method: on ? "DELETE" : "POST" }); toast(on ? "Bot replies off" : "Bot replies on"); } catch (e) { toast(e.message || "Telegram failed"); }
  loadTelegram();
});
for (const [id, path, method, msg] of [["#tgConnect", "api/telegram/link", "POST", "Telegram connected"], ["#tgTest", "api/telegram/test", "POST", "Test sent"], ["#tgOff", "api/telegram/link", "DELETE", "Telegram disconnected"]]) {
  $(id).addEventListener("click", async () => {
    try { await api(path, { method }); toast(msg); }
    catch (e) {
      // Show the one-time link code where it stays visible (a toast disappears too fast to copy it).
      if (e.data?.error === "send_code") { $("#tgText").textContent = e.message; return; }
      toast(e.message || "Telegram failed");
    }
    loadTelegram();
  });
}

const STATUS_WORD = { ok: "OK", warn: "Late", down: "Down", off: "Not set up" };
async function loadStatus() {
  if (loginLocked) return;
  $("#statusCheck").disabled = true; $("#statusCheck").textContent = "Checking…";
  try {
    const st = await api("api/status");
    $("#statusList").innerHTML = st.items.map((x) => `<li class="status-row ${esc(x.state)}"><span class="dot" aria-hidden="true"></span><span class="status-main"><b>${esc(x.label)}</b><small>${esc(x.detail)}</small></span><span class="status-word">${esc(STATUS_WORD[x.state] || x.state)}</span></li>`).join("");
    $("#statusText").textContent = `${st.overall === "ok" ? "Everything is answering." : st.overall === "warn" ? "Working, but something is late." : "Something is down."} Checked ${new Date(st.checked_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}.`;
  } catch { $("#statusText").textContent = "Could not run the checks. Try again in a moment."; }
  $("#statusCheck").disabled = false; $("#statusCheck").textContent = "Check now";
}
$("#statusCheck").addEventListener("click", () => loadStatus());

const balanceUI = initBalanceUI({ api, thb, esc, show, closeCapture, isLocked: () => loginLocked });
const moneyUI = initMoneyUI({ api, thb, esc, toast, isLocked: () => loginLocked });
const clipsUI = initClipsUI({ api, esc, toast, isLocked: () => loginLocked });
const lifeUI = initLifeUI({ api, esc, toast, isLocked: () => loginLocked });
const healthUI = initHealthUI({ api, esc, toast, isLocked: () => loginLocked });
const planUI = initPlanUI({ api, esc, thb, toast, isLocked: () => loginLocked });
const summaryUI = initSummaryUI({ api, thb, esc, show, isLocked: () => loginLocked, onToday: (t) => planUI.renderToday(t) });
planUI.onBillPaid(() => { if (view === "finance") loadFinance().catch(quiet); else if (view === "today") summaryUI.loadToday().catch(() => {}); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
// Android "Share → Life OS" (Web Share Target) lands on /?url=…&text=…: open the clip library prefilled.
const shared = new URLSearchParams(window.location.search || "");
const sharedLink = shared.get("url") || (String(shared.get("text") || "").match(/https?:\/\/\S+/) || [""])[0];
if (sharedLink) {
  history.replaceState(null, "", "./");
  show("clips");
  $("#clipUrl").value = sharedLink;
  $("#clipMsg").textContent = "Tap “Save + summarise” to keep the shared clip";
} else show(viewFromUrl());

/* Today's Study card from Study OS (read-only): next exam, what is due, accuracy per course, weakest chapter. */
function studyCardHtml(sc, examText) {
  const n = sc.next_exam ? sc.next_exam.days : null;
  const when = n === null ? "" : n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
  const due = sc.cards_due || sc.quiz_due ? `${sc.cards_due} card${sc.cards_due === 1 ? "" : "s"} · ${sc.quiz_due} review question${sc.quiz_due === 1 ? "" : "s"} due` : "Nothing due";
  const acc = (sc.courses || []).map((c) => `${esc(c.name)} <b>${c.pct === null ? "–" : `${c.pct}%`}</b>`).join(" · ");
  return `<section class="card study-card" aria-labelledby="studyCardTitle"><h2 class="card-title" id="studyCardTitle">Study</h2>
    ${sc.next_exam ? `<p class="study-exam"><strong>${esc(sc.next_exam.title)}</strong> <span>${esc(when)}</span></p>` : ""}
    ${examText && examText.includes(" · ") ? `<p class="why">${esc(examText)}</p>` : ""}
    <p class="study-due">${esc(due)}</p>
    ${acc ? `<p class="why">Right so far: ${acc}</p>` : ""}
    ${sc.weakest ? `<p class="why">Weakest: ${esc(sc.weakest.course)} · ${esc(sc.weakest.label)} ${sc.weakest.pct}%</p>` : ""}
    <div class="actions"><a class="btn small ghost" href="${esc(sc.site)}" target="_blank" rel="noopener">Open Study OS</a></div></section>`;
}

// Plan view (Quick Inbox, task board, projects), bills & subscriptions (Money), and the Today check-in
// and bill reminders. All user text goes through esc().
const COLS = [["backlog", "Backlog"], ["doing", "Doing"], ["done", "Done"]];
const PRIO = { high: "High", medium: "Medium", low: "Low" };
const CYCLE = { weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" };
const MOOD = ["", "Bad", "Low", "Okay", "Good", "Great"];
const LEVEL = ["", "Very low", "Low", "Okay", "High", "Very high"];
const QUALITY = ["", "Bad", "Poor", "Okay", "Good", "Great"];
const SLEEP = [5, 6, 7, 8, 9];
const BILL_PRESETS = ["Internet", "Spotify", "Claude", "Phone", "iCloud", "Netflix"];

const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
export const dueText = (days) => (days < 0 ? `${-days} day${days === -1 ? "" : "s"} late` : days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);
/** Morning check-in until 15:00 Bangkok time, evening after. */
export const checkinPart = (ms = Date.now()) => (new Date(ms + 7 * 3600e3).getUTCHours() < 15 ? "am" : "pm");

export function initPlanUI({ api, esc, thb, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const STAGES = ["raw", "exploring", "building"], STAGE_LABEL = { raw: "Raw", exploring: "Exploring", building: "Building" };
  const stageOf = (n) => (STAGES.includes(n.stage) ? n.stage : "raw");
  let plan = null, col = "backlog", filter = "", editing = null, ticket = 0, bills = null, ck = null, part = checkinPart(), billTicket = 0;
  const fresh = () => { const t = ++ticket; return () => t === ticket && !isLocked(); };

  // ---------- Plan view ----------
  const opts = (list, sel, none) => `<option value="">${esc(none)}</option>` + list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? "selected" : ""}>${esc(x.name || x.title)}</option>`).join("");
  function taskCard(t) {
    const pr = plan.projects.find((p) => p.id === t.project_id), g = plan.goals.find((x) => x.id === t.goal_id);
    const late = t.due && t.column !== "done" && t.due < plan.today;
    const meta = [t.due ? `${late ? "Late · " : ""}due ${fmt(t.due)}` : "", t.priority === "high" ? "High priority" : "", pr ? pr.name : "", g ? `Goal: ${g.title}` : ""].filter(Boolean);
    const i = COLS.findIndex(([k]) => k === t.column);
    const back = i > 0 ? `<button type="button" class="btn small quiet" data-move="${COLS[i - 1][0]}">← ${COLS[i - 1][1]}</button>` : "";
    const fwd = i < 2 ? `<button type="button" class="btn small ${i === 0 ? "ghost" : ""}" data-move="${COLS[i + 1][0]}">${i === 0 ? "Start" : "Done"} →</button>` : "";
    const edit = editing === t.id ? `<form class="task-edit" data-edit-form>
        <input type="text" name="title" maxlength="200" value="${esc(t.title)}" aria-label="Task" required>
        <label>Due <input type="date" name="due" value="${esc(t.due || "")}"></label>
        <label>Priority <select name="priority">${Object.entries(PRIO).map(([k, v]) => `<option value="${k}" ${k === t.priority ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Project <select name="project_id">${opts(plan.projects.filter((p) => p.status === "active" || p.id === t.project_id), t.project_id, "No project")}</select></label>
        <label>Goal <select name="goal_id">${opts(plan.goals, t.goal_id, "No goal")}</select></label>
        <div class="acts"><button type="submit" class="btn small">Save</button><button type="button" class="btn small quiet" data-edit-cancel>Cancel</button></div></form>` : "";
    return `<li class="task-card ${esc(t.column)} ${late ? "late" : ""}" data-task="${esc(t.id)}">
      <button type="button" class="task-title" data-edit aria-expanded="${editing === t.id}">${esc(t.title)}</button>
      ${meta.length ? `<div class="why">${meta.map(esc).join(" · ")}</div>` : ""}${edit}
      <div class="acts">${back}${fwd}</div></li>`;
  }
  function renderStudy() {
    const s = plan.study, box = $("#planStudy");
    box.hidden = false;
    if (!s?.configured) {
      box.innerHTML = `<h2 class="card-title">From Study OS</h2><p class="why">Not connected yet. Add the Study OS token as the GitHub secret <b>STUDY_OS_TOKEN</b> in this app's repository, then run the deploy. Your study tasks and exams will show here and on Today.</p>`;
      return;
    }
    const when = s.fetched_at ? new Date(s.fetched_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "never";
    box.innerHTML = `<h2 class="card-title">From Study OS <small>read-only</small></h2>
      ${s.exams.length ? `<ul class="plain list">${s.exams.slice(0, 6).map((x) => `<li class="sum-row"><span><b>Exam</b> ${esc(x.title)}</span><small>${esc(fmt(x.date))}</small></li>`).join("")}</ul>` : ""}
      <ul class="plain list">${s.tasks.slice(0, 30).map((t) => `<li class="sum-row"><span>${esc(t.title)}${t.pri === "high" ? ' <span class="pill">High</span>' : ""}</span>
        <small>${t.date ? `due ${esc(fmt(t.date))}${t.date < plan.today ? " · late" : ""}` : "no due date"}${t.link ? ` · <a href="${esc(t.link)}" target="_blank" rel="noopener">open</a>` : ""}</small></li>`).join("") || `<li class="empty-row">No open study tasks.</li>`}</ul>
      <div class="acts"><a class="btn small ghost" href="${esc(s.site)}" target="_blank" rel="noopener">Open Study OS</a><button type="button" class="btn small quiet" data-study-refresh>Refresh</button>
        <span class="why">Updated ${esc(when)}${s.last_error ? ` · last refresh failed (${esc(s.last_error)})` : ""}</span></div>`;
  }
  function render() {
    if (!plan) return;
    renderStudy();
    $("#planInbox").innerHTML = plan.inbox.map((n) => `<li data-note="${esc(n.id)}"><span class="note-text">${esc(n.text)}</span>
        <span class="acts"><button type="button" class="btn small quiet stage ${esc(stageOf(n))}" data-note-act="stage" data-stage="${esc(stageOf(n))}" aria-label="Idea stage: ${esc(stageOf(n))}. Tap to move on">${esc(STAGE_LABEL[stageOf(n)])}</button><button type="button" class="btn small ghost" data-note-act="task">To task</button><button type="button" class="btn small quiet" data-note-act="done">Sorted</button><button type="button" class="btn small quiet" data-note-act="delete" aria-label="Delete">Delete</button></span></li>`).join("")
      || `<li class="empty-row">Inbox is empty. Throw anything in here and sort it later.</li>`;
    $("#planInboxCount").textContent = plan.inbox.length ? `(${plan.inbox.length})` : "";
    const active = plan.projects.filter((p) => p.status === "active");
    if (filter && !plan.projects.some((p) => p.id === filter)) filter = "";
    $("#planFilter").innerHTML = [`<button type="button" class="chip ${filter ? "" : "active"}" data-filter="">All</button>`,
      ...active.map((p) => `<button type="button" class="chip ${filter === p.id ? "active" : ""}" data-filter="${esc(p.id)}">${esc(p.name)}</button>`)].join("");
    $("#planFilter").hidden = !active.length;
    const shown = plan.tasks.filter((t) => !filter || t.project_id === filter);
    $("#planCols").innerHTML = COLS.map(([k, v]) => { const n = shown.filter((t) => t.column === k).length;
      return `<button type="button" class="chip ${col === k ? "active" : ""}" role="tab" aria-selected="${col === k}" data-col="${k}">${v} <b>${n}</b></button>`; }).join("");
    $("#planBoard").innerHTML = COLS.map(([k, v]) => { const list = shown.filter((t) => t.column === k);
      return `<section class="board-col ${col === k ? "on" : ""}" aria-label="${v}"><h3>${v} <small>${list.length}</small></h3>
        <ul class="task-cards">${list.map(taskCard).join("") || `<li class="empty-row">${k === "doing" ? "Nothing in progress. Start one from Backlog." : k === "done" ? "Finished tasks from the last 14 days show here." : "No tasks waiting."}</li>`}</ul></section>`; }).join("");
    $("#planTaskProject").innerHTML = opts(active, filter, "No project");
    $("#planProjectGoal").innerHTML = opts(plan.goals, "", "Not linked to a goal");
    $("#planProjects").innerHTML = plan.projects.map((p) => { const g = plan.goals.find((x) => x.id === p.goal_id);
      return `<li class="project ${esc(p.status)}" data-project="${esc(p.id)}"><div class="project-top"><b>${esc(p.name)}</b><small>${p.tasks_done}/${p.tasks_total} done${g ? ` · goal: ${esc(g.title)}` : ""}</small></div>
        <ul class="bars"><li><span class="cat">Progress</span><span class="track"><span class="bar" style="width:${p.progress}%"></span></span><span class="v">${p.progress}%</span></li></ul>
        <div class="acts">${p.status === "active" ? `<button type="button" class="btn small ghost" data-project-act="done">Mark done</button>` : `<button type="button" class="btn small ghost" data-project-act="active">Reopen</button>`}
          <button type="button" class="btn small quiet" data-project-act="delete">Delete</button></div></li>`; }).join("")
      || `<li class="empty">No projects yet. A project groups tasks toward one result, e.g. "Portfolio website".</li>`;
  }
  async function load() { const ok = fresh(); const d = await api("/api/plan"); if (ok()) { plan = d; render(); } }
  const send = async (path, method, body) => { const ok = fresh(); const d = await api(path, { method, body }); if (ok()) { plan = d; render(); } return d; };

  $("#planInboxForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const v = $("#planInboxText").value.trim(); if (!v) return;
    try { await send("/api/plan/inbox", "POST", { text: v }); $("#planInboxText").value = ""; toast("Kept in Inbox"); } catch (err) { fail(err); }
  });
  $("#planInbox").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-note-act]"); if (!b) return;
    const id = encodeURIComponent(b.closest("[data-note]").dataset.note), a = b.dataset.noteAct;
    b.disabled = true;
    try {
      if (a === "stage") { const i = STAGES.indexOf(b.dataset.stage); await send(`/api/plan/inbox/${id}/stage`, "POST", { stage: STAGES[(i + 1) % STAGES.length] }); }
      else if (a === "task") { await send(`/api/plan/inbox/${id}/task`, "POST", { project_id: filter || null }); toast("Moved to Backlog"); }
      else if (a === "done") await send(`/api/plan/inbox/${id}/done`, "POST", {});
      else await send(`/api/plan/inbox/${id}`, "DELETE", {});
    } catch (err) { fail(err); b.disabled = false; }
  });
  $("#planTaskForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const title = $("#planTaskTitle").value.trim(); if (!title) return;
    try {
      await send("/api/plan/tasks", "POST", { title, column: col === "done" ? "backlog" : col, project_id: $("#planTaskProject").value || null, due: $("#planTaskDue").value || null });
      $("#planTaskTitle").value = ""; $("#planTaskDue").value = "";
    } catch (err) { fail(err); }
  });
  $("#planFilter").addEventListener("click", (e) => { const b = e.target.closest?.("[data-filter]"); if (b) { filter = b.dataset.filter; render(); } });
  $("#planCols").addEventListener("click", (e) => { const b = e.target.closest?.("[data-col]"); if (b) { col = b.dataset.col; render(); } });
  $("#planBoard").addEventListener("click", async (e) => {
    const li = e.target.closest?.("[data-task]"); if (!li) return;
    const id = li.dataset.task, mv = e.target.closest("[data-move]");
    if (mv) {
      mv.disabled = true;
      try { await send(`/api/plan/tasks/${encodeURIComponent(id)}`, "PATCH", { column: mv.dataset.move }); if (mv.dataset.move === "done") toast("Done. Nice work."); }
      catch (err) { fail(err); mv.disabled = false; }
    } else if (e.target.closest("[data-edit]")) { editing = editing === id ? null : id; render(); }
    else if (e.target.closest("[data-edit-cancel]")) { editing = null; render(); }
  });
  $("#planBoard").addEventListener("submit", async (e) => {
    const f = e.target.closest?.("[data-edit-form]"); if (!f) return; e.preventDefault();
    const id = f.closest("[data-task]").dataset.task, v = (n) => f.elements[n].value;
    try { editing = null; await send(`/api/plan/tasks/${encodeURIComponent(id)}`, "PATCH", { title: v("title"), due: v("due") || null, priority: v("priority"), project_id: v("project_id") || null, goal_id: v("goal_id") || null }); }
    catch (err) { fail(err); }
  });
  $("#planStudy").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-study-refresh]"); if (!b) return;
    b.disabled = true;
    try { const d = await send("/api/plan/study/refresh", "POST", {}); toast(d.refresh?.ok ? "Study OS updated" : "Could not reach Study OS. Showing the last copy."); }
    catch (err) { fail(err); b.disabled = false; }
  });
  $("#planProjectForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const name = $("#planProjectName").value.trim(); if (!name) return;
    try { await send("/api/plan/projects", "POST", { name, goal_id: $("#planProjectGoal").value || null }); $("#planProjectName").value = ""; } catch (err) { fail(err); }
  });
  $("#planProjects").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-project-act]"); if (!b) return;
    const id = encodeURIComponent(b.closest("[data-project]").dataset.project), a = b.dataset.projectAct;
    try {
      if (a === "delete") { if (!confirm("Delete this project? Its tasks are kept, just without a project.")) return; await send(`/api/plan/projects/${id}`, "DELETE", { confirm: true }); }
      else await send(`/api/plan/projects/${id}`, "PATCH", { status: a });
    } catch (err) { fail(err); }
  });

  // ---------- Bills (Money view) ----------
  function renderBills() {
    if (!bills) return;
    $("#billTotal").textContent = bills.bills.some((b) => b.active) ? `About ${thb(bills.monthly_total_thb)} a month` : "";
    renderCompare(bills.compare);
    $("#billList").innerHTML = bills.bills.map((b) => `<li class="bill ${esc(b.state)}" data-bill="${esc(b.id)}" data-due="${esc(b.next_due)}">
        <span><b>${esc(b.name)}</b><small>${esc(CYCLE[b.cycle])} · ${b.active ? `next ${esc(fmt(b.next_due))}, ${esc(dueText(b.days_left))}` : "paused"}</small></span>
        <span class="amt">${esc(thb(b.amount_thb))}</span>
        <span class="acts">${b.active && b.state !== "later" ? `<button type="button" class="btn small" data-bill-act="pay">Paid</button><button type="button" class="btn small quiet" data-bill-act="skip">Skip</button>` : ""}
          <button type="button" class="btn small quiet" data-bill-act="${b.active ? "pause" : "resume"}">${b.active ? "Pause" : "Resume"}</button>
          <button type="button" class="btn small quiet" data-bill-act="delete">Delete</button></span></li>`).join("")
      || `<li class="empty-row">No bills yet. Add internet, Spotify, Claude… and get a reminder before each charge.</li>`;
    const sel = $("#billCategory"), cur = sel.value;
    sel.innerHTML = bills.categories.map((c) => `<option ${c === (cur || (bills.categories.includes("Bills") ? "Bills" : "Other")) ? "selected" : ""}>${esc(c)}</option>`).join("");
  }
  function renderCompare(c) {
    const box = $("#billCompare"); if (!box) return;
    if (!c || !bills.bills.some((b) => b.active)) { box.innerHTML = ""; return; }
    const d = c.delta_thb, sign = d > 0 ? "+" : d < 0 ? "−" : "";
    const cmp = d === null ? "No data for last month yet. Comparison starts next month."
      : d === 0 ? "Same as last month." : `${sign}${thb(Math.abs(d))} vs last month (${thb(c.last_total_thb)}).`;
    const KIND = { added: "New", removed: "Stopped", price_up: "Price up", price_down: "Price down" };
    const ch = c.changes.map((x) => `<li><b>${esc(KIND[x.kind])}</b> ${esc(x.name)}${x.from_thb != null && x.to_thb != null ? ` ${esc(thb(x.from_thb))} → ${esc(thb(x.to_thb))}` : x.to_thb != null ? ` ${esc(thb(x.to_thb))}/mo` : ` was ${esc(thb(x.from_thb))}/mo`}</li>`).join("");
    box.innerHTML = `<p class="why"><b>${esc(thb(c.total_thb))}</b> a month · about ${esc(thb(c.yearly_thb))} a year. ${esc(cmp)}</p>${ch ? `<ul class="plain bill-changes">${ch}</ul>` : ""}`;
  }
  async function loadBills() { const t = ++billTicket; const d = await api("/api/bills"); if (t === billTicket && !isLocked()) { bills = d; renderBills(); } return d; }
  async function billAction(id, act, due, amount) {
    const path = `/api/bills/${encodeURIComponent(id)}`;
    if (act === "pay") return api(`${path}/pay`, { method: "POST", body: amount ? { due, amount } : { due } });
    if (act === "skip") return api(`${path}/skip`, { method: "POST", body: { due } });
    if (act === "delete") return api(path, { method: "DELETE", body: { confirm: true } });
    return api(path, { method: "PATCH", body: { active: act === "resume" } });
  }
  $("#billPresets").innerHTML = BILL_PRESETS.map((n) => `<button type="button" class="chip mini" data-preset="${esc(n)}">${esc(n)}</button>`).join("");
  $("#billPresets").addEventListener("click", (e) => { const b = e.target.closest?.("[data-preset]"); if (b) { $("#billName").value = b.dataset.preset; $("#billAmount").focus(); } });
  $("#billForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      bills = await api("/api/bills", { method: "POST", body: { name: $("#billName").value, amount: $("#billAmount").value, cycle: $("#billCycle").value,
        next_due: $("#billDue").value, remind_days: Number($("#billRemind").value), category: $("#billCategory").value } });
      renderBills(); for (const id of ["billName", "billAmount", "billDue"]) $(`#${id}`).value = "";
      toast("Bill added. You'll see it on Today before it's due.");
    } catch (err) { fail(err); }
  });
  $("#billList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-bill-act]"); if (!b) return;
    const li = b.closest("[data-bill]"), act = b.dataset.billAct;
    if (act === "delete" && !confirm("Delete this bill? Past payments stay in your money history.")) return;
    b.disabled = true;
    try { bills = await billAction(li.dataset.bill, act, li.dataset.due); renderBills(); if (act === "pay") { toast("Saved as an expense"); onPaid?.(); } }
    catch (err) { fail(err); b.disabled = false; }
  });
  let onPaid = null;

  // ---------- Today: bill reminders + check-in ----------
  function renderToday(t) {
    $("#billsDue").innerHTML = (t.bills_due || []).map((b) => `<div class="inbox-banner bill-due" data-bill="${esc(b.id)}" data-due="${esc(b.next_due)}">
        <span>${esc(b.name)} ${esc(thb(b.amount_thb))} · ${b.state === "overdue" ? "" : "due "}${esc(dueText(b.days_left))}</span>
        ${t.money_os ? (t.money_os.url ? `<a class="btn small quiet" href="${esc(t.money_os.url)}" target="_blank" rel="noopener">Open Money OS</a>` : "")
          : `<button type="button" class="btn small" data-bill-act="pay">Paid</button><button type="button" class="btn small quiet" data-bill-act="skip">Skip</button>`}</div>`).join("");
    ck = { ...(t.checkin || {}) };
    renderCheckin();
  }
  const scaleRow = (key, labels, label) => `<div class="ck-row"><span class="why">${label}</span><div class="chips scale" role="group" aria-label="${label}">${[1, 2, 3, 4, 5].map((n) =>
    `<button type="button" class="chip ${ck[key] === n ? "active" : ""}" data-ck="${key}" data-v="${n}" aria-pressed="${ck[key] === n}" title="${esc(labels[n])}">${n}</button>`).join("")}<small>${ck[key] ? esc(labels[ck[key]]) : ""}</small></div></div>`;
  function renderCheckin() {
    if (!ck) return;
    document.querySelectorAll("#ckPart [data-part]").forEach((b) => { const on = b.dataset.part === part; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    const sleep = `<div class="ck-row"><span class="why">Slept</span><div class="chips scale" role="group" aria-label="Hours slept">${SLEEP.map((h) =>
      `<button type="button" class="chip ${ck.sleep_hours != null && (h === 9 ? ck.sleep_hours >= 9 : h === 5 ? ck.sleep_hours <= 5 : ck.sleep_hours === h) ? "active" : ""}" data-ck="sleep_hours" data-v="${h}">${h === 5 ? "≤5" : h === 9 ? "9+" : h}h</button>`).join("")}</div></div>`;
    const water = `<div class="ck-row"><span class="why">Water</span><div class="stepper"><button type="button" class="icon-btn" data-water="-1" aria-label="One glass less">−</button>
      <strong>${ck.water ?? 0}</strong><span class="why">glass${ck.water === 1 ? "" : "es"}</span><button type="button" class="icon-btn" data-water="1" aria-label="One more glass">+</button></div></div>`;
    $("#ckBody").innerHTML = part === "am" ? sleep + scaleRow("sleep_quality", QUALITY, "Sleep quality") + scaleRow("energy_am", LEVEL, "Energy")
      : scaleRow("mood", MOOD, "Mood") + scaleRow("energy", LEVEL, "Energy") + water;
    const amDone = ck.sleep_hours != null && ck.energy_am, pmDone = ck.mood && ck.energy;
    $("#ckState").textContent = amDone && pmDone ? "Both done today" : amDone ? "Morning done" : pmDone ? "Evening done" : "";
  }
  let ckSave = Promise.resolve();
  async function saveCk(patch) {
    Object.assign(ck, patch); renderCheckin();
    ckSave = ckSave.then(async () => { const d = await api("/api/checkin", { method: "PUT", body: patch }); ck = { ...d.today_checkin }; renderCheckin(); }).catch(fail);
    return ckSave;
  }
  $("#ckPart").addEventListener("click", (e) => { const b = e.target.closest?.("[data-part]"); if (b) { part = b.dataset.part; renderCheckin(); } });
  $("#ckBody").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-ck]");
    if (b) { const k = b.dataset.ck, v = Number(b.dataset.v); saveCk({ [k]: ck[k] === v ? null : v }); return; }
    const w = e.target.closest?.("[data-water]");
    if (w) saveCk({ water: Math.max(0, Math.min(30, (ck.water ?? 0) + Number(w.dataset.water))) });
  });
  $("#billsDue").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-bill-act]"); if (!b) return;
    const row = b.closest("[data-bill]"); b.disabled = true;
    try { await billAction(row.dataset.bill, b.dataset.billAct, row.dataset.due); row.remove(); toast(b.dataset.billAct === "pay" ? "Saved as an expense" : "Skipped this charge"); onPaid?.(); }
    catch (err) { fail(err); b.disabled = false; }
  });

  function clear() {
    ticket++; billTicket++; plan = null; bills = null; ck = null; editing = null;
    for (const id of ["planStudy", "studyExams", "planInbox", "planBoard", "planCols", "planFilter", "planProjects", "billList", "billTotal", "billCompare", "billsDue", "ckBody", "ckState"]) $(`#${id}`)?.replaceChildren();
  }
  return { load, loadBills, renderToday, clear, onBillPaid: (fn) => { onPaid = fn; } };
}

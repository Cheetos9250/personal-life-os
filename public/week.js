// Weekly planner card on the Plan view: your blocks + Study OS classes/exams + tasks due, one list per day.
// Overlaps are only warned about. All user text goes through esc().
const KIND = { class: "Class", study: "Study", case: "Case work", free: "Free time", deadline: "Deadline", other: "Other", exam: "Exam", task: "Task due" };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function initWeekUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  const root = $("#planWeek");
  if (!root) return { load() {}, clear() {} };
  let start = null, data = null, ticket = 0;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const shift = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const label = (d) => { const x = new Date(`${d}T12:00:00Z`); return `${DOW[x.getUTCDay()]} ${x.getUTCDate()}/${x.getUTCMonth() + 1}`; };
  const time = (i) => (i.start ? `${i.start}${i.end && i.end !== i.start ? `–${i.end}` : ""}` : "");

  function render() {
    if (!data) return;
    const conflicts = data.conflicts.length ? `<p class="why wk-warn" role="status">⚠️ Overlap: ${data.conflicts.map((c) => `${esc(label(c.day))} ${esc(c.a)} (${esc(c.a_time)}) and ${esc(c.b)} (${esc(c.b_time)})`).join("; ")}</p>` : "";
    const opts = data.days.map((d) => `<option value="${esc(d.day)}" ${d.day === data.today ? "selected" : ""}>${esc(label(d.day))}</option>`).join("");
    root.innerHTML = `<div class="ck-head"><h2 class="card-title">Week <small>${esc(label(data.start))} – ${esc(label(data.end))}</small></h2>
      <div class="chips"><button type="button" class="chip" data-wk="-7" aria-label="Previous week">‹</button><button type="button" class="chip" data-wk="0">This week</button><button type="button" class="chip" data-wk="7" aria-label="Next week">›</button></div></div>
      ${conflicts}
      <ul class="plain wk-days">${data.days.map((d) => `<li class="wk-day ${d.day === data.today ? "today" : ""}"><strong>${esc(label(d.day))}</strong>
        ${d.items.length ? `<ul class="plain">${d.items.map((i) => `<li class="sum-row"><span>${i.start ? `<small>${esc(time(i))}</small> ` : ""}${esc(i.title)}</span>
          <span><small>${esc(KIND[i.kind] || i.kind)}${i.source === "study" ? " · Study OS" : ""}</small>${i.source === "me" ? ` <button type="button" class="btn small quiet" data-wk-del="${esc(i.id)}" aria-label="Delete ${esc(i.title)}">✕</button>` : ""}</span></li>`).join("")}</ul>` : `<small class="why"> free</small>`}</li>`).join("")}</ul>
      <form id="wkForm" class="task-form">
        <input type="text" name="title" maxlength="120" autocomplete="off" placeholder="Add a block, e.g. Case research" aria-label="Block title" required>
        <select name="day" aria-label="Day">${opts}</select>
        <select name="kind" aria-label="Kind">${Object.entries(KIND).filter(([k]) => !["exam", "task"].includes(k)).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
        <label class="why">From <input type="time" name="start"></label><label class="why">To <input type="time" name="end"></label>
        <button type="submit" class="btn">Add</button></form>
      <p class="why">Deadlines and Case-work days send a Telegram reminder the day before. Overlaps are warned, never blocked.</p>`;
  }
  async function load(s = start) {
    const t = ++ticket;
    const d = await api(`/api/week${s ? `?start=${encodeURIComponent(s)}` : ""}`);
    if (t !== ticket || isLocked()) return;
    data = d; start = d.start; render();
  }
  root.addEventListener("click", (e) => {
    const n = e.target.closest?.("[data-wk]");
    if (n) { const v = Number(n.dataset.wk); load(v === 0 ? null : shift(start, v)).catch(fail); return; }
    const del = e.target.closest?.("[data-wk-del]");
    if (del) { del.disabled = true; api(`/api/week/blocks/${encodeURIComponent(del.dataset.wkDel)}`, { method: "DELETE" }).then((d) => { data = d; render(); }).catch((x) => { fail(x); del.disabled = false; }); }
  });
  root.addEventListener("submit", async (e) => {
    if (e.target.id !== "wkForm") return;
    e.preventDefault();
    const f = new FormData(e.target), body = { title: f.get("title"), day: f.get("day"), kind: f.get("kind"), start: f.get("start") || null, end: f.get("end") || null };
    try {
      const d = await api("/api/week/blocks", { method: "POST", body });
      data = d; start = d.start; render();
      toast(d.warnings?.length ? "Added. It overlaps another block that day." : "Added to your week");
    } catch (err) { fail(err); }
  });
  function clear() { ticket++; data = null; start = null; root.replaceChildren(); }
  return { load: () => load(null), clear };
}

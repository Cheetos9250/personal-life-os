// Monthly budgets (Money view): a progress bar per category and a small form to set or remove a limit.
// Reloads whenever the Money view loads (event "money:loaded"), so month changes and new entries show at once.
export function initBudgetsUI({ api, thb, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let ticket = 0, data = null;

  function render() {
    if (!data) return;
    const rows = data.budgets;
    $("#budgetTotal").textContent = rows.length ? `${thb(data.total.spent_thb)} of ${thb(data.total.limit_thb)} (${data.total.pct}%)` : "";
    $("#budgetList").innerHTML = rows.map((b) => `<li class="budget ${esc(b.state)}">
        <span class="cat">${esc(b.category)}</span>
        <span class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, b.pct)}" aria-label="${esc(b.category)} budget used"><span class="bar" style="width:${Math.min(100, b.pct)}%"></span></span>
        <span class="v">${thb(b.spent_thb)} / ${thb(b.limit_thb)} <small>${b.pct}%</small></span>
        <small class="note">${b.state === "over" ? `Over by ${thb(-b.remaining_thb)}` : `${thb(b.remaining_thb)} left`}${b.state === "warn" ? " · nearly used" : ""}</small>
        <button type="button" class="btn small quiet" data-budget-del="${esc(b.category)}" aria-label="Remove ${esc(b.category)} budget">Remove</button></li>`).join("")
      || `<li class="empty-row">No budgets yet. Set a limit for Food or Transport and get a Telegram warning at 80% and 100%.</li>`;
    const sel = $("#budgetCategory"), cur = sel.value;
    sel.innerHTML = (data.categories || []).map((c) => `<option ${c === cur ? "selected" : ""}>${esc(c)}</option>`).join("");
    $("#budgetNote").textContent = data.unbudgeted_thb > 0 && rows.length ? `${thb(data.unbudgeted_thb)} spent in categories without a budget.` : "";
  }
  async function load(month) {
    const t = ++ticket;
    const d = await api(`/api/budgets?month=${encodeURIComponent(month)}`);
    if (t === ticket && !isLocked()) { data = d; render(); }
  }
  document.addEventListener("money:loaded", (e) => { load(e.detail.month).catch(() => {}); });

  $("#budgetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/budgets", { method: "POST", body: { category: $("#budgetCategory").value, limit: $("#budgetLimit").value } });
      if (r?.error) throw new Error(r.message);
      $("#budgetLimit").value = ""; toast("Budget saved");
      const m = document.querySelector("#finMonth")?.dataset.month; await load(m || new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7));
    } catch (err) { toast(err.message); }
  });
  $("#budgetList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-budget-del]"); if (!b) return;
    try {
      await api(`/api/budgets/${encodeURIComponent(b.dataset.budgetDel)}`, { method: "DELETE", body: {} });
      toast("Budget removed"); await load($("#finMonth")?.dataset.month || new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7));
    } catch (err) { toast(err.message); }
  });
  function clear() { ticket++; data = null; $("#budgetList")?.replaceChildren(); $("#budgetTotal").textContent = ""; $("#budgetNote").textContent = ""; $("#budgetLimit").value = ""; }
  return { load, clear };
}

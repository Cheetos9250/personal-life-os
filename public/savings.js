// Savings goals (Money view): progress bar, suggested amount per month, add or take out money.
export function initSavingsUI({ api, thb, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let ticket = 0, data = null;
  const when = (g) => (g.deadline === null ? "no deadline" : g.days_left < 0 ? `deadline passed (${g.deadline})` : g.days_left === 0 ? "deadline today" : `${g.days_left} day${g.days_left === 1 ? "" : "s"} left (${g.deadline})`);

  function render() {
    if (!data) return;
    $("#savingsTotal").textContent = data.goals.length ? `${thb(data.saved_total_thb)} saved` : "";
    $("#savingsList").innerHTML = data.goals.map((g) => `<li class="saving ${esc(g.state)}" data-goal="${esc(g.id)}">
        <span class="cat">${esc(g.name)}</span>
        <span class="track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.pct}" aria-label="${esc(g.name)} saved"><span class="bar" style="width:${g.pct}%"></span></span>
        <span class="v">${thb(g.saved_thb)} / ${thb(g.target_thb)} <small>${g.pct}%</small></span>
        <small class="note">${g.done ? "Goal reached 🎉" : `${thb(g.remaining_thb)} to go · ${esc(when(g))}${g.suggested_monthly_thb != null ? ` · save about ${thb(g.suggested_monthly_thb)} a month` : ""}`}</small>
        <span class="acts"><input type="text" inputmode="decimal" maxlength="10" autocomplete="off" placeholder="Amount (− to take out)" aria-label="Amount for ${esc(g.name)}" data-goal-amount>
          <button type="button" class="btn small" data-goal-act="deposit">Add</button>
          <button type="button" class="btn small quiet" data-goal-act="delete">Delete</button></span></li>`).join("")
      || `<li class="empty-row">No savings goals yet. Add tuition, a laptop, a trip… with a target and a date.</li>`;
    if (data.goals.some((g) => !g.done && g.suggested_monthly_thb != null)) $("#savingsNote").textContent = `Suggested in total: about ${thb(data.suggested_monthly_total_thb)} a month for goals with a deadline.`;
    else $("#savingsNote").textContent = "";
  }
  async function load() {
    const t = ++ticket; const d = await api("/api/savings");
    if (t === ticket && !isLocked()) { data = d; render(); }
  }
  $("#savingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/savings", { method: "POST", body: { name: $("#savingsName").value, target: $("#savingsTarget").value, deadline: $("#savingsDeadline").value || null, saved: $("#savingsStart").value } });
      if (r?.error) throw new Error(r.message);
      for (const id of ["savingsName", "savingsTarget", "savingsDeadline", "savingsStart"]) $(`#${id}`).value = "";
      toast("Goal added"); data = r; render();
    } catch (err) { toast(err.message); }
  });
  $("#savingsList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-goal-act]"); if (!b) return;
    const li = b.closest("[data-goal]"), id = encodeURIComponent(li.dataset.goal);
    try {
      let r;
      if (b.dataset.goalAct === "delete") {
        if (!confirm("Delete this goal? Your income and spending records are not touched.")) return;
        r = await api(`/api/savings/${id}`, { method: "DELETE", body: { confirm: true } });
      } else r = await api(`/api/savings/${id}/deposit`, { method: "POST", body: { amount: li.querySelector("[data-goal-amount]").value } });
      if (r?.error) throw new Error(r.message);
      data = r; render(); toast(b.dataset.goalAct === "delete" ? "Goal deleted" : "Saved");
    } catch (err) { toast(err.message); }
  });
  function clear() { ticket++; data = null; $("#savingsList")?.replaceChildren(); $("#savingsTotal").textContent = ""; $("#savingsNote").textContent = ""; for (const id of ["savingsName", "savingsTarget", "savingsDeadline", "savingsStart"]) $(`#${id}`).value = ""; }
  return { load, clear };
}

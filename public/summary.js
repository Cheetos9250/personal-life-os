// Daily glance (Today) and weekly summary (Progress). Read-only: everything comes from /api/summary.
export function initSummaryUI({ api, thb, esc, show, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let ticket = 0;
  const get = async () => { const t = ++ticket; const d = await api("/api/summary"); return t === ticket && !isLocked() ? d : null; };
  const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const change = (now, prev, unit = "") => {
    if (prev == null || now == null) return "";
    const diff = Math.round((now - prev) * 10) / 10;
    return diff === 0 ? "same as the week before" : `${diff > 0 ? "+" : "−"}${unit === "฿" ? thb(Math.abs(diff)) : Math.abs(diff)} vs the week before`;
  };

  async function loadToday() {
    const d = await get(); if (!d) return;
    const t = d.today, sk = t.skin;
    $("#glance").innerHTML = `
      <button type="button" class="g" data-go="finance"><span>Spent today</span><strong>${esc(thb(t.spend_thb))}</strong><small>${t.spend_count} item${t.spend_count === 1 ? "" : "s"}</small></button>
      <button type="button" class="g" data-go="life" data-tab="habits"><span>Habits</span><strong>${t.habits_total ? `${t.habits_done}/${t.habits_total}` : "–"}</strong><small>${t.habits_total ? (t.habits_done === t.habits_total ? "all done" : "done today") : "add habits"}</small></button>
      <button type="button" class="g" data-go="clips"><span>Unwatched clips</span><strong>${t.clips_unwatched}</strong><small>${t.clips_unwatched ? "waiting" : "all caught up"}</small></button>
      <button type="button" class="g" data-go="life" data-tab="skin"><span>Skincare</span><strong>${sk.am ? "AM ✓" : "AM –"} ${sk.pm ? "PM ✓" : "PM –"}</strong><small>${sk.rating ? `skin ${sk.rating}/5` : "not rated"}</small></button>
      <button type="button" class="g" data-go="life" data-tab="journal"><span>Journal</span><strong>${t.journal_written ? "Written" : "–"}</strong><small>${t.journal_written ? "today" : "write a line"}</small></button>`;
  }

  async function loadWeek() {
    const d = await get(); if (!d) return;
    const w = d.week, max = Math.max(1, ...w.top_categories.map((c) => c.thb));
    const skinChange = w.skin_rating_avg != null && w.skin_rating_prev_avg != null
      ? (w.skin_rating_avg > w.skin_rating_prev_avg ? "better than" : w.skin_rating_avg < w.skin_rating_prev_avg ? "worse than" : "same as") + " the week before" : "";
    $("#weekRange").textContent = `${fmt(w.from)} – ${fmt(w.to)}`;
    $("#weekBody").innerHTML = `
      <div class="stat-row three">
        <div class="stat"><span>Spent</span><strong>${esc(thb(w.spend_thb))}</strong><small>${esc(change(w.spend_thb, w.spend_prev_thb, "฿"))}</small></div>
        <div class="stat"><span>Habits done</span><strong>${w.habit_rate == null ? "–" : `${w.habit_rate}%`}</strong><small>${w.habits.length} habit${w.habits.length === 1 ? "" : "s"}</small></div>
        <div class="stat inv"><span>Skin (avg)</span><strong>${w.skin_rating_avg == null ? "–" : `${w.skin_rating_avg}/5`}</strong><small>${esc(skinChange)}</small></div>
      </div>
      <div class="card"><h2 class="card-title">Money</h2>
        ${w.top_categories.length ? `<ul class="bars">${w.top_categories.map((c) => `<li><span class="cat">${esc(c.category)}</span><span class="track"><span class="bar" style="width:${Math.round((c.thb / max) * 100)}%"></span></span><span class="v">${esc(thb(c.thb))}</span></li>`).join("")}</ul>` : `<p class="why">No spending recorded this week.</p>`}
        <p class="why">Received ${esc(thb(w.income_thb))} · the week before you spent ${esc(thb(w.spend_prev_thb))}</p></div>
      <div class="card"><h2 class="card-title">Habits</h2>
        ${w.habits.length ? `<ul class="plain list">${w.habits.map((h) => `<li class="sum-row"><span>${esc(h.name)}</span><span><b>${h.week}/7</b> <small>${h.streak ? `streak ${h.streak}` : "no streak"} · best ${h.best}</small></span></li>`).join("")}</ul>` : `<p class="why">No habits yet.</p>`}</div>
      <div class="card"><h2 class="card-title">Clips</h2>
        <p class="sum-line">Saved <b>${w.clips_saved}</b> · watched <b>${w.clips_watched}</b> · still unwatched <b>${w.clips_unwatched}</b></p></div>
      <div class="card"><h2 class="card-title">Journal and goals</h2>
        <p class="sum-line">Wrote on <b>${w.journal_days}</b> of 7 days${w.mood_avg != null ? ` · average mood <b>${w.mood_avg}/5</b>` : ""}</p>
        <p class="sum-line">${w.goals_active} active goal${w.goals_active === 1 ? "" : "s"}${w.goals_avg_progress != null ? ` · average progress <b>${w.goals_avg_progress}%</b>` : ""}${w.goals_done ? ` · finished <b>${w.goals_done}</b> this week` : ""}</p>
        ${w.goals_due_soon.length ? `<ul class="plain list">${w.goals_due_soon.map((g) => `<li class="sum-row"><span>${esc(g.title)}</span><small>due ${esc(fmt(g.target_date))} · ${g.progress}%</small></li>`).join("")}</ul>` : ""}</div>
      <div class="card"><h2 class="card-title">Skincare</h2>
        <p class="sum-line">Full routine (morning + night) on <b>${w.skin_routine_days}</b> of 7 days · ${w.skin_photos} progress photo${w.skin_photos === 1 ? "" : "s"}</p></div>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("#glance [data-go]"); if (!b) return;
    show(b.dataset.go, b.dataset.tab);
  });
  function clear() { ticket++; for (const id of ["glance", "weekBody", "weekRange"]) $(`#${id}`)?.replaceChildren(); }
  return { loadToday, loadWeek, clear };
}

// Daily glance (Today) and weekly summary (Progress). Read-only: everything comes from /api/summary.
export function initSummaryUI({ api, thb, esc, show, isLocked, onToday }) {
  const $ = (s) => document.querySelector(s);
  let ticket = 0;
  const get = async () => { const t = ++ticket; const d = await api("api/summary"); return t === ticket && !isLocked() ? d : null; };
  const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const change = (now, prev, unit = "") => {
    if (prev == null || now == null) return "";
    const diff = Math.round((now - prev) * 10) / 10;
    return diff === 0 ? "same as the week before" : `${diff > 0 ? "+" : "−"}${unit === "฿" ? thb(Math.abs(diff)) : Math.abs(diff)} vs the week before`;
  };

  // AI digest card. Read-only text; "rules" means no AI was available and plain facts are shown.
  const DIGEST_TITLE = { morning: "Morning plan", evening: "Evening review", week: "Week in review" };
  async function loadDigest(box, kind, fresh = false) {
    if (!box) return;
    const t = ++digestTicket[kind];
    box.innerHTML = `<h2 class="card-title">${DIGEST_TITLE[kind]}</h2><p class="why">Writing…</p>`;
    try {
      const d = await api(`api/digest?kind=${kind}${fresh ? "&fresh=1" : ""}`);
      if (t !== digestTicket[kind] || isLocked()) return;
      const lines = String(d.text || "").split("\n").map((x) => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);
      box.innerHTML = `<h2 class="card-title">${DIGEST_TITLE[kind]}${d.source === "ai" ? " <small>AI</small>" : ""}<button type="button" class="btn small quiet redo" data-digest="${kind}" aria-label="Refresh">↻</button></h2>
        <ul class="plain list digest-lines">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`;
    } catch { if (t === digestTicket[kind] && !isLocked()) box.innerHTML = `<h2 class="card-title">${DIGEST_TITLE[kind]}</h2><p class="why">Couldn't load. <button type="button" class="btn small ghost" data-digest="${kind}">Try again</button></p>`; }
  }
  const digestTicket = { morning: 0, evening: 0, week: 0 };
  // Morning plan until 15:00 Bangkok, evening review after (same split as the check-in).
  const todayKind = () => (Number(new Date().toLocaleString("en-GB", { hour: "2-digit", hour12: false, timeZone: "Asia/Bangkok" })) < 15 ? "morning" : "evening");
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-digest]"); if (!b) return;
    const k = b.dataset.digest; loadDigest($(k === "week" ? "#digestWeek" : "#digestToday"), k, true);
  });

  // Calendar + unread mail pushed from your Google account (read-only). Hidden until the first sync.
  const clock = (e) => (e.all_day ? "All day" : new Date(Date.parse(e.start) + 7 * 3600000).toISOString().slice(11, 16));
  function renderGoogle(g) {
    const box = $("#googleCard"); if (!box) return;
    if (!g) { box.hidden = true; box.replaceChildren(); return; }
    box.hidden = false;
    const li = (e) => `<li class="sum-row"><span>${esc(e.title)}${e.location ? ` <small>${esc(e.location)}</small>` : ""}</span><small>${esc(clock(e))}</small></li>`;
    box.innerHTML = `<h2 class="card-title">Calendar and mail${g.stale ? " <small>(not synced for hours)</small>" : ""}</h2>
      ${g.events_today.length ? `<ul class="plain list">${g.events_today.map(li).join("")}</ul>` : `<p class="why">Nothing on the calendar today.</p>`}
      ${g.events_tomorrow.length ? `<p class="why">Tomorrow: ${g.events_tomorrow.slice(0, 3).map((e) => esc(e.title)).join(", ")}${g.events_tomorrow.length > 3 ? ` +${g.events_tomorrow.length - 3}` : ""}</p>` : ""}
      <p class="sum-line">Unread important mail: <b>${g.mail_unread}</b></p>
      ${g.mail.length ? `<ul class="plain list">${g.mail.map((m) => `<li class="sum-row"><span>${esc(m.subject)}</span><small>${esc(m.from)}</small></li>`).join("")}</ul>` : ""}`;
  }

  async function loadToday() {
    loadDigest($("#digestToday"), todayKind());
    const d = await get(); if (!d) return;
    const t = d.today, sk = t.skin, ck = t.checkin || {};
    onToday?.(t);
    renderGoogle(t.google);
    $("#glance").innerHTML = `
      <button type="button" class="g" data-go="plan"><span>Doing now</span><strong>${(t.doing || []).length}</strong><small>${t.inbox_open ? `${t.inbox_open} in Inbox` : "Inbox empty"}</small></button>
      ${t.money_unavailable ? `<button type="button" class="g" data-go="finance"><span>Money</span><strong>–</strong><small>unavailable</small></button>` : `
      ${t.money_now_thb != null ? `<button type="button" class="g" data-go="finance"><span>Money now</span><strong>${esc(thb(t.money_now_thb))}</strong><small>last recorded</small></button>` : ""}
      <button type="button" class="g" data-go="finance"><span>Spent today</span><strong>${esc(thb(t.spend_thb))}</strong><small>${t.spend_count} item${t.spend_count === 1 ? "" : "s"}</small></button>`}
      <button type="button" class="g" data-go="life" data-tab="habits"><span>Habits</span><strong>${t.habits_total ? `${t.habits_done}/${t.habits_total}` : "–"}</strong><small>${t.habits_total ? (t.habits_done === t.habits_total ? "all done" : "done today") : "add habits"}</small></button>
      <button type="button" class="g" data-go="clips"><span>Unwatched clips</span>${t.clips_unavailable ? "<strong>–</strong><small>unavailable</small>" : `<strong>${t.clips_unwatched}</strong><small>${t.clips_unwatched ? "waiting" : "all caught up"}</small>`}</button>
      <button type="button" class="g" data-go="life" data-tab="skin"><span>Skincare</span><strong>${sk.am ? "AM ✓" : "AM –"} ${sk.pm ? "PM ✓" : "PM –"}</strong><small>${sk.rating ? `skin ${sk.rating}/5` : "not rated"}</small></button>
      <button type="button" class="g" data-go="today" data-ck><span>Water</span><strong>${ck.water ?? 0}</strong><small>glass${ck.water === 1 ? "" : "es"}${ck.sleep_hours != null ? ` · slept ${ck.sleep_hours}h` : ""}</small></button>
      <button type="button" class="g" data-go="life" data-tab="journal"><span>Journal</span><strong>${t.journal_written ? "Written" : "–"}</strong><small>${t.journal_written ? "today" : "write a line"}</small></button>`;
  }

  async function loadWeek() {
    loadDigest($("#digestWeek"), "week");
    const d = await get(); if (!d) return;
    const w = d.week, max = Math.max(1, ...w.top_categories.map((c) => c.thb));
    const skinChange = w.skin_rating_avg != null && w.skin_rating_prev_avg != null
      ? (w.skin_rating_avg > w.skin_rating_prev_avg ? "better than" : w.skin_rating_avg < w.skin_rating_prev_avg ? "worse than" : "same as") + " the week before" : "";
    $("#weekRange").textContent = `${fmt(w.from)} – ${fmt(w.to)}`;
    $("#weekBody").innerHTML = `
      <div class="stat-row three">
        <div class="stat"><span>Spent</span>${w.spend_thb == null ? "<strong>–</strong><small>Money unavailable</small>" : `<strong>${esc(thb(w.spend_thb))}</strong><small>${esc(change(w.spend_thb, w.spend_prev_thb, "฿"))}</small>`}</div>
        <div class="stat"><span>Habits done</span><strong>${w.habit_rate == null ? "–" : `${w.habit_rate}%`}</strong><small>${w.habits.length} habit${w.habits.length === 1 ? "" : "s"}</small></div>
        <div class="stat inv"><span>Skin (avg)</span><strong>${w.skin_rating_avg == null ? "–" : `${w.skin_rating_avg}/5`}</strong><small>${esc(skinChange)}</small></div>
      </div>
      <div class="card"><h2 class="card-title">Money</h2>
        ${w.top_categories.length ? `<ul class="bars">${w.top_categories.map((c) => `<li><span class="cat">${esc(c.category)}</span><span class="track"><span class="bar" style="width:${Math.round((c.thb / max) * 100)}%"></span></span><span class="v">${esc(thb(c.thb))}</span></li>`).join("")}</ul>` : `<p class="why">No spending recorded this week.</p>`}
        <p class="why">Received ${esc(thb(w.income_thb))} · the week before you spent ${esc(thb(w.spend_prev_thb))}</p></div>
      <div class="card"><h2 class="card-title">Tasks and projects</h2>
        <p class="sum-line">Finished <b>${w.tasks_done}</b> task${w.tasks_done === 1 ? "" : "s"} · doing <b>${w.tasks_doing}</b> · backlog <b>${w.tasks_backlog}</b> · Inbox <b>${w.inbox_open}</b> to sort</p>
        ${w.projects.length ? `<ul class="bars">${w.projects.map((p) => `<li><span class="cat">${esc(p.name)}</span><span class="track"><span class="bar" style="width:${p.progress}%"></span></span><span class="v">${p.done}/${p.total}</span></li>`).join("")}</ul>` : ""}</div>
      <div class="card"><h2 class="card-title">Check-ins</h2>
        ${w.checkin_days ? `<div class="stat-row ck-stats">
          <div><span>Sleep</span><strong>${w.sleep_avg ?? "–"}h</strong><small>${esc(change(w.sleep_avg, w.sleep_prev_avg))}</small></div>
          <div><span>Energy</span><strong>${w.energy_avg ?? "–"}/5</strong><small>${esc(change(w.energy_avg, w.energy_prev_avg))}</small></div>
          <div><span>Mood</span><strong>${w.checkin_mood_avg ?? "–"}/5</strong><small>${esc(change(w.checkin_mood_avg, w.checkin_mood_prev_avg))}</small></div>
          <div><span>Water</span><strong>${w.water_avg ?? "–"}</strong><small>glasses a day</small></div></div>
          <div class="ck-week" aria-label="Energy each day this week">${w.checkins.map((c) => { const e = c.energy_am || c.energy; return `<div class="cw"><i style="height:${e ? e * 20 : 4}%"></i><small>${esc(fmt(c.day).split(" ")[0])}</small></div>`; }).join("")}</div>
          <p class="why">Checked in on ${w.checkin_days} of 7 days · bar = energy (1–5)</p>` : `<p class="why">No check-ins this week. It's on Today: 3 taps in the morning, 3 in the evening.</p>`}</div>
      <div class="card"><h2 class="card-title">Bills</h2>
        <p class="sum-line">Paid <b>${w.bills_paid}</b> this week (${esc(thb(w.bills_paid_thb))}) · subscriptions about <b>${esc(thb(w.subscriptions_monthly_thb))}</b> a month</p>
        ${w.bills_next7.length ? `<ul class="plain list">${w.bills_next7.map((b) => `<li class="sum-row"><span>${esc(b.name)}</span><small>${esc(thb(b.amount_thb))} · ${b.state === "overdue" ? "overdue since" : "due"} ${esc(fmt(b.next_due))}</small></li>`).join("")}</ul>` : `<p class="why">Nothing due in the next 7 days.</p>`}</div>
      <div class="card"><h2 class="card-title">Habits</h2>
        ${w.habits.length ? `<ul class="plain list">${w.habits.map((h) => `<li class="sum-row"><span>${esc(h.name)}</span><span><b>${h.week}/7</b> <small>${h.streak ? `streak ${h.streak}` : "no streak"} · best ${h.best}</small></span></li>`).join("")}</ul>` : `<p class="why">No habits yet.</p>`}</div>
      <div class="card"><h2 class="card-title">Clips</h2>
        <p class="sum-line">${w.clips_saved == null ? "Clips: unavailable right now" : `Saved <b>${w.clips_saved}</b> · watched <b>${w.clips_watched}</b> · still unwatched <b>${w.clips_unwatched}</b>`}</p></div>
      <div class="card"><h2 class="card-title">Journal and goals</h2>
        <p class="sum-line">Wrote on <b>${w.journal_days}</b> of 7 days${w.mood_avg != null ? ` · average mood <b>${w.mood_avg}/5</b>` : ""}</p>
        <p class="sum-line">${w.goals_active} active goal${w.goals_active === 1 ? "" : "s"}${w.goals_avg_progress != null ? ` · average progress <b>${w.goals_avg_progress}%</b>` : ""}${w.goals_done ? ` · finished <b>${w.goals_done}</b> this week` : ""}</p>
        ${w.goals_due_soon.length ? `<ul class="plain list">${w.goals_due_soon.map((g) => `<li class="sum-row"><span>${esc(g.title)}</span><small>due ${esc(fmt(g.target_date))} · ${g.progress}%</small></li>`).join("")}</ul>` : ""}</div>
      <div class="card"><h2 class="card-title">Skincare</h2>
        <p class="sum-line">Full routine (morning + night) on <b>${w.skin_routine_days}</b> of 7 days · ${w.skin_photos} progress photo${w.skin_photos === 1 ? "" : "s"}</p></div>`;
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("#glance [data-go]"); if (!b) return;
    if (b.hasAttribute("data-ck")) { document.querySelector(".card.checkin")?.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    show(b.dataset.go, b.dataset.tab);
  });
  function clear() { ticket++; digestTicket.morning++; digestTicket.evening++; digestTicket.week++;
    for (const id of ["glance", "weekBody", "weekRange", "digestToday", "digestWeek", "googleCard"]) $(`#${id}`)?.replaceChildren(); }
  return { loadToday, loadWeek, clear };
}

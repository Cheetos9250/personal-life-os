// Life view: habits, journal, long-term goals, skincare. All user text goes through esc().
const MOODS = ["", "Bad", "Low", "Okay", "Good", "Great"];
const SKIN = ["", "Bad", "Poor", "Okay", "Good", "Great"];
const KIND = { cleanser: "Cleanser", toner: "Toner", serum: "Serum", moisturiser: "Moisturiser", sunscreen: "Sunscreen", treatment: "Treatment", mask: "Mask", other: "Other" };
const SLOT = { am: "Morning", pm: "Night", both: "Morning + night" };
// Usual application order: thinnest to thickest, sunscreen last.
const ORDER = ["cleanser", "toner", "serum", "treatment", "mask", "other", "moisturiser", "sunscreen"];
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/** Compresses a picked photo to a JPEG data URL (longest side <= max px). */
export function compressImage(file, max = 1000, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read that photo.")); };
    img.src = url;
  });
}

/** "Improving" when the newer half of the last 30 days' ratings averages higher than the older half. */
export function skinTrend(logs) {
  const r = logs.filter((l) => l.rating).map((l) => l.rating);
  if (r.length < 4) return { label: "Not enough ratings yet", detail: "Rate your skin on 4+ days to see a trend." };
  const h = Math.floor(r.length / 2), a = r.slice(0, h), b = r.slice(r.length - h);
  const av = (x) => x.reduce((s, v) => s + v, 0) / x.length, d = av(b) - av(a);
  const detail = `Average ${av(a).toFixed(1)} → ${av(b).toFixed(1)} (older vs newer ratings)`;
  return d >= 0.3 ? { label: "Improving", detail } : d <= -0.3 ? { label: "Getting worse", detail } : { label: "Steady", detail };
}

export function initLifeUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let tab = "habits", editingJournal = null, journalMood = null, skin = null, photoCache = new Map(), ticket = 0;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const fresh = () => { const t = ++ticket; return () => t === ticket && !isLocked(); };

  // ---------- Tabs ----------
  // Skincare lives under Habits (one tab); old links to "skin" open Habits and scroll to it.
  function setTab(t) {
    const toSkin = t === "skin"; if (toSkin) t = "habits";
    tab = t;
    document.querySelectorAll("#lifeTabs [data-life-tab]").forEach((b) => { const on = b.dataset.lifeTab === t; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    document.querySelectorAll(".life-panel").forEach((p) => (p.hidden = p.id !== `life-${t}` && p.dataset.with !== t));
    return load().then(() => { if (toSkin) $("#life-skin")?.scrollIntoView?.({ block: "start" }); });
  }
  $("#lifeTabs").addEventListener("click", (e) => { const b = e.target.closest?.("[data-life-tab]"); if (b) setTab(b.dataset.lifeTab).catch(fail); });
  const load = () => ({ habits: loadHabits, journal: loadJournal, goals: loadGoals, }[tab])();

  // ---------- Habits ----------
  function renderHabits(d) {
    $("#habitList").innerHTML = d.habits.map((h) => `<li class="habit" data-habit="${esc(h.id)}">
      <div class="habit-top"><b>${esc(h.name)}</b><small>${h.streak ? `Streak ${h.streak} day${h.streak === 1 ? "" : "s"}` : "No streak yet"}${h.best > h.streak ? ` · best ${h.best}` : ""}</small><details class="more"><summary aria-label="More">•••</summary><button type="button" class="btn small quiet" data-habit-del>Remove</button></details></div>
      <div class="week-dots">${d.week.map((day) => { const on = h.done.includes(day); const isToday = day === d.today;
        return `<button type="button" class="dot ${on ? "on" : ""} ${isToday ? "today" : ""}" data-check="${esc(day)}" aria-pressed="${on}" aria-label="${esc(fmtDay(day))}${on ? " done" : ""}"><span>${DOW[new Date(`${day}T12:00:00Z`).getUTCDay()]}</span></button>`; }).join("")}</div></li>`).join("")
      || `<li class="empty">No habits yet. Add one below, e.g. drink 2L water, sleep before 23:00.</li>`;
    renderHeat(d.heat);
  }
  // Heatmap: 12 weeks, one square a day, shade = share of habits done that day.
  function renderHeat(h) {
    const box = $("#habitHeat"); if (!box) return;
    if (!h || !h.total) { box.innerHTML = ""; return; }
    const lvl = (n) => (!n ? 0 : Math.min(4, Math.ceil((n / h.total) * 4)));
    const pad = new Date(`${h.days[0]}T12:00:00Z`).getUTCDay(), active = h.counts.filter(Boolean).length;
    box.innerHTML = `<h3>Last 12 weeks</h3><div class="heat" role="img" aria-label="Habit heatmap: ${active} of ${h.days.length} days with at least one habit done">`
      + h.days.map((day, i) => `<i class="h${lvl(h.counts[i])}" title="${esc(fmtDay(day))}: ${h.counts[i]} of ${h.total}"${i === 0 ? ` style="grid-row:${pad + 1}"` : ""}></i>`).join("")
      + `</div><p class="note">${active} active days · darker = more habits done</p>`;
  }
  async function loadHabits() { const ok = fresh(); const [d, k] = await Promise.all([api("api/habits"), api("api/skin")]); if (!ok()) return; renderHabits(d); skin = k; renderSkin(); }
  $("#habitForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const name = $("#habitName").value.trim(); if (!name) return;
    try { renderHabits(await api("api/habits", { method: "POST", body: { name } })); $("#habitName").value = ""; } catch (err) { fail(err); }
  });
  $("#habitList").addEventListener("click", async (e) => {
    const li = e.target.closest?.("[data-habit]"); if (!li) return;
    const id = encodeURIComponent(li.dataset.habit), dot = e.target.closest("[data-check]");
    try {
      if (dot) { dot.disabled = true; renderHabits(await api(`api/habits/${id}/check`, { method: "POST", body: { day: dot.dataset.check, done: dot.getAttribute("aria-pressed") !== "true" } })); }
      else if (e.target.closest("[data-habit-del]")) { if (!confirm("Remove this habit? Its history is kept in your data export.")) return; renderHabits(await api(`api/habits/${id}`, { method: "DELETE", body: { confirm: true } })); }
    } catch (err) { fail(err); if (dot) dot.disabled = false; }
  });

  // ---------- Journal ----------
  const moodSeg = (sel, value, name) => { $(sel).innerHTML = [1, 2, 3, 4, 5].map((m) => `<button type="button" class="chip ${value === m ? "active" : ""}" data-${name}="${m}" aria-pressed="${value === m}">${m} ${MOODS[m]}</button>`).join(""); };
  function resetJournal() { editingJournal = null; journalMood = null; $("#journalText").value = ""; $("#journalDay").value = ""; $("#journalSave").textContent = "Save entry"; $("#journalCancel").hidden = true; moodSeg("#journalMood", null, "mood"); }
  async function loadJournal() {
    const ok = fresh(); const q = $("#journalSearch").value.trim();
    const d = await api(`api/journal${q ? `?${new URLSearchParams({ q })}` : ""}`);
    if (!ok()) return;
    $("#journalDay").max = d.today; if (!$("#journalDay").value) $("#journalDay").value = d.today;
    $("#journalList").innerHTML = d.entries.map((j) => `<li class="entry" data-entry="${esc(j.id)}">
      <div class="entry-top"><b>${esc(fmtDay(j.day))}</b>${j.mood ? `<span class="pill">Mood ${j.mood} · ${esc(MOODS[j.mood])}</span>` : ""}<details class="more"><summary aria-label="More">•••</summary><button type="button" class="btn small ghost" data-entry-act="edit">Edit</button><button type="button" class="btn small quiet" data-entry-act="delete">Delete</button></details></div>
      <p class="entry-text">${esc(j.text)}</p></li>`).join("")
      || `<li class="empty">${q ? "No matching entries" : "Nothing written yet. How was today?"}</li>`;
    loadJournal.entries = d.entries;
  }
  $("#journalMood").addEventListener("click", (e) => { const b = e.target.closest?.("[data-mood]"); if (!b) return; const m = Number(b.dataset.mood); journalMood = journalMood === m ? null : m; moodSeg("#journalMood", journalMood, "mood"); });
  $("#journalForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const text = $("#journalText").value.trim(); if (!text) return;
    const body = { text, mood: journalMood, day: $("#journalDay").value || undefined };
    try {
      if (editingJournal) await api(`api/journal/${encodeURIComponent(editingJournal)}`, { method: "PATCH", body });
      else await api("api/journal", { method: "POST", body });
      toast(editingJournal ? "Entry updated" : "Saved to your journal"); resetJournal(); await loadJournal();
    } catch (err) { fail(err); }
  });
  $("#journalCancel").addEventListener("click", resetJournal);
  let jt = null; $("#journalSearch").addEventListener("input", () => { clearTimeout(jt); jt = setTimeout(() => loadJournal().catch(fail), 250); });
  $("#journalList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-entry-act]"); if (!b) return;
    const id = b.closest("[data-entry]").dataset.entry;
    if (b.dataset.entryAct === "edit") {
      const j = (loadJournal.entries || []).find((x) => x.id === id); if (!j) return;
      editingJournal = id; journalMood = j.mood; $("#journalText").value = j.text; $("#journalDay").value = j.day;
      moodSeg("#journalMood", j.mood, "mood"); $("#journalSave").textContent = "Save changes"; $("#journalCancel").hidden = false; $("#journalText").focus();
      return;
    }
    if (!confirm("Delete this journal entry?")) return;
    try { await api(`api/journal/${encodeURIComponent(id)}`, { method: "DELETE", body: { confirm: true } }); if (editingJournal === id) resetJournal(); await loadJournal(); } catch (err) { fail(err); }
  });

  // ---------- Goals ----------
  function goalCard(g, today) {
    const left = g.target_date ? daysBetween(today, g.target_date) : null;
    const when = g.target_date ? `${fmtDay(g.target_date)} · ${left > 0 ? `${left} days left` : left === 0 ? "today" : `${-left} days over`}` : "No target date";
    return `<li class="goal ${esc(g.status)}" data-goal="${esc(g.id)}">
      <div class="goal-top"><div><div class="goal-title">${esc(g.title)}</div><small>${esc(when)}</small></div>
        ${g.status !== "active" ? `<span class="pill">${g.status === "done" ? "Done" : "Dropped"}</span>` : ""}</div>
      ${g.why ? `<p class="why">Why: ${esc(g.why)}</p>` : ""}
      <ul class="bars"><li><span class="cat">Progress</span><span class="track"><span class="bar" style="width:${Math.max(0, Math.min(100, g.progress))}%"></span></span><span class="v">${g.progress}%</span></li></ul>
      ${g.steps.length ? `<ul class="steps">${g.steps.map((s, i) => `<li><label><input type="checkbox" data-step="${i}" ${s.done ? "checked" : ""}> <span>${esc(s.text)}</span></label></li>`).join("")}</ul>`
        : g.status === "active" ? `<label class="manual">Progress without steps <input type="range" min="0" max="100" step="5" value="${g.manual_progress}" data-goal-progress aria-label="Progress"></label>` : ""}
      ${g.status === "active" ? `<form class="quick-row step-form"><input type="text" maxlength="140" placeholder="Add a step" aria-label="New step"><button type="submit" class="btn small ghost">Add step</button></form>` : ""}
      <div class="acts">${g.status === "active" ? `<button type="button" class="btn small good" data-goal-act="done">Mark done</button>`
        : `<button type="button" class="btn small ghost" data-goal-act="active">Reopen</button>`}<details class="more"><summary aria-label="More">•••</summary>${g.status === "active" ? `${g.steps.length ? "" : `<button type="button" class="btn small quiet" data-goal-act="suggest">Suggest steps (AI)</button>`}<button type="button" class="btn small quiet" data-goal-act="dropped">Drop</button>` : ""}<button type="button" class="btn small quiet" data-goal-act="delete">Delete</button></details></div></li>`;
  }
  async function loadGoals() {
    const ok = fresh(); const d = await api("api/goals"); if (!ok()) return;
    loadGoals.goals = d.goals;
    $("#goalList").innerHTML = d.goals.map((g) => goalCard(g, d.today)).join("") || `<li class="empty">No long-term goals yet. Add one above: what do you want in 6–12 months?</li>`;
  }
  const goalById = (id) => (loadGoals.goals || []).find((g) => g.id === id);
  const patchGoal = async (id, body) => { await api(`api/goals/${encodeURIComponent(id)}`, { method: "PATCH", body }); await loadGoals(); };
  $("#goalForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const title = $("#goalTitle").value.trim(); if (!title) return;
    try {
      await api("api/goals", { method: "POST", body: { title, why: $("#goalWhy").value.trim(), target_date: $("#goalDate").value || null } });
      for (const id of ["goalTitle", "goalWhy", "goalDate"]) $(`#${id}`).value = "";
      await loadGoals();
    } catch (err) { fail(err); }
  });
  $("#goalList").addEventListener("change", async (e) => {
    const li = e.target.closest?.("[data-goal]"); if (!li) return; const g = goalById(li.dataset.goal); if (!g) return;
    try {
      if (e.target.matches("[data-step]")) { const i = Number(e.target.dataset.step); await patchGoal(g.id, { steps: g.steps.map((s, k) => (k === i ? { ...s, done: e.target.checked } : s)) }); }
      else if (e.target.matches("[data-goal-progress]")) await patchGoal(g.id, { progress: Number(e.target.value) });
    } catch (err) { fail(err); }
  });
  $("#goalList").addEventListener("submit", async (e) => {
    if (!e.target.matches(".step-form")) return; e.preventDefault();
    const g = goalById(e.target.closest("[data-goal]").dataset.goal), t = e.target.querySelector("input").value.trim(); if (!g || !t) return;
    try { await patchGoal(g.id, { steps: [...g.steps, { text: t, done: false }] }); } catch (err) { fail(err); }
  });
  $("#goalList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-goal-act]"); if (!b) return;
    const id = b.closest("[data-goal]").dataset.goal, act = b.dataset.goalAct;
    try {
      if (act === "delete") { if (!confirm("Delete this goal?")) return; await api(`api/goals/${encodeURIComponent(id)}`, { method: "DELETE", body: { confirm: true } }); await loadGoals(); }
      else if (act === "suggest") {
        b.disabled = true; b.textContent = "Thinking…";
        try {
          const { steps } = await api(`api/goals/${encodeURIComponent(id)}/suggest-steps`, { method: "POST", body: {} });
          if (confirm(`Add these steps?\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}`)) await patchGoal(id, { steps: [...(goalById(id)?.steps || []), ...steps.map((text) => ({ text, done: false }))] });
        } finally { b.disabled = false; b.textContent = "Suggest steps (AI)"; }
      }
      else await patchGoal(id, { status: act });
    } catch (err) { fail(err); }
  });

  // ---------- Skincare ----------
  const productLine = (p) => `<li class="product ${p.active ? "" : "off"}" data-product="${esc(p.id)}"><div><b>${esc(p.name)}</b>
      <small>${esc(KIND[p.kind] || "Other")} · ${esc(SLOT[p.slot])}${p.opened_at ? ` · opened ${daysBetween(p.opened_at, skin.today)} days ago` : ""}${p.active ? "" : " · not using"}</small></div>
      <div class="acts"><button type="button" class="btn small ghost" data-product-act="toggle">${p.active ? "Stop using" : "Use again"}</button><button type="button" class="btn small quiet" data-product-act="delete">Delete</button></div></li>`;
  function renderSkin() {
    const s = skin, t = s.today_log, used = (slot) => s.products.filter((p) => p.active && (p.slot === slot || p.slot === "both")).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    const steps = (slot) => used(slot).map((p) => esc(p.name)).join(" → ") || "Add products below to see your steps";
    $("#skinRoutine").innerHTML = `
      <button type="button" class="routine ${t.am ? "on" : ""}" data-routine="am" aria-pressed="${t.am}"><b>${t.am ? "✓ " : ""}Morning routine</b><small>${steps("am")}</small></button>
      <button type="button" class="routine ${t.pm ? "on" : ""}" data-routine="pm" aria-pressed="${t.pm}"><b>${t.pm ? "✓ " : ""}Night routine</b><small>${steps("pm")}</small></button>`;
    $("#skinRating").innerHTML = [1, 2, 3, 4, 5].map((m) => `<button type="button" class="chip ${t.rating === m ? "active" : ""}" data-rate="${m}" aria-pressed="${t.rating === m}">${m} ${SKIN[m]}</button>`).join("");
    $("#skinConcerns").innerHTML = s.concerns.map((c) => `<button type="button" class="chip mini ${t.concerns.includes(c) ? "active" : ""}" data-concern="${esc(c)}" aria-pressed="${t.concerns.includes(c)}">${esc(c)}</button>`).join("");
    if (document.activeElement !== $("#skinNote")) $("#skinNote").value = t.note || "";

    // 30-day trend
    const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(`${s.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 29 + i); return d.toISOString().slice(0, 10); });
    const byDay = new Map(s.logs.map((l) => [l.day, l]));
    $("#skinChart").innerHTML = days.map((d) => { const l = byDay.get(d), r = l?.rating;
      return `<span class="sc ${l?.am && l?.pm ? "both" : ""}" title="${esc(fmtDay(d))}${r ? ` · ${r}/5` : ""}"><i style="height:${r ? r * 20 : 0}%"></i></span>`; }).join("");
    const trend = skinTrend(s.logs.filter((l) => l.day >= days[0]));
    const routineDays = s.logs.filter((l) => l.day >= days[0] && l.am && l.pm).length;
    $("#skinTrend").innerHTML = `<strong>${esc(trend.label)}</strong><span class="why">${esc(trend.detail)} · full routine on ${routineDays} of 30 days</span>`;

    // Photos: first vs latest, then the latest 12
    const ph = s.photos;
    $("#skinCompare").innerHTML = ph.length >= 2 ? [ph[0], ph[ph.length - 1]].map((p, i) => `<figure data-photo="${esc(p.id)}"><div class="ph-img"></div><figcaption>${i ? "Latest" : "First"} · ${esc(fmtDay(p.day))}</figcaption></figure>`).join("")
      : `<p class="why">${ph.length ? "Add one more photo later to compare." : "Take a photo in the same light every week or two to see real change."}</p>`;
    $("#skinPhotos").innerHTML = ph.slice(-12).reverse().map((p) => `<figure data-photo="${esc(p.id)}"><div class="ph-img"></div><figcaption>${esc(fmtDay(p.day))}${p.note ? ` · ${esc(p.note)}` : ""}<button type="button" class="btn small quiet" data-photo-del>Delete</button></figcaption></figure>`).join("");
    document.querySelectorAll("#life-skin [data-photo]").forEach(fillPhoto);

    $("#productList").innerHTML = s.products.map(productLine).join("") || `<li class="empty">No products yet.</li>`;
    $("#productKind").innerHTML = s.kinds.map((k) => `<option value="${esc(k)}">${esc(KIND[k] || k)}</option>`).join("");
    $("#productOpened").max = s.today;
  }
  async function fillPhoto(fig) {
    const id = fig.dataset.photo, box = fig.querySelector(".ph-img");
    try {
      if (!photoCache.has(id)) photoCache.set(id, api(`api/skin/photos/${encodeURIComponent(id)}`).then((r) => r.image));
      const src = await photoCache.get(id);
      if (!isLocked() && /^data:image\/(jpeg|png|webp);base64,/.test(src)) { const img = new Image(); img.alt = "Skin progress photo"; img.src = src; box.replaceChildren(img); }
    } catch { photoCache.delete(id); box.textContent = "Could not load"; }
  }
  async function loadSkin() { const ok = fresh(); const d = await api("api/skin"); if (!ok()) return; skin = d; renderSkin(); }
  const putLog = async (patch) => { const r = await api("api/skin/log", { method: "PUT", body: { day: skin.today, ...patch } }); skin.today_log = r.log; const i = skin.logs.findIndex((l) => l.day === r.log.day); if (i >= 0) skin.logs[i] = r.log; else skin.logs.push(r.log); renderSkin(); };
  $("#life-skin").addEventListener("click", async (e) => {
    if (!skin) return; const t = skin.today_log;
    const r = e.target.closest?.("[data-routine]"), rate = e.target.closest?.("[data-rate]"), con = e.target.closest?.("[data-concern]");
    const pa = e.target.closest?.("[data-product-act]"), pd = e.target.closest?.("[data-photo-del]");
    try {
      if (r) await putLog({ [r.dataset.routine]: !t[r.dataset.routine] });
      else if (rate) { const m = Number(rate.dataset.rate); await putLog({ rating: t.rating === m ? null : m }); }
      else if (con) { const c = con.dataset.concern; await putLog({ concerns: t.concerns.includes(c) ? t.concerns.filter((x) => x !== c) : [...t.concerns, c] }); }
      else if (pa) {
        const id = pa.closest("[data-product]").dataset.product, p = skin.products.find((x) => x.id === id);
        if (pa.dataset.productAct === "delete") { if (!confirm("Delete this product?")) return; await api(`api/skin/products/${encodeURIComponent(id)}`, { method: "DELETE", body: { confirm: true } }); }
        else await api(`api/skin/products/${encodeURIComponent(id)}`, { method: "PATCH", body: { active: !p.active } });
        await loadSkin();
      } else if (pd) {
        if (!confirm("Delete this photo?")) return;
        const id = pd.closest("[data-photo]").dataset.photo;
        await api(`api/skin/photos/${encodeURIComponent(id)}`, { method: "DELETE", body: { confirm: true } }); photoCache.delete(id); await loadSkin();
      }
    } catch (err) { fail(err); }
  });
  $("#skinNoteSave").addEventListener("click", async () => { try { await putLog({ note: $("#skinNote").value.trim() }); toast("Skin note saved"); } catch (err) { fail(err); } });
  $("#productForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const name = $("#productName").value.trim(); if (!name) return;
    try {
      await api("api/skin/products", { method: "POST", body: { name, kind: $("#productKind").value, slot: $("#productSlot").value, opened_at: $("#productOpened").value || null } });
      $("#productName").value = ""; $("#productOpened").value = ""; await loadSkin();
    } catch (err) { fail(err); }
  });
  $("#skinPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; e.target.value = ""; if (!file || !skin) return;
    const msg = $("#skinPhotoMsg"); msg.textContent = "Saving photo…";
    try {
      const image = await compressImage(file);
      await api("api/skin/photos", { method: "POST", body: { image, day: skin.today, note: $("#skinPhotoNote").value.trim() } });
      $("#skinPhotoNote").value = ""; msg.textContent = "Photo saved ✓"; await loadSkin();
    } catch (err) { msg.textContent = err.message; }
  });

  function clear() {
    ticket++; skin = null; photoCache = new Map(); editingJournal = null; journalMood = null;
    for (const id of ["habitList", "journalList", "goalList", "skinRoutine", "skinRating", "skinConcerns", "skinChart", "skinTrend", "skinCompare", "skinPhotos", "productList", "skinPhotoMsg"]) $(`#${id}`)?.replaceChildren();
    for (const id of ["habitName", "journalText", "journalSearch", "journalDay", "goalTitle", "goalWhy", "goalDate", "skinNote", "productName", "productOpened", "skinPhotoNote"]) { const n = $(`#${id}`); if (n) n.value = ""; }
  }
  moodSeg("#journalMood", null, "mood");
  return { load: () => setTab(tab), setTab, clear };
}

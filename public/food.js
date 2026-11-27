// Life › Food: calories and macros. Everything shown is an ESTIMATE; user text always goes through esc().
const MEAL = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" };
const ACT = { sedentary: "Sitting most of the day", light: "Light exercise 1-3 days/week", moderate: "Moderate exercise 3-5 days/week", active: "Hard exercise 6-7 days/week", very_active: "Very hard exercise or physical job" };
const fmtDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const num = (v) => (v === "" || v == null ? undefined : Number(v));

/** SVG ring: eaten / target. Over target keeps the ring full and says so in the label. */
export function ringSvg(eaten, target) {
  const R = 52, C = 2 * Math.PI * R, k = target > 0 ? Math.min(1, eaten / target) : 0;
  return `<svg viewBox="0 0 130 130" class="food-ring" role="img" aria-label="${eaten} of ${target || "no target"} kcal"><circle cx="65" cy="65" r="${R}" fill="none" stroke="var(--line-soft)" stroke-width="12"/><circle cx="65" cy="65" r="${R}" fill="none" stroke="var(--ink)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${(C * k).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 65 65)"/><text x="65" y="62" text-anchor="middle" class="food-ring-n">${eaten}</text><text x="65" y="82" text-anchor="middle" class="food-ring-s">${target ? `of ${target} kcal` : "kcal"}</text></svg>`;
}

export function initFoodUI({ api, esc, toast, isLocked, compressImage }) {
  const $ = (s) => document.querySelector(s);
  let day = null, data = null, meal = "", editing = null, ticket = 0, photoItems = null;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const fresh = () => { const t = ++ticket; return () => t === ticket && !isLocked(); };
  const msg = (t) => { $("#foodMsg").textContent = t || ""; };

  const bar = (label, got, goal) => `<li><span class="cat">${esc(label)}</span><span class="track"><span class="bar" style="width:${goal > 0 ? Math.min(100, Math.round((got / goal) * 100)) : 0}%"></span></span><span class="v">${got} g${goal ? ` <small>/ ${goal} g</small>` : ""}</span></li>`;

  function render(d) {
    data = d; day = d.day;
    $("#foodDay").textContent = d.day === d.today ? "Today" : fmtDay(d.day);
    $("#foodNext").disabled = d.day >= d.today;
    const t = d.totals, tg = d.target;
    const left = tg ? (d.remaining.kcal >= 0 ? `<b>${d.remaining.kcal}</b> kcal left` : `<b>${-d.remaining.kcal}</b> kcal over target`) : "Set a daily target below to see what is left.";
    $("#foodSummary").innerHTML = `${ringSvg(t.kcal, tg?.kcal || 0)}<div class="food-sum-side"><p class="food-left">${left}</p>
      <ul class="bars">${bar("Protein", t.protein, tg?.protein_g)}${bar("Carbs", t.carb, tg?.carb_g)}${bar("Fat", t.fat, tg?.fat_g)}</ul></div>`;
    $("#foodPhotoBtn").hidden = !d.photo;
    $("#foodMeals").innerHTML = Object.keys(MEAL).map((m) => {
      const rows = d.entries.filter((e) => e.meal === m); if (!rows.length) return "";
      return `<li class="food-meal"><div class="food-meal-h"><b>${MEAL[m]}</b><small>${d.meals[m].kcal} kcal · P ${d.meals[m].protein} · C ${d.meals[m].carb} · F ${d.meals[m].fat}</small></div><ul class="plain list">${rows.map((e) => entryRow(e)).join("")}</ul></li>`;
    }).join("") || `<li class="empty">Nothing logged ${d.day === d.today ? "yet today" : "this day"}. Type what you ate above.</li>`;
    renderTarget(d.target);
  }
  function entryRow(e) {
    const tag = e.ai ? `<span class="pill ai">AI estimate</span>` : e.source === "manual" || e.source === "custom" ? `<span class="pill">mine</span>` : `<span class="pill flex">estimate</span>`;
    if (editing === e.id) return `<li class="food-edit" data-entry="${esc(e.id)}"><form class="food-edit-form">
      <label>Name<input name="name" maxlength="80" value="${esc(e.name)}" required></label>
      <label>Servings<input name="qty" type="number" step="0.5" min="0.1" max="20" value="${e.qty}"></label>
      <label>kcal<input name="kcal" type="number" min="0" max="5000" value="${e.kcal}" required></label>
      <label>Protein g<input name="protein" type="number" step="0.1" min="0" value="${e.protein}"></label>
      <label>Carbs g<input name="carb" type="number" step="0.1" min="0" value="${e.carb}"></label>
      <label>Fat g<input name="fat" type="number" step="0.1" min="0" value="${e.fat}"></label>
      <label class="food-check"><input type="checkbox" name="remember" checked> Remember these numbers for next time</label>
      <div class="acts"><button class="btn small" type="submit">Save</button><button type="button" class="btn small quiet" data-food-act="cancel">Cancel</button></div></form></li>`;
    return `<li class="food-entry" data-entry="${esc(e.id)}"><div class="food-entry-top"><b>${esc(e.name)}</b>${e.qty !== 1 ? `<span class="why"> ×${e.qty}${e.unit ? ` ${esc(e.unit)}` : ""}</span>` : ""} ${tag}</div>
      <div class="food-entry-nums"><b>${e.kcal} kcal</b><small>P ${e.protein} · C ${e.carb} · F ${e.fat}</small></div>
      <div class="acts"><button type="button" class="btn small ghost" data-food-act="edit">Edit</button><button type="button" class="btn small quiet" data-food-act="del">Remove</button></div></li>`;
  }

  async function load(d = day) {
    const ok = fresh();
    const r = await api(`/api/food${d ? `?${new URLSearchParams({ day: d })}` : ""}`);
    if (ok()) render(r);
    api("/api/food/week").then((w) => { if (ok()) renderWeek(w); }).catch(() => {});
  }
  function renderWeek(w) {
    const max = Math.max(w.target_kcal || 0, ...w.days.map((x) => x.kcal || 0), 1);
    $("#foodWeek").innerHTML = `<div class="food-week-chart" role="img" aria-label="Calories, last 7 days">${w.days.map((x) => `<div class="col"><span class="food-wbar" style="height:${x.kcal ? Math.max(4, Math.round((x.kcal / max) * 100)) : 0}%"></span><small>${new Date(`${x.day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "narrow" })}</small></div>`).join("")}${w.target_kcal ? `<i class="food-wline" style="bottom:calc(18px + (100% - 18px) * ${(w.target_kcal / max).toFixed(3)})"></i>` : ""}</div>
      <p class="why">${w.days_logged ? `Logged ${w.days_logged} of 7 days · average ${w.avg_kcal} kcal · P ${w.avg_protein} · C ${w.avg_carb} · F ${w.avg_fat} g (days with entries only)` : "No days logged in the last 7 days."}</p>`;
  }

  // ---------- add food ----------
  $("#foodMealChips").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-meal]"); if (!b) return; meal = b.dataset.meal;
    document.querySelectorAll("#foodMealChips [data-meal]").forEach((x) => { const on = x.dataset.meal === meal; x.classList.toggle("active", on); x.setAttribute("aria-pressed", on); });
  });
  function showUnknown(list) {
    $("#foodUnknown").innerHTML = list.map((u, i) => `<li class="food-unk" data-i="${i}"><p><b>${esc(u.text)}</b> isn't in my table.${u.guess ? ` Closest: ${esc(u.guess.name)} ≈ ${u.guess.kcal} kcal.` : ""} Enter the numbers you know:</p>
      <form class="food-edit-form"><input type="hidden" name="name" value="${esc(u.text)}"><label>kcal<input name="kcal" type="number" min="0" max="5000" value="${u.guess ? u.guess.kcal : ""}" required></label>
      <label>Protein g<input name="protein" type="number" step="0.1" min="0" value="${u.guess ? u.guess.protein : ""}"></label><label>Carbs g<input name="carb" type="number" step="0.1" min="0" value="${u.guess ? u.guess.carb : ""}"></label><label>Fat g<input name="fat" type="number" step="0.1" min="0" value="${u.guess ? u.guess.fat : ""}"></label>
      <label class="food-check"><input type="checkbox" name="remember" checked> Remember for next time</label><div class="acts"><button class="btn small" type="submit">Add</button></div></form></li>`).join("");
  }
  $("#foodForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const text = $("#foodText").value.trim(); if (!text) return;
    $("#foodAdd").disabled = true; msg("Adding…");
    try {
      const d = await api("/api/food/log", { method: "POST", body: { text, day, meal: meal || undefined } });
      render(d); $("#foodText").value = ""; showUnknown(d.unknown || []);
      msg(d.added.length ? `Added ${d.added.length} item${d.added.length === 1 ? "" : "s"}${d.added.some((a) => a.source === "ai") ? " (AI estimate for some)" : ""}. All numbers are estimates; tap Edit to correct them.` : d.unknown.length ? "" : "Couldn't find food in that.");
      api("/api/food/week").then(renderWeek).catch(() => {});
    } catch (err) { msg(""); fail(err); }
    $("#foodAdd").disabled = false;
  });
  $("#foodUnknown").addEventListener("submit", async (e) => {
    e.preventDefault(); const f = e.target; if (!f.matches(".food-edit-form")) return;
    const v = Object.fromEntries(new FormData(f)); const li = f.closest(".food-unk");
    try {
      render(await api("/api/food/entries", { method: "POST", body: { name: v.name, kcal: num(v.kcal), protein: num(v.protein), carb: num(v.carb), fat: num(v.fat), day, meal: meal || undefined, remember: v.remember === "on" } }));
      li.remove(); toast("Added");
    } catch (err) { fail(err); }
  });
  $("#foodPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
    msg("Looking at the photo…");
    try {
      const image = await compressImage(file, 900, 0.8);
      const r = await api("/api/food/photo", { method: "POST", body: { image } });
      photoItems = r.items;
      $("#foodPhotoOut").innerHTML = r.items.length ? `<div class="card inner"><p class="why">${esc(r.warning)}</p><ul class="plain list">${r.items.map((x) => `<li class="food-entry"><div class="food-entry-top"><b>${esc(x.name)}</b> <span class="pill ai">AI estimate</span></div><div class="food-entry-nums"><b>${x.kcal} kcal</b><small>P ${x.protein} · C ${x.carb} · F ${x.fat}</small></div></li>`).join("")}</ul><div class="acts"><button type="button" class="btn small" data-photo="save">Add all</button><button type="button" class="btn small quiet" data-photo="drop">Discard</button></div></div>` : "";
      msg(r.items.length ? "" : "I couldn't see food in that photo. Type it instead.");
    } catch (err) { msg(""); fail(err); }
  });
  $("#foodPhotoOut").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-photo]"); if (!b) return;
    if (b.dataset.photo === "save" && photoItems?.length) {
      try { render(await api("/api/food/entries", { method: "POST", body: { items: photoItems, source: "ai_photo", day, meal: meal || undefined } })); toast("Added from photo"); } catch (err) { fail(err); }
    }
    photoItems = null; $("#foodPhotoOut").innerHTML = "";
  });
  $("#foodPrev").addEventListener("click", () => load(addDays(day || data?.today, -1)).catch(fail));
  $("#foodNext").addEventListener("click", () => { if (day < data.today) load(addDays(day, 1)).catch(fail); });

  // ---------- entries ----------
  $("#foodMeals").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-food-act]"); if (!b) return;
    const id = b.closest("[data-entry]").dataset.entry;
    if (b.dataset.foodAct === "edit") { editing = id; return render(data); }
    if (b.dataset.foodAct === "cancel") { editing = null; return render(data); }
    if (b.dataset.foodAct === "del") try { render(await api(`/api/food/entries/${encodeURIComponent(id)}`, { method: "DELETE", body: {} })); api("/api/food/week").then(renderWeek).catch(() => {}); } catch (err) { fail(err); }
  });
  $("#foodMeals").addEventListener("submit", async (e) => {
    e.preventDefault(); const f = e.target, id = f.closest("[data-entry]").dataset.entry, v = Object.fromEntries(new FormData(f)), old = data.entries.find((x) => x.id === id);
    const body = { name: v.name, qty: num(v.qty), remember: v.remember === "on" };
    // only send numbers that changed, so changing "servings" alone rescales the entry
    for (const k of ["kcal", "protein", "carb", "fat"]) if (num(v[k]) !== undefined && Number(v[k]) !== old[k]) body[k] = Number(v[k]);
    try { editing = null; render(await api(`/api/food/entries/${encodeURIComponent(id)}`, { method: "PATCH", body })); api("/api/food/week").then(renderWeek).catch(() => {}); toast(body.remember ? "Saved. I'll remember this." : "Saved"); } catch (err) { fail(err); }
  });

  // ---------- target + estimate helper ----------
  function renderTarget(t) {
    if (document.activeElement && $("#foodTargetForm").contains(document.activeElement)) return;
    $("#foodKcal").value = t?.kcal || ""; $("#foodPp").value = t?.protein_pct ?? 25; $("#foodCp").value = t?.carb_pct ?? 45; $("#foodFp").value = t?.fat_pct ?? 30;
    $("#foodTargetWarn").innerHTML = (t?.warnings || []).map((w) => `<p class="food-warn" role="alert">${esc(w)}</p>`).join("");
    splitHint();
  }
  function splitHint() {
    const s = Number($("#foodPp").value) + Number($("#foodCp").value) + Number($("#foodFp").value), k = Number($("#foodKcal").value);
    $("#foodSplitHint").textContent = `Split adds up to ${s}%${s === 100 ? "" : " (must be 100)"}${k > 0 && s === 100 ? ` · about ${Math.round(k * $("#foodPp").value / 400)} g protein, ${Math.round(k * $("#foodCp").value / 400)} g carbs, ${Math.round(k * $("#foodFp").value / 900)} g fat` : ""}`;
  }
  $("#foodTargetForm").addEventListener("input", splitHint);
  $("#foodTargetForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/food/target", { method: "PUT", body: { kcal: Number($("#foodKcal").value), protein_pct: Number($("#foodPp").value), carb_pct: Number($("#foodCp").value), fat_pct: Number($("#foodFp").value) } });
      toast(r.target.warnings.length ? "Saved. Please read the warning." : "Target saved"); await load();
    } catch (err) { fail(err); }
  });
  $("#foodTdeeForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api("/api/food/tdee", { method: "POST", body: { sex: v.sex, age: Number(v.age), weight_kg: Number(v.weight), height_cm: Number(v.height), activity: v.activity, goal: v.goal } });
      $("#foodTdeeOut").innerHTML = `<p>Resting burn about <b>${r.bmr}</b> kcal · with your activity about <b>${r.tdee}</b> kcal a day.</p><p>Suggested target: <b>${r.suggested_kcal} kcal</b> · P ${r.grams.protein_g} g · C ${r.grams.carb_g} g · F ${r.grams.fat_g} g</p>${r.notes.map((n) => `<p class="why">${esc(n)}</p>`).join("")}<button type="button" class="btn small" id="foodUseTdee">Use this as my target</button>`;
      $("#foodUseTdee").addEventListener("click", () => { $("#foodKcal").value = r.suggested_kcal; $("#foodPp").value = r.macro_pct.protein; $("#foodCp").value = r.macro_pct.carb; $("#foodFp").value = r.macro_pct.fat; splitHint(); $("#foodKcal").focus(); toast("Filled in. Tap Save target to keep it."); });
    } catch (err) { $("#foodTdeeOut").innerHTML = `<p class="food-warn" role="alert">${esc(err.message)}</p>`; }
  });

  function clear() {
    ticket++; day = null; data = null; editing = null; photoItems = null;
    for (const id of ["foodSummary", "foodMeals", "foodUnknown", "foodWeek", "foodPhotoOut", "foodTdeeOut", "foodTargetWarn"]) $(`#${id}`)?.replaceChildren();
    for (const id of ["foodText", "foodKcal"]) { const n = $(`#${id}`); if (n) n.value = ""; }
    msg("");
  }
  return { load: () => load(day || undefined), clear };
}

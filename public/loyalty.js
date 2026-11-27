// Points & rewards (Money view). All user text goes through esc(). The full member number never reaches the browser:
// the server keeps only the last 4 characters and sends them masked.
const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const n0 = (n) => Number(n).toLocaleString("en-US");
const baht = (n) => `฿${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export function initLoyaltyUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let data = null, ticket = 0, openId = null;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const base = (id) => `/api/loyalty/programs/${encodeURIComponent(id)}`;

  function programHtml(p) {
    const warn = p.at_risk_points > 0 && p.days_left <= 30
      ? `<small class="loy-warn">⚠ ${n0(p.at_risk_points)} ${esc(p.unit)} (≈ ${esc(baht(p.at_risk_thb))}) expire ${p.days_left === 0 ? "today" : `in ${p.days_left} day${p.days_left === 1 ? "" : "s"}`}, ${esc(fmt(p.expires_on))}</small>`
      : p.expires_on ? `<small>${p.expired ? "Points expiry passed" : "Expires"} ${esc(fmt(p.expires_on))}</small>` : "";
    const rewards = p.rewards.map((r) => `<div class="loy-rw" data-rw="${esc(r.id)}">
        <span><b>${esc(r.title)}</b> · ${n0(r.cost_points)} ${esc(p.unit)} ${r.can_redeem ? "· 🎁 you can redeem this now" : `· ${n0(r.short_by)} more needed`}</span>
        <span class="loy-bar" aria-hidden="true"><i style="width:${r.progress}%"></i></span>
        <span class="acts">${r.can_redeem ? `<button type="button" class="btn small" data-loy-act="redeem">I redeemed it</button>` : ""}<button type="button" class="btn small quiet" data-loy-act="rw-del">Remove</button></span></div>`).join("");
    const open = openId === p.id;
    return `<li data-loy="${esc(p.id)}">
      <div class="loy-head"><span><b>${esc(p.name)}</b>${p.member ? ` <small>${esc(p.member)}</small>` : ""}</span><span class="loy-bal">${n0(p.balance)} ${esc(p.unit)} <small>≈ ${esc(baht(p.value_thb))}</small></span></div>
      ${warn}${rewards}
      <div class="acts"><button type="button" class="btn small" data-loy-act="earn">+ Earned</button><button type="button" class="btn small" data-loy-act="redeem-pts">− Used</button>
        <button type="button" class="btn small quiet" data-loy-act="toggle">${open ? "Close" : "More"}</button></div>
      ${open ? `<form class="loy-form" data-loy-form="reward"><input type="text" name="title" maxlength="80" placeholder="Reward, e.g. ฿50 coupon" aria-label="Reward" required><input type="text" name="cost" inputmode="numeric" maxlength="10" placeholder="Cost" aria-label="Cost in points" required><button class="btn small" type="submit">Add reward goal</button></form>
        <form class="loy-form" data-loy-form="set"><input type="text" name="balance" inputmode="numeric" maxlength="10" placeholder="${n0(p.balance)}" aria-label="Set balance"><button class="btn small" type="submit">Set balance</button></form>
        <form class="loy-form" data-loy-form="edit"><input type="text" name="rate" inputmode="decimal" maxlength="8" value="${esc(p.baht_per_point)}" aria-label="THB per point"><input type="date" name="expires" value="${esc(p.expires_on || "")}" aria-label="Expiry date"><input type="text" name="exppts" inputmode="numeric" maxlength="10" value="${p.expiring_points ?? ""}" placeholder="all expire" aria-label="Points expiring"><button class="btn small" type="submit">Save</button></form>
        <div class="acts"><button type="button" class="btn small quiet" data-loy-act="delete">Delete program</button></div>` : ""}</li>`;
  }

  const PL = { ending: "Ending soon", expired: "Ended", claimed: "Claimed", skipped: "Skipped" };
  function promosHtml() {
    const ps = data.promos || [], live = ps.filter((x) => x.state === "open" || x.state === "ending");
    $("#loyPromoCount").textContent = ps.length ? `${live.length} open` : "";
    $("#loyPromos").innerHTML = ps.map((x) => `<li class="loy-promo ${esc(x.state)}" data-promo="${esc(x.id)}">
      <div class="loy-head"><span><b>${esc(x.brand)}</b>${PL[x.state] ? ` <em class="cpn-tag">${PL[x.state]}</em>` : ""}</span><span>${x.expires_on ? `<small>ends ${esc(fmt(x.expires_on))}</small>` : ""}</span></div>
      <span>${esc(x.title)}</span>${x.conditions ? `<small>${esc(x.conditions)}</small>` : ""}
      <span class="acts">${x.link ? `<a class="btn small quiet" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Open</a>` : ""}
        ${x.state === "claimed" || x.state === "skipped" ? `<button type="button" class="btn small quiet" data-loy-act="promo-open">Reopen</button>` : `<button type="button" class="btn small" data-loy-act="promo-claimed">Claimed</button><button type="button" class="btn small quiet" data-loy-act="promo-skipped">Skip</button>`}
        <button type="button" class="btn small quiet" data-loy-act="promo-del">Delete</button></span></li>`).join("") || `<li class="empty-row">No promotions yet. Save a sign-up offer and get a reminder before it ends.</li>`;
    $("#loyPromoProg").innerHTML = `<option value="">Other brand…</option>${data.programs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}`;
  }
  function render() {
    if (!data) return;
    promosHtml();
    const ps = data.programs;
    $("#loySummary").textContent = ps.length ? `≈ ${baht(data.total_value_thb)}${data.redeemable ? ` · ${data.redeemable} reward${data.redeemable === 1 ? "" : "s"} ready` : ""}` : "";
    $("#loyList").innerHTML = ps.map(programHtml).join("") || `<li class="empty-row">No programs yet. Add one below to see what your points are worth and when they expire.</li>`;
    const have = new Set(ps.map((p) => p.name.toLowerCase()));
    $("#loyPresets").innerHTML = data.presets.filter((x) => !have.has(x.name.toLowerCase())).map((x) => `<button type="button" class="chip mini" data-loy-preset="${esc(x.name)}" data-rate="${esc(x.baht_per_point)}" data-unit="${esc(x.unit || "points")}">${esc(x.name)}</button>`).join("");
  }
  const put = async (path, opts) => { data = await api(path, opts); render(); };
  const ask = (msg) => { const v = prompt(msg); if (v == null) return null; const n = Number(String(v).replace(/,/g, "")); return Number.isInteger(n) && n > 0 ? n : (toast("Enter a whole number above 0."), null); };

  async function load() { const t = ++ticket; const d = await api("/api/loyalty"); if (t === ticket && !isLocked()) { data = d; render(); } return d; }
  $("#loyPresets").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-loy-preset]"); if (!b) return;
    $("#loyName").value = b.dataset.loyPreset; $("#loyRate").value = b.dataset.rate; $("#loyForm").dataset.unit = b.dataset.unit;
  });
  $("#loyForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = $("#loyForm"), num = (id) => $(id).value.replace(/,/g, "").trim();
    try {
      await put("/api/loyalty/programs", { method: "POST", body: { name: $("#loyName").value, unit: f.dataset.unit || "points", balance: num("#loyBalance") || undefined,
        baht_per_point: $("#loyRate").value.trim() || 0.1, member_number: $("#loyMember").value || undefined, expires_on: $("#loyExpires").value, expiring_points: num("#loyExpPts") || null } });
      f.reset(); delete f.dataset.unit; $("#loyRate").value = "0.1"; toast("Program added");
    } catch (er) { fail(er); }
  });
  const onClick = async (e) => {
    const b = e.target.closest?.("[data-loy-act]"); if (!b) return;
    if (b.dataset.loyAct.startsWith("promo-")) {
      const pid = b.closest("[data-promo]").dataset.promo, a = b.dataset.loyAct.slice(6), path = `/api/loyalty/promos/${encodeURIComponent(pid)}`;
      try { if (a === "del") { if (!confirm("Delete this promotion?")) return; await put(path, { method: "DELETE" }); } else await put(path, { method: "PATCH", body: { status: a } }); } catch (er) { fail(er); }
      return;
    }
    const id = b.closest("[data-loy]").dataset.loy, act = b.dataset.loyAct, rw = b.closest("[data-rw]")?.dataset.rw;
    try {
      if (act === "toggle") { openId = openId === id ? null : id; return render(); }
      if (act === "earn" || act === "redeem-pts") {
        const n = ask(act === "earn" ? "How many points did you earn?" : "How many points did you use?"); if (!n) return;
        return await put(`${base(id)}/points`, { method: "POST", body: { kind: act === "earn" ? "earn" : "redeem", points: n } });
      }
      if (act === "redeem") { await put(`${base(id)}/rewards/${encodeURIComponent(rw)}/redeem`, { method: "POST", body: {} }); return toast("Logged. Points deducted."); }
      if (act === "rw-del") return await put(`${base(id)}/rewards/${encodeURIComponent(rw)}`, { method: "DELETE" });
      if (act === "delete") { if (!confirm("Delete this program and its history?")) return; openId = null; await put(base(id), { method: "DELETE" }); }
    } catch (er) { fail(er); }
  };
  $("#loyList").addEventListener("click", onClick);
  $("#loyPromos").addEventListener("click", onClick);
  $("#loyPromoForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await put("/api/loyalty/promos", { method: "POST", body: { program_id: $("#loyPromoProg").value || null, brand: $("#loyPromoBrand").value, title: $("#loyPromoTitle").value,
        conditions: $("#loyPromoCond").value, expires_on: $("#loyPromoEnds").value, link: $("#loyPromoLink").value } });
      $("#loyPromoForm").reset(); toast("Promotion saved");
    } catch (er) { fail(er); }
  });
  $("#loyList").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target.closest("[data-loy-form]"), id = f.closest("[data-loy]").dataset.loy, v = (n) => f.elements[n].value.replace(/,/g, "").trim();
    try {
      if (f.dataset.loyForm === "reward") await put(`${base(id)}/rewards`, { method: "POST", body: { title: f.elements.title.value, cost_points: Number(v("cost")) } });
      else if (f.dataset.loyForm === "set") { if (!v("balance")) return; await put(`${base(id)}/points`, { method: "POST", body: { set_balance: Number(v("balance")) } }); }
      else await put(base(id), { method: "PATCH", body: { baht_per_point: v("rate"), expires_on: f.elements.expires.value, expiring_points: v("exppts") || null } });
      toast("Saved");
    } catch (er) { fail(er); }
  });
  function clear() { ticket++; data = null; openId = null; for (const id of ["loyList", "loySummary", "loyPresets", "loyPromos", "loyPromoCount"]) $(`#${id}`)?.replaceChildren(); }
  return { load, clear };
}

// Opportunities view: scholarships, deals and other chances found by the daily scan (or added by hand).
// Mark each one New / Interested / Applied / Skip; interested items get Telegram deadline reminders. All text goes through esc().
const KIND = { scholarship: "Scholarship", deal: "Deal", other: "Other" };
const STATUS = { new: "New", interested: "Interested", applied: "Applied", skip: "Skip" };

export function initOppsUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let data = null, filter = "open", ticket = 0;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const link = (u) => (/^https?:\/\//.test(u || "") ? u : "");
  const left = (d) => (d ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 864e5) : null);
  const dueText = (d) => { const n = left(d); return d == null ? "No deadline found" : n < 0 ? `Closed ${d}` : n === 0 ? "Deadline today" : n === 1 ? "Deadline tomorrow" : `Deadline ${d} (${n} days)`; };

  const visible = () => (data?.items || []).filter((o) => (filter === "open" ? o.status !== "skip" : o.status === filter));
  const card = (o) => `<li class="clip opp ${o.status === "skip" ? "done" : ""}" data-opp="${esc(o.id)}">
    <div class="clip-meta"><span class="pill">${esc(KIND[o.kind] || "Other")}</span> <span class="pill ai">${esc(STATUS[o.status])}</span>
      <div class="clip-title">${link(o.url) ? `<a href="${esc(link(o.url))}" target="_blank" rel="noopener noreferrer">${esc(o.title)}</a>` : esc(o.title)}</div>
      <small>${esc(dueText(o.deadline))}${o.source ? ` · ${esc(o.source)}` : ""}</small></div>
    ${o.summary ? `<p class="clip-sum">${esc(o.summary)}</p>` : ""}
    ${o.note ? `<p class="clip-note"><b>Note</b> ${esc(o.note)}</p>` : ""}
    <div class="acts">${["interested", "applied", "skip", "new"].filter((s) => s !== o.status).map((s) => `<button type="button" class="btn small ${s === "skip" ? "quiet" : s === "new" ? "ghost" : ""}" data-opp-set="${s}">${s === "new" ? "Back to New" : STATUS[s]}</button>`).join("")}
      <label class="why">Deadline <input type="date" data-opp-deadline value="${esc(o.deadline || "")}"></label></div></li>`;

  function render() {
    if (!data) return;
    const n = (s) => data.items.filter((o) => s === "open" ? o.status !== "skip" : o.status === s).length;
    $("#oppFilters").innerHTML = [["open", "Open"], ["interested", "Interested"], ["applied", "Applied"], ["skip", "Skipped"]]
      .map(([k, l]) => `<button type="button" class="chip ${filter === k ? "active" : ""}" data-opp-filter="${k}">${l} ${n(k)}</button>`).join("");
    const rows = visible();
    $("#oppList").innerHTML = rows.length ? rows.map(card).join("") : `<li class="why">Nothing here yet. The scan runs once a day from 07:00, or press Scan now.</li>`;
  }

  function renderSources() {
    const s = $("#oppSources"), l = $("#oppLinks");
    if (s) s.innerHTML = (data?.sources || []).map((f) => `<li class="clip"><label><input type="checkbox" data-src="${esc(f.id)}" ${f.on ? "checked" : ""}> ${esc(f.label)}</label> <small>${f.official ? "official site" : "news search"}</small></li>`).join("");
    if (l) l.innerHTML = (data?.links || []).filter((x) => link(x.url)).map((x) => `<li class="clip"><a href="${esc(link(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.label)}</a><p class="clip-sum">${esc(x.why)}</p>${x.region||x.level?`<p class="clip-sum">${esc([x.region,x.level,"เปิด–ปิดรับ: "+(x.opens||x.closes?(x.opens||"ไม่ทราบ")+" – "+(x.closes||"ไม่ทราบ"):"ไม่ทราบ (ดูหน้าทางการ)")].filter(Boolean).join(" · "))}</p>`:""}</li>`).join("");
  }
  async function load() { const t = ++ticket; const d = await api("/api/opps"); if (t === ticket && !isLocked()) { data = d; render(); renderSources(); } }
  async function send(path, method, body) { const t = ++ticket; const d = await api(path, { method, body }); if (t === ticket && !isLocked()) { data = d; render(); renderSources(); } return d; }

  $("#oppFilters")?.addEventListener("click", (e) => { const b = e.target.closest("[data-opp-filter]"); if (b) { filter = b.dataset.oppFilter; render(); } });
  $("#oppList")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-opp-set]"), id = e.target.closest("[data-opp]")?.dataset.opp;
    if (b && id) send(`/api/opps/${encodeURIComponent(id)}`, "PATCH", { status: b.dataset.oppSet }).catch(fail);
  });
  $("#oppList")?.addEventListener("change", (e) => {
    const i = e.target.closest("[data-opp-deadline]"), id = e.target.closest("[data-opp]")?.dataset.opp;
    if (i && id) send(`/api/opps/${encodeURIComponent(id)}`, "PATCH", { deadline: i.value || null }).catch(fail);
  });
  $("#oppSources")?.addEventListener("change", (e) => {
    const i = e.target.closest("[data-src]");
    if (i) send(`/api/opps/sources/${encodeURIComponent(i.dataset.src)}`, "PATCH", { on: i.checked }).catch(fail);
  });
  $("#oppScan")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Scanning…";
    try { const d = await send("/api/opps/scan", "POST", {}); toast(`Scan done: ${d.scan.added} new, ${d.scan.failed} feed${d.scan.failed === 1 ? "" : "s"} failed`); }
    catch (err) { fail(err); } finally { btn.disabled = false; btn.textContent = "Scan now"; }
  });
  $("#oppForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget, v = (n) => f.elements[n].value.trim();
    try { await send("/api/opps", "POST", { title: v("title"), url: v("url") || undefined, deadline: v("deadline") || undefined, kind: v("kind") }); f.reset(); }
    catch (err) { fail(err); }
  });

  return { load, clear() { ticket++; data = null; filter = "open"; const l = $("#oppList"); if (l) l.innerHTML = ""; const f = $("#oppFilters"); if (f) f.innerHTML = ""; for (const id of ["#oppSources", "#oppLinks"]) { const x = $(id); if (x) x.innerHTML = ""; } } };
}

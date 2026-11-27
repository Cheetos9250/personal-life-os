// Discount code wallet (Money view). All user text goes through esc(). Codes are never put in URLs or logs.
const LABEL = { expiring: "Expiring soon", expired: "Expired", used: "Used" };
const fmt = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function initCouponsUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let data = null, ticket = 0, q = "", show = "usable";
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const matches = (c) => !q || [c.store, c.description, c.discount, c.note].some((x) => x && x.toLowerCase().includes(q));
  const inTab = (c) => (show === "all" ? true : show === "usable" ? c.state === "unused" || c.state === "expiring" : c.state === show);

  const detail = (c) => [c.description, c.discount, c.min_spend != null ? `min ฿${c.min_spend}` : null, c.expires_on ? `expires ${fmt(c.expires_on)}` : null].filter(Boolean).join(" · ");
  const FIELDS = ["cpnPlatform", "cpnStore", "cpnCode", "cpnDesc", "cpnDiscount", "cpnMin", "cpnExpires", "cpnLink", "cpnNote"];
  function render() {
    if (!data) return;
    $("#cpnSummary").textContent = data.coupons.length ? `${data.usable} usable${data.expiring ? ` · ${data.expiring} expiring soon` : ""}` : "";
    const rows = data.coupons.filter((c) => matches(c) && inTab(c));
    $("#cpnList").innerHTML = rows.map((c) => `<li class="cpn ${esc(c.state)}" data-cpn="${esc(c.id)}">
      <span><b>${esc(c.store)}</b>${LABEL[c.state] ? `<em class="cpn-tag">${LABEL[c.state]}</em>` : ""}
        <small>${esc(detail(c))}</small>
        ${c.note ? `<small>${esc(c.note)}</small>` : ""}</span>
      ${c.in_app ? `<span class="cpn-noc">No code · open app</span>` : `<code class="cpn-code">${esc(c.code)}</code>`}
      <span class="acts">${c.in_app ? "" : `<button type="button" class="btn small" data-cpn-act="copy">Copy</button>`}
        ${c.link ? `<a class="btn small ${c.in_app ? "" : "quiet"}" href="${esc(c.link)}" target="_blank" rel="noopener noreferrer">${c.in_app ? `Open ${esc(c.store)} app` : "Open"}</a>` : ""}
        <button type="button" class="btn small quiet" data-cpn-act="${c.state === "used" ? "unuse" : "use"}">${c.state === "used" ? "Not used" : "Mark used"}</button>
        <button type="button" class="btn small quiet" data-cpn-act="delete">Delete</button></span></li>`).join("")
      || `<li class="empty-row">${data.coupons.length ? "No codes match." : "No codes or vouchers yet. Add one below (or send it to the Telegram bot) and get a reminder before it expires."}</li>`;
  }
  async function load() { const t = ++ticket; const d = await api("/api/coupons"); if (t === ticket && !isLocked()) { data = d; render(); } return d; }
  $("#cpnSearch").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); render(); });
  $("#cpnTabs").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-cpn-tab]"); if (!b) return;
    show = b.dataset.cpnTab; for (const x of $("#cpnTabs").querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b)); render();
  });
  $("#cpnForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const min = $("#cpnMin").value.trim();
      data = await api("/api/coupons", { method: "POST", body: { platform: $("#cpnPlatform").value, store: $("#cpnStore").value, code: $("#cpnCode").value, description: $("#cpnDesc").value,
        discount: $("#cpnDiscount").value, min_spend: min === "" ? null : Number(min),
        expires_on: $("#cpnExpires").value, link: $("#cpnLink").value, note: $("#cpnNote").value } });
      render(); for (const id of FIELDS) $(`#${id}`).value = "";
      toast("Saved");
    } catch (er) { fail(er); }
  });
  $("#cpnList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-cpn-act]"); if (!b) return;
    const id = b.closest("[data-cpn]").dataset.cpn, act = b.dataset.cpnAct, path = `/api/coupons/${encodeURIComponent(id)}`;
    try {
      if (act === "copy") {
        const c = data.coupons.find((x) => x.id === id);
        try { await navigator.clipboard.writeText(c.code); toast("Code copied"); } catch { toast("Could not copy. Select the code and copy it by hand."); }
        return;
      }
      if (act === "delete") { if (!confirm("Delete this code?")) return; data = await api(path, { method: "DELETE" }); }
      else data = await api(path, { method: "PATCH", body: { status: act === "use" ? "used" : "unused" } });
      render();
    } catch (er) { fail(er); }
  });
  function clear() {
    ticket++; data = null; q = "";
    $("#cpnSearch").value = ""; for (const id of ["cpnList", "cpnSummary"]) $(`#${id}`)?.replaceChildren();
    for (const id of FIELDS) { const n = $(`#${id}`); if (n) n.value = ""; }
  }
  return { load, clear };
}

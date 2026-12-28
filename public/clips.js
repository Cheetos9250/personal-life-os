// Clip library UI: save a link, AI summary appears right away, browse/search later.
const PLATFORM = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", other: "Link" };

export function initClipsUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let status = "", timer = null, ticket = 0;

  const card = (c) => `<li class="clip ${c.status === "done" ? "done" : ""}" data-clip="${esc(c.id)}">
    <div class="clip-head">
      ${c.thumbnail_url ? `<img src="${esc(c.thumbnail_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<div class="thumb-ph" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9.5v5l4.5-2.5z"/></svg></div>`}
      <div class="clip-meta">
        <span class="pill p-${esc(c.platform)}">${esc(PLATFORM[c.platform] || "Link")}</span>${c.topic ? `<span class="pill ai">${esc(c.topic)}</span>` : ""}
        <div class="clip-title">${esc(c.title || c.url)}</div>
        ${c.author ? `<small>${esc(c.author)}</small>` : ""}
      </div>
    </div>
    ${c.ai_status === "ok" ? `<p class="clip-sum">${esc(c.summary)}</p>
      ${c.key_points.length ? `<ul class="points">${c.key_points.map((k) => `<li>${esc(k)}</li>`).join("")}</ul>` : ""}`
      : c.ai_status === "failed" ? `<p class="why">AI could not summarise yet <button type="button" class="btn small ghost" data-clip-act="summarize">Try again</button></p>`
      : `<p class="why">AI is summarising…</p>`}
    ${c.note ? `<p class="clip-note"><b>Note</b> ${esc(c.note)}</p>` : ""}
    ${c.tags.length ? `<div class="tags">${c.tags.map((t) => `<span>#${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="acts">
      <a class="btn small" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Open clip</a>
      <button type="button" class="btn small ${c.status === "done" ? "quiet" : "good"}" data-clip-act="${c.status === "done" ? "new" : "done"}">${c.status === "done" ? "Mark unwatched" : "Watched"}</button>
      <button type="button" class="btn small quiet" data-clip-act="delete">Delete</button>
    </div></li>`;

  async function load() {
    const t = ++ticket;
    const q = $("#clipSearch").value.trim();
    const d = await api(`api/clips?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) })}`);
    if (t !== ticket || isLocked()) return;
    $("#clipList").innerHTML = d.clips.map(card).join("") ||
      `<li class="empty card">${q || status ? "No matching clips" : "No clips yet. Paste a link above."}</li>`;
    const n = d.counts?.new || 0;
    $("#clipFilters").querySelector('[data-clip-status="new"]').textContent = n ? `Unwatched (${n})` : "Unwatched";
  }

  async function save(url, note = "") {
    const msg = $("#clipMsg"); msg.textContent = "Saving and summarising… (a few seconds)";
    const btn = $("#clipForm button"); btn.disabled = true;
    try {
      const r = await api("api/clips", { method: "POST", body: { url, note } });
      if (r?.duplicate) msg.textContent = "You already saved this clip";
      else if (r?.error) throw new Error(r.message);
      else { msg.textContent = r.clip.ai_status === "ok" ? "Saved ✓ The summary is below." : "Saved ✓ but AI could not summarise yet. Try again later."; $("#clipUrl").value = ""; $("#clipNote").value = ""; }
      await load();
    } catch (e) { msg.textContent = e.message; }
    finally { btn.disabled = false; }
  }

  $("#clipForm").addEventListener("submit", (e) => { e.preventDefault(); const u = $("#clipUrl").value.trim(); if (u) save(u, $("#clipNote").value.trim()); });
  $("#clipSearch").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => load().catch(() => {}), 250); });
  $("#clipFilters").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-clip-status]"); if (!b) return;
    status = b.dataset.clipStatus;
    $("#clipFilters").querySelectorAll(".chip").forEach((x) => { x.classList.toggle("active", x === b); x.setAttribute("aria-pressed", x === b); });
    load().catch(() => {});
  });
  $("#clipList").addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-clip-act]"); if (!b) return;
    const id = encodeURIComponent(b.closest("[data-clip]").dataset.clip), act = b.dataset.clipAct;
    b.disabled = true;
    try {
      if (act === "delete") { if (!confirm("Delete this clip from your library?")) { b.disabled = false; return; } await api(`api/clips/${id}`, { method: "DELETE", body: { confirm: true } }); }
      else if (act === "summarize") { b.textContent = "Summarising…"; await api(`api/clips/${id}/summarize`, { method: "POST", body: {} }); }
      else await api(`api/clips/${id}`, { method: "PATCH", body: { status: act } });
      await load();
    } catch (err) { toast(err.message); b.disabled = false; }
  });

  function clear() { $("#clipList")?.replaceChildren(); for (const id of ["clipUrl", "clipNote", "clipSearch"]) { const n = $(`#${id}`); if (n) n.value = ""; } const m = $("#clipMsg"); if (m) m.textContent = ""; }
  return { load, save, clear };
}

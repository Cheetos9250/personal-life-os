// Global search box (topbar button, or the "/" key). Calls GET /api/search, shows results grouped by area, and a tap jumps to that area.
// Nothing is stored: no history, no cache. The query goes only to this app's own API.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const dlg = document.createElement("dialog");
dlg.id = "searchDlg"; dlg.setAttribute("aria-label", "Search Life OS");
dlg.innerHTML = `<form method="dialog" id="searchForm" role="search"><input type="search" id="searchInput" maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Search money, notes, habits, chances, codes…" aria-label="Search"><button type="button" class="s-close" aria-label="Close search">Close</button></form><p class="s-msg" id="searchMsg" role="status">Type at least 2 letters.</p><ul class="s-list" id="searchList"></ul>`;
document.body.append(dlg);
const input = $("#searchInput", dlg), msg = $("#searchMsg", dlg), list = $("#searchList", dlg);
let timer = 0, ctl = null, seq = 0;

function open() { if (!dlg.open) dlg.showModal(); input.focus(); input.select(); }
function close() { clearTimeout(timer); ctl?.abort(); if (dlg.open) dlg.close(); }
$(".s-close", dlg).addEventListener("click", close);
$("#searchForm", dlg).addEventListener("submit", (e) => { e.preventDefault(); run(); });
dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
$("#searchBtn")?.addEventListener("click", open);
document.addEventListener("keydown", (e) => {
  // Ctrl/⌘+K already opens Capture (app.js), so search uses "/" only.
  if (e.key === "/" && !e.metaKey && !e.ctrlKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") && !dlg.open) { e.preventDefault(); open(); }
});
input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 250); });

async function run() {
  const q = input.value.trim();
  ctl?.abort();
  if (q.length < 2 && !/\d/.test(q)) { list.innerHTML = ""; msg.textContent = "Type at least 2 letters."; return; }
  const mine = ++seq; ctl = new AbortController(); msg.textContent = "Searching…";
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal, headers: { accept: "application/json" }, cache: "no-store" });
    if (mine !== seq) return;
    if (res.status === 401) { msg.textContent = "Please sign in again."; list.innerHTML = ""; return; }
    if (!res.ok) throw new Error(String(res.status));
    render(await res.json());
  } catch (e) { if (e?.name !== "AbortError" && mine === seq) { msg.textContent = navigator.onLine === false ? "Search needs a connection." : "Could not search. Try again."; list.innerHTML = ""; } }
}

function render(d) {
  const rs = d.results || [];
  msg.textContent = rs.length ? `${rs.length} result${rs.length === 1 ? "" : "s"}` : "Nothing found.";
  let last = "";
  list.innerHTML = rs.map((r, i) => {
    const head = r.label !== last ? `<li class="s-head" role="presentation">${esc(r.label)}</li>` : ""; last = r.label;
    return `${head}<li><button type="button" class="s-item" data-i="${i}"><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</button></li>`;
  }).join("");
  list.onclick = (e) => {
    const b = e.target.closest(".s-item"); if (!b) return; go(rs[Number(b.dataset.i)]);
  };
}

/** Jump to the page that holds the result: press the matching nav button (the app's own handler loads it), then the Life tab if any. */
function go(r) {
  close();
  const nav = $(`.nav-item[data-view="${r.view}"]`) || $(`.tab[data-view="${r.view}"]`) || $(`[data-view="${r.view}"]`);
  nav?.click();
  if (r.tab) setTimeout(() => $(`[data-life-tab="${r.tab}"]`)?.click(), 0);
}

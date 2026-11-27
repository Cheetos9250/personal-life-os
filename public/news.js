// News view: today's short digest with 👍/👎, topic weights and settings. All text goes through esc().
export function initNewsUI({ api, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let data = null, ticket = 0;
  const fail = (e) => { if (!isLocked() && e?.code !== "stale_session") toast(e.message); };
  const link = (u) => (/^https?:\/\//.test(u || "") ? u : "");
  const icon = (k) => data.topics.find((t) => t.key === k)?.icon || "📰";

  const card = (x) => `<li class="clip news" data-news="${esc(x.id)}">
    <div class="clip-meta"><span class="pill">${icon(x.topic)}</span>
      <div class="clip-title"><a href="${esc(link(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a></div>
      <small>${esc(x.source || "")}</small></div>
    ${x.summary ? `<p class="clip-sum">${esc(x.summary)}</p>` : ""}
    <div class="acts"><button type="button" class="btn small ${x.feedback === 1 ? "" : "ghost"}" data-fb="${x.feedback === 1 ? 0 : 1}" aria-pressed="${x.feedback === 1}" aria-label="More like this">👍</button>
      <button type="button" class="btn small ${x.feedback === -1 ? "" : "ghost"}" data-fb="${x.feedback === -1 ? 0 : -1}" aria-pressed="${x.feedback === -1}" aria-label="Less like this">👎</button></div></li>`;

  function render() {
    if (!data) return;
    const days = [...new Set(data.items.map((x) => x.day))];
    const part = (d, r) => { const rows = data.items.filter((x) => x.day === d && (x.region === "intl" ? "intl" : "th") === r.key); return rows.length ? `<h4 class="why">${r.icon} ${esc(r.label)}</h4><ul class="clips">${rows.map(card).join("")}</ul>` : ""; };
    $("#newsList").innerHTML = days.length ? days.map((d) => `<h3 class="why">${d === data.today ? "Today" : esc(d)}</h3>${data.regions.map((r) => part(d, r)).join("")}`).join("")
      : `<div class="card empty"><p>Nothing yet. The digest is built once a day from 07:00, or press “Get today's news”.</p></div>`;
    $("#newsFocus").textContent = data.focus.length ? `Leaning on: ${data.focus.join(", ")}` : "";
    $("#newsTopics").innerHTML = data.topics.map((t) => `<label class="row"><span>${t.icon} ${esc(t.label)}</span><input type="range" min="0" max="3" step="0.25" value="${t.weight}" data-topic="${esc(t.key)}" aria-label="${esc(t.label)} weight"><output>${t.weight}</output></label>`).join("");
    const s = data.settings;
    $("#newsCount").innerHTML = Array.from({ length: s.count_max - s.count_min + 1 }, (_, i) => s.count_min + i).map((n) => `<option ${n === s.count ? "selected" : ""}>${n}</option>`).join("");
    $("#newsAi").checked = s.ai; $("#newsTg").checked = s.telegram; $("#newsTg").disabled = !s.telegram_ready; $("#newsOn").checked = s.on; $("#newsMail").checked = s.mail;
    $("#newsMailNote").textContent = !s.mail_ready ? "Google sync is not set up yet (docs/google.md). Off by default." : s.mail ? `${s.mail_stored} email${s.mail_stored === 1 ? "" : "s"} waiting from your script (kept 3 days)` : "Off by default. Turn on, then enable it in the script.";
    $("#newsDisc").textContent = data.disclaimer;
  }
  async function send(path, method, body) { const t = ++ticket; const d = await api(path, { method, body }); if (t === ticket && !isLocked()) { data = d; render(); } return d; }
  async function load() { const t = ++ticket; const d = await api("/api/news"); if (t === ticket && !isLocked()) { data = d; render(); } }

  $("#newsList")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-fb]"), id = e.target.closest("[data-news]")?.dataset.news;
    if (b && id) send(`/api/news/${encodeURIComponent(id)}`, "PATCH", { feedback: Number(b.dataset.fb) }).catch(fail);
  });
  $("#newsTopics")?.addEventListener("input", (e) => { const o = e.target.parentElement.querySelector("output"); if (o) o.textContent = e.target.value; });
  $("#newsTopics")?.addEventListener("change", (e) => { const k = e.target.dataset.topic; if (k) send(`/api/news/topics/${encodeURIComponent(k)}`, "PUT", { weight: Number(e.target.value) }).catch(fail); });
  $("#newsCount")?.addEventListener("change", (e) => send("/api/news/settings", "PUT", { count: Number(e.target.value) }).catch(fail));
  for (const [id, k] of [["#newsAi", "ai"], ["#newsTg", "telegram"], ["#newsMail", "mail"], ["#newsOn", "on"]]) $(id)?.addEventListener("change", (e) => send("/api/news/settings", "PUT", { [k]: e.target.checked }).catch(fail));
  const run = (sel, label, force) => $(sel)?.addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Reading feeds…";
    try { const d = await send("/api/news/refresh", "POST", { force }); toast(`${d.build.picked} items, ${d.build.failed} feed${d.build.failed === 1 ? "" : "s"} failed`); }
    catch (err) { fail(err); } finally { btn.disabled = false; btn.textContent = label; }
  });
  run("#newsRefresh", "Get today's news", false);
  run("#newsRebuild", "Re-pick unrated", true);

  return { load, clear() { ticket++; data = null; const l = $("#newsList"); if (l) l.innerHTML = ""; } };
}

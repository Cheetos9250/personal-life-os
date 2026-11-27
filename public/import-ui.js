// Import past income/expense from a bank statement (CSV / XLSX). The file is read in the browser;
// only the rows the user confirms are sent to their own Life OS. Nothing is saved before "Import".
import { readTable, detectLayout, buildRows, guessCategory, normDesc, chunkByDate, SKIP_REASONS, IMPORT_MAX_TOTAL } from "./import-parse.js";

const colName = (i) => { let s = "", n = i + 1; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; };
const LABELS = [["date", "Date"], ["desc", "Description"], ["desc2", "More details (optional)"], ["amount", "Amount (+ in / − out)"], ["debit", "Withdrawal / money out"], ["credit", "Deposit / money in"], ["type", "Type column (optional)"]];
const SHOW = 100;

export function initImportUI({ api, thb, esc, toast, getCategories, onDone }) {
  const card = document.querySelector("#importCard");
  let table = null, layout = null, built = null, rows = [], status = [], showAll = false, busy = false, fileName = "";

  const close = () => { card.hidden = true; card.replaceChildren(); table = layout = built = null; rows = []; status = []; };
  const cats = () => getCategories();

  function start() {
    card.hidden = false;
    card.innerHTML = `<h2 class="card-title">Import past transactions</h2>
      <p class="why">Pick a CSV or Excel (.xlsx) statement from your bank or your own spreadsheet. It is read on this device. Nothing is saved until you check the preview and tap Import.</p>
      <label class="btn ghost slip-btn">Choose a file<input type="file" id="importFile" accept=".csv,.tsv,.txt,.xlsx,text/csv" hidden></label>
      <button type="button" class="btn quiet" id="importCancel">Cancel</button>
      <p class="why" id="importNote" role="status"></p>`;
    card.querySelector("#importCancel").onclick = close;
    card.querySelector("#importFile").onchange = async (e) => {
      const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
      const note = card.querySelector("#importNote");
      if (f.size > 8e6) { note.textContent = "That file is over 8 MB."; return; }
      note.textContent = "Reading…";
      try {
        fileName = f.name; table = await readTable(f.name, new Uint8Array(await f.arrayBuffer()));
        if (!table.length) throw new Error("The file is empty.");
        layout = detectLayout(table);
        await analyze();
      } catch (err) { note.textContent = err.message || "Could not read this file."; }
    };
  }

  // Build rows from the mapping, guess categories, then ask the server which rows are new.
  async function analyze() {
    built = buildRows(table, layout);
    const list = cats();
    rows = built.rows.map((r) => ({ ...r, include: true, edited: false, category: guessCategory(r.description, r.direction, list), dup: false }));
    status = rows.map(() => "new");
    render();
    if (!rows.length) return;
    if (rows.length > IMPORT_MAX_TOTAL) { setNote(`This file has ${rows.length} rows. Import up to ${IMPORT_MAX_TOTAL} at a time.`); rows = []; render(); return; }
    setNote("Checking against what you already saved…"); busy = true; render();
    try {
      const res = await send(true);
      res.forEach((s, i) => {
        status[i] = s.status;
        if (s.status === "duplicate") { rows[i].include = false; rows[i].dup = true; }
        if (s.status === "new" && s.history_category && !rows[i].edited) rows[i].category = s.history_category;
      });
      setNote("");
    } catch (err) { setNote(err.message || "Could not check for duplicates."); status = rows.map(() => "unchecked"); }
    busy = false; render();
  }

  // Sends all rows in date-safe chunks. Rows the user unticked go along as skip, so the duplicate count stays the same as in the preview.
  async function send(dry) {
    const out = new Array(rows.length); out.inserted = 0; out.months = [];
    for (const idx of chunkByDate(rows)) {
      const body = { dry_run: dry, rows: idx.map((i) => { const r = rows[i]; return { date: r.date, amount: r.amount, direction: r.direction, description: r.description, category: r.category, skip: !r.include, force: r.include && r.dup }; }) };
      const r = await api("/api/transactions/import", { method: "POST", body });
      if (r?.error) throw new Error(r.message || "Import failed.");
      idx.forEach((i, j) => { out[i] = r.rows ? r.rows[j] : { status: "saved" }; });
      out.inserted += r.inserted || 0; out.months.push(...(r.months || []));
    }
    return out;
  }
  const setNote = (t) => { const n = card.querySelector("#importNote"); if (n) n.textContent = t; };

  function render() {
    const list = cats();
    const sel = rows.filter((r) => r.include).length;
    const nNew = status.filter((s) => s === "new").length, nDup = status.filter((s) => s === "duplicate").length;
    const skipped = Object.entries(built?.skipped || {}).map(([k, n]) => `${n} ${SKIP_REASONS[k] || k}`).join(", ");
    const hdr = layout.hasHeader ? table[layout.headerIndex] : [];
    const width = Math.max(...table.slice(0, 50).map((r) => r.length), 1);
    const colOpts = (cur) => `<option value="-1">–</option>` + Array.from({ length: width }, (_, i) => `<option value="${i}"${cur === i ? " selected" : ""}>${esc(colName(i))}${hdr[i] ? ` · ${esc(String(hdr[i]).slice(0, 24))}` : ""}</option>`).join("");
    const shown = showAll ? rows.length : Math.min(rows.length, SHOW);
    card.innerHTML = `<h2 class="card-title">Import past transactions</h2>
      <p class="why">${esc(fileName)} · ${built.total} rows read${layout.detected ? "" : ". Could not find the columns, please pick them below."}</p>
      <details class="imp-map"${layout.detected && rows.length ? "" : " open"}><summary>Columns</summary>
        <label class="imp-chk"><input type="checkbox" id="impHasHeader"${layout.hasHeader ? " checked" : ""}> First rows contain a header</label>
        <div class="imp-grid">${LABELS.map(([k, l]) => `<label>${l}<select data-map="${k}">${colOpts(layout.mapping[k])}</select></label>`).join("")}</div>
      </details>
      ${rows.length ? `<div class="stat-row three imp-sum">
        <div class="stat"><span>New</span><strong>${nNew}</strong></div>
        <div class="stat"><span>Already saved</span><strong>${nDup}</strong></div>
        <div class="stat"><span>Skipped</span><strong>${built.total - rows.length}</strong></div></div>
      ${skipped ? `<p class="why">Skipped: ${esc(skipped)}.</p>` : ""}
      <p class="why">Untick rows you do not want, such as moves between your own accounts. Rows already saved are unticked.</p>
      <ul class="plain imp-list">${rows.slice(0, shown).map((r, i) => `<li class="${status[i] === "duplicate" ? "dup" : ""}">
        <label class="imp-row"><input type="checkbox" data-inc="${i}"${r.include ? " checked" : ""} aria-label="Import this row">
          <span class="imp-main"><b class="desc">${esc(r.description || "(no description)")}</b>
          <small>${esc(r.date.slice(8))}/${esc(r.date.slice(5, 7))}/${esc(r.date.slice(0, 4))}${status[i] === "duplicate" ? " · already saved" : ""}</small></span>
          <b class="amt ${r.direction}">${r.direction === "income" ? "+" : "−"}${thb(r.amount)}</b></label>
        <select class="chip mini" data-cat="${i}" aria-label="Category">${list.map((c) => `<option${c === r.category ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></li>`).join("")}</ul>
      ${shown < rows.length ? `<button type="button" class="btn quiet" id="impMore">Show all ${rows.length} rows</button>` : ""}` : `<p class="why">No transactions found. Check the columns above.</p>`}
      <p class="why" id="importNote" role="status"></p>
      <div class="acts"><button type="button" class="btn" id="impGo"${!sel || busy ? " disabled" : ""}>Import ${sel} row${sel === 1 ? "" : "s"}</button>
        <button type="button" class="btn quiet" id="importCancel">Cancel</button></div>`;
    card.querySelector("#importCancel").onclick = close;
    card.querySelector("#impMore")?.addEventListener("click", () => { showAll = true; render(); });
    card.querySelector("#impHasHeader").onchange = (e) => {
      layout = e.target.checked ? { ...layout, hasHeader: true, headerIndex: Math.max(0, layout.headerIndex) } : { ...layout, hasHeader: false, headerIndex: -1 };
      analyze();
    };
    card.querySelectorAll("[data-map]").forEach((s) => { s.onchange = () => { layout = { ...layout, detected: true, mapping: { ...layout.mapping, [s.dataset.map]: Number(s.value) } }; analyze(); }; });
    card.querySelectorAll("[data-inc]").forEach((c) => { c.onchange = () => { rows[c.dataset.inc].include = c.checked; render(); }; });
    // Changing one row's category also fixes every other row with the same text that was not edited by hand.
    card.querySelectorAll("[data-cat]").forEach((s) => { s.onchange = () => {
      const r = rows[s.dataset.cat]; r.category = s.value; r.edited = true;
      const key = normDesc(r.description);
      if (key.length >= 3) rows.forEach((o) => { if (!o.edited && normDesc(o.description) === key) o.category = s.value; });
      render();
    }; });
    card.querySelector("#impGo").onclick = commit;
  }

  async function commit() {
    if (busy) return; busy = true; render(); setNote("Importing…");
    try {
      const done = await send(false);
      const months = [...new Set(done.months)].sort(); const n = done.inserted;
      toast(`Imported ${n} transaction${n === 1 ? "" : "s"} ✓`); close(); busy = false;
      onDone(months);
    } catch (err) {
      busy = false; render(); setNote(`${err.message || "Import failed."} Nothing is lost. You can tap Import again; rows already saved are skipped.`);
    }
  }

  return { close, start() { showAll = false; start(); card.scrollIntoView?.({ block: "nearest" }); } };
}

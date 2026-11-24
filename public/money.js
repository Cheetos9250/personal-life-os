// Finance view: month summary, where money goes, quick entry, slip reading, category editor.
// A slip is only read by AI; the user checks the form and taps confirm before anything is saved.
const COLORS = ["#f4a6b8", "#a8d8c9", "#c3b5f2", "#ffd59e", "#9ecbf2", "#f7c4a5", "#d5e6a5", "#e2b6dc"];
const bkkMonth = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 7);
const shiftMonth = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const monthLabel = (m, style = "long") => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("th-TH", { month: style, year: style === "long" ? "numeric" : undefined });

export function initMoneyUI({ api, thb, esc, toast, isLocked }) {
  const $ = (s) => document.querySelector(s);
  let month = bkkMonth(), categories = [], loading = 0;

  async function load() {
    const ticket = ++loading;
    const d = await api(`/api/transactions?month=${month}`);
    if (ticket !== loading || isLocked()) return;
    categories = d.categories || categories;
    $("#finMonth").textContent = monthLabel(d.month);
    $("#finNext").disabled = d.month >= bkkMonth();
    $("#finExpense").textContent = thb(d.expense_thb); $("#finIncome").textContent = thb(d.income_thb);
    const net = d.net_thb ?? (d.income_thb - d.expense_thb);
    $("#finNet").textContent = (net < 0 ? "−" : "") + thb(Math.abs(net));
    const cats = Object.entries(d.by_category_thb || {});
    $("#finCats").innerHTML = cats.length ? cats.map(([k, v], i) => {
      const pct = d.expense_thb ? Math.round((v / d.expense_thb) * 100) : 0;
      return `<li><span class="cat"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>${esc(k)}</span>
        <span class="track"><span class="bar" style="width:${pct}%;background:${COLORS[i % COLORS.length]}"></span></span>
        <span class="v">${thb(v)} <small>${pct}%</small></span></li>`;
    }).join("") : `<li class="empty-row">ยังไม่มีรายจ่ายเดือนนี้ ✨</li>`;
    const trend = d.trend || [];
    const max = Math.max(1, ...trend.flatMap((t) => [t.expense_thb, t.income_thb]));
    $("#finTrend").innerHTML = trend.map((t) => `<div class="col${t.month === d.month ? " now" : ""}" title="${esc(monthLabel(t.month))}: จ่าย ${thb(t.expense_thb)} · รับ ${thb(t.income_thb)}">
      <div class="pair"><span class="b pink" style="height:${(t.expense_thb / max) * 100}%"></span><span class="b mint" style="height:${(t.income_thb / max) * 100}%"></span></div>
      <small>${esc(monthLabel(t.month, "short"))}</small></div>`).join("");
    $("#finList").innerHTML = d.transactions.map((t) => `<li><span><b class="desc">${esc(t.description || t.category)}</b>
        <small>${esc(t.occurred_at.slice(8))}/${esc(t.occurred_at.slice(5, 7))} · <button type="button" class="chip mini" data-edit-cat="${esc(t.id)}" aria-label="เปลี่ยนหมวด">${esc(t.category)} ▾</button>${t.reference ? " · สลิป" : ""}</small></span>
      <b class="amt ${t.direction}">${t.direction === "income" ? "+" : "−"}${thb(t.amount_thb)}</b>
      <button type="button" class="btn small quiet" data-delete-txn="${esc(t.id)}" aria-label="ลบรายการ ${esc(t.description || t.category)} ${thb(t.amount_thb)}">ลบ</button></li>`).join("")
      || `<li class="empty-row">ยังไม่มีรายการ ลองพิมพ์ “กินข้าว 50” ด้านบน</li>`;
    fillCategorySelect($("#slipCategory"));
  }
  function fillCategorySelect(sel, value) {
    sel.innerHTML = categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    if (value) sel.value = value;
  }

  $("#finPrev").addEventListener("click", () => { month = shiftMonth(month, -1); load().catch((e) => toast(e.message)); });
  $("#finNext").addEventListener("click", () => { if (month < bkkMonth()) { month = shiftMonth(month, 1); load().catch((e) => toast(e.message)); } });

  // Change a transaction's category inline (AI sometimes guesses wrong).
  $("#finList").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-edit-cat]");
    if (!b) return;
    const sel = document.createElement("select"); sel.className = "chip mini";
    fillCategorySelect(sel, b.textContent.replace(" ▾", ""));
    b.replaceWith(sel); sel.focus();
    sel.addEventListener("change", async () => {
      try { await api(`/api/transactions/${encodeURIComponent(b.dataset.editCat)}`, { method: "PATCH", body: { category: sel.value } }); toast("เปลี่ยนหมวดแล้ว"); }
      catch (err) { toast(err.message); }
      load().catch(() => {});
    });
    sel.addEventListener("blur", () => setTimeout(() => load().catch(() => {}), 150));
  });

  // Quick entry goes through the same AI capture pipeline as "บอก AI".
  $("#quickMoney").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#quickMoneyText").value.trim(); if (!text) return;
    const msg = $("#quickMoneyMsg"); msg.textContent = "กำลังบันทึก…";
    try {
      const r = await api("/api/captures", { method: "POST", body: { text, idempotency_key: `${Date.now()}-${crypto.randomUUID()}`, client_time: new Date().toISOString(), source: "finance_quick" } });
      const saved = (r.items || []).filter((i) => i.status === "saved" && i.type === "transaction");
      const pending = (r.items || []).filter((i) => ["needs_confirmation", "needs_info", "needs_approval"].includes(i.status));
      msg.textContent = saved.length ? `บันทึกแล้ว ✓ ${saved.map((i) => `${i.data.description || i.data.category} ${thb(i.data.amount)} (${i.data.category})`).join(", ")}`
        : pending.length ? "รอคุณยืนยัน — กด + แล้วดูรายการรอตรวจ" : r.items?.[0]?.status === "not_recorded" ? "นี่คือยอดคงเหลือ ไม่ได้บันทึกเป็นรายรับ/รายจ่าย" : "ไม่พบจำนวนเงินในข้อความ";
      if (saved.length || pending.length) $("#quickMoneyText").value = "";
      load().catch(() => {});
    } catch (err) { msg.textContent = err.message; }
  });

  // ---- Slip ----
  async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", 0.85);
    } finally { URL.revokeObjectURL(url); }
  }
  $("#slipFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0]; e.target.value = "";
    if (!file) return;
    const form = $("#slipForm"), note = $("#slipNote");
    form.hidden = false; note.textContent = "AI กำลังอ่านสลิป…";
    form.querySelectorAll("input,select,button").forEach((x) => (x.disabled = true));
    try {
      const p = await api("/api/slips/read", { method: "POST", body: { image: await shrink(file) } });
      if (p?.error) throw new Error(p.message || p.error);
      form.querySelectorAll("input,select,button").forEach((x) => (x.disabled = false));
      $("#slipAmount").value = p.amount ?? ""; $("#slipDate").value = p.occurred_at || new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
      $("#slipDesc").value = p.description || ""; $("#slipRef").value = p.reference || "";
      fillCategorySelect($("#slipCategory"), p.category);
      form.querySelector(`input[name=slipDir][value=${p.direction === "income" ? "income" : "expense"}]`).checked = true;
      note.textContent = !p.is_slip ? "รูปนี้อาจไม่ใช่สลิป ตรวจข้อมูลให้ดีก่อนบันทึก"
        : p.missing.length ? "AI อ่านบางช่องไม่ออก กรอกเพิ่มแล้วกดยืนยัน" : "ตรวจข้อมูลที่ AI อ่าน แล้วกดยืนยัน";
    } catch (err) {
      form.querySelectorAll("input,select,button").forEach((x) => (x.disabled = false));
      fillCategorySelect($("#slipCategory"));
      note.textContent = `${err.message} — กรอกเองได้ด้านล่าง`;
    }
  });
  $("#slipCancel").addEventListener("click", () => { $("#slipForm").hidden = true; });
  $("#slipForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const r = await api("/api/transactions", { method: "POST", body: { source: "slip", amount: $("#slipAmount").value, occurred_at: $("#slipDate").value,
        category: $("#slipCategory").value, description: $("#slipDesc").value, reference: $("#slipRef").value || null,
        direction: document.querySelector("input[name=slipDir]:checked")?.value } });
      if (r?.error) throw new Error(r.message);
      $("#slipForm").hidden = true; toast("บันทึกจากสลิปแล้ว ✓");
      month = (r.occurred_at || "").slice(0, 7) || month;
      load().catch(() => {});
    } catch (err) { toast(err.message); }
  });

  // ---- Category editor (settings) ----
  async function saveCategories(list) {
    const s = await api("/api/settings", { method: "PUT", body: { categories: list } });
    renderCategories(s.categories);
  }
  function renderCategories(list) {
    categories = list;
    $("#catChips").innerHTML = list.map((c) => `<span class="chip">${esc(c)} <button type="button" data-cat-del="${esc(c)}" aria-label="ลบหมวด ${esc(c)}">×</button></span>`).join("");
  }
  $("#catChips").addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-cat-del]");
    if (!b || categories.length <= 1) return;
    saveCategories(categories.filter((c) => c !== b.dataset.catDel)).catch((err) => toast(err.message));
  });
  $("#catForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = $("#catNew").value.trim(); if (!v) return;
    const list = categories.filter((c) => c !== "อื่นๆ"); list.push(v);
    if (categories.includes("อื่นๆ")) list.push("อื่นๆ"); // keep the fallback last
    saveCategories(list).then(() => { $("#catNew").value = ""; toast("เพิ่มหมวดแล้ว"); }).catch((err) => toast(err.message));
  });

  function clear() {
    for (const id of ["finCats", "finList", "finTrend", "catChips", "slipCategory"]) $(`#${id}`)?.replaceChildren();
    for (const id of ["finMonth", "finExpense", "finIncome", "finNet", "quickMoneyMsg", "slipNote"]) { const n = $(`#${id}`); if (n) n.textContent = ""; }
    for (const id of ["quickMoneyText", "slipAmount", "slipDesc", "slipRef"]) { const n = $(`#${id}`); if (n) n.value = ""; }
    const f = $("#slipForm"); if (f) f.hidden = true;
    month = bkkMonth(); categories = [];
  }
  return { load, clear, renderCategories };
}

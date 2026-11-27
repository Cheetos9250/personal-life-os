// Discount code wallet: store codes (and in-app vouchers with no code) with expiry, mark used, remind before they expire.
// Every query is scoped to the signed-in user. Code values are never written to the activity log or to Telegram.
const nowIso = () => new Date().toISOString();
const uid = () => `cpn_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
const J = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
const err = (status, code, message) => J({ error: code, message }, status);
const bkkDay = (ms = Date.now()) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const validDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && d >= "2000-01-01" && d <= "2100-12-31";
const text = (v, n) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
export const MAX_COUPONS = 300;
export const REMIND_STAGES = [7, 3, 1, 0];
/** In-app voucher platforms. `link` is where "Open app" goes: the shop's own https page, which opens the app on iPad when it is installed. */
export const PLATFORMS = { shopee: { label: "Shopee", link: "https://shopee.co.th/" }, tiktok: { label: "TikTok", link: "https://www.tiktok.com/" },
  lazada: { label: "Lazada", link: "https://www.lazada.co.th/" }, other: { label: "Other", link: null } };

export const couponView = (c, today = bkkDay()) => {
  const days = c.expires_on ? daysBetween(today, c.expires_on) : null;
  const inApp = !c.code && !!c.platform;
  return { id: c.id, store: c.store, code: c.code, description: c.description, expires_on: c.expires_on, link: c.link || (inApp ? PLATFORMS[c.platform]?.link ?? null : null), note: c.note,
    in_app: inApp, opportunity_id: c.opportunity_id || null, platform: c.platform || null, discount: c.discount || null, min_spend: c.min_spend ?? null,
    used_at: c.used_at, days_left: days,
    state: c.status === "used" ? "used" : days != null && days < 0 ? "expired" : days != null && days <= 7 ? "expiring" : "unused" };
};

/** The reminder stage (7, 3, 1 or 0 days) an unused code is in today, or null. */
export const remindStage = (days) => (days == null || days < 0 ? null : REMIND_STAGES.find((s, i) => days <= s && (REMIND_STAGES[i + 1] === undefined || days > REMIND_STAGES[i + 1])) ?? null);

const when = (days) => (days === 0 ? "expires today" : `expires in ${days} day${days === 1 ? "" : "s"}`);
/** Telegram reminders: one per code or voucher, per expiry date and stage. Names only, never the code itself. */
export async function couponReminders(db, email, today = bkkDay()) {
  const rows = (await db.prepare("SELECT * FROM coupons WHERE user_email=? AND deleted_at IS NULL AND status='unused' AND expires_on IS NOT NULL AND expires_on>=? AND expires_on<=?")
    .bind(email, today, new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10)).all()).results;
  return rows.map((c) => ({ c, days: daysBetween(today, c.expires_on) })).filter((x) => remindStage(x.days) != null).map(({ c, days }) => ({
    key: `coupon:${c.id}:${c.expires_on}:${remindStage(days)}`,
    text: !c.code && c.platform
      ? `🏷️ ${c.store} voucher${c.description || c.discount ? ` (${c.description || c.discount})` : ""} ${when(days)}. Open the ${c.store} app → My vouchers. (Life OS → Money → Discount codes)`
      : `🏷️ Code for ${c.store}${c.description ? ` (${c.description})` : ""} ${when(days)}. Open Life OS → Money → Discount codes.` }));
}

export async function handleCouponsApi(db, email, method, p, body, log = async () => {}) {
  const today = bkkDay();
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const out = async () => {
    const rows = await all("SELECT * FROM coupons WHERE user_email=? AND deleted_at IS NULL", email);
    const opps = await oppChoices();
    const title = new Map(opps.map((o) => [o.id, o.title]));
    const items = rows.map((c) => ({ ...couponView(c, today), opportunity_title: c.opportunity_id ? title.get(c.opportunity_id) ?? null : null }));
    // Usable first (soonest expiry first, no expiry last), then used, then expired.
    const rank = { expiring: 0, unused: 0, used: 1, expired: 2 };
    items.sort((a, b) => rank[a.state] - rank[b.state] || (a.expires_on || "9999").localeCompare(b.expires_on || "9999") || a.store.localeCompare(b.store));
    return { today, chances: opps.filter((o) => o.status !== "skip"), coupons: items, usable: items.filter((c) => c.state === "unused" || c.state === "expiring").length, expiring: items.filter((c) => c.state === "expiring").length };
  };
  // Chances the owner can link a code to. The table comes from a separate migration, so a missing table just means "no choices".
  const oppChoices = async () => {
    try { return await all("SELECT id,title,status FROM opportunities WHERE user_email=? ORDER BY CASE status WHEN 'interested' THEN 0 WHEN 'applied' THEN 1 WHEN 'new' THEN 2 ELSE 3 END, found_at DESC LIMIT 200", email); }
    catch { return []; }
  };
  /** `opportunity_id` from the body: undefined = keep, ""/null = unlink, otherwise it must be one of this user's Chances. */
  const oppLink = async (b, cur = {}) => {
    if (b?.opportunity_id === undefined) return { id: cur.opportunity_id ?? null };
    if (b.opportunity_id === null || b.opportunity_id === "") return { id: null };
    const id = String(b.opportunity_id).slice(0, 80);
    const ok = /^[\w-]{3,80}$/.test(id) && (await oppChoices()).some((o) => o.id === id);
    return ok ? { id } : { error: "Pick one of your Chances to link, or none." };
  };
  const clean = (b, cur = {}) => {
    const platform = b.platform !== undefined ? (String(b.platform ?? "").trim().toLowerCase() || null) : cur.platform ?? null;
    if (platform && !PLATFORMS[platform]) return { error: "Platform must be shopee, tiktok, lazada or other." };
    const store = (b.store !== undefined ? text(b.store, 60) : cur.store) || (platform ? PLATFORMS[platform].label : "");
    if (!store) return { error: "Give the store or brand a name (up to 60 characters)." };
    const code = b.code !== undefined ? String(b.code ?? "").trim().slice(0, 80) : cur.code ?? "";
    // A code is needed unless this is an in-app voucher (a platform is chosen): those live in the shop's app and have nothing to copy.
    if (code ? /\s/.test(code) : !platform) return { error: platform ? "A code cannot contain spaces." : "Enter the code with no spaces (up to 80 characters), or choose a platform for an in-app voucher." };
    const expires = b.expires_on !== undefined ? (b.expires_on || null) : cur.expires_on ?? null;
    if (expires && !validDay(expires)) return { error: "Invalid expiry date." };
    let link = b.link !== undefined ? (String(b.link ?? "").trim() || null) : cur.link ?? null;
    if (link && !(/^https?:\/\/[^\s]+$/i.test(link) && link.length <= 300)) return { error: "The link must start with http:// or https://." };
    const rawMin = b.min_spend !== undefined ? b.min_spend : cur.min_spend;
    const minSpend = rawMin === null || rawMin === undefined || rawMin === "" ? null : Number(rawMin);
    if (minSpend !== null && !(Number.isInteger(minSpend) && minSpend >= 0 && minSpend <= 1000000)) return { error: "Minimum spend must be a whole number of baht." };
    const discount = b.discount !== undefined ? (text(b.discount, 60) || null) : cur.discount ?? null;
    return { store, code, platform, discount, minSpend, expires, link, description: b.description !== undefined ? (text(b.description, 120) || null) : cur.description ?? null,
      note: b.note !== undefined ? (text(b.note, 200) || null) : cur.note ?? null };
  };
  if (!p[2] && method === "GET") return J(await out());
  if (!p[2] && method === "POST") {
    const c = clean(body || {}); if (c.error) return err(400, "invalid_coupon", c.error);
    const lk = await oppLink(body || {}); if (lk.error) return err(400, "invalid_chance", lk.error);
    const n = await first("SELECT COUNT(*) AS n FROM coupons WHERE user_email=? AND deleted_at IS NULL", email);
    if (n.n >= MAX_COUPONS) return err(400, "too_many", `Up to ${MAX_COUPONS} codes.`);
    const id = uid(), t = nowIso();
    await run("INSERT INTO coupons (id,user_email,store,code,description,expires_on,link,note,platform,discount,min_spend,opportunity_id,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'unused',?,?)",
      id, email, c.store, c.code, c.description, c.expires, c.link, c.note, c.platform, c.discount, c.minSpend, lk.id, t, t);
    await log("user", "coupon_create", "coupon", id);
    return J(await out(), 201);
  }
  const row = p[2] && (await first("SELECT * FROM coupons WHERE id=? AND user_email=? AND deleted_at IS NULL", p[2], email));
  if (!row) return err(404, "not_found", "Code not found.");
  if (method === "PATCH" && !p[3]) {
    const c = clean(body || {}, row); if (c.error) return err(400, "invalid_coupon", c.error);
    const lk = await oppLink(body || {}, row); if (lk.error) return err(400, "invalid_chance", lk.error);
    let status = row.status, usedAt = row.used_at;
    if (body?.status !== undefined) {
      if (!["unused", "used"].includes(body.status)) return err(400, "invalid_coupon", "Status must be unused or used.");
      if (body.status !== row.status) { status = body.status; usedAt = status === "used" ? nowIso() : null; }
    }
    await run("UPDATE coupons SET store=?, code=?, description=?, expires_on=?, link=?, note=?, platform=?, discount=?, min_spend=?, opportunity_id=?, status=?, used_at=?, updated_at=? WHERE id=? AND user_email=?",
      c.store, c.code, c.description, c.expires, c.link, c.note, c.platform, c.discount, c.minSpend, lk.id, status, usedAt, nowIso(), row.id, email);
    await log("user", status !== row.status ? `coupon_${status}` : "coupon_edit", "coupon", row.id);
    return J(await out());
  }
  if (method === "DELETE" && !p[3]) {
    await run("UPDATE coupons SET deleted_at=?, updated_at=? WHERE id=? AND user_email=?", nowIso(), nowIso(), row.id, email);
    await log("user", "coupon_delete", "coupon", row.id);
    return J(await out());
  }
  return err(405, "method_not_allowed", "Not supported.");
}

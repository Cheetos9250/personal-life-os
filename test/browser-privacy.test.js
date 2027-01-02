import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { createEphemeralQueue, purgeLegacyPersistentQueue } from "../public/offline-queue.js";

const response = (status, data = {}) => ({ status, ok: status >= 200 && status < 300, json: async () => data });
const today = () => ({ date: "2026-11-12", emergency_stop: false, inbox_count: 0,
  next_action: { title: "PRIVATE TASK", reason: "test", id: "private", status: "todo" },
  next_event: null, events: [], tasks: [], done_today: [],
  spend_today_thb: 0, transactions_today: 0 });

function harness(fetchImpl) {
  const elements = new Map(), windowEvents = new Map();
  class Element {
    constructor() {
      this.listeners = new Map(); this.hidden = false; this.value = ""; this.textContent = "";
      this.innerHTML = ""; this.style = {}; this.scrollHeight = 0; this.dataset = {};
      this.disabled = false;
      this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
    addEventListener(kind, fn) {
      if (!this.listeners.has(kind)) this.listeners.set(kind, []);
      this.listeners.get(kind).push(fn);
    }
    async emit(kind) {
      for (const fn of this.listeners.get(kind) || [])
        await fn({ preventDefault() {}, stopPropagation() {} });
    }
    append() {}
    contains() { return false; }
    replaceChildren() { this.innerHTML = ""; this.textContent = ""; }
    querySelector() { return null; }
    focus() {}
    remove() {}
    get firstElementChild() { return new Element(); }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const doc = {
    getElementById: get,
    querySelector(selector) { return selector.startsWith("#") ? get(selector.slice(1)) : null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    createElement() { return new Element(); },
  };
  const win = {
    localStorage: { getItem: () => null, removeItem() {} },
    reloads: 0,
    location: { reload() { win.reloads++; }, pathname: "/", hash: "" },
    addEventListener(kind, fn) {
      if (!windowEvents.has(kind)) windowEvents.set(kind, []);
      windowEvents.get(kind).push(fn);
    },
    async emit(kind) { for (const fn of windowEvents.get(kind) || []) await fn(); },
  };
  const nav = { onLine: true };
  const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8")
    .replace('import { createEphemeralQueue, purgeLegacyPersistentQueue } from "./offline-queue.js";',
      'const { createEphemeralQueue, purgeLegacyPersistentQueue } = globalThis.__queue;')
    .replace('import { initBalanceUI } from "./balances.js";',
      'const { initBalanceUI } = globalThis.__balanceUI;')
    .replace('import { initMoneyUI } from "./money.js";', 'const initMoneyUI = () => ({ load: async () => {}, clear() {}, renderCategories() {} });')
    .replace('import { initClipsUI } from "./clips.js";', 'const initClipsUI = () => ({ load: async () => {}, save: async () => {}, clear() {} });')
    .replace('import { initLifeUI } from "./life.js";', 'const initLifeUI = () => ({ load: async () => {}, setTab: async () => {}, clear() {} });')
    .replace('import { initHealthUI } from "./health.js";', 'const initHealthUI = () => ({ load: async () => {}, clear() {} });')
    .replace('import { initSummaryUI } from "./summary.js";', 'const initSummaryUI = () => ({ loadToday: async () => {}, loadWeek: async () => {}, clear() {} });')
    .replace('import { initPlanUI } from "./plan.js";', 'const initPlanUI = () => ({ load: async () => {}, loadBills: async () => {}, renderToday() {}, clear() {}, onBillPaid() {} });') +
    '\nglobalThis.__testing = { show, page: () => view, flushPendingQueue, finishPendingLogout, pendingQueue, state: () => ({ authEpoch, loginLocked, logoutPending }) };';
  const context = {
    document: doc, window: win, location: win.location, navigator: nav, fetch: fetchImpl,
    crypto: { randomUUID }, __queue: { createEphemeralQueue, purgeLegacyPersistentQueue },
    __balanceUI: { initBalanceUI: () => ({ load:async()=>{}, clear(){}, prefill(){} }) },
    setTimeout() { return 0; }, clearTimeout() {}, confirm: () => true, console, URL, URLSearchParams, Date, history: { replaceState() {}, pushState(_state, _title, url) { win.location.hash = url.includes("#") ? url.slice(url.indexOf("#")) : ""; } },
  };
  runInNewContext(source, context, { filename: "app.js" });
  return { get, win, nav, app: context.__testing };
}

test("P3: expired session keeps unsent messages and requires explicit retry after login", async () => {
  let expired = true, captures = 0;
  const h = harness(async path => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") {
      captures++;
      return expired ? response(401, { error: "login_required" }) : response(200, { overall: "success", items: [] });
    }
    if (path === "api/login") return response(200, { ok: true });
    throw Error("unexpected " + path);
  });
  h.nav.onLine = false;
  for (const text of ["message 1", "message 2"]) {
    h.get("input").value = text;
    await h.get("composer").emit("submit");
  }
  assert.equal(h.app.pendingQueue.size, 2);
  h.nav.onLine = true;
  await h.app.flushPendingQueue();
  assert.equal(h.app.state().loginLocked, true);
  assert.equal(h.app.pendingQueue.size, 2);
  assert.match(h.get("loginPending").textContent, /2 unsent messages/);
  assert.equal(h.get("login").hidden, false);
  h.get("pass").value = "demo";
  await h.get("loginForm").emit("submit");
  assert.equal(h.app.state().loginLocked, false);
  assert.equal(h.app.pendingQueue.size, 2, "login must not auto-send private text");
  expired = false;
  await h.win.emit("online");
  assert.equal(h.app.pendingQueue.size, 2, "reconnect after re-login must require manual retry");
  await h.get("retryPending").emit("click");
  assert.equal(h.app.pendingQueue.size, 0);
  assert.equal(captures, 3);
});

test("P4: logging out prevents deferred Today API from repainting private tasks", async () => {
  let complete;
  const delayed = new Promise(resolve => complete = resolve);
  const h = harness(async path => {
    if (path === "api/today") return delayed;
    if (path === "api/logout") return response(200, { ok: true });
    throw Error("unexpected " + path);
  });
  await h.get("logout").emit("click");
  assert.equal(h.app.state().loginLocked, true);
  assert.equal(h.win.reloads, 1);
  complete(response(200, today()));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.get("nextCard").innerHTML, "");
  assert.equal(h.get("login").hidden, false);
});

test("P2: offline logout warns, blocks UI, then retries and reloads on reconnect", async () => {
  let online = false;
  const h = harness(async path => {
    if (path === "api/today") return response(200, today());
    if (path === "api/logout") {
      if (!online) throw Error("offline");
      return response(200, { ok: true });
    }
    throw Error("unexpected " + path);
  });
  h.nav.onLine = false;
  await h.get("logout").emit("click");
  assert.equal(h.app.state().logoutPending, true);
  assert.match(h.get("loginErr").textContent, /Could not confirm sign-out yet/);
  h.nav.onLine = true; online = true;
  await h.app.finishPendingLogout();
  assert.equal(h.app.state().logoutPending, false);
  assert.equal(h.win.reloads, 1);
});

test("P5: online 503 leaves a visible manual retry for an unsent capture", async () => {
  let fail = true, attempts = 0;
  const h = harness(async path => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") {
      attempts++;
      return fail ? response(503, { message: "unavailable" }) : response(200, { overall: "success", items: [] });
    }
    throw Error("unexpected " + path);
  });
  h.get("input").value = "Expense 50";
  await h.get("composer").emit("submit");
  assert.equal(h.app.pendingQueue.size, 1);
  assert.equal(h.get("pendingCapture").hidden, false);
  fail = false;
  await h.app.flushPendingQueue();
  assert.equal(h.app.pendingQueue.size, 0);
  assert.equal(attempts, 2);
});

test("INTEGRATION: Notion warning is localized and disappears when session is locked",async()=>{
  const data={...today(),notion_sync:{stale:false,last_error:"notion_suspicious_drop",
    last_import_at:"2026-11-12T00:00:00.000Z",recent_hidden_count:3}};
  const h=harness(async path=>{
    if(path==="api/today")return response(200,data);
    if(path==="api/logout")return response(200,{ok:true});
    throw Error("unexpected "+path);
  });
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.get("notionWarning").hidden,false);
  assert.match(h.get("notionWarning").textContent,/Notion tasks dropped sharply/);
  assert.match(h.get("notionWarning").textContent,/Hid 3 tasks/);
  await h.get("logout").emit("click");
  assert.equal(h.get("notionWarning").hidden,true);
  assert.equal(h.get("notionWarning").textContent,"");
  assert.equal(h.win.reloads,1);
});

test("INTEGRATION: login sends selected device mode and logout-all locks UI",async()=>{
  let submitted;
  const h=harness(async (path, options)=>{
    if(path==="api/today")return response(200,today());
    if(path==="api/login") { submitted=JSON.parse(options.body);return response(200,{ok:true,mode:"public"}); }
    if(path==="api/logout-all")return response(200,{ok:true});
    throw Error("unexpected "+path);
  });
  h.get("publicDevice").checked=true;
  h.get("pass").value="demo passphrase";
  await h.get("loginForm").emit("submit");
  assert.equal(submitted.public_device,true);
  assert.equal(h.get("login").hidden,true);
  await h.get("logoutAll").emit("click");
  assert.equal(h.app.state().loginLocked,true);
  assert.equal(h.win.reloads,1);
});

test("INTEGRATION: offline Logout All retries all-session revocation rather than single logout",async()=>{
  let online=false;const urls=[];
  const h=harness(async path=>{
    if(path==="api/today")return response(200,today());
    if(path==="api/logout-all"){
      urls.push(path);
      if(!online)throw Error("offline");
      return response(200,{ok:true});
    }
    if(path==="api/logout")throw Error("wrong endpoint; revoked only current session");
    throw Error("unexpected "+path);
  });
  h.nav.onLine=false;
  await h.get("logoutAll").emit("click");
  assert.equal(h.app.state().logoutPending,true);
  h.nav.onLine=true;online=true;
  await h.app.finishPendingLogout();
  assert.deepEqual(urls,["api/logout-all","api/logout-all"]);
  assert.equal(h.win.reloads,1);
});

test("PRIVACY: a capture response arriving AFTER logout never recreates the cleared queue", async () => {
  let finishCapture;
  const delayed = new Promise(resolve => { finishCapture = resolve; });
  let sent = 0;
  const h = harness(async path => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") { sent++; return delayed; }
    if (path === "api/logout") return response(200, { ok: true });
    throw Error("unexpected " + path);
  });
  h.get("input").value = "PRIVATE TEXT — discard on logout";
  const sending = h.get("composer").emit("submit");
  await h.get("logout").emit("click");
  assert.equal(h.app.state().loginLocked, true);
  assert.equal(h.app.pendingQueue.size, 0);
  finishCapture(response(200, { overall: "success", items: [] }));
  await sending;
  assert.equal(sent, 1);
  assert.equal(h.app.pendingQueue.size, 0, "late API response must never revive private text");
  assert.equal(h.get("pendingCapture").hidden, true);
});

test("OFFLINE: reconnect sends a queued capture exactly once, never writes browser storage", async () => {
  let attempts = 0;
  const sentKeys = [];
  const h = harness(async (path, opts) => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") {
      attempts++;
      sentKeys.push(JSON.parse(opts.body).idempotency_key);
      return response(200, { overall: "success", items: [] });
    }
    throw Error("unexpected " + path);
  });
  h.nav.onLine = false;
  h.get("input").value = "test offline finance 50";
  await h.get("composer").emit("submit");
  assert.equal(h.app.pendingQueue.size, 1);
  assert.equal(attempts, 0);
  h.nav.onLine = true;
  await h.win.emit("online");
  // The browser event handler starts asynchronous replay without returning its promise.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.equal(h.app.pendingQueue.size, 0);
  await h.win.emit("online");
  // The browser event handler starts asynchronous replay without returning its promise.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1, "repeated online event cannot send duplicate");
  assert.equal(new Set(sentKeys).size, 1);
});

test("OFFLINE: transient 503 leaves all drafts queued and retries them after recovery", async () => {
  let outage = true, attempts = 0;
  const sentKeys = [];
  const h = harness(async (path, opts) => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") {
      attempts++;
      sentKeys.push(JSON.parse(opts.body).idempotency_key);
      return outage ? response(503, { message: "temporary" }) : response(200, { overall: "success", items: [] });
    }
    throw Error("unexpected " + path);
  });
  h.nav.onLine = false;
  for (const msg of ["offline note A", "offline note B"]) {
    h.get("input").value = msg;
    await h.get("composer").emit("submit");
  }
  assert.equal(h.app.pendingQueue.size, 2);
  h.nav.onLine = true;
  await h.win.emit("online");
  // The browser event handler starts asynchronous replay without returning its promise.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1, "first 503 stops replay of the remaining jobs");
  assert.equal(h.app.pendingQueue.size, 2);
  outage = false;
  await h.win.emit("online");
  // The browser event handler starts asynchronous replay without returning its promise.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 3);
  assert.equal(h.app.pendingQueue.size, 0);
  assert.equal(sentKeys[0], sentKeys[1], "retry must reuse idempotency key");
  assert.notEqual(sentKeys[1], sentKeys[2], "different drafts get different keys");
});

test("OFFLINE: explicit logout discards drafts; reconnect may retry logout but not capture", async () => {
  let captureCalls = 0;
  const h = harness(async path => {
    if (path === "api/today") return response(200, today());
    if (path === "api/captures") { captureCalls++; return response(200, { overall: "success" }); }
    if (path === "api/logout") {
      if (!h.nav.onLine) throw Error("offline");
      return response(200, { ok: true });
    }
    throw Error("unexpected " + path);
  });
  h.nav.onLine = false;
  h.get("input").value = "must not survive logout";
  await h.get("composer").emit("submit");
  assert.equal(h.app.pendingQueue.size, 1);
  await h.get("logout").emit("click");
  assert.equal(h.app.pendingQueue.size, 0);
  h.nav.onLine = true;
  await h.win.emit("online");
  // The browser event handler starts asynchronous replay without returning its promise.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.win.reloads, 1);
  assert.equal(captureCalls, 0);
});

test("OFFLINE: normal login without leftover drafts allows automatic resend on reconnect", async () => {
  let attempts = 0, authenticated = false;
  const h = harness(async path => {
    if (path === "api/today") return authenticated ? response(200, today()) : response(401, { error: "login_required" });
    if (path === "api/login") { authenticated = true; return response(200, { ok: true, mode: "public" }); }
    if (path === "api/captures") { attempts++; return response(200, { overall: "success", items: [] }); }
    throw Error("unexpected " + path);
  });
  await new Promise(resolve => setImmediate(resolve)); // initial 401 -> login screen
  h.get("pass").value = "synthetic passphrase";
  await h.get("loginForm").emit("submit");
  assert.equal(h.app.state().loginLocked, false);
  h.nav.onLine = false;
  h.get("input").value = "Queued after a fresh login";
  await h.get("composer").emit("submit");
  assert.equal(h.app.pendingQueue.size, 1);
  h.nav.onLine = true;
  await h.win.emit("online");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.app.pendingQueue.size, 0, "normal reconnect must flush queued draft");
  assert.equal(attempts, 1);
});

test("PAGES: each page has its own address, and Back returns to the page before", async () => {
  const h = harness(async () => response(200, today()));
  h.app.show("plan");
  assert.equal(h.win.location.hash, "#plan");
  h.win.location.hash = ""; // what the browser does on Back
  await h.win.emit("popstate");
  assert.equal(h.app.page(), "today");
  h.win.location.hash = "#constructor";
  await h.win.emit("popstate");
  assert.equal(h.app.page(), "today", "an unknown address opens Today");
});

test("PAGES: a page that cannot load offers a retry, and the retry clears it", async () => {
  let broken = true;
  const h = harness(async () => broken ? response(500, { error: "internal" }) : response(200, today()));
  h.get("loadError").hidden = true;
  h.app.show("today");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.get("loadError").hidden, false);
  broken = false;
  await h.get("retryLoad").emit("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.get("loadError").hidden, true);
});

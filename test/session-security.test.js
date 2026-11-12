import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { handleApi } from "../src/worker.js";
import { makeSession, registerSession, readSession, setCookie } from "../src/session.js";

const phrase = "correct horse battery staple";
const env = (DB) => ({ DB, APP_PASSPHRASE: phrase });
const request = (path, method = "GET", body, cookie, csrf = true) => new Request("https://life.example" + path, {
  method,
  headers: {
    ...(method === "POST" && csrf ? { "x-requested-with": "plos" } : {}),
    ...(body ? { "content-type": "application/json" } : {}),
    ...(cookie ? { cookie } : {}),
  },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const call = (e, path, method = "GET", body, cookie, csrf = true) =>
  handleApi(request(path, method, body, cookie, csrf), e, new URL("https://life.example" + path));
async function login(e, deviceMode, ip = "11.11.11.11") {
  const response = await call(e,"/api/login","POST",{ passphrase: phrase, ...(deviceMode === undefined ? {} : { public_device: deviceMode }) });
  assert.equal(response.status,200);
  return { response, cookie: response.headers.get("set-cookie").split(";")[0] };
}

test("AUTH-01: default is a 2-hour public-computer browser session cookie without Max-Age",async()=>{
  const db=makeD1(),e=env(db);
  const {response,cookie}=await login(e);
  const header=response.headers.get("set-cookie");
  assert.match(header,/HttpOnly; Secure; SameSite=Strict/);
  assert.doesNotMatch(header,/Max-Age=|Expires=/i);
  assert.equal((await response.clone().json()).mode,"public");
  assert.equal((await call(e,"/api/today","GET",undefined,cookie)).status,200);
  const row=db.raw.prepare("SELECT mode,issued_at,expires_at,revoked_at FROM app_sessions").get();
  assert.equal(row.mode,"public");
  assert.equal(row.revoked_at,null);
  assert.equal((Date.parse(row.expires_at)-Date.parse(row.issued_at))/1000,7200);
});

test("AUTH-01: personal device is opt-in with a revocable persistent cookie",async()=>{
  const db=makeD1(),e=env(db);
  const {response,cookie}=await login(e,false);
  assert.match(response.headers.get("set-cookie"),/Max-Age=2592000/);
  assert.equal(db.raw.prepare("SELECT mode FROM app_sessions").get().mode,"personal");
  assert.equal((await call(e,"/api/today","GET",undefined,cookie)).status,200);
});

test("AUTH-01: logout immediately invalidates a copied cookie on server",async()=>{
  const db=makeD1(),e=env(db),{cookie}=await login(e);
  assert.equal((await call(e,"/api/today","GET",undefined,cookie)).status,200);
  const logout=await call(e,"/api/logout","POST",undefined,cookie);
  assert.equal(logout.status,200);
  assert.match(logout.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await call(e,"/api/today","GET",undefined,cookie)).status,401);
  assert.ok(db.raw.prepare("SELECT revoked_at FROM app_sessions").get().revoked_at);
});

test("AUTH-01: logout-all revokes every active passphrase session",async()=>{
  const db=makeD1(),e=env(db);
  const a=await login(e); const b=await login(e,false);const c=await login(e);
  assert.equal((await call(e,"/api/today","GET",undefined,b.cookie)).status,200);
  assert.equal((await call(e,"/api/logout-all","POST",undefined,a.cookie)).status,200);
  for(const token of [a.cookie,b.cookie,c.cookie])
    assert.equal((await call(e,"/api/today","GET",undefined,token)).status,401);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM app_sessions WHERE revoked_at IS NOT NULL").get().n,3);
});

test("AUTH-01: unsigned/missing/expired/unregistered sessions are rejected",async()=>{
  const db=makeD1(),e=env(db), {cookie}=await login(e);
  assert.equal((await call(e,"/api/today")).status,401);
  assert.equal((await call(e,"/api/today","GET",undefined,cookie.replace(/\.([A-Za-z0-9_-])/, (match, c) => "." + (c === "A" ? "B" : "A")))).status,401);
  const fresh=await makeSession(e);
  assert.equal((await call(e,"/api/today","GET",undefined,"plos_session="+fresh.value)).status,401,
    "a valid signed token absent from the server registry must not authenticate");
  const expired=await makeSession(e,Math.floor(Date.now()/1000)-86400,30,{publicDevice:true});
  await registerSession(db,expired);
  assert.equal((await call(e,"/api/today","GET",undefined,"plos_session="+expired.value)).status,401);
});

test("AUTH-01: logout and logout-all reject cross-site request without CSRF header",async()=>{
  const db=makeD1(),e=env(db),{cookie}=await login(e);
  assert.equal((await call(e,"/api/logout","POST",undefined,cookie,false)).status,403);
  assert.equal((await call(e,"/api/logout-all","POST",undefined,cookie,false)).status,403);
  assert.equal((await call(e,"/api/today","GET",undefined,cookie)).status,200);
});

test("AUTH-01: failed session registry check fails closed, never authenticates",async()=>{
  const db=makeD1(),{cookie}=await login(env(db));
  const broken={...db,prepare(sql){if(sql.includes("FROM app_sessions"))throw Error("simulated unavailable");return db.prepare(sql)}};
  assert.equal((await call(env(broken),"/api/today","GET",undefined,cookie)).status,503);
});

test("AUTH-01: failed server revocation must not claim successful logout",async()=>{
  const db=makeD1(),{cookie}=await login(env(db));
  const broken={...db,prepare(sql){if(sql.startsWith("UPDATE app_sessions"))throw Error("simulated unavailable");return db.prepare(sql)}};
  assert.equal((await call(env(broken),"/api/logout","POST",undefined,cookie)).status,503);
  assert.equal((await call(env(db),"/api/today","GET",undefined,cookie)).status,200);
});

test("AUTH-01: browser cookie options are deliberately different, without weakening HttpOnly/Secure",async()=>{
  const e={APP_PASSPHRASE:phrase};
  const publicToken=await makeSession(e,Math.floor(Date.now()/1000),30,{publicDevice:true});
  const personalToken=await makeSession(e);
  assert.equal(publicToken.maxAge,null);
  assert.match(setCookie(publicToken.value,publicToken.maxAge),/SameSite=Strict/);
  assert.doesNotMatch(setCookie(publicToken.value,publicToken.maxAge),/Max-Age=/);
  assert.match(setCookie(personalToken.value,personalToken.maxAge),/Max-Age=2592000/);
  assert.equal((await readSession(request("/api/today","GET",undefined,"plos_session="+publicToken.value),e)).mode,"public");
});

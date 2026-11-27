import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const ORIGIN = "https://personal-life-os-staging.test.workers.dev";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/balances.js", "/money.js", "/clips.js", "/life.js", "/summary.js", "/plan.js", "/coupons.js", "/opps.js", "/offline-queue.js", "/manifest.json", "/icon.svg"];

function mockResponse(status=200, headers={}) {
  const h=new Headers(headers);
  return { ok:status>=200&&status<300,status,type:"basic",headers:h,clone(){return mockResponse(status,headers);} };
}

function harness(fetcher=async()=>mockResponse()) {
  const handlers={}, stores=new Map(), writes=[], deletions=[];
  const cacheFor=name=>{
    if(!stores.has(name))stores.set(name,new Map());
    const storage=stores.get(name);
    return {
      addAll:async paths=>{for(const p of paths)storage.set(new URL(p,ORIGIN).href,mockResponse());},
      put:async(path,response)=>{const key=new URL(path,ORIGIN).href;storage.set(key,response);writes.push({name,key});},
      match:async path=>storage.get(new URL(path,ORIGIN).href)||undefined,
      keys:async()=>[...storage.keys()],
    };
  };
  const caches={
    open:async name=>cacheFor(name),
    keys:async()=>[...stores.keys()],
    delete:async name=>{deletions.push(name);return stores.delete(name)},
    match:async path=>{
      for(const [,items] of stores){const response=items.get(new URL(path,ORIGIN).href);if(response)return response;}
    },
  };
  const self={
    location:{origin:ORIGIN},
    clients:{claim:async()=>{}},
    skipWaiting:async()=>{},
    addEventListener:(name,fn)=>{handlers[name]=fn},
  };
  const code=readFileSync(new URL("../public/sw.js",import.meta.url),"utf8");
  runInNewContext(code,{self,caches,URL,Response,fetch:fetcher,console});
  async function fire(name) {
    let promise;
    handlers[name]({waitUntil(p){promise=p}});
    await promise;
  }
  async function request(path,{method="GET",headers={},origin=ORIGIN}={}) {
    let responsePromise;
    const req={url:new URL(path,origin).href,method,headers:new Headers(headers)};
    handlers.fetch({request:req,respondWith(p){responsePromise=p}});
    return {handled:responsePromise!==undefined,response:responsePromise?await responsePromise:undefined};
  }
  return {fire,request,writes,stores,deletions,caches,handlers};
}

test("PWA: precaches only eight static public assets",async()=>{
  const h=harness();
  await h.fire("install");
  assert.equal(h.stores.size,1);
  const paths=[...h.stores.values()][0].keys();
  assert.deepEqual([...paths].map(x=>new URL(x).pathname),SHELL);
});

test("PWA: API, arbitrary private pages, external origins and POST are never intercepted",async()=>{
  const h=harness();await h.fire("install");
  for(const path of ["/api/today","/api/export","/api/captures","/private", "/user?token=123", "/app.js?secret=123"]) {
    const x=await h.request(path);assert.equal(x.handled,false,path);
  }
  assert.equal((await h.request("/app.js",{method:"POST"})).handled,false);
  assert.equal((await h.request("/app.js",{headers:{authorization:"Bearer abc"}})).handled,false);
  assert.equal((await h.request("/app.js",{origin:"https://external.example"})).handled,false);
  assert.equal(h.writes.length,0);
});

test("PWA: private/no-store responses and errors are never cached",async()=>{
  for(const [status,headers] of [
    [200,{"cache-control":"private, max-age=3600"}],
    [200,{"cache-control":"public, no-store"}],
    [200,{"set-cookie":"session=secret"}],
    [401,{}],[404,{}],[500,{}],
  ]) {
    const h=harness(async()=>mockResponse(status,headers));await h.fire("install");
    const x=await h.request("/app.js");
    assert.equal(x.handled,true);
    assert.equal(x.response.status,status);
    assert.equal(h.writes.length,0,JSON.stringify({status,headers}));
  }
});

test("PWA: only valid same-origin shell responses are updated",async()=>{
  const h=harness(async()=>mockResponse(200,{"cache-control":"public, max-age=60"}));
  await h.fire("install");
  assert.equal((await h.request("/styles.css")).handled,true);
  assert.deepEqual(h.writes.map(x=>new URL(x.key).pathname),["/styles.css"]);
  // Tracking params are never retained in URLs or cache contents.
  assert.equal((await h.request("/?utm_source=chatgpt")).handled,true);
  assert.deepEqual(h.writes.map(x=>new URL(x.key).pathname),["/styles.css"]);
});

test("PWA: offline fallback serves only known shell assets, never private routes",async()=>{
  const h=harness(async()=>{throw Error("offline")});await h.fire("install");
  const a=await h.request("/app.js");
  assert.equal(a.handled,true);assert.equal(a.response.status,200);
  const b=await h.request("/?utm_source=chatgpt");
  assert.equal(b.handled,true);assert.equal(b.response.status,200);
  assert.equal((await h.request("/api/today")).handled,false);
  assert.equal((await h.request("/secret")).handled,false);
});

test("PWA: activation only removes old plos shell caches, not unrelated caches",async()=>{
  const h=harness();await h.fire("install");
  await h.caches.open("plos-shell-v6");
  await h.caches.open("other-app-private");
  await h.fire("activate");
  assert.deepEqual(h.deletions,["plos-shell-v6"]);
  assert.deepEqual(await h.caches.keys(),["plos-shell-v22","other-app-private"]);
});

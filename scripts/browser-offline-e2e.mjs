#!/usr/bin/env node
// Run real Chromium against Wrangler + ephemeral D1 on loopback ONLY.
// Browser runs with synthetic account and mock capture API; no real user data.
import { chromium } from "playwright";
import assert from "node:assert/strict";

const BASE="http://127.0.0.1:8788";
const SECRET="synthetic-browser-ci-passphrase-1234";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function signIn(page) {
  await page.goto(BASE,{waitUntil:"domcontentloaded"});
  await page.locator("#login").waitFor({state:"visible",timeout:20000});
  await page.locator("#publicDevice").check();
  await page.locator("#pass").fill(SECRET);
  await page.locator("#loginForm button[type=submit]").click();
  await page.locator("#login").waitFor({state:"hidden",timeout:15000});
  await page.locator("#view-today").waitFor({state:"visible",timeout:15000});
}

async function main() {
  const browser=await chromium.launch({headless:true});
  try {
    // Browser-mode login/logout is exercised against real local Worker/D1.
    {
      const context=await browser.newContext({serviceWorkers:"block"});
      try{
        const page=await context.newPage();
        await signIn(page);
        const cookies=await context.cookies(BASE);
        const session=cookies.find(x=>x.name==="plos_session");
        assert.ok(session,"Public-device login must set a session cookie");
        assert.equal(session.httpOnly,true);
        assert.equal(session.secure,true);
        assert.equal(session.expires,-1,"Public-device session must not persist across browser closure");
        await page.locator('button.nav-item[data-view="more"]').click();
        await page.locator("#logout").click();
        await page.locator("#login").waitFor({state:"visible",timeout:15000});
        // A reload is expected; all private UI should remain locked.
        assert.equal(await page.locator("#login").isVisible(),true);
        console.log("PASS [browser] public-device login and logout with revocable cookie");
      }finally{await context.close();}
    }

    // Actual browser offline events and fetch, with mock classification to
    // verify client queue logic deterministically and without a Workers AI bill.
    {
      const context=await browser.newContext({serviceWorkers:"block"});
      try{
        const page=await context.newPage();
        const sent=[];
        await page.route("**/api/captures",async route=>{
          sent.push(route.request().postDataJSON());
          await route.fulfill({status:200,contentType:"application/json",
            body:JSON.stringify({overall:"success",items:[]})});
        });
        await signIn(page);
        await context.setOffline(true);
        await page.waitForFunction(()=>navigator.onLine===false,null,{timeout:10000});
        await page.locator("#input").fill("SYNTHETIC OFFLINE TASK");
        await page.locator("#composer button[type=submit]").click();
        await page.waitForFunction(()=>!document.querySelector("#pendingCapture").hidden,null,{timeout:10000});
        assert.equal(sent.length,0,"Offline capture cannot send to server");
        assert.equal(await page.evaluate(()=>localStorage.getItem("plos-queue")),null,
          "Raw text must not persist to localStorage");
        await context.setOffline(false);
        await page.waitForFunction(()=>navigator.onLine===true,null,{timeout:10000});
        // Chromium's test-only network emulation does not guarantee a window
        // online event; dispatch the browser event explicitly after reconnect.
        await page.evaluate(()=>window.dispatchEvent(new Event("online")));
        await page.waitForFunction(()=>document.querySelector("#pendingCapture").hidden,null,{timeout:12000});
        assert.equal(sent.length,1,"Online reconnect sends exactly one request");
        const firstKey=sent[0].idempotency_key;
        assert.ok(firstKey && typeof firstKey==="string");
        await page.evaluate(()=>window.dispatchEvent(new Event("online")));
        await sleep(120);
        assert.equal(sent.length,1,"A repeated online event cannot duplicate a capture");
        assert.equal(await page.evaluate(()=>localStorage.getItem("plos-queue")),null);
        console.log("PASS [browser] offline capture, automatic reconnect, idempotent single send");
      }finally{await context.close();}
    }

    // An in-flight request must not restore old drafts on a public computer,
    // even if the server responds after a user explicitly clicks Logout.
    {
      const context=await browser.newContext({serviceWorkers:"block"});
      try{
        const page=await context.newPage();
        await signIn(page);
        let started;
        const requestStarted=new Promise(resolve=>{started=resolve;});
        let finish;
        const allowResponse=new Promise(resolve=>{finish=resolve;});
        await page.route("**/api/captures",async route=>{
          started();
          await allowResponse;
          try{
            await route.fulfill({status:503,contentType:"application/json",
              body:JSON.stringify({message:"Synthetic network failure"})});
          }catch(e){ /* Request may have been aborted by logout: safe. */ }
        });
        // Prevent browser reload so a late capture response is exercised.
        await page.route("**/api/logout",route=>route.fulfill({
          status:503,contentType:"application/json",
          body:JSON.stringify({message:"Synthetic offline logout"}),
        }));
        await page.locator("#input").fill("DO NOT RESURRECT PRIVATE DRAFT");
        await page.locator("#composer button[type=submit]").click();
        await requestStarted;
        await page.locator('button.nav-item[data-view="more"]').click();
        await page.locator("#logout").click();
        await page.locator("#login").waitFor({state:"visible",timeout:10000});
        finish();
        await sleep(350);
        assert.equal(await page.locator("#login").isVisible(),true);
        assert.equal(await page.locator("#pendingCapture").isVisible(),false);
        assert.equal((await page.locator("#feed").textContent() || "").includes("DO NOT RESURRECT"),false);
        assert.equal(await page.evaluate(()=>localStorage.getItem("plos-queue")),null);
        console.log("PASS [browser] delayed failed capture cannot resurrect drafts after Logout");
      }finally{await context.close();}
    }
  } finally { await browser.close(); }
}
main().catch(error=>{
  console.error("BROWSER E2E FAILED:",error?.stack||error);
  process.exitCode=1;
});

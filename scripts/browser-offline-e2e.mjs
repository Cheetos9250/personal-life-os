#!/usr/bin/env node
// Run Chromium and WebKit against Wrangler + ephemeral D1 on loopback ONLY.
// Browser runs with synthetic account and mock capture API; no real user data.
import { chromium, webkit } from "playwright";
import assert from "node:assert/strict";

// Chromium can register a local Service Worker over loopback HTTP; WebKit
// needs real HTTPS to accept the HttpOnly Secure session cookie.
const BASE=process.env.PLOS_BROWSER_ENGINE==="webkit"?"https://127.0.0.1:8788":"http://127.0.0.1:8788";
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
  const engine=process.env.PLOS_BROWSER_ENGINE || "chromium";
  if(!["chromium","webkit"].includes(engine))throw Error("Unrecognized browser engine");
  const launcher=engine==="webkit"?webkit:chromium;
  console.log("Browser E2E engine:",engine,"(WebKit is a proxy, not an iPad Safari test)");
  const browser=await launcher.launch({headless:true});
  try {
    // Browser-mode login/logout is exercised against real local Worker/D1.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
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
        const logoutResponse=page.waitForResponse(r=>r.url().endsWith("/api/logout")&&r.request().method()==="POST");
        // The app itself reloads after logout. Observe THAT navigation; a
        // separate page.goto() races with location.reload() and is aborted.
        const didReload=page.waitForEvent("framenavigated",{
          predicate:frame=>frame===page.mainFrame() && frame.url().startsWith(BASE),
          timeout:15000
        });
        await page.locator("#logout").click();
        assert.equal((await logoutResponse).status(),200,"Logout must revoke the server-side session");
        await didReload;
        await page.locator("#login").waitFor({state:"visible",timeout:15000});
        assert.equal((await page.request.get(BASE+"/api/today")).status(),401,
          "Revoked session cookie must not authorize Today data");
        console.log("PASS [browser] public-device login and logout with revocable cookie");
      }finally{await context.close();}
    }

    // Manual routines run against real local Worker/D1, never a model or Notion.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        await signIn(page);
        const navigate=async()=>{
          await page.locator(page.viewportSize().width<900?'button.tab[data-view="life"]':'button.nav-item[data-view="life"]').click();
          await page.locator("#view-life").waitFor({state:"visible"});
          await page.waitForFunction(()=>!document.querySelector("#routineRefresh").disabled);
        };
        await navigate();
        assert.equal(await page.locator("#routineStatus").inputValue(),"planned");
        assert.equal(await page.locator("#routineOccurrenceField").isVisible(),false);
        await page.locator("#routineActivity").fill("Synthetic routine <img src=x>");
        await page.locator("#routineCategory").selectOption("study");
        await page.locator("#routineNotes").fill("Synthetic private note");
        const saved=page.waitForResponse(r=>r.url().endsWith("/api/routines")&&r.request().method()==="POST");
        await page.locator("#routineSubmit").click();
        const response=await saved;assert.equal(response.status(),201);
        const original=response.request().postDataJSON();
        const record=(await response.json()).entry;
        const row=page.locator(`#routineList li[data-routine-id="${record.id}"]`);
        await row.waitFor({state:"visible"});
        assert.equal(await row.locator("img").count(),0);
        assert.match(await row.textContent(),/Synthetic routine <img src=x>/);
        assert.equal(record.status,"planned");assert.equal(record.occurred_at,null);
        const replay=await page.request.post(BASE+"/api/routines",{headers:{"x-requested-with":"plos"},data:original});
        assert.equal(replay.status(),200);assert.equal((await replay.json()).result,"already_recorded");
        assert.equal(await page.locator("#routineList li").count(),1);
        page.once("dialog",dialog=>dialog.dismiss());
        await row.locator('[data-routine-action="complete"]').click();
        assert.match(await row.textContent(),/วางแผน/);
        page.once("dialog",dialog=>dialog.accept());
        await row.locator('[data-routine-action="complete"]').click();
        await row.locator('[data-routine-action="reopen"]').waitFor({state:"visible"});
        await page.reload({waitUntil:"domcontentloaded"});
        await navigate();
        await row.locator('[data-routine-action="reopen"]').waitFor({state:"visible"});
        // A second device changes the version. Stale UI must show a conflict,
        // refresh, and never falsely report that its own mutation succeeded.
        const changed=await page.request.post(BASE+`/api/routines/${record.id}/reopen`,{headers:{"x-requested-with":"plos"},data:{confirm:true,expected_version:2}});
        assert.equal(changed.status(),200);
        page.once("dialog",dialog=>dialog.accept());
        await row.locator('[data-routine-action="reopen"]').click();
        await page.waitForFunction(()=>document.querySelector("#routineMessage")?.textContent?.includes("รายการเปลี่ยนจากอีกเครื่อง"));
        await row.locator('[data-routine-action="complete"]').waitFor({state:"visible"});
        page.once("dialog",dialog=>dialog.accept());
        await row.locator('[data-routine-action="complete"]').click();
        await row.locator('[data-routine-action="reopen"]').waitFor({state:"visible"});
        page.once("dialog",dialog=>dialog.dismiss());
        await row.locator('[data-routine-action="delete"]').click();
        assert.equal(await row.count(),1);
        page.once("dialog",dialog=>dialog.accept());
        await row.locator('[data-routine-action="delete"]').click();
        await row.waitFor({state:"detached"});
        const exported=await (await page.request.get(BASE+"/api/export")).json();
        const tombstone=exported.routine_entries.find(r=>r.id===record.id);
        assert.ok(tombstone.deleted_at,"Routine deletion must remain auditable in export");
        assert.ok(exported.activity_log.some(r=>r.entity_id===record.id&&r.action==="routine_delete"));
        for(const width of [390,820,1280]){
          await page.setViewportSize({width,height:900});await navigate();
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`Routine UI overflows at ${width}px`);
        }
        await page.locator("#routineActivity").fill("PRIVATE ROUTINE DRAFT");
        await page.locator("#routineNotes").fill("PRIVATE ROUTINE NOTE");
        await page.route("**/api/logout",route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({message:"synthetic logout unavailable"})}));
        await page.locator('button.nav-item[data-view="more"]').click();
        await page.locator("#logout").click();
        await page.locator("#login").waitFor({state:"visible"});
        assert.equal(await page.locator("#routineActivity").inputValue(),"");
        assert.equal(await page.locator("#routineNotes").inputValue(),"");
        assert.equal(await page.locator("#routineDate").inputValue(),"");
        assert.equal(await page.locator("#routineList").textContent(),"");
        assert.equal(await page.locator("#routineMessage").textContent(),"");
        console.log("PASS [browser] manual routines: plan, confirm, persist, conflict, reopen, soft delete, export and logout privacy");
      } finally { await context.close(); }
    }

    // Inbox task due correction must require an explicit no-deadline choice.
    // Keep API replies synthetic while exercising actual DOM controls in both engines.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        const submissions=[];
        await page.route("**/api/captures",route=>route.fulfill({
          status:200,contentType:"application/json",body:JSON.stringify({
            overall:"needs_action",items:[{type:"task",status:"needs_info",
              pending_id:"pend_synthetic_no_due",reasons:["missing_fields"],
              proposed:{title:"Synthetic deadline task"},missing_fields:["due"]}]
          })
        }));
        await page.route("**/api/inbox/pend_synthetic_no_due",route=>{
          const submitted=route.request().postDataJSON();
          submissions.push(submitted);
          const resolved=Object.prototype.hasOwnProperty.call(submitted.data||{},"due");
          return route.fulfill({status:resolved?200:422,contentType:"application/json",
            body:JSON.stringify(resolved?{id:"pend_synthetic_no_due",status:"confirmed",record_id:"tsk_synthetic"}:
              {error:"invalid_data",message:"ต้องระบุกำหนดส่งก่อนยืนยัน"})});
        });
        await signIn(page);
        await page.locator("#input").fill("SYNTHETIC INVALID DEADLINE TEXT");
        await page.locator("#composer button[type=submit]").click();
        const noDeadline=page.locator("#feed input[data-clear-due]");
        await noDeadline.waitFor({state:"visible"});
        assert.equal(await noDeadline.isChecked(),false);
        const datetime=page.locator('#feed input[data-f="due"]');
        const first=page.waitForResponse(r=>r.url().endsWith("/api/inbox/pend_synthetic_no_due"));
        await page.locator("#feed .acts button").first().click();
        assert.equal((await first).status(),422,"Unresolved blank deadline must not auto-confirm");
        assert.equal(Object.prototype.hasOwnProperty.call(submissions[0].data,"due"),false);
        assert.equal(await noDeadline.isVisible(),true,"Error must preserve user correction controls");
        await noDeadline.check();
        assert.equal(await datetime.isDisabled(),true);
        const second=page.waitForResponse(r=>r.url().endsWith("/api/inbox/pend_synthetic_no_due"));
        await page.locator("#feed .acts button").first().click();
        assert.equal((await second).status(),200);
        assert.equal(submissions[1].data.due,null,"Only an explicit no-deadline choice may clear due");
        assert.equal(submissions[1].data.title,"Synthetic deadline task");
        console.log("PASS [browser] Inbox deadline correction requires explicit no-due choice");
      }finally{await context.close();}
    }

    // Actual browser offline events and fetch, with mock classification to
    // verify client queue logic deterministically and without a Workers AI bill.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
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
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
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

    // Run the REAL installed Service Worker (not mocked) against loopback Wrangler.
    // Private API results must never enter CacheStorage, even when an authorized
    // session has fetched Today data. The app shell must still open offline.
    {
      const context=await browser.newContext({serviceWorkers:"allow",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        await signIn(page);
        await page.waitForFunction(()=>Boolean(navigator.serviceWorker?.controller),null,{timeout:20000});
        await page.evaluate(()=>fetch("/api/today").then(r=>r.json()));

        const paths=await page.evaluate(async()=>{
          const out=[];
          for(const name of await caches.keys()){
            const cache=await caches.open(name);
            for(const request of await cache.keys())out.push({name,url:request.url});
          }
          return out;
        });
        const approved=new Set(["/","/index.html","/styles.css","/app.js",
          "/balances.js","/routines.js","/offline-queue.js","/manifest.json","/icon.svg"]);
        assert.ok(paths.length>=9,"The public application shell should be cached");
        assert.ok(paths.every(x=>approved.has(new URL(x.url).pathname)),
          "The Service Worker must only cache approved public shell assets");
        assert.ok(paths.every(x=>!new URL(x.url).search),
          "No private query parameters may be present in CacheStorage");

        // An unknown same-origin route may return SPA HTML from Cloudflare,
        // but must never be retained by the Service Worker.
        await page.evaluate(()=>fetch("/hypothetical-private-page").then(r=>r.text()));
        const after=await page.evaluate(async()=>{
          const out=[];
          for(const name of await caches.keys())for(const req of await (await caches.open(name)).keys())out.push(req.url);
          return out;
        });
        assert.ok(after.every(x=>approved.has(new URL(x).pathname)));
        await context.setOffline(true);
        await page.reload({waitUntil:"domcontentloaded",timeout:20000});
        assert.equal(await page.locator("#view-today").isVisible(),true,
          "Offline PWA shell must load without accessing Cloudflare");
        const apiResult=await page.evaluate(async()=>{
          try {const r=await fetch("/api/today");return "HTTP "+r.status;}
          catch {return "network error";}
        });
        assert.equal(apiResult,"network error","Authenticated API data must not be available offline from cache");
        console.log("PASS [browser] installed Service Worker caches public shell only, loads offline, never caches Today API");
      } finally { await context.close(); }
    }

    // Finance correction: only an explicit confirm dialog may soft-delete a
    // mistakenly classified transaction; totals and audit backend then update.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        let deleted=0, gotConfirm=false;
        await page.route("**/api/transactions",async route=>{
          await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
            month:"2026-11",expense_thb:0,income_thb:deleted?0:399,
            by_category_thb:{},
            transactions:deleted?[]:[{id:"txn_synthetic",direction:"income",amount_thb:399,
              category:"Other",description:"mistaken balance",occurred_at:"2026-11-12"}],
          })});
        });
        await page.route("**/api/records/txn_synthetic",async route=>{
          assert.equal(route.request().method(),"DELETE");
          const body=route.request().postDataJSON();
          assert.equal(body.confirm,true);
          deleted++;
          await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
            record_id:"txn_synthetic",status:"deleted",
          })});
        });
        await signIn(page);
        await page.locator('button.nav-item[data-view="finance"]').click();
        await page.locator("#finList [data-delete-txn=txn_synthetic]").waitFor({state:"visible"});
        page.once("dialog",async dialog=>{gotConfirm=true;await dialog.dismiss();});
        await page.locator("#finList [data-delete-txn=txn_synthetic]").click();
        assert.equal(deleted,0,"Cancel must never delete");
        page.once("dialog",async dialog=>{gotConfirm=true;await dialog.accept();});
        await page.locator("#finList [data-delete-txn=txn_synthetic]").click();
        await page.waitForFunction(()=>document.querySelector("#finIncome")?.textContent==="฿0");
        assert.equal(gotConfirm,true,"Browser must ask the owner to confirm");
        assert.equal(deleted,1,"Exactly one delete");
        assert.equal(await page.locator("#finList [data-delete-txn]").count(),0);
        console.log("PASS [browser] incorrect income can be deleted only after owner confirmation");
      } finally { await context.close(); }
    }

    // Study Hub uses real local authentication and read-only cached API data;
    // synthetic responses exercise freshness/error states and responsive UI.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        await signIn(page);
        const navigate=async()=>{
          const width=page.viewportSize().width;
          await page.locator(width<900?'button.tab[data-view="study"]':'button.nav-item[data-view="study"]').click();
          await page.locator("#view-study").waitFor({state:"visible"});
        };
        await navigate();
        await page.waitForFunction(()=>document.querySelector("#studyStatus")?.textContent?.includes("ยังไม่ได้เชื่อมต่อ Notion"));
        assert.equal(await page.locator("#studyTasks li").count(),0);
        for(const [label,url] of [
          ["Study OS","https://cheetos9250.github.io/study-os/"],
          ["VocaBloom","https://cheetos9250.github.io/study-os/vocabloom/"],
        ]) {
          const link=page.locator("#view-study a").filter({hasText:label});
          assert.equal(await link.getAttribute("href"),url);
          assert.equal(await link.getAttribute("rel"),"noopener noreferrer");
          assert.equal(await link.getAttribute("referrerpolicy"),"no-referrer");
        }
        let mode="tasks";
        const task={id:"ext_synthetic_study",title:'Private synthetic lesson <img src=x onerror=alert(1)>',reason:"ครบกำหนดวันนี้",study_type:"Reading",source:"notion",read_only:true,url:"https://www.notion.so/0123456789abcdef0123456789abcdef"};
        await page.route("**/api/study",async route=>{
          assert.equal(route.request().method(),"GET","Study must never mutate its source");
          if(mode==="error")return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({message:"synthetic failure"})});
          return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
            tasks:mode==="empty"?[]:[task],has_more:mode==="tasks",limit:100,
            notion_sync:{configured:true,stale:mode==="stale",last_error:null,last_import_at:"2026-11-13T02:00:00Z"}
          })});
        });
        await page.locator("#studyRefresh").click();
        await page.locator("#studyTasks li").waitFor({state:"visible"});
        assert.match(await page.locator("#studyTasks").textContent(),/Private synthetic lesson <img/);
        assert.equal(await page.locator("#studyTasks img").count(),0,"Task title must remain escaped text");
        assert.equal(await page.locator("#studyTasks [data-act], #studyTasks input[type=checkbox]").count(),0);
        assert.equal(await page.locator("#studyLimit").isVisible(),true);
        for(const width of [390,820,1280]) {
          await page.setViewportSize({width,height:900});
          await navigate();
          await page.locator("#studyTasks li").waitFor({state:"visible"});
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`Study overflows viewport at ${width}px`);
        }
        mode="stale";
        await page.locator("#studyRefresh").click();
        await page.locator("#studyWarning").waitFor({state:"visible"});
        assert.equal(await page.locator("#studyTasks li").count(),1,"Stale cached tasks remain explicitly labelled");
        mode="error";
        await page.locator("#studyRefresh").click();
        await page.waitForFunction(()=>document.querySelector("#studyStatus")?.textContent?.includes("โหลดงานเรียนไม่สำเร็จ"));
        assert.equal(await page.locator("#studyTasks li").count(),0,"Failed refresh must clear prior task data");
        mode="empty";
        await page.locator("#studyRefresh").click();
        await page.locator("#studyEmpty").waitFor({state:"visible"});
        assert.equal(await page.locator("#studyWarning").isVisible(),false);
        assert.match(await page.locator("#studyEmpty").textContent(),/ไม่พบงานเรียน/);
        mode="tasks";
        await page.locator("#studyRefresh").click();
        await page.locator("#studyTasks li").waitFor({state:"visible"});
        // Prevent the normal reload so the test can inspect cleared DOM after
        // a failed server logout (the public-device UI must still lock at once).
        await page.route("**/api/logout",route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({message:"synthetic logout unavailable"})}));
        await page.locator('button.nav-item[data-view="more"]').click();
        await page.locator("#logout").click();
        await page.locator("#login").waitFor({state:"visible"});
        assert.equal(await page.locator("#studyTasks").textContent(),"");
        assert.equal(await page.locator("#studyStatus").textContent(),"");
        console.log("PASS [browser] Study Hub read-only links, responsive tasks, stale/error states and logout privacy");
      } finally { await context.close(); }
    }

    // Account balances: real local Wrangler + D1, without bank integrations or
    // real financial information. Only explicit user confirmation writes snapshots.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try{
        const page=await context.newPage();
        await signIn(page);
        await page.locator('button.nav-item[data-view="finance"]').click();
        await page.locator("#balanceKnownCount").waitFor({state:"visible"});
        await page.locator("#balanceAccountName").fill("Synthetic cash wallet");
        await page.locator("#balanceAccountKind").selectOption("cash");
        await page.locator('#balanceAccountForm button[type="submit"]').click();
        await page.waitForFunction(()=>document.querySelector("#balanceAccount").options.length===2);
        const account=await page.locator("#balanceAccount").inputValue();
        assert.match(account,/^acc_/);
        // Account creation populates the selector before the async history
        // request finishes. Wait for its empty-state row before asserting
        // that dismissing confirmation leaves the history unchanged.
        await page.waitForFunction(() =>
          document.querySelector("#balanceHistory li")?.textContent?.includes("ยังไม่มีประวัติ"));
        await page.locator("#balanceAmount").fill("749.11");
        const recordButton=page.locator('#balanceSnapshotForm button[type="submit"]');
        page.once("dialog",dialog=>dialog.dismiss());
        await recordButton.click();
        assert.equal(await page.locator("#balanceHistory li").count(),1,"Cancel must not write a snapshot");
        assert.match(await page.locator("#balanceHistory").textContent(),/ยังไม่มีประวัติ/);
        page.once("dialog",dialog=>dialog.accept());
        await recordButton.click();
        await page.waitForFunction(()=>document.querySelector("#balanceKnownTotal")?.textContent?.includes("749.11"));
        await page.waitForFunction(()=>document.querySelector("#balanceHistory")?.textContent?.includes("749.11"));
        assert.match(await page.locator("#balanceHistory").textContent(),/749.11/);
        assert.equal(await page.locator("#finIncome").textContent(),"฿0",
          "A cash balance must never become income");
        assert.equal(await page.locator("#finExpense").textContent(),"฿0",
          "A cash balance must never become an expense");
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator('button.nav-item[data-view="finance"]').click();
        await page.waitForFunction(()=>document.querySelector("#balanceKnownTotal")?.textContent?.includes("749.11"));
        assert.equal(await page.locator("#balanceKnownCount").textContent(),"1/1");
        await page.locator("#balanceAccount").selectOption(account);
        await page.locator("#balanceHistory [data-balance-delete]").waitFor({state:"visible"});
        page.once("dialog",dialog=>dialog.accept());
        await page.locator("#balanceHistory [data-balance-delete]").click();
        await page.waitForFunction(()=>document.querySelector("#balanceKnownTotal")?.textContent==="ยังไม่มีข้อมูล");
        assert.equal(await page.locator("#finIncome").textContent(),"฿0");

        // A second account with the same name is rejected. The UI must show a
        // server-side 409 as an error and must not claim that an account exists.
        await page.locator("#balanceAccountName").fill("Synthetic cash wallet");
        await page.locator('#balanceAccountForm button[type="submit"]').click();
        await page.waitForFunction(()=>document.querySelector("#balanceMessage")?.textContent?.includes("มีบัญชีชื่อนี้อยู่แล้ว"));
        assert.equal(await page.locator("#balanceAccount option").count(),2);

        // Quick Capture provides a pre-filled shortcut, NEVER an automatic balance write.
        await page.route("**/api/captures",route=>route.fulfill({
          status:200,contentType:"application/json",body:JSON.stringify({
            capture_id:"synthetic-capture",overall:"success",
            items:[{type:"balance_snapshot",item_index:0,status:"not_recorded",data:{amount:123.45}}],
          })
        }));
        await page.locator("#input").fill("เงินคงเหลือ 123.45 บาท");
        await page.locator('#composer button[type="submit"]').click();
        await page.getByRole("button",{name:"เลือกบัญชีแล้วบันทึกยอดนี้"}).waitFor({state:"visible"});
        await page.getByRole("button",{name:"เลือกบัญชีแล้วบันทึกยอดนี้"}).click();
        assert.equal(await page.locator("#balanceAmount").inputValue(),"123.45");
        assert.equal(await page.locator("#balanceKnownTotal").textContent(),"ยังไม่มีข้อมูล",
          "Prefill is not an account balance write");
        assert.equal(await page.locator("#finIncome").textContent(),"฿0");
        console.log("PASS [browser] duplicate account errors and capture balance shortcut require explicit account selection");

        console.log("PASS [browser] real balance wallet lifecycle: create, confirm, persist, delete, no cash-flow pollution");
      }finally{await context.close();}
    }
    // Deterministic malformed proposals verify the actual correction controls and
    // submitted date formats. Server-side revalidation is covered with SQLite.
    {
      const context=await browser.newContext({serviceWorkers:"block",ignoreHTTPSErrors:true});
      try {
        const page=await context.newPage();
        await signIn(page);
        const submitted=[];
        await page.route("**/api/inbox/synthetic-integrity-*",async route=>{
          submitted.push(route.request().postDataJSON());
          await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({status:"confirmed"})});
        });
        for (const proposal of [
          {type:"transaction",pending_id:"synthetic-integrity-date",proposed:{amount:10.12,direction:"expense",occurred_at:"2026-02-31"},missing_fields:["occurred_at"]},
          {type:"event",pending_id:"synthetic-integrity-event",proposed:{title:"Synthetic lesson",start:"2026-13-31T25:00:00+07:00"},missing_fields:["start","end"]},
        ]) {
          await page.route("**/api/captures",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({
            overall:"needs_action",items:[{...proposal,item_index:0,status:"needs_confirmation"}]
          })}));
          await page.locator("#input").fill("Synthetic calendar correction");
          await page.locator('#composer button[type="submit"]').click();
          const card=page.locator("#feed [data-item]").last();
          if(proposal.type==="transaction") {
            const date=card.locator('input[data-f="occurred_at"]');
            await date.waitFor({state:"visible"});
            assert.equal(await date.getAttribute("type"),"date");
            await date.fill("2026-11-30");
          } else {
            await card.locator('input[data-f="start"]').fill("2026-11-30T10:00");
            await card.locator('input[data-f="end"]').fill("2026-11-30T11:00");
          }
          const confirmed=page.waitForResponse(r=>r.url().endsWith("/api/inbox/"+proposal.pending_id));
          await card.getByRole("button",{name:"ยืนยัน",exact:true}).click();
          await confirmed;
          await card.locator(".s-saved").waitFor({state:"visible"});
        }
        assert.equal(submitted.length,2);
        assert.equal(submitted[0].data.occurred_at,"2026-11-30","Transaction correction must stay date-only");
        assert.equal(submitted[1].data.start,"2026-11-30T10:00:00+07:00");
        assert.equal(submitted[1].data.end,"2026-11-30T11:00:00+07:00");
        console.log("PASS [browser] invalid transaction date and event timestamps can be corrected explicitly");
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
}
main().catch(error=>{
  console.error("BROWSER E2E FAILED:",error?.stack||error);
  process.exitCode=1;
});


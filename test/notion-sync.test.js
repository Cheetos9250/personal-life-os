import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1shim.js";
import { syncNotionTasks } from "../src/notion.js";
const ME = "me@example.com";
const env = (DB) => ({ DB, NOTION_READ_TOKEN: "fixture", NOTION_TASK_DATA_SOURCE: "fixture" });
const page = (id) => ({ id, properties: { Name: { type: "title", title: [{ plain_text: id }] } } });
const reply = (items, has_more = false, next_cursor = null) => ({ results: items, has_more, next_cursor });
const fake = (data) => async (_url, opts) => {
  const cursor = JSON.parse(opts.body).start_cursor || "first";
  const r = data[cursor];
  if (r instanceof Error) throw r;
  if (r.status) return new Response("error", { status: r.status });
  return Response.json(r);
};
const rows = (DB) => DB.raw.prepare("SELECT source_id,status FROM external_tasks ORDER BY source_id").all();
async function seed(DB) { assert.equal((await syncNotionTasks(env(DB), ME, fake({ first: reply([page("old")]) }))).ok, true); }

test("complete multi-page snapshot is reconciled", async () => {
  const DB = makeD1(); await seed(DB);
  const r = await syncNotionTasks(env(DB), ME, fake({ first: reply([page("a")],true,"next"), next: reply([page("b")]) }));
  assert.equal(r.ok,true); assert.equal(r.open,2); assert.equal(r.missing,1);
  assert.equal(r.closed,0);
  assert.deepEqual(rows(DB).map(x=>[x.source_id,x.status]), [["a","open"],["b","open"],["old","open"]]);
});

test("10 pages with has_more true cannot close existing rows", async () => {
  const DB = makeD1(); await seed(DB); const api = {};
  for(let i=0;i<10;i++) api[i ? "c" + i : "first"] = reply(Array.from({length:100},(_,j)=>page("p"+i+"-"+j)),true,"c"+(i+1));
  const r = await syncNotionTasks(env(DB), ME, fake(api));
  assert.equal(r.error,"notion_incomplete_page_limit");
  assert.deepEqual(rows(DB).map(x=>x.source_id),["old"]);
});

test("Notion 429 on later page cannot commit partial snapshot", async () => {
  const DB = makeD1(); await seed(DB);
  const r=await syncNotionTasks(env(DB),ME,fake({first:reply([page("a")],true,"c2"),c2:{status:429}}));
  assert.equal(r.error,"notion_http_429"); assert.deepEqual(rows(DB).map(x=>x.source_id),["old"]);
});

test("malformed success response fails closed", async () => {
  const DB=makeD1(); await seed(DB);
  assert.equal((await syncNotionTasks(env(DB),ME,fake({first:{results:[]}}))).error,"notion_invalid_response");
  assert.deepEqual(rows(DB).map(x=>x.source_id),["old"]);
});

test("missing/repeated cursors fail closed", async () => {
  const DB=makeD1(); await seed(DB);
  const a=await syncNotionTasks(env(DB),ME,fake({first:reply([page("a")],true)}));
  const b=await syncNotionTasks(env(DB),ME,fake({first:reply([page("a")],true,"c"),c:reply([page("b")],true,"c")}));
  assert.equal(a.error,"notion_invalid_cursor"); assert.equal(b.error,"notion_invalid_cursor");
  assert.deepEqual(rows(DB).map(x=>x.source_id),["old"]);
});

test("duplicate source IDs fail closed",async()=>{
  const DB=makeD1(); await seed(DB);
  const r=await syncNotionTasks(env(DB),ME,fake({first:reply([page("x")],true,"c"),c:reply([page("x")])}));
  assert.equal(r.error,"notion_duplicate_page"); assert.deepEqual(rows(DB).map(x=>x.source_id),["old"]);
});

test("empty FULL snapshot closes previous open tasks",async()=>{
  const DB=makeD1(); await seed(DB);
  const first=await syncNotionTasks(env(DB),ME,fake({first:reply([])}));
  assert.equal(first.ok,true); assert.equal(rows(DB)[0].status,"open");
  const second=await syncNotionTasks(env(DB),ME,fake({first:reply([])}));
  assert.equal(second.ok,true); assert.equal(rows(DB)[0].status,"closed");
});

test("failed final batch preserves existing open tasks",async()=>{
  const DB=makeD1(); await seed(DB);
  const guarded={prepare:DB.prepare,batch:async(statements)=>{
    if(statements.length===2)throw new Error("simulated final failure");
    return DB.batch(statements);
  }};
  const r=await syncNotionTasks(env(guarded),ME,fake({first:reply([page("new")])}));
  assert.equal(r.ok,false);
  assert.equal(DB.raw.prepare("SELECT status FROM external_tasks WHERE source_id='old'").get().status,"open");
});

test("older in-flight sync cannot overwrite a newer snapshot",async()=>{
  const DB=makeD1(); await seed(DB); let markStarted,release;
  const started=new Promise(r=>{markStarted=r});const blocked=new Promise(r=>{release=r});
  const slow=syncNotionTasks(env(DB),ME,async()=>{markStarted();await blocked;return Response.json(reply([page("stale")]))});
  await started;
  assert.equal((await syncNotionTasks(env(DB),ME,fake({first:reply([page("fresh")])}))).error,"notion_in_progress");
  release();const old=await slow;
  assert.equal(old.ok,true);
  assert.deepEqual(rows(DB).filter(x=>x.status==="open").map(x=>x.source_id),["old","stale"]);
});

test("exactly 1000 open tasks across 10 complete pages succeeds",async()=>{
  const DB=makeD1(); const api={};
  for(let i=0;i<10;i++) api[i ? "c"+i : "first"] = reply(Array.from({length:100},(_,j)=>page("p"+i+"-"+j)),i<9,i<9?"c"+(i+1):null);
  const r=await syncNotionTasks(env(DB),ME,fake(api));
  assert.equal(r.ok,true);assert.equal(r.open,1000);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM external_tasks WHERE status='open'").get().n,1000);
});

const at = minutes => ({ now: () => new Date(Date.UTC(2026,10,12,0,minutes)) });
const syncAt = (DB, ids, minutes) => syncNotionTasks(env(DB),ME,fake({first:reply(ids.map(page))}),at(minutes));

test("R1: drop 6→2 imports NEW immediately, closes old rows after three snapshots spanning 30 minutes",async()=>{
  const DB=makeD1();await syncAt(DB,[..."abcdef"],0);
  for(const [i,m] of [15,30,45].entries()){
    const r=await syncAt(DB,["a","NEW"],m);
    assert.equal(r.ok,true);
    assert.equal(rows(DB).find(x=>x.source_id==="NEW").status,"open");
    if(i<2){assert.equal(r.warning,"notion_suspicious_drop");assert.equal(r.closed,0);
      assert.equal(rows(DB).filter(x=>x.status==="open").length,7);}
    else{assert.equal(r.closed,5);assert.equal(r.warning,undefined);
      assert.deepEqual(rows(DB).filter(x=>x.status==="open").map(x=>x.source_id),["NEW","a"]);}
  }
});
test("R1: changing snapshot every round cannot keep old tasks open indefinitely",async()=>{
  const DB=makeD1();await syncAt(DB,Array.from({length:10},(_,i)=>"p"+i),0);
  for(let i=0;i<12;i++){
    const r=await syncAt(DB,["p0","new"+i],15*(i+1));
    assert.equal(r.ok,true);
    assert.equal(rows(DB).find(x=>x.source_id==="new"+i).status,"open");
  }
  for(let i=1;i<10;i++)assert.equal(rows(DB).find(x=>x.source_id==="p"+i).status,"closed");
  assert.ok(rows(DB).filter(x=>x.status==="open").length<=5,"open list must be bounded");
});
test("R2: three rapid manual syncs cannot bypass 30-minute confirmation",async()=>{
  const DB=makeD1();await syncAt(DB,[..."abcdef"],0);
  for(const sec of [1,2,3]){
    const r=await syncNotionTasks(env(DB),ME,fake({first:reply([page("a")])}),
      {now:()=>new Date(Date.UTC(2026,10,12,0,15,sec))});
    assert.equal(r.closed,0);
  }
  const done=await syncAt(DB,["a"],46);
  assert.equal(done.closed,5);
});
test("R1: reappearance resets per-row counter; an observation gap also resets it",async()=>{
  const DB=makeD1();await syncAt(DB,[..."abcdef"],0);
  await syncAt(DB,["a"],15);await syncAt(DB,["a","b"],30);
  assert.equal(DB.raw.prepare("SELECT missing_runs FROM external_tasks WHERE source_id='b'").get().missing_runs,0);
  await syncAt(DB,["a"],45);
  assert.equal(DB.raw.prepare("SELECT missing_runs FROM external_tasks WHERE source_id='b'").get().missing_runs,1);
  await syncAt(DB,["a"],100);
  assert.equal(DB.raw.prepare("SELECT missing_runs FROM external_tasks WHERE source_id='b'").get().missing_runs,1);
});
test("R3: persistent suspicious empty source logs how many tasks were hidden",async()=>{
  const DB=makeD1();await syncAt(DB,[..."abcdef"],0);
  for(const m of [15,30]) assert.equal((await syncAt(DB,[],m)).closed,0);
  const result=await syncAt(DB,[],45);
  assert.equal(result.closed,6);
  const audit=DB.raw.prepare("SELECT detail_json FROM activity_log WHERE action='notion_tasks_hidden'").get();
  assert.ok(audit);const detail=JSON.parse(audit.detail_json);
  assert.equal(detail.count,6);assert.equal(detail.titles.length,6);
  assert.equal(detail.suspicious,true);
});
test("R5: last import advances while large-drop reconciliation awaits confirmation",async()=>{
  const DB=makeD1();await syncAt(DB,[..."abcdef"],0);
  const r=await syncAt(DB,["a","NEW"],15);
  assert.equal(r.warning,"notion_suspicious_drop");
  const state=DB.raw.prepare("SELECT last_import_at,last_ok_at,last_error FROM sync_state").get();
  assert.match(state.last_import_at,/T00:15:00/);
  assert.match(state.last_ok_at,/T00:00:00/);
});

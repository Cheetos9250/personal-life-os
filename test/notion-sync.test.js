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
  assert.equal(r.ok,true); assert.equal(r.open,2); assert.equal(r.missing_or_closed,1);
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

test("N1: legitimate drop 6→2 does not stall; new tasks appear immediately and missing tasks close after three matches",async()=>{
  const DB=makeD1(), e=env(DB);
  const initial=Array.from("abcdef").map(page);
  assert.equal((await syncNotionTasks(e,ME,fake({first:reply(initial)}))).ok,true);
  for(let round=1;round<=3;round++){
    const r=await syncNotionTasks(e,ME,fake({first:reply([page("a"),page("NEW")])}));
    assert.equal(r.ok,true);
    assert.equal(r.open,2);
    assert.equal(r.updated,round===1 ? 1 : 0);
    assert.equal(rows(DB).find(t=>t.source_id==="NEW")?.status,"open");
    if(round<3) {
      assert.equal(r.warning,"notion_suspicious_drop");
      assert.equal(rows(DB).filter(t=>t.status==="open").length,7);
      const s=DB.raw.prepare("SELECT suspicious_runs,last_error,open_count FROM sync_state WHERE user_email=?").get(ME);
      assert.equal(s.suspicious_runs,round);
      assert.equal(s.open_count,6);
    } else {
      assert.equal(r.warning,undefined);
      assert.deepEqual(rows(DB).filter(t=>t.status==="open").map(t=>t.source_id),["NEW","a"]);
      const s=DB.raw.prepare("SELECT suspicious_runs,last_error,open_count FROM sync_state WHERE user_email=?").get(ME);
      assert.equal(s.suspicious_runs,0);
      assert.equal(s.last_error,null);
      assert.equal(s.open_count,2);
    }
  }
});
test("N1: changing suspicious snapshot resets the three-match safety counter",async()=>{
  const DB=makeD1(),e=env(DB);
  await syncNotionTasks(e,ME,fake({first:reply(Array.from("abcdef").map(page))}));
  const s1=await syncNotionTasks(e,ME,fake({first:reply([page("a"),page("new1")])}));
  const s2=await syncNotionTasks(e,ME,fake({first:reply([page("a"),page("new2")])}));
  assert.equal(s1.suspicious_runs,1);
  assert.equal(s2.suspicious_runs,1);
  assert.equal(rows(DB).filter(t=>t.status==="closed").length,0);
  assert.equal(rows(DB).find(t=>t.source_id==="new2")?.status,"open");
});
test("N1: sudden empty snapshot cannot close everything on first or second attempt",async()=>{
  const DB=makeD1(),e=env(DB);
  await syncNotionTasks(e,ME,fake({first:reply(Array.from("abcdef").map(page))}));
  for(let attempt=0;attempt<2;attempt++){
    const r=await syncNotionTasks(e,ME,fake({first:reply([])}));
    assert.equal(r.ok,true);
    assert.equal(r.warning,"notion_suspicious_drop");
    assert.equal(rows(DB).filter(t=>t.status==="open").length,6);
  }
  assert.equal((await syncNotionTasks(e,ME,fake({first:reply([])}))).ok,true);
  assert.equal(rows(DB).filter(t=>t.status==="open").length,0);
});

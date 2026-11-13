import {test} from "node:test";
import assert from "node:assert/strict";
import {mapPage} from "../src/notion.js";
import {syntheticTask,syntheticSnapshot,percentile,profileSynthetic} from "../scripts/notion-cpu-profile.mjs";

test("PROFILE: synthetic page has expected Notion property types and maps correctly",()=>{
  const p=syntheticTask(2);
  const m=mapPage(p);
  assert.equal(p.properties.Done.checkbox,false);
  assert.equal(m.priority,"low");
  assert.match(m.title,/Synthetic study task 2/);
  assert.equal(m.study_type,"Accounting");
  assert.equal(m.task_source,"Synthetic");
  assert.match(m.due,/2026-11-15T23:59:00\+07:00/);
});

test("PROFILE: generates exactly 150 or 1000 unique synthetic rows",()=>{
  for(const n of [150,1000]){
    const obj=JSON.parse(syntheticSnapshot(n));
    assert.equal(obj.results.length,n);
    assert.equal(new Set(obj.results.map(x=>x.id)).size,n);
    assert.ok(obj.results.every(x=>x.properties.Done.checkbox===false));
  }
  assert.throws(()=>syntheticSnapshot(1001),/1..1000/);
});

test("PROFILE: percentile is numeric and deterministic",()=>{
  assert.equal(percentile([5,1,4,2,3],50),3);
  assert.equal(percentile([5,1,4,2,3],95),5);
  assert.throws(()=>percentile([] ,95),/Invalid/);
});

test("PROFILE: CPU baseline produces bounded numeric results without a fragile time threshold",()=>{
  const a=profileSynthetic(150,{samples:3});
  assert.equal(a.rows,150);
  assert.equal(a.samples,3);
  assert.ok(a.bytes>150);
  assert.ok(Number.isFinite(a.cpuP50Ms)&&a.cpuP50Ms>=0);
  assert.ok(Number.isFinite(a.cpuP95Ms)&&a.cpuP95Ms>=0);
});

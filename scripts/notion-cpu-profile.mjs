#!/usr/bin/env node
// Purely synthetic Notion JSON decode + task mapping CPU profile.
// Node.js CPU timings are NOT Cloudflare Workers CPU timings.
import { performance } from "node:perf_hooks";
import { mapPage } from "../src/notion.js";

const formatDate=(n)=>"2026-11-"+String(13+n%16).padStart(2,"0");
export function syntheticTask(i){
  const id="00000000-0000-4000-8000-"+String(i).padStart(12,"0");
  const text=(key,value)=>({type:key,[key]:[{plain_text:value}]});
  const select=(value)=>({type:"select",select:{name:value}});
  return {
    id,object:"page",url:"https://www.notion.so/"+id.replace(/-/g,""),
    archived:false,in_trash:false,last_edited_time:"2026-11-12T12:00:00.000Z",
    properties:{
      Name:text("title","Synthetic study task "+i+" - one long notebook reminder for a university student"),
      Date:{type:"date",date:{start:formatDate(i)}},
      Done:{type:"checkbox",checkbox:false},
      Priority:select(["High","Medium","Low"][i%3]),
      "Study Type":select("Accounting"),
      "Life Area":select("Study & Learning"),
      "Task Source":select("Synthetic"),
      "Description":text("rich_text","This is completely fake task data used for CPU regression measurement."),
    }
  };
}
export function syntheticSnapshot(size) {
  if(!Number.isInteger(size)||size<1||size>1000)throw Error("Synthetic task count must be 1..1000");
  return JSON.stringify({results:Array.from({length:size},(_,i)=>syntheticTask(i))});
}
export function percentile(values,p) {
  if(!values.length || !values.every(x=>Number.isFinite(x)&&x>=0))throw Error("Invalid profile samples");
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil(p/100*sorted.length)-1))];
}
export function profileSynthetic(size,{samples=25}={}) {
  if(!Number.isInteger(samples)||samples<3||samples>200)throw Error("Profile sample count must be 3..200");
  const payload=syntheticSnapshot(size);
  const run=()=>{
    const parsed=JSON.parse(payload);
    const mapped=parsed.results.map(mapPage);
    if(mapped.length!==size||mapped.some(x=>!x.source_id||!x.title))throw Error("Synthetic mapping incomplete");
    return mapped.length;
  };
  run();run(); // warm-up
  const cpu=[],wall=[];
  for(let i=0;i<samples;i++){
    const usage=process.cpuUsage();
    const started=performance.now();
    run();
    wall.push(performance.now()-started);
    const spent=process.cpuUsage(usage);
    cpu.push((spent.user+spent.system)/1000);
  }
  return {
    rows:size,bytes:Buffer.byteLength(payload),samples,
    cpuP50Ms:Number(percentile(cpu,50).toFixed(3)),
    cpuP95Ms:Number(percentile(cpu,95).toFixed(3)),
    wallP50Ms:Number(percentile(wall,50).toFixed(3)),
    wallP95Ms:Number(percentile(wall,95).toFixed(3)),
  };
}
if(process.argv[1]&&import.meta.url===new URL("file://"+process.argv[1]).href){
  for(const count of [150,1000]) {
    const r=profileSynthetic(count);
    console.log("SYNTHETIC_NOTION_PROFILE "+JSON.stringify(r));
  }
  console.log("NOTE: Node.js JSON.parse+mapPage CPU only, not actual Cloudflare Worker CPU; no Notion or D1 connections.");
}

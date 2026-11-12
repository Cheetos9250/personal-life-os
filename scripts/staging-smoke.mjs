#!/usr/bin/env node
// Staging-only, synthetic auth smoke test. Never submit user content or print cookies.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function validateStagingUrl(input) {
  const url=new URL(input);
  if(url.protocol!=="https:" || !/^personal-life-os-staging\.[a-z0-9-]+\.workers\.dev$/i.test(url.hostname) ||
     url.pathname!=="/" || url.search || url.hash || url.username || url.password) {
    throw Error("Refusing non-staging Worker target");
  }
  return url.origin;
}

export async function runStagingSmoke(base,passphrase,fetcher=fetch) {
  base=validateStagingUrl(base);
  if(typeof passphrase!=="string" || passphrase.length<12) throw Error("Missing staging-only passphrase");
  const call=async(path,init={})=>{
    const response=await fetcher(base+path,{cache:"no-store",...init});
    return response;
  };
  const json=async(response)=>{
    try{return await response.json()}catch{return {}}
  };
  const login=async()=>{
    const r=await call("/api/login",{method:"POST",headers:{"content-type":"application/json","x-requested-with":"plos"},
      body:JSON.stringify({passphrase,public_device:true})});
    if(r.status!==200) throw Error("Staging login failed: HTTP "+r.status);
    const cookie=(r.headers.get("set-cookie")||"");
    if(!/^plos_session=[^\s;]+/.test(cookie)||!/HttpOnly/i.test(cookie)||!/Secure/i.test(cookie)||
       /Max-Age=|Expires=/i.test(cookie)) throw Error("Public-computer cookie has unexpected attributes");
    const body=await json(r);
    if(body.mode!=="public")throw Error("Staging login did not use public-computer mode");
    return cookie.split(";")[0];
  };
  const authReq=(cookie,method="GET")=>({method,headers:{cookie,...(method==="POST"?{"x-requested-with":"plos"}:{})}});
  const health=await call("/api/health");
  if(health.status!==200 || !(await json(health)).ok)throw Error("Staging health check failed");
  const guest=await call("/api/today");
  if(guest.status===200)throw Error("SECURITY: unauthenticated Today was readable");
  if(guest.status!==401)throw Error("Guest access expected 401, got "+guest.status);
  const first=await login();
  const today=await call("/api/today",authReq(first));
  if(today.status!==200)throw Error("Authenticated Today failed");
  const status=await call("/api/notion/status",authReq(first));
  if(status.status!==200 || (await json(status)).configured!==false)
    throw Error("Staging must NOT be connected to production Notion");
  const second=await login();
  const logout=await call("/api/logout",authReq(first,"POST"));
  if(logout.status!==200)throw Error("Logout failed");
  const oldSession=await call("/api/today",authReq(first));
  if(oldSession.status!==401)throw Error("SECURITY: revoked cookie remains valid");
  const stillValid=await call("/api/today",authReq(second));
  if(stillValid.status!==200)throw Error("Another session was unexpectedly revoked");
  const all=await call("/api/logout-all",authReq(second,"POST"));
  if(all.status!==200)throw Error("Logout-all failed");
  const afterAll=await call("/api/today",authReq(second));
  if(afterAll.status!==401)throw Error("SECURITY: logout-all did not revoke session");
  return {ok:true,checks:10};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  runStagingSmoke(process.argv[2],process.env.STAGING_APP_PASSPHRASE)
    .then(x=>{console.log("STAGING SMOKE PASS: "+x.checks+" checks; no private data written");})
    .catch(e=>{console.error("STAGING SMOKE FAILED: "+e.message);process.exitCode=1;});
}

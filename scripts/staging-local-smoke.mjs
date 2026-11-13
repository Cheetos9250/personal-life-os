#!/usr/bin/env node
// Local workerd integration smoke, safe only with an exact loopback URL.
// Reuses staging smoke assertions but sends real HTTP to localhost Wrangler dev.
import { runStagingSmoke } from "./staging-smoke.mjs";

const syntheticStagingHost = "https://personal-life-os-staging.local-ci.workers.dev";
const local = "http://127.0.0.1:8787";
const simulatedPassphrase = "synthetic-ci-not-a-real-credential-1234";

const forward = async (rawUrl, init = {}) => {
  const parsed = new URL(rawUrl);
  if (parsed.origin !== syntheticStagingHost) throw Error("Non-synthetic staging request blocked");
  if (!parsed.pathname.startsWith("/api/")) throw Error("Non-API request blocked");
  const dest = new URL(parsed.pathname, local);
  return fetch(dest, { ...init, redirect: "manual" });
};
try {
  const result=await runStagingSmoke(syntheticStagingHost,simulatedPassphrase,forward);
  if(result.ok!==true)throw Error("Local integration smoke not successful");
  console.log("PASS: real local Wrangler Worker + D1 auth/logout smoke completed");
  console.log("NOTE: CPU latency and real Cloudflare features not tested");
} catch (error) {
  console.error("Local Wrangler smoke FAILED:", error?.message || error);
  process.exitCode=1;
}

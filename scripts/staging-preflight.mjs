#!/usr/bin/env node
// Staging preflight: validates committed config; never contacts Cloudflare.
import fs from "node:fs";
import path from "node:path";

const cwd = process.cwd();
const conf = fs.readFileSync(path.join(cwd, "wrangler.toml"), "utf8");
const deploy = fs.readFileSync(path.join(cwd, ".github/workflows/deploy.yml"), "utf8");
function failUnless(condition, reason) { if (!condition) throw new Error("preflight: " + reason); }
function section(name) {
  const lines = conf.split(/\r?\n/);
  const header = "[" + name + "]";
  const index = lines.findIndex(x => x.trim() === header);
  failUnless(index >= 0, "Missing " + header);
  const out = [];
  for (let i = index + 1; i < lines.length; i++) {
    if (lines[i].trim().startsWith("[")) break;
    out.push(lines[i]);
  }
  return out.join("\n");
}
function field(s, key) {
  const line = s.split("\n").find(x => x.trim().startsWith(key + " ="));
  return line?.match(/"([^"]+)"/)?.[1] || null;
}
const prodSection = conf.split("[[d1_databases]]")[1]?.split("\n[")[0];
const stageSection = conf.split("[[env.staging.d1_databases]]")[1]?.split("\n[")[0];
failUnless(field(conf.split("\n[")[0], "name") === "personal-life-os", "Production Worker name mismatch");
failUnless(field(section("env.staging"), "name") === "personal-life-os-staging", "Staging Worker name mismatch");
failUnless(field(prodSection, "database_name") === "plos-db", "Production D1 name mismatch");
failUnless(field(stageSection, "database_name") === "plos-db-staging", "Staging D1 name mismatch");
failUnless(field(prodSection, "database_id") === "__D1_DATABASE_ID__", "Production D1 placeholder changed");
failUnless(field(stageSection, "database_id") === "__STAGING_D1_DATABASE_ID__", "Staging D1 placeholder changed");
failUnless(field(stageSection, "binding") === "DB", "Staging D1 binding missing");
failUnless(/^\s*crons\s*=\s*\[\s*\]\s*$/m.test(section("env.staging.triggers")), "Staging Cron must be empty");
failUnless(!/NOTION_TASK_DATA_SOURCE|NOTION_READ_TOKEN|APP_PASSPHRASE|AUTH_MODE\s*=\s*"dev"/.test(section("env.staging.vars").split("\n").filter(line => !line.trim().startsWith("#")).join("\n")), "Unsafe staging credentials or auth bypass");
failUnless(section("env.staging.assets").includes('run_worker_first = ["/api/*"]'), "Staging API routing missing");
failUnless(/github\.event_name\s*==\s*'workflow_dispatch'/.test(deploy) &&
  /inputs\.deploy_production\s*==\s*true/.test(deploy) &&
  /github\.ref\s*==\s*'refs\/heads\/main'/.test(deploy) &&
  /environment:\s*production/.test(deploy), "Production Deploy requires manual authorization");
console.log("PASS: staging isolation, disabled staging Cron and manually gated production deployment");
if (process.argv.includes("--fixture")) {
  const fixture = conf
    .replace("__STAGING_D1_DATABASE_ID__", "00000000-0000-4000-8000-000000000001")
    .replace("__D1_DATABASE_ID__", "00000000-0000-4000-8000-000000000002");
  failUnless(!fixture.includes("__D1_DATABASE_ID__"), "Fixture production ID not substituted");
  failUnless(!fixture.includes("__STAGING_D1_DATABASE_ID__"), "Fixture staging ID not substituted");
  fs.writeFileSync(path.join(cwd, "wrangler.preflight.toml"), fixture);
  console.log("PASS: generated ephemeral dry-run config with two distinct synthetic UUIDs");
}

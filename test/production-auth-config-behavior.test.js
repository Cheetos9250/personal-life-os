// Execute the actual deployment auth preflight in a local shell using synthetic inputs.
// This file never contacts Cloudflare, reads secrets or performs deployment.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const workflow = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
const extractRun = (stepName) => {
  const start = workflow.indexOf(`      - name: ${stepName}\n`);
  assert.ok(start >= 0, `Missing workflow step: ${stepName}`);
  const lines = workflow.slice(start).split("\n");
  const marker = lines.findIndex((line) => line.trim() === "run: |");
  assert.ok(marker >= 0, `Missing shell run block: ${stepName}`);
  const scriptLines = [];
  for (const line of lines.slice(marker + 1)) {
    if (line.trim() && !line.startsWith("          ")) break;
    scriptLines.push(line.slice(10));
  }
  return scriptLines.join("\n");
};
const authScript = extractRun("Validate authentication configuration before any D1 changes");
const passphraseScript = extractRun("Require production login secret before any D1 changes");

for (const script of [authScript, passphraseScript]) {
  assert.doesNotMatch(script, /wrangler|curl|d1 migrations|deploy|secret put/);
}
const run = (script, overrides = {}) => spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
  encoding: "utf8", timeout: 5000,
  env: {
    PATH: "/usr/bin:/bin",
    ACCESS_TEAM_DOMAIN: "",
    ACCESS_AUD: "",
    ALLOWED_EMAIL: "",
    APP_PASSPHRASE: "synthetic-test-passphrase-123",
    ...overrides,
  },
});

for (const [name, overrides, accepted] of [
  ["no Access settings (passphrase login)", {}, true],
  ["all Access settings set", { ACCESS_TEAM_DOMAIN: "team.example.com", ACCESS_AUD: "aud-test", ALLOWED_EMAIL: "owner@example.com" }, true],
  ["only Access domain", { ACCESS_TEAM_DOMAIN: "team.example.com" }, false],
  ["only Access audience", { ACCESS_AUD: "aud-test" }, false],
  ["only allowed email", { ALLOWED_EMAIL: "owner@example.com" }, false],
  ["Access domain and audience", { ACCESS_TEAM_DOMAIN: "team.example.com", ACCESS_AUD: "aud-test" }, false],
  ["Access domain and email", { ACCESS_TEAM_DOMAIN: "team.example.com", ALLOWED_EMAIL: "owner@example.com" }, false],
  ["Access audience and email", { ACCESS_AUD: "aud-test", ALLOWED_EMAIL: "owner@example.com" }, false],
]) {
  test(`production auth preflight: ${name} -> ${accepted ? "allow" : "reject"}`, () => {
    const result = run(authScript, overrides);
    assert.equal(result.error, undefined, String(result.error));
    assert.equal(result.status === 0, accepted, result.stderr + result.stdout);
    if (!accepted) assert.match(result.stdout + result.stderr, /Partial Cloudflare Access configuration/);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-test-passphrase-123/);
  });
}

for (const [length, accepted] of [[0, false], [11, false], [12, true], [25, true]]) {
  test(`production passphrase preflight: ${length} characters -> ${accepted ? "allow" : "reject"}`, () => {
    const result = run(passphraseScript, { APP_PASSPHRASE: "x".repeat(length) });
    assert.equal(result.error, undefined, String(result.error));
    assert.equal(result.status === 0, accepted, result.stderr + result.stdout);
  });
}

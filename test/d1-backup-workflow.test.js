import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../.github/workflows/d1-backup.yml", import.meta.url), "utf8");
// Comments may mention forbidden operations in prose ("never deploys"); only executable text is checked.
const code = src.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

test("D1 backup workflow: manual, default branch, explicit approval, least privilege", () => {
  for (const p of [
    /workflow_dispatch:/,
    /approve_backup:/,
    /default: false/,
    /default: staging/,
    /github\.event_name == 'workflow_dispatch'/,
    /github\.ref == 'refs\/heads\/main'/,
    /inputs\.approve_backup == true/,
    /permissions:\s+contents: read/,
    /environment: \$\{\{ inputs\.target \}\}/,
    /cancel-in-progress: false/,
    /timeout-minutes: 10/,
    /plos-db-staging/,
    /node --no-warnings scripts\/d1-backup-verify\.mjs/,
  ]) assert.match(code, p);
  assert.doesNotMatch(code, /^\s+(push|pull_request|pull_request_target|schedule):/m);
  assert.doesNotMatch(code, /contents: write|id-token|actions: write/);
});

test("D1 backup workflow: read-only against Cloudflare", () => {
  assert.doesNotMatch(code, /wrangler\s+deploy|d1 migrations apply|d1 execute|time-travel|d1 delete|d1 create|secret put|wrangler\s+kv/);
  const wrangler = code.match(/npx wrangler [^\n]*/g) || [];
  assert.equal(wrangler.length, 2);
  assert.match(wrangler[0], /^npx wrangler d1 list --json/);
  assert.match(wrangler[1], /^npx wrangler d1 export "\$DB_NAME" --remote /);
});

test("D1 backup workflow: fails closed before the first Cloudflare call", () => {
  const firstWrangler = code.indexOf("npx wrangler");
  for (const guard of ['test -n "$CLOUDFLARE_API_TOKEN"', 'test -n "$CLOUDFLARE_ACCOUNT_ID"', 'test "${#BACKUP_PASSPHRASE}" -ge 20', 'echo "::error::Unknown backup target'])
    assert.ok(code.indexOf(guard) > -1 && code.indexOf(guard) < firstWrangler, guard);
  // GitHub injects ONLY the selected target's token/account ID into the job.
  // Explicit target predicates prevent a missing staging secret from falling back to production.
  assert.match(code, /CLOUDFLARE_API_TOKEN: \\$\\{\\{ \\(inputs\\.target == 'staging' && secrets\\.STAGING_CLOUDFLARE_API_TOKEN\\) \\|\\| \\(inputs\\.target == 'production' && secrets\\.CLOUDFLARE_API_TOKEN\\) \\}\\}/);
  assert.match(code, /CLOUDFLARE_ACCOUNT_ID: \\$\\{\\{ \\(inputs\\.target == 'staging' && secrets\\.STAGING_CLOUDFLARE_ACCOUNT_ID\\) \\|\\| \\(inputs\\.target == 'production' && secrets\\.CLOUDFLARE_ACCOUNT_ID\\) \\}\\}/);
  assert.doesNotMatch(code, /^\\s+(PROD_CLOUDFLARE_|STAGING_CLOUDFLARE_)/m);
  assert.doesNotMatch(code, /CLOUDFLARE_API_TOKEN=\\\"\\$STAGING_CLOUDFLARE/);

});

test("D1 backup workflow: no secret or data leakage paths", () => {
  assert.doesNotMatch(code, /set -x|set -o xtrace/);
  assert.doesNotMatch(code, /--passphrase[ =](?!-)/);          // passphrase never on a command line
  assert.equal((code.match(/--passphrase-fd 3/g) || []).length, 2);
  assert.doesNotMatch(code, /cat [^\n]*dump\.sql|tee [^\n]*dump\.sql|head [^\n]*dump\.sql/);
  assert.doesNotMatch(code, /echo [^\n]*\$(BACKUP_PASSPHRASE|TOKEN|ACCOUNT|ID)\b(?!")/);
  assert.match(code, /echo "::add-mask::\$ID"/);
  // Only non-secret names are ever written to GITHUB_ENV.
  const exported = [...code.matchAll(/echo "([A-Z_]+)=/g)].map((m) => m[1]).sort();
  assert.deepEqual(exported, ["BACKUP_FILE", "DB_NAME", "PLACEHOLDER", "WRANGLER_ENV"]);
});

test("D1 backup workflow: only the encrypted file is uploaded; plaintext always removed", () => {
  const uploads = code.match(/uses: actions\/upload-artifact@v4[\s\S]*?(?=\n\s+- name:|$)/g) || [];
  assert.equal(uploads.length, 1);
  assert.match(uploads[0], /path: \$\{\{ env\.BACKUP_FILE \}\}/);
  assert.match(uploads[0], /retention-days: 7/);
  assert.match(uploads[0], /if-no-files-found: error/);
  assert.match(code, /OUT="\$RUNNER_TEMP\/plos-\$TARGET-\$STAMP\.sql\.gpg"/);
  assert.match(code, /echo "BACKUP_FILE=\$OUT"/);
  const cleanup = code.match(/- name: Remove plaintext and temporary config\n\s+if: always\(\)[\s\S]*?(?=\n\s+- name:)/);
  assert.ok(cleanup);
  for (const f of ["dump.sql", "roundtrip.sql", "wrangler.backup.runtime.toml"]) assert.ok(cleanup[0].includes(f), f);
  assert.ok(code.indexOf("Remove plaintext and temporary config") < code.indexOf("Upload encrypted backup only"));
  assert.match(code, /test "\$A" = "\$B"/);
});

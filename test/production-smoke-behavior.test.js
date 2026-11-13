// Execute the actual workflow smoke-test shell with a fake curl in PATH.
// No Cloudflare requests, deployment commands, credentials or live data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const start = workflow.indexOf('      - name: Smoke test\n');
assert.ok(start !== -1, 'Workflow must have an identifiable smoke-test step');
const block = workflow.slice(start).split('\n');
const run = block.findIndex(line => line.trim() === 'run: |');
assert.ok(run !== -1, 'Smoke test must contain a literal shell block');
const scriptLines = [];
for (const line of block.slice(run + 1)) {
  if (line.trim() && !line.startsWith('          ')) break;
  scriptLines.push(line.slice(10));
}
const script = scriptLines.join('\n');
assert.doesNotMatch(script, /wrangler|Authorization|secret put/, 'Only the smoke step may be executed');

for (const [status, transport, accepted] of [
  ['401', 0, true], ['403', 0, true],
  ['200', 0, false], ['302', 0, false], ['404', 0, false],
  ['500', 0, false], ['503', 0, false], ['000', 0, false],
  ['000', 28, false], ['401', 28, false],
]) {
  test(`production smoke shell: HTTP ${status}, curl exit ${transport} -> ${accepted ? 'pass' : 'fail'}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'plos-smoke-'));
    try {
      writeFileSync(join(dir, 'deploy.log'), 'https://synthetic-smoke.workers.dev\n');
      writeFileSync(join(dir, 'curl'), `#!/bin/bash
case "\${*: -1}" in
  https://synthetic-smoke.workers.dev/api/health) printf '{"ok":true}'; exit 0 ;;
  https://synthetic-smoke.workers.dev/api/today)
    printf '%s' "$MOCK_HTTP_STATUS"
    exit "$MOCK_TRANSPORT_EXIT" ;;
  *) echo 'Unexpected curl destination' >&2; exit 99 ;;
esac
`);
      chmodSync(join(dir, 'curl'), 0o700);
      const result = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', '-c', script], {
        cwd: dir, encoding: 'utf8', timeout: 5000,
        env: { PATH: `${dir}:/usr/bin:/bin`, MOCK_HTTP_STATUS: status, MOCK_TRANSPORT_EXIT: String(transport) },
      });
      assert.equal(result.error, undefined, String(result.error));
      if (accepted) {
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /Authentication boundary verified/);
      } else {
        assert.notEqual(result.status, 0, result.stdout);
        assert.doesNotMatch(result.stdout, /Authentication boundary verified/);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const script = (name: string) => join(import.meta.dirname, name);
const GREEN = { test: 'success', tools: 'success', scan: 'success', dependencies: 'success' };

interface Run {
  readonly results: Readonly<Record<string, string>>;
  readonly release?: boolean;
  readonly main?: boolean;
  readonly fork?: boolean;
}

function ci({ results, release = false, main = true, fork = false }: Run): number | null {
  const jobs = Object.fromEntries(
    Object.entries(results).map(([name, result]) => [
      name,
      { result, outputs: name === 'check' && main ? { release: String(release) } : {} },
    ]),
  );
  const env = { JOBS: JSON.stringify(jobs), INTO_MAIN: String(main), IS_FORK: String(fork) };
  return spawnSync('bash', [script('ci.sh')], { env: { PATH: process.env['PATH'], ...env } })
    .status;
}

test('CI passes when every job ended as it must', () => {
  const change = { ...GREEN, check: 'success', approve: 'skipped' };
  const version = { ...GREEN, check: 'success', approve: 'success' };
  assert.equal(ci({ results: change }), 0);
  assert.equal(ci({ results: version, release: true }), 0);
  assert.equal(ci({ results: change, release: true, fork: true }), 0);
  assert.equal(ci({ results: { ...change, check: 'skipped' }, main: false }), 0);
});

test('CI fails when a job failed, was skipped or is missing', () => {
  const change = { ...GREEN, check: 'success', approve: 'skipped' };
  for (const name of Object.keys(change)) {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      if (name !== 'approve' || result !== 'skipped') {
        assert.equal(ci({ results: { ...change, [name]: result } }), 1, `${name} ${result}`);
      }
    }
    const rest = Object.entries(change).filter(([other]) => other !== name);
    assert.equal(ci({ results: Object.fromEntries(rest) }), 1, `${name} missing`);
  }
  assert.equal(ci({ results: { ...change, other: 'success' } }), 1);
  assert.equal(ci({ results: change, release: true }), 1, 'a version without approval');
});

/** Run the alert with a `curl` that records what it gets. */
function alert(context: TestContext, webhook: string) {
  const folder = mkdtempSync(join(tmpdir(), 'maven-alert-'));
  context.after(() => rmSync(folder, { recursive: true }));
  const curl = `#!/usr/bin/env bash\necho "\${@: -1}" >"${folder}/url"\ncat >"${folder}/body"\n`;
  writeFileSync(join(folder, 'curl'), curl, { mode: 0o700 });
  const result = spawnSync('bash', [script('alert.sh')], {
    encoding: 'utf8',
    env: {
      PATH: `${folder}:${process.env['PATH']}`,
      TEXT: 'permitio/maven: a check failed.',
      WEBHOOK: webhook,
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_REPOSITORY: 'permitio/maven',
      GITHUB_RUN_ID: '7',
    },
  });
  return { ...result, sent: (name: string) => readFileSync(join(folder, name), 'utf8') };
}

test('an alert links the run', (context) => {
  const { status, sent } = alert(context, 'https://hooks.slack.com/services/x');
  assert.equal(status, 0);
  assert.equal(sent('url'), 'https://hooks.slack.com/services/x\n');
  assert.deepEqual(JSON.parse(sent('body')), {
    text:
      ':rotating_light: permitio/maven: a check failed. ' +
      '<https://github.com/permitio/maven/actions/runs/7|View the run>',
  });
});

test('an alert that cannot be sent fails', (context) => {
  const { status, stdout } = alert(context, '');
  assert.equal(status, 1);
  assert.match(stdout, /webhook is not set, so nobody was told/u);
});

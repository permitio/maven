import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

/** Run the alert with a `curl` that records what it gets. */
function alert(context: TestContext, webhook: string) {
  const folder = mkdtempSync(join(tmpdir(), 'maven-alert-'));
  context.after(() => rmSync(folder, { recursive: true }));
  const curl = `#!/usr/bin/env bash\necho "\${@: -1}" >"${folder}/url"\ncat >"${folder}/body"\n`;
  writeFileSync(join(folder, 'curl'), curl, { mode: 0o700 });
  const result = spawnSync('bash', [join(import.meta.dirname, 'alert.sh')], {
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

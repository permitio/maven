import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const SCANNED = '1 commits scanned.';

/** Start a repository with two commits and a scanner that answers as told. */
function setUp(context: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'maven-scan-'));
  context.after(() => rmSync(root, { recursive: true }));
  const git = (...args: string[]) =>
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      ...args,
    ])
      .toString()
      .trim();
  const file = join(root, 'file.txt');
  const commit = () => {
    git('add', '--all', '--', 'file.txt');
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'change');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet');
  writeFileSync(file, 'one\n');
  const base = commit();
  writeFileSync(file, 'two\n');
  const head = commit();
  const scan = (answer: { log: string; status: number }, env: Record<string, string>) => {
    const scanner = `#!/usr/bin/env bash\necho "$*" >"$0.args"\necho '${answer.log}'\nexit ${answer.status}\n`;
    writeFileSync(join(root, 'gitleaks'), scanner, { mode: 0o700 });
    return spawnSync('bash', [join(import.meta.dirname, 'scan-commits.sh')], {
      cwd: root,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'], RUNNER_TEMP: root, ...env },
    });
  };
  return { root, file, git, commit, base, head, scan };
}

test('the commits of a pull request are scanned', (context) => {
  const { root, base, head, scan } = setUp(context);
  const range = { SCAN_BASE: base, SCAN_HEAD: head };
  assert.equal(scan({ log: SCANNED, status: 0 }, range).status, 0);
  const args = execFileSync('cat', [join(root, 'gitleaks.args')], { encoding: 'utf8' });
  assert.match(args, new RegExp(`--redact .*--pretty=medium ${base}\\.\\.${head}`, 'u'));
});

test('without a base, all commits are scanned', (context) => {
  const { root, scan } = setUp(context);
  assert.equal(scan({ log: SCANNED, status: 0 }, {}).status, 0);
  assert.match(execFileSync('cat', [join(root, 'gitleaks.args')], { encoding: 'utf8' }), /--all /u);
});

test('a secret fails the scan', (context) => {
  const { base, head, scan } = setUp(context);
  const result = scan({ log: SCANNED, status: 10 }, { SCAN_BASE: base, SCAN_HEAD: head });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Potential secret found/u);
});

test('a scan that read nothing or broke does not pass', (context) => {
  const { base, head, scan } = setUp(context);
  const range = { SCAN_BASE: base, SCAN_HEAD: head };
  assert.equal(scan({ log: '0 commits scanned.', status: 0 }, range).status, 2);
  assert.equal(scan({ log: `stderr is not empty ${SCANNED}`, status: 0 }, range).status, 2);
  assert.equal(scan({ log: SCANNED, status: 1 }, range).status, 2);
  assert.equal(scan({ log: SCANNED, status: 0 }, { ...range, SCAN_BASE: 'main' }).status, 2);
  assert.equal(
    scan({ log: SCANNED, status: 0 }, { ...range, SCAN_HEAD: '0'.repeat(40) }).status,
    2,
  );
});

test('a pull request that only deletes a file passes', (context) => {
  const { file, commit, head, scan } = setUp(context);
  rmSync(file);
  const range = { SCAN_BASE: head, SCAN_HEAD: commit() };
  const nothing = '0 commits scanned.';
  assert.equal(scan({ log: nothing, status: 0 }, range).status, 0);
  assert.equal(scan({ log: nothing, status: 1 }, range).status, 2);
  assert.equal(scan({ log: `stderr is not empty ${nothing}`, status: 0 }, range).status, 2);
});

test('a checkout without the history is refused', (context) => {
  const { root, git, head, scan } = setUp(context);
  writeFileSync(join(root, '.git/shallow'), `${head}\n`);
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'true');
  assert.match(scan({ log: SCANNED, status: 0 }, {}).stderr, /requires a full checkout/u);
});

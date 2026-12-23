// The protection of the published files depends on these facts of the workflows.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

interface Step {
  readonly env?: Readonly<Record<string, string>>;
  readonly id?: string;
  readonly name?: string;
  readonly run?: string;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
}

interface Job {
  readonly if?: string;
  readonly name: string;
  readonly needs?: readonly string[];
  readonly permissions: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
  readonly 'timeout-minutes': number;
}

interface Workflow {
  readonly concurrency: Readonly<Record<string, unknown>>;
  readonly jobs: Readonly<Record<string, Job>>;
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, string>>;
}

function read(file: string): Workflow {
  const path = join(import.meta.dirname, '../workflows', file);
  return JSON.parse(execFileSync('yq', ['-o=json', '.', path], { encoding: 'utf8' })) as Workflow;
}

const publish = read('publish.yml');
const security = read('security.yml');
const jobs = [...Object.entries(publish.jobs), ...Object.entries(security.jobs)];

function job(name: string): Job {
  const found = publish.jobs[name];
  assert.ok(found, name);
  return found;
}

test('no trigger gives a pull request from outside more rights', () => {
  assert.deepEqual(publish.on, {
    pull_request: null,
    push: { branches: ['main'] },
    workflow_dispatch: null,
  });
  assert.deepEqual(Object.keys(security.on), ['schedule', 'workflow_dispatch']);
});

test('only the approval and the deployment can write', () => {
  assert.deepEqual(publish.permissions, {});
  assert.deepEqual(security.permissions, {});
  const writing = jobs.filter(([, { permissions }]) =>
    Object.values(permissions).some((access) => access !== 'read'),
  );
  assert.deepEqual(
    writing.map(([name, { permissions }]) => [name, permissions]),
    [
      ['approve', { 'pull-requests': 'write' }],
      ['deploy', { contents: 'read', 'id-token': 'write', pages: 'write' }],
    ],
  );
});

test('the jobs that write or decide run no code of this repository', () => {
  for (const name of ['approve', 'ci', 'deploy']) {
    for (const { run = '', uses = '' } of job(name).steps) {
      assert.doesNotMatch(uses, /checkout|setup-node/u, name);
      assert.doesNotMatch(run, /\bnode\b|\.github\/scripts/u, name);
    }
  }
});

test('the check of a pull request comes from its base', () => {
  const [trusted, change] = job('check').steps;
  assert.equal(trusted?.with?.['ref'], '${{ github.event.pull_request.base.sha || github.sha }}');
  assert.equal(trusted?.with?.['path'], 'trusted');
  assert.equal(change?.with?.['path'], 'repository');
  const run = job('check').steps.find(({ id }) => id === 'check')?.run ?? '';
  assert.match(run, /^\s*node trusted\/\.github\/scripts\/check\.ts repository "\$LAST"$/mu);
  assert.equal(
    job('check').steps.find(({ uses }) => uses?.includes('setup-node'))?.with?.[
      'node-version-file'
    ],
    'trusted/package.json',
  );
});

test('the check knows which commit of a pull request it decides about', () => {
  const { env } = job('check').steps.find(({ id }) => id === 'check') ?? {};
  assert.equal(env?.['HEAD_COMMIT'], '${{ github.event.pull_request.head.sha }}');
  assert.equal(job('approve').steps[0]?.env?.['COMMIT'], env['HEAD_COMMIT']);
});

test('the run that deploys installs no tools', () => {
  for (const name of ['tools', 'scan', 'dependencies']) {
    assert.equal(job(name).if, "github.event_name == 'pull_request'", name);
  }
  for (const name of ['test', 'check', 'approve', 'ci', 'deploy', 'alert']) {
    assert.doesNotMatch(JSON.stringify(job(name)), /install-|pnpm/u, name);
  }
});

test('a run on main checks everything since the last run of main that passed', () => {
  const run = job('check').steps.find(({ id }) => id === 'last')?.run ?? '';
  for (const filter of ['branch=main', 'event=push', 'status=success']) {
    assert.ok(run.includes(`-f ${filter} `), filter);
  }
});

test('only a pull request into main gets the check that main requires', () => {
  const direct = "github.event.pull_request.base.ref == 'main'";
  assert.equal(job('check').if, `github.event_name != 'pull_request' || ${direct}`);
  assert.equal(job('ci').name, `\${{ ${direct} && 'CI' || 'CI (not for main)' }}`);
  const last = job('ci').steps.at(-1);
  assert.equal(last?.env?.['INTO_MAIN'], `\${{ ${direct} }}`);
  // In a stack of pull requests, these name the base of the stack instead of the direct one.
  assert.doesNotMatch(JSON.stringify(publish), /github\.base_ref|GITHUB_BASE_REF/u);
  assert.equal(job('ci').if, "always() && github.event_name == 'pull_request'");
  const names = jobs.map(([, { name }]) => name).filter((name) => name === 'CI');
  assert.deepEqual(names, []);
});

test('the required check waits for every other job of a pull request', () => {
  const others = Object.keys(publish.jobs).filter(
    (name) => !['ci', 'deploy', 'alert'].includes(name),
  );
  assert.deepEqual([...(job('ci').needs ?? [])].toSorted(), others.toSorted());
});

test('only a checked version from this repository is approved', () => {
  assert.deepEqual(job('approve').needs, ['test', 'check', 'scan']);
  assert.equal(
    job('approve').if,
    "github.event_name == 'pull_request' && github.event.pull_request.base.ref == 'main' && " +
      "needs.check.outputs.release == 'true' && " +
      'github.event.pull_request.head.repo.full_name == github.repository',
  );
  assert.match(job('approve').steps[0]?.run ?? '', /-f commit_id="\$COMMIT"/u);
});

test('only main is deployed, and only after the check', () => {
  assert.deepEqual(job('deploy').needs, ['test', 'check']);
  assert.equal(
    job('deploy').if,
    "github.ref == 'refs/heads/main' && github.event_name != 'pull_request'",
  );
});

function webhooks(workflow: Workflow): readonly string[] {
  const steps = Object.values(workflow.jobs).flatMap((each) => each.steps);
  return steps.flatMap(({ env }) => env?.['WEBHOOK'] ?? []);
}

test('deployment messages go to the R&D channel, security messages to the security channel', () => {
  assert.deepEqual(webhooks(publish), ['${{ secrets.PERMITIO_RND_SLACK_WEBHOOK_URL }}']);
  assert.deepEqual(webhooks(security), [
    '${{ secrets.PERMITIO_SECURITY_ALERTS_SLACK_WEBHOOK_URL }}',
  ]);
});

test('every action is one of GitHub, pinned to a commit, and every job ends', () => {
  for (const [name, { steps, 'timeout-minutes': minutes }] of jobs) {
    assert.ok(minutes <= 15, name);
    for (const { uses } of steps) {
      if (uses !== undefined) assert.match(uses, /^actions\/[\w-]+@[0-9a-f]{40}$/u, name);
    }
  }
});

test('no checkout leaves a token behind', () => {
  for (const [name, { steps }] of jobs) {
    for (const { uses, with: options } of steps) {
      if (uses?.startsWith('actions/checkout@')) {
        assert.equal(options?.['persist-credentials'], false, name);
      }
    }
  }
});

const GREEN = { test: 'success', tools: 'success', scan: 'success', dependencies: 'success' };

interface Run {
  readonly results: Readonly<Record<string, string>>;
  readonly release?: boolean;
  readonly main?: boolean;
  readonly fork?: boolean;
}

function ci({ results, release = false, main = true, fork = false }: Run): number | null {
  const needs = Object.fromEntries(
    Object.entries(results).map(([name, result]) => [
      name,
      { result, outputs: name === 'check' && main ? { release: String(release) } : {} },
    ]),
  );
  const env = { JOBS: JSON.stringify(needs), INTO_MAIN: String(main), IS_FORK: String(fork) };
  const script = job('ci').steps[0]?.run ?? '';
  return spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
    env: { PATH: process.env['PATH'], ...env },
  }).status;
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

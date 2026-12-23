import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';

import { expectedMetadata } from '#scripts/check';

const FOLDER = 'public/io/permit/permit-java';
const JAR = `${FOLDER}/3.0.0/permit-java-3.0.0.jar`;
const METADATA = `${FOLDER}/maven-metadata.xml`;
const BUILT = ['.jar', '-sources.jar', '-javadoc.jar', '.module', '.pom'];
const CHECKSUMS = ['md5', 'sha1', 'sha256', 'sha512'];

/** Start a repository that has published 3.0.0, with a `gh` that knows its attested files. */
function setUp(context: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'maven-check-'));
  context.after(() => rmSync(temp, { recursive: true }));
  const root = join(temp, 'repository');
  const attested = join(temp, 'attested');
  const output = join(temp, 'output');
  mkdirSync(join(temp, 'bin'));
  mkdirSync(root);
  writeFileSync(attested, '');
  writeFileSync(
    join(temp, 'bin/gh'),
    `#!/usr/bin/env bash
if [[ $1 == api ]]; then
  [[ "$2 $3 $4" == "repos/permitio/maven/compare/"*"...main --jq .status" ]] || exit 1
  base=\${2#repos/permitio/maven/compare/} base=\${base%...main}
  cd "${root}" || exit 1
  if [[ $base == $(git rev-parse main) ]]; then echo identical
  elif git merge-base --is-ancestor "$base" main; then echo ahead
  else echo diverged; fi
  exit
fi
[[ "$1 $2 $4 $5" == "attestation verify --repo permitio/permit-java" ]]  || exit 1
[[ "$6 $7" == "--signer-workflow permitio/permit-java/.github/workflows/publish.yaml" ]] || exit 1
[[ "$8 \${10} \${11}" == "--source-ref --format json" ]] || exit 1
digest=$(shasum -a 256 "$3" | cut -d ' ' -f 1)
name=$(grep -F "$9 $digest " "${attested}" | cut -d ' ' -f 3)
[[ -n $name ]] || { echo "no attestation" >&2; exit 1; }
printf '[{"verificationResult":{"statement":{"subject":[{"name":"other","digest":{"sha256":"0"}},{"name":"%s","digest":{"sha256":"%s"}}]}}}]' "$name" "$digest"
`,
    { mode: 0o700 },
  );
  const git = (...args: string[]) =>
    execFileSync('git', [
      '-C',
      root,
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      ...args,
    ]);
  const write = (path: string, body: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  const writeWithChecksums = (path: string, body: string) => {
    write(path, body);
    for (const name of CHECKSUMS) {
      write(`${path}.${name}`, `${createHash(name).update(body).digest('hex')}\n`);
    }
  };
  const list = (versions: string[], artifact = 'permit-java') =>
    writeWithChecksums(
      `public/io/permit/${artifact}/maven-metadata.xml`,
      expectedMetadata(artifact, versions, '20261224000000'),
    );
  const attest = (version: string, name: string, body: string) => {
    const digest = createHash('sha256').update(body).digest('hex');
    writeFileSync(attested, `refs/tags/${version} ${digest} ${name}\n`, { flag: 'a' });
  };
  const add = (version: string, artifact = 'permit-java') => {
    for (const suffix of BUILT) {
      const name = `${artifact}-${version}${suffix}`;
      const path = `public/io/permit/${artifact}/${version}/${name}`;
      writeWithChecksums(path, `${name} content`);
      write(`${path}.asc`, `${name} signature`);
      attest(version, name, `${name} content`);
      attest(version, `${name}.asc`, `${name} signature`);
    }
  };
  const commit = () => {
    git('add', '--all');
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'change');
  };
  /** Return what the check says about the last commit, or about the pull request of a head. */
  const run = ({ passed = '', pullRequest = '' } = {}) => {
    writeFileSync(output, '');
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'check.ts'), root, passed],
      {
        encoding: 'utf8',
        env: {
          PATH: `${join(temp, 'bin')}:${process.env['PATH']}`,
          GITHUB_OUTPUT: output,
          HEAD_COMMIT: pullRequest,
        },
      },
    );
    return { ...result, release: readFileSync(output, 'utf8').trim() };
  };
  /** Commit the change and return what the check says about it, and all after `passed`. */
  const check = (passed = '') => {
    commit();
    return run({ passed });
  };
  git('init', '--quiet', '-b', 'main');
  write('README.md', 'Maven repository');
  write('public/index.html', 'Maven repository');
  commit();
  add('3.0.0');
  list(['3.0.0']);
  const head = () => git('rev-parse', 'HEAD').toString().trim();
  /** Merge a branch as GitHub does for a pull request, without moving the current branch. */
  const merge = (branch: string) => {
    git('switch', '--quiet', '--detach');
    git('-c', 'commit.gpgsign=false', 'merge', '--quiet', '--no-ff', '-m', 'merge', branch);
  };
  return {
    root,
    attested,
    git,
    write,
    writeWithChecksums,
    attest,
    add,
    list,
    commit,
    head,
    merge,
    run,
    check,
  };
}

test('a new version is a release, also the first one of an artifact', (context) => {
  const { add, list, check } = setUp(context);
  const first = check();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(first.release, 'release=true');
  add('3.1.0-rc.1');
  list(['3.0.0', '3.1.0-rc.1']);
  assert.equal(check().release, 'release=true');
  add('2.3.0', 'permit-sdk-java');
  list(['2.3.0'], 'permit-sdk-java');
  assert.equal(check().release, 'release=true');
});

test('a pull request based on main can add a version, also when main moves on', (context) => {
  const { git, add, list, write, commit, head, merge, run } = setUp(context);
  commit();
  git('switch', '--quiet', '-c', 'release');
  add('3.1.0');
  list(['3.0.0', '3.1.0']);
  commit();
  const pullRequest = head();
  git('switch', '--quiet', 'main');
  merge('release');
  assert.equal(run({ pullRequest }).release, 'release=true');
  const checked = head();
  git('switch', '--quiet', 'main');
  write('README.md', 'Other text');
  commit();
  git('switch', '--quiet', '--detach', checked);
  assert.equal(run({ pullRequest }).release, 'release=true');
  // An approval must name the commit that was checked.
  const other = run({ pullRequest: git('rev-parse', 'main').toString().trim() });
  assert.equal(other.status, 1);
  assert.match(other.stdout, /not the merge commit of this pull request/u);
});

test('a pull request cannot hide the changes of the one below it', (context) => {
  const { git, add, list, write, writeWithChecksums, commit, head, merge, run } = setUp(context);
  commit();
  git('switch', '--quiet', '-c', 'weak');
  writeWithChecksums(JAR, 'replaced');
  commit();
  git('switch', '--quiet', 'main');
  write('README.md', 'Other text');
  commit();
  // The pull request below goes from main to weak, so the base of the upper one is main.
  git('switch', '--quiet', 'weak');
  merge('main');
  git('switch', '--quiet', '-c', 'below');
  git('switch', '--quiet', '-c', 'evil');
  add('3.1.0');
  list(['3.0.0', '3.1.0']);
  commit();
  const pullRequest = head();
  git('switch', '--quiet', 'below');
  merge('evil');
  assert.equal(run().release, 'release=true');
  const result = run({ pullRequest });
  assert.equal(result.release, '');
  assert.match(result.stdout, /not based on main/u);
});

test('another change is allowed but needs a person', (context) => {
  const { commit, write, check } = setUp(context);
  commit();
  write('README.md', 'Other text');
  const result = check();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.release, 'release=false');
});

test('a repository without versions passes', (context) => {
  const { root, write, commit, check } = setUp(context);
  rmSync(join(root, 'public/io'), { recursive: true });
  commit();
  write('public/index.html', 'Other text');
  assert.equal(check().release, 'release=false');
});

test('a published file can be neither changed nor deleted', (context) => {
  const body = 'replaced';
  for (const change of ['replace', 'delete', 'delete version'] as const) {
    const { root, commit, writeWithChecksums, list, check } = setUp(context);
    commit();
    if (change === 'replace') writeWithChecksums(JAR, body);
    if (change === 'delete') rmSync(join(root, JAR));
    if (change === 'delete version') {
      rmSync(join(root, dirname(JAR)), { recursive: true });
      list([]);
    }
    const result = check();
    assert.equal(result.status, 1, change);
    assert.match(result.stdout, /is published, so it cannot be changed or deleted/u);
    assert.equal(result.release, '');
  }
});

test('a version cannot come together with another change', (context) => {
  const { write, check } = setUp(context);
  write('.github/scripts/check.ts', 'weaker');
  assert.match(check().stdout, /in separate pull requests/u);
});

test('a file that the release workflow did not build for this version is refused', (context) => {
  for (const suffix of ['.jar', '-javadoc.jar', '.pom', '.module', '.jar.asc']) {
    const { attested, commit, add, list, check } = setUp(context);
    commit();
    add('3.1.0');
    list(['3.0.0', '3.1.0']);
    const known = readFileSync(attested, 'utf8').split('\n');
    const name = `permit-java-3.1.0${suffix}`;
    writeFileSync(attested, known.filter((line) => !line.endsWith(` ${name}`)).join('\n'));
    const result = check();
    assert.equal(result.status, 1, name);
    assert.match(result.stdout, /no attestation/u);
    assert.equal(result.release, '');
  }
});

test('a built file cannot take the place of another one', (context) => {
  for (const body of ['permit-java-3.1.0-javadoc.jar content', 'other artifact']) {
    const { commit, writeWithChecksums, attest, add, list, check } = setUp(context);
    commit();
    add('3.1.0');
    list(['3.0.0', '3.1.0']);
    attest('3.1.0', 'permit-sdk-java-3.1.0.jar', 'other artifact');
    writeWithChecksums(JAR.replaceAll('3.0.0', '3.1.0'), body);
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /was built under another name/u);
  }
});

for (const [name, spoil, expected] of [
  ['a wrong checksum', { path: `${JAR}.sha1`, body: 'other' }, /sha1 does not match/u],
  ['a wrong checksum of the list', { path: `${METADATA}.md5`, body: 'x' }, /md5 does not match/u],
  ['an extra file', { path: `${FOLDER}/3.0.0/extra.jar`, body: 'x' }, /unexpected.*extra\.jar/u],
  ['an unknown artifact', { path: 'public/io/permit/other/a', body: 'x' }, /unexpected.*other/u],
  ['another group', { path: 'public/io/other/a.jar', body: 'x' }, /unexpected.*io\/other/u],
] as const) {
  test(`a release with ${name} is refused`, (context) => {
    const { write, check } = setUp(context);
    write(spoil.path, spoil.body);
    const result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, expected);
  });
}

test('the version list must name exactly the published versions', (context) => {
  const right = expectedMetadata('permit-java', ['3.0.0'], '20261224000000');
  const spoiled = [
    expectedMetadata('permit-java', ['3.0.0', '3.1.0'], '20261224000000'),
    expectedMetadata('permit-sdk-java', ['3.0.0'], '20261224000000'),
    expectedMetadata('permit-java', ['3.0.0'], 'today'),
    right.replace('<latest>3.0.0<', '<latest>0.0.1<'),
    right.replace('<version>3.0.0</version>', '<!-- <version>3.0.0</version> -->'),
    `${right}anything`,
    'anything at all',
  ];
  for (const body of spoiled) {
    const { writeWithChecksums, check } = setUp(context);
    writeWithChecksums(METADATA, body);
    assert.match(check().stdout, /does not list exactly the versions \[3\.0\.0\]/u, body);
  }
});

test('the version list alone cannot change', (context) => {
  const { commit, writeWithChecksums, check } = setUp(context);
  commit();
  writeWithChecksums(METADATA, expectedMetadata('permit-java', ['3.0.0'], '20270101000000'));
  assert.match(check().stdout, /must add a version/u);
});

test('the version list is ordered by number, with candidates before their release', () => {
  const versions = ['3.10.0', '3.2.0', '3.10.0-rc.2', '3.10.0-rc.10', '3.11.0-rc.1'];
  const xml = expectedMetadata('permit-java', versions, '20261224000000');
  const listed = [...xml.matchAll(/<version>(.*)<\/version>/gu)].map(([, name]) => name);
  assert.deepEqual(listed, ['3.2.0', '3.10.0-rc.2', '3.10.0-rc.10', '3.10.0', '3.11.0-rc.1']);
  assert.match(xml, /<latest>3\.11\.0-rc\.1<\/latest>\n {4}<release>3\.10\.0<\/release>/u);
});

test('a later commit cannot deploy a version that failed the check', (context) => {
  const { attested, write, add, list, commit, head, check } = setUp(context);
  commit();
  const passed = head();
  add('3.1.0');
  list(['3.0.0', '3.1.0']);
  writeFileSync(attested, '');
  commit();
  write('README.md', 'Other text');
  const result = check(passed);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /no attestation/u);
});

test('the first run on main checks every file', (context) => {
  const { attested, write, commit, check } = setUp(context);
  commit();
  write('README.md', 'Other text');
  const emptyTree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
  assert.equal(check(emptyTree).status, 0);
  writeFileSync(attested, '');
  write('README.md', 'More text');
  assert.match(check(emptyTree).stdout, /no attestation/u);
});

test('a later commit cannot deploy a changed file of a published version', (context) => {
  const { writeWithChecksums, write, commit, head, check } = setUp(context);
  commit();
  const passed = head();
  writeWithChecksums(JAR, 'replaced');
  commit();
  write('README.md', 'Other text');
  assert.match(check(passed).stdout, /is published, so it cannot be changed or deleted/u);
});

test('a repeated run of a commit that passed passes again', (context) => {
  const { write, commit, check } = setUp(context);
  commit();
  write('README.md', 'Other text');
  assert.equal(check('HEAD').status, 0);
});

test('a commit without a change is refused, since nothing was checked', (context) => {
  const { commit, check } = setUp(context);
  commit();
  assert.match(check().stdout, /changes no file to check/u);
});

test('a file name cannot give the workflow a command', (context) => {
  const { write, check } = setUp(context);
  write(`${FOLDER}/3.0.0/x\n::warning::injected`, 'x');
  const { status, stdout } = check();
  assert.equal(status, 1);
  assert.deepEqual(
    stdout
      .split('\n')
      .filter((line) => line.startsWith('::'))
      .map((line) => line.slice(0, 9)),
    ['::error::'],
  );
  assert.match(stdout, /x%0A::warning::injected/u);
});

test('a version without a signature is refused', (context) => {
  const { root, check } = setUp(context);
  rmSync(join(root, `${JAR}.asc`));
  assert.match(check().stdout, /missing \[public\/io.*permit-java-3\.0\.0\.jar\.asc\]/u);
});

test('a link cannot stand in for a file', (context) => {
  const { root, check } = setUp(context);
  rmSync(join(root, `${JAR}.asc`));
  symlinkSync('permit-java-3.0.0.pom.asc', join(root, `${JAR}.asc`));
  assert.match(check().stdout, /is not a regular file/u);
});

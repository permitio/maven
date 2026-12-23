import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';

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
[[ "$1 $2 $4 $5" == "attestation verify --repo permitio/permit-java" ]]  || exit 1
[[ "$6 $7" == "--signer-workflow permitio/permit-java/.github/workflows/publish.yaml" ]] || exit 1
[[ $8 == --source-ref ]] || exit 1
grep -qxF "$9 $(shasum -a 256 "$3" | cut -d ' ' -f 1)" "${attested}" || { echo "no attestation" >&2; exit 1; }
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
      versions.map((version) => `<version>${version}</version>`).join('\n'),
    );
  const add = (version: string, { attest = true, artifact = 'permit-java' } = {}) => {
    for (const suffix of BUILT) {
      const path = `public/io/permit/${artifact}/${version}/${artifact}-${version}${suffix}`;
      const body = `${path} content`;
      writeWithChecksums(path, body);
      write(`${path}.asc`, '-----BEGIN PGP SIGNATURE-----\n');
      const digest = createHash('sha256').update(body).digest('hex');
      const known = readFileSync(attested, 'utf8');
      if (attest) writeFileSync(attested, `${known}refs/tags/${version} ${digest}\n`);
    }
  };
  const commit = () => {
    git('add', '--all');
    git('-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'change');
  };
  /** Commit the change and return what the check says about it. */
  const check = () => {
    commit();
    writeFileSync(output, '');
    const result = spawnSync(process.execPath, [join(import.meta.dirname, 'check.ts'), root], {
      encoding: 'utf8',
      env: { PATH: `${join(temp, 'bin')}:${process.env['PATH']}`, GITHUB_OUTPUT: output },
    });
    return { ...result, release: readFileSync(output, 'utf8').trim() };
  };
  git('init', '--quiet');
  write('README.md', 'Maven repository');
  write('public/index.html', 'Maven repository');
  commit();
  add('3.0.0');
  list(['3.0.0']);
  return { root, write, writeWithChecksums, add, list, commit, check };
}

test('a new version is a release, also the first one of an artifact', (context) => {
  const { add, list, check } = setUp(context);
  const first = check();
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.equal(first.release, 'release=true');
  add('3.1.0-rc.1');
  list(['3.0.0', '3.1.0-rc.1']);
  assert.equal(check().release, 'release=true');
  add('2.3.0', { artifact: 'permit-sdk-java' });
  list(['2.3.0'], 'permit-sdk-java');
  assert.equal(check().release, 'release=true');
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
  const { root, commit, check } = setUp(context);
  rmSync(join(root, 'public/io'), { recursive: true });
  commit();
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
  const { commit, add, list, check } = setUp(context);
  commit();
  add('3.1.0', { attest: false });
  list(['3.0.0', '3.1.0']);
  const result = check();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no attestation/u);
  assert.equal(result.release, '');
});

for (const [name, spoil, expected] of [
  ['a wrong checksum', { path: `${JAR}.sha1`, body: 'other' }, /sha1 does not match/u],
  ['a wrong checksum of the list', { path: `${METADATA}.md5`, body: 'x' }, /md5 does not match/u],
  ['no signature', { path: `${JAR}.asc`, body: 'other' }, /is not a signature/u],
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

test('the version list and the folders must agree', (context) => {
  const { list, check } = setUp(context);
  list(['3.0.0', '3.1.0']);
  assert.match(check().stdout, /3\.1\.0/u);
  list([]);
  assert.match(check().stdout, /unexpected.*3\.0\.0/u);
  list(['../3.0.0']);
  assert.match(check().stdout, /which is not a version/u);
});

test('a link cannot stand in for a file', (context) => {
  const { root, check } = setUp(context);
  rmSync(join(root, `${JAR}.asc`));
  symlinkSync('permit-java-3.0.0.pom.asc', join(root, `${JAR}.asc`));
  assert.match(check().stdout, /is not a regular file/u);
});

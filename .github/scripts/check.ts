// Check the Maven repository in public/ and that a change only adds versions to it.
// Build tools and proxies keep copies of a version forever, so its files must never change.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

const RELEASES = 'public/io/';
const GROUP = 'public/io/permit';
const ARTIFACTS = ['permit-java', 'permit-sdk-java'];
const SOURCE = 'permitio/permit-java';
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/u;
const BUILT = ['.jar', '-sources.jar', '-javadoc.jar', '.module', '.pom'];
const CHECKSUMS = ['md5', 'sha1', 'sha256', 'sha512'];
const METADATA =
  /^public\/io\/permit\/[^/]+\/maven-metadata\.xml(?:\.(?:md5|sha1|sha256|sha512))?$/u;

export interface Change {
  readonly status: string;
  readonly path: string;
}

/**
 * List what changed after a commit. Without one, that is what the last commit changed. For a pull
 * request, the last commit is GitHub's merge commit.
 */
export function changesSince(root: string, base = 'HEAD^1'): Change[] {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 2 ** 28 });
  const fields = git('diff', '--no-renames', '--name-status', '-z', base, 'HEAD').split('\0');
  const changes: Change[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    changes.push({ status: fields[index] ?? '', path: fields[index + 1] ?? '' });
  }
  return changes;
}

/**
 * Check that the merge commit of a pull request joins its head with main, and with nothing else. In
 * a stack of pull requests, the first parent can also hold the changes of the one below, which a
 * comparison with that parent does not show.
 */
export function checkParents(root: string, head: string): void {
  const line = execFileSync('git', ['-C', root, 'rev-list', '--parents', '-1', 'HEAD'], {
    encoding: 'utf8',
  });
  const [, base = '', ...merged] = line.trim().split(' ');
  if (merged.length !== 1 || merged[0] !== head) {
    throw new Error('The last commit is not the merge commit of this pull request.');
  }
  const status = execFileSync(
    'gh',
    ['api', `repos/permitio/maven/compare/${base}...main`, '--jq', '.status'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  if (status !== 'identical' && status !== 'ahead') {
    throw new Error(`The pull request is not based on main, since ${base} is not part of it.`);
  }
}

/** Refuse a change to a published file. */
export function checkUnchanged(changes: readonly Change[]): void {
  for (const { status, path } of changes) {
    if (path.startsWith(RELEASES) && status !== 'A' && !(status === 'M' && METADATA.test(path))) {
      throw new Error(`${path} is published, so it cannot be changed or deleted.`);
    }
  }
}

/** Whether the change only publishes versions, so that no person has to approve it. */
export function isRelease(changes: readonly Change[]): boolean {
  const releases = changes.filter(({ path }) => path.startsWith(RELEASES));
  if (releases.length > 0 && releases.length < changes.length) {
    throw new Error('Publish a version and change other files in separate pull requests.');
  }
  if (releases.length > 0 && !releases.some(({ path }) => path.endsWith('.pom'))) {
    throw new Error(`A change in ${RELEASES} must add a version.`);
  }
  return releases.length > 0;
}

function files(folder: string): string[] {
  return readdirSync(folder)
    .toSorted()
    .flatMap((name) => {
      const path = join(folder, name);
      const entry = lstatSync(path);
      if (entry.isDirectory()) return files(path);
      if (!entry.isFile()) throw new Error(`${path} is not a regular file.`);
      return [path];
    });
}

function checkChecksums(path: string): void {
  const body = readFileSync(path);
  for (const name of CHECKSUMS) {
    if (
      readFileSync(`${path}.${name}`, 'utf8').trim() !== createHash(name).update(body).digest('hex')
    ) {
      throw new Error(`${path}.${name} does not match its file.`);
    }
  }
}

function requireSame(what: string, found: readonly string[], expected: readonly string[]): void {
  const extra = found.filter((name) => !expected.includes(name));
  const missing = expected.filter((name) => !found.includes(name));
  if (extra.length > 0 || missing.length > 0) {
    throw new Error(`${what}: unexpected [${extra.join(', ')}], missing [${missing.join(', ')}].`);
  }
}

/** The numbers of a version. A final release follows all its release candidates. */
function parts(version: string): number[] {
  return (VERSION.exec(version) ?? []).slice(1).map((part) => Number(part ?? Infinity));
}

function compareVersions(a: string, b: string): number {
  const right = parts(b);
  for (const [index, left] of parts(a).entries()) {
    const other = right[index] ?? 0;
    if (left !== other) return left < other ? -1 : 1;
  }
  return 0;
}

/** Write the version list as the release workflow does, for the versions that have a folder. */
export function expectedMetadata(artifact: string, folders: string[], updated: string): string {
  const versions = folders.toSorted(compareVersions);
  const release = versions.findLast((version) => !version.includes('-'));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<metadata>',
    '  <groupId>io.permit</groupId>',
    `  <artifactId>${artifact}</artifactId>`,
    '  <versioning>',
    `    <latest>${versions.at(-1)}</latest>`,
    ...(release === undefined ? [] : [`    <release>${release}</release>`]),
    '    <versions>',
    ...versions.map((version) => `      <version>${version}</version>`),
    '    </versions>',
    `    <lastUpdated>${updated}</lastUpdated>`,
    '  </versioning>',
    '</metadata>',
    '',
  ].join('\n');
}

/** Check that every version is complete, has right checksums and is in the version list. */
export function checkRepository(root: string): void {
  const group = join(root, GROUP);
  const listed: string[] = [];
  const artifacts = readdirSync(group);
  const known = ARTIFACTS.filter((name) => artifacts.includes(name));
  requireSame(GROUP, artifacts, known);
  for (const artifact of artifacts) {
    const metadata = join(group, artifact, 'maven-metadata.xml');
    const xml = readFileSync(metadata, 'utf8');
    const versions = readdirSync(join(group, artifact)).filter((name) => VERSION.test(name));
    const updated = /<lastUpdated>(\d{14})<\/lastUpdated>/u.exec(xml)?.[1] ?? '';
    if (versions.length === 0 || xml !== expectedMetadata(artifact, versions, updated)) {
      throw new Error(`${metadata} does not list exactly the versions [${versions.join(', ')}].`);
    }
    listed.push(metadata, ...CHECKSUMS.map((name) => `${metadata}.${name}`));
    checkChecksums(metadata);
    for (const version of versions) {
      for (const suffix of BUILT) {
        const file = join(group, artifact, version, `${artifact}-${version}${suffix}`);
        listed.push(file, `${file}.asc`, ...CHECKSUMS.map((name) => `${file}.${name}`));
        checkChecksums(file);
      }
    }
  }
  const names = (paths: readonly string[]) => paths.map((path) => relative(root, path));
  const found = files(join(root, RELEASES));
  requireSame(RELEASES, names(found), names(listed));
}

interface Attestation {
  readonly verificationResult: {
    readonly statement: {
      readonly subject: readonly { readonly name: string; readonly digest: { sha256: string } }[];
    };
  };
}

/**
 * Check that the release workflow of the SDK built each new file, for the tag of its version.
 * The attested name must match too, or one built file could take the place of another.
 */
export function checkOrigin(root: string, changes: readonly Change[]): void {
  const built = changes.filter(
    ({ status, path }) =>
      status === 'A' && path.startsWith(RELEASES) && /\.(?:asc|jar|module|pom)$/u.test(path),
  );
  for (const { path } of built) {
    const version = path.split('/').at(-2) ?? '';
    const file = join(root, path);
    const signer = `${SOURCE}/.github/workflows/publish.yaml`;
    const options = ['--repo', SOURCE, '--signer-workflow', signer, '--source-ref'];
    const answer = execFileSync(
      'gh',
      ['attestation', 'verify', file, ...options, `refs/tags/${version}`, '--format', 'json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 2 ** 28 },
    );
    const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
    const subjects = (JSON.parse(answer) as Attestation[]).flatMap(
      ({ verificationResult }) => verificationResult.statement.subject,
    );
    if (!subjects.some(({ name, digest }) => name === basename(path) && digest.sha256 === sha256)) {
      throw new Error(`${path} was built under another name.`);
    }
    console.log(`${path} was built by ${SOURCE} for ${version}`);
  }
}

if (import.meta.main) {
  try {
    // A run on main also gets the last commit that passed, since a later commit must not deploy a
    // version that failed the check.
    const [root = '.', passed = ''] = process.argv.slice(2);
    const head = process.env['HEAD_COMMIT'];
    if (head) checkParents(root, head);
    const changes = changesSince(root);
    if (changes.length === 0) throw new Error('The last commit changes no file to check.');
    const unchecked = passed === '' ? changes : changesSince(root, passed);
    checkUnchanged(unchecked);
    const release = isRelease(changes);
    if (readdirSync(join(root, 'public')).includes('io')) checkRepository(root);
    checkOrigin(root, unchecked);
    if (process.env['GITHUB_OUTPUT']) {
      appendFileSync(process.env['GITHUB_OUTPUT'], `release=${release}\n`);
    }
    console.log(release ? 'This change only adds versions.' : 'This change publishes no version.');
  } catch (error) {
    // A file name can contain a line break, which could start a command to the workflow.
    const message = (error instanceof Error ? error.message : String(error))
      .replaceAll('%', '%25')
      .replaceAll('\r', '%0D')
      .replaceAll('\n', '%0A');
    console.log(`::error::${message}`);
    process.exitCode = 1;
  }
}

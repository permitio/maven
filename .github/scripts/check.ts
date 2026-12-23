// Check the Maven repository in public/ and that a change only adds versions to it.
// Build tools and proxies keep copies of a version forever, so its files must never change.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const RELEASES = 'public/io/';
const GROUP = 'public/io/permit';
const ARTIFACTS = ['permit-java', 'permit-sdk-java'];
const SOURCE = 'permitio/permit-java';
const BUILT = ['.jar', '-sources.jar', '-javadoc.jar', '.module', '.pom'];
const CHECKSUMS = ['md5', 'sha1', 'sha256', 'sha512'];
const METADATA =
  /^public\/io\/permit\/[^/]+\/maven-metadata\.xml(?:\.(?:md5|sha1|sha256|sha512))?$/u;

export interface Change {
  readonly status: string;
  readonly path: string;
}

/** List what the last commit changed. For a pull request, that is GitHub's merge commit. */
export function lastChanges(root: string): Change[] {
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 2 ** 28 });
  const fields = git('diff', '--no-renames', '--name-status', '-z', 'HEAD^1', 'HEAD').split('\0');
  const changes: Change[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    changes.push({ status: fields[index] ?? '', path: fields[index + 1] ?? '' });
  }
  return changes;
}

/**
 * Refuse a change to a published file.
 * @returns whether the change only publishes versions, so that no person has to approve it.
 */
export function isRelease(changes: readonly Change[]): boolean {
  const releases = changes.filter(({ path }) => path.startsWith(RELEASES));
  for (const { status, path } of releases) {
    if (status !== 'A' && !(status === 'M' && METADATA.test(path))) {
      throw new Error(`${path} is published, so it cannot be changed or deleted.`);
    }
  }
  if (releases.length > 0 && releases.length < changes.length) {
    throw new Error('Publish a version and change other files in separate pull requests.');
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
    const versions = [...xml.matchAll(/<version>([^<]*)<\/version>/gu)].map(
      ([, name]) => name ?? '',
    );
    listed.push(metadata, ...CHECKSUMS.map((name) => `${metadata}.${name}`));
    checkChecksums(metadata);
    for (const version of versions) {
      if (!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/u.test(version)) {
        throw new Error(`${metadata} lists ${version}, which is not a version.`);
      }
      for (const suffix of BUILT) {
        const file = join(group, artifact, version, `${artifact}-${version}${suffix}`);
        listed.push(file, `${file}.asc`, ...CHECKSUMS.map((name) => `${file}.${name}`));
        checkChecksums(file);
        if (!readFileSync(`${file}.asc`, 'utf8').startsWith('-----BEGIN PGP SIGNATURE-----')) {
          throw new Error(`${file}.asc is not a signature.`);
        }
      }
    }
  }
  const names = (paths: readonly string[]) => paths.map((path) => relative(root, path));
  const found = files(join(root, RELEASES));
  requireSame(RELEASES, names(found), names(listed));
}

/** Check that the release workflow of the SDK built each new file, for the tag of its version. */
export function checkOrigin(root: string, changes: readonly Change[]): void {
  const built = changes.filter(
    ({ status, path }) =>
      status === 'A' && path.startsWith(RELEASES) && /\.(?:jar|module|pom)$/u.test(path),
  );
  for (const { path } of built) {
    const version = path.split('/').at(-2) ?? '';
    const file = join(root, path);
    const signer = `${SOURCE}/.github/workflows/publish.yaml`;
    const options = ['--repo', SOURCE, '--signer-workflow', signer, '--source-ref'];
    execFileSync('gh', ['attestation', 'verify', file, ...options, `refs/tags/${version}`], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    console.log(`${path} was built by ${SOURCE} for ${version}`);
  }
}

if (import.meta.main) {
  try {
    const [root = '.'] = process.argv.slice(2);
    const changes = lastChanges(root);
    const release = isRelease(changes);
    if (readdirSync(join(root, 'public')).includes('io')) checkRepository(root);
    checkOrigin(root, changes);
    if (process.env['GITHUB_OUTPUT']) {
      appendFileSync(process.env['GITHUB_OUTPUT'], `release=${release}\n`);
    }
    console.log(release ? 'This change only adds versions.' : 'This change publishes no version.');
  } catch (error) {
    console.log(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

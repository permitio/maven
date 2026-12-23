# Permit.io Maven repository

The files that `https://maven.permit.io` serves. The address has the Java SDK of Permit.io, from
[permit-java](https://github.com/permitio/permit-java). To use the SDK, follow the
[install instructions](https://github.com/permitio/permit-java#install). Please report problems
with the SDK there too.

## How a version gets here

The release workflow of permit-java opens a pull request that adds the files of one version under
`public/io/permit/` and lists it in `maven-metadata.xml`. The [workflow](.github/workflows/publish.yml)
of this repository then

1. checks the change with the [script](.github/scripts/check.ts) from `main`, not from the pull request
2. approves the pull request if it only adds versions
3. deploys `public/` to GitHub Pages after the merge

The check refuses a pull request that

- changes or deletes a file of a published version, since build tools keep copies of it forever
- adds a file or a signature that the release workflow of permit-java did not build and attest under
  that name, for the tag of that version
- has an incomplete version, a wrong checksum, or another version list than the workflow would write
- changes the version list without a new version, or publishes a version and changes other files too

An owner in [CODEOWNERS](.github/CODEOWNERS) must approve every other change, also to the check
itself. Nobody adds a version by hand.

If a deployment fails, deploy `main` again:

```sh
gh workflow run publish.yml --repo permitio/maven --ref main
```

A rerun of an older deployment does nothing, because it would remove newer versions.

## Limits

GitHub Pages serves at most 1 GB, which is enough for about 200 versions, and about 100 GB of
downloads a month. Browsers and build tools may keep `maven-metadata.xml` for 10 minutes, so a new
version can take that long to appear. The address is our own, so the files can move to another host
without a change for users.

## Settings

The check protects the files only together with these settings:

- **Branches and tags:** only administrators and the app of the release can create or change a
  branch, and nobody can create a tag. A new branch could bring a workflow that approves its own pull
  request. Everybody else uses a fork. Dependabot cannot create branches either, so an administrator
  updates the pinned actions.
- **Rules for `main`:** pull requests only, up to date with `main`, with the checks `Check` and
  `Test the check`, and one approval that includes a code owner and the last commit. New commits
  dismiss approvals. No force pushes, no deletion and no bypass.
- **Actions:** may approve pull requests, and run only pinned actions of GitHub.
- **App of the release:** may write contents and pull requests here, but no workflows. It can neither
  approve a change outside `public/io/` nor pass the check with a file that was not attested.
- **Pages:** source GitHub Actions, domain `maven.permit.io`, HTTPS only. The environment
  `github-pages` allows `main` only.
- **permit-java:** only administrators can create version tags, since an attestation counts for a tag.

## Test the check

With Node.js 24, run

```sh
node --test .github/scripts/*.test.ts
```

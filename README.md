# Permit.io Maven repository

The files that `https://maven.permit.io` serves. The address has the Java SDK of Permit.io, from
[permit-java](https://github.com/permitio/permit-java). To use the SDK, follow the
[install instructions](https://github.com/permitio/permit-java#install). Please report problems
with the SDK there too, and security problems as the [security policy](SECURITY.md) describes.

## How a version gets here

The release workflow of permit-java opens a pull request that adds the files of one version under
`public/io/permit/` and lists it in `maven-metadata.xml`. The
[workflow](.github/workflows/publish.yml) of this repository then

1. checks the change with the [script](.github/scripts/check.ts) from `main`, not from the pull
   request, and looks for secrets in its commits
2. approves the pull request if it only adds versions
3. checks everything again that came after the last deployment, and deploys `public/` to GitHub
   Pages after the merge

The check refuses a pull request that

- changes or deletes a file of a published version, since build tools keep copies of it forever
- adds a file or a signature that the release workflow of permit-java did not build and attest under
  that name, for the tag of that version
- has an incomplete version, a wrong checksum, or another version list than the workflow would write
- changes the version list without a new version, or publishes a version and changes other files too

An owner in [CODEOWNERS](.github/CODEOWNERS) must approve every other change, also to the check
itself. Nobody adds a version by hand.

If a deployment fails, the maintainers get a message in Slack. Deploy `main` again:

```sh
gh workflow run publish.yml --repo permitio/maven --ref main
```

Do not rerun an older deployment. It cannot replace a newer one, but it can report a failure.

## Signing key

The public key for the signatures of the files is at <https://maven.permit.io/permit-release-key.asc>
and has the fingerprint `505830B38B1583642E84E1BC188D05DA3F458CA6`. Versions up to 2.2.5 were signed
with an older key.

## Limits

GitHub Pages serves at most 1 GB, which is enough for about 200 versions, and about 100 GB of
downloads a month. Browsers and build tools may keep `maven-metadata.xml` for 10 minutes, so a new
version can take that long to appear. The address is our own, so the files can move to another host
without a change for users.

## Settings

The check protects the files only together with these settings:

- **Branches and tags:** only administrators, the app of the release and Dependabot can create or
  change a branch, and nobody can create a tag. A new branch could bring a workflow that approves its
  own pull request. Everybody else uses a fork.
- **Rules for `main`:** pull requests only, up to date with `main`, with the check `CI`, and one
  approval that includes a code owner and the last commit. New commits dismiss approvals. No force
  pushes, no deletion and no bypass.
- **Actions:** may approve pull requests, and run only pinned actions of GitHub and of this
  organization. A maintainer starts the workflows of a pull request from outside.
- **Security:** secret scanning with push protection, private reports, CodeQL and Dependabot alerts.
- **App of the release:** may write contents and pull requests here, but no workflows. It can neither
  approve a change outside `public/io/` nor pass the check with a file that was not attested.
- **Pages:** source GitHub Actions, domain `maven.permit.io`, HTTPS only. The environment
  `github-pages` allows `main` only. The organization has verified `permit.io`, so nobody else can
  claim the address.
- **permit-java:** only administrators can create version tags, since an attestation counts for a tag.

## Contributing

[Contributing](CONTRIBUTING.md) has the setup and the tests. The scripts and documents are under the
[Apache License 2.0](LICENSE).

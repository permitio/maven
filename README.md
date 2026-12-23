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
- adds a JAR, POM or module file that the release workflow of permit-java did not build and attest
  for the tag of that version
- has an incomplete version, a wrong checksum or a version list that does not match the files
- publishes a version and changes other files too

A person must approve every other change. Nobody adds a version by hand.

If a deployment fails, rerun its failed jobs, or deploy `main` again with

```sh
gh workflow run publish.yml --repo permitio/maven --ref main
```

## Limits

GitHub Pages serves at most 1 GB, which is enough for about 200 versions, and about 100 GB of
downloads a month. Browsers and build tools may keep `maven-metadata.xml` for 10 minutes, so a new
version can take that long to appear. The address is our own, so the files can move to another host
without a change for users.

## Settings

| Setting             | Value                                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pages               | Source GitHub Actions, domain `maven.permit.io`, HTTPS only                                                                                      |
| `github-pages`      | Allows deployments from `main` only                                                                                                              |
| Rules for `main`    | Pull requests only, with the checks `Check` and `Test the check` and one approval of the last commit. No force pushes, no deletion and no bypass |
| Actions             | May approve pull requests                                                                                                                        |
| App for the release | May write contents and pull requests here. It cannot change workflows                                                                            |

## Test the check

With Node.js 24, run

```sh
node --test .github/scripts/*.test.ts
```

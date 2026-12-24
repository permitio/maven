# Working on the Maven repository

This repository serves the Java SDK of Permit.io at `https://maven.permit.io`. Build tools keep the
files forever, so a mistake in `public/io/` cannot be taken back.

## Checks

Follow [Contributing](CONTRIBUTING.md) to install the tools, then run

```sh
pnpm test
pnpm exec prek run --all-files
```

## Rules

- Never add, change or delete a file in `public/io/`. Only the release workflow of permit-java does.
- `check.ts` decides whether a version is published without a person. Let it use only modules of
  Node.js, since it runs without installed packages, and test every rule by breaking it.
- Only the job `Approve a new version` may have `pull-requests: write`, and only the deployment may
  write to Pages. Neither runs code of this repository.
- Pin every action to a commit with its version. Only actions of GitHub and of this organization
  can run here. The jobs that alert use `permitio/actions/slack-notify`, and no other job does.
- The protection depends on the [settings](README.md#settings). Update that list with every change.
- This repository is public. Leave internal names, customers and session links out of code, commits
  and pull requests.

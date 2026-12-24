# Contributing

Nobody adds a version by hand. The release workflow of permit-java does it, as the
[README](README.md#how-a-version-gets-here) describes. Pull requests are welcome for everything else:
the check, the workflows, the start page and these documents. Please work from a fork, since only
administrators can create branches here.

## Setup

Install Node.js and pnpm in the versions that [package.json](package.json) names, and
[Go](https://go.dev/dl/) for two of the hooks. Then run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec prek install
```

## Checks

The tests need `git`, [jq](https://jqlang.org) and [yq](https://github.com/mikefarah/yq). Run both
commands before you push:

```sh
pnpm test
pnpm exec prek run --all-files
```

A change to the check needs a test that fails without it. The check of a pull request comes from
`main`, so your change takes effect only after the merge.

## Slack messages

The job `alert` of [publish.yml](.github/workflows/publish.yml) and of
[security.yml](.github/workflows/security.yml) posts to Slack with
[`permitio/actions/slack-notify`](https://github.com/permitio/actions/tree/main/slack-notify). To
change a message, edit its `config`. With `dry-run: true` the step posts nothing and has the message
in its output `payload`.

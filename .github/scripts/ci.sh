#!/usr/bin/env bash
# Fail unless every job ended as it must for this pull request. A missing job fails too.
set -euo pipefail

: "${JOBS:?}" "${INTO_MAIN:?}" "${IS_FORK:?}"
jq --raw-output 'to_entries[] | "\(.key): \(.value.result)"' <<<"$JOBS"
if ! jq --exit-status --argjson main "$INTO_MAIN" --argjson fork "$IS_FORK" '
  (.check.outputs.release == "true" and ($fork | not)) as $approved
  | map_values(.result) == {
      test: "success",
      tools: "success",
      scan: "success",
      dependencies: "success",
      check: (if $main then "success" else "skipped" end),
      approve: (if $approved then "success" else "skipped" end)
    }' <<<"$JOBS" >/dev/null; then
  echo "::error::A job did not end as it must."
  exit 1
fi

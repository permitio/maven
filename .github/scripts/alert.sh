#!/usr/bin/env bash
# Post a fixed sentence with a link to the run to Slack. The run has the details.
set -euo pipefail

if [[ -z ${WEBHOOK:-} ]]; then
  echo "::error::The Slack webhook is not set, so nobody was told: ${TEXT:?}"
  exit 1
fi
run=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID
jq --null-input --arg text "${TEXT:?}" --arg run "$run" \
  '{text: ":rotating_light: \($text) <\($run)|View the run>"}' |
  curl --fail --silent --show-error --max-time 20 --retry 3 --output /dev/null \
    --header 'Content-Type: application/json' --data-binary @- "$WEBHOOK"

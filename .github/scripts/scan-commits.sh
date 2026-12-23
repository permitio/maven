#!/usr/bin/env bash
# Look for secrets in the commits from SCAN_BASE to SCAN_HEAD, or in all commits without a base.
set -euo pipefail

if [[ $(git rev-parse --is-shallow-repository) != false ]]; then
  echo "::error::The secret scan requires a full checkout." >&2
  exit 2
fi
range=--all
if [[ -n ${SCAN_BASE:-} ]]; then
  for sha in "$SCAN_BASE" "${SCAN_HEAD:?}"; do
    if [[ ! $sha =~ ^[a-f0-9]{40}$ ]] || ! git cat-file -e "$sha^{commit}"; then
      echo "::error::A secret scan endpoint is missing. Check the event and fetch depth." >&2
      exit 2
    fi
  done
  range="$SCAN_BASE..$SCAN_HEAD"
fi

log="$RUNNER_TEMP/gitleaks.log"
status=0
"$RUNNER_TEMP/gitleaks" git --no-banner --redact --config .gitleaks.toml \
  --log-opts="--pretty=medium $range" --exit-code 10 >"$log" 2>&1 || status=$?
# Gitleaks can return success after its git subprocess fails. Require positive scan evidence.
# It counts no commit that only deletes files or changes modes.
if ((status == 0)) && grep -Eq '(^|[^0-9])0 commits scanned' "$log" && ! grep -q 'stderr is not empty' "$log"; then
  added=$(git log --format= --numstat "$range" | awk '$1 > 0 { n++ } END { print n + 0 }')
  if ((added == 0)); then
    echo "No text was added in $range."
    exit 0
  fi
fi
if grep -q 'stderr is not empty' "$log" || ! grep -Eq '[1-9][0-9]* commits? scanned' "$log"; then
  echo "::error::Gitleaks did not scan the commits. Check the checkout and scanner." >&2
  exit 2
fi
case $status in
0) echo "No secrets found in $range." ;;
10)
  echo "::error::Potential secret found. Run gitleaks git --redact --log-opts=$range locally."
  exit 1
  ;;
*)
  echo "::error::Gitleaks failed with exit code $status." >&2
  exit 2
  ;;
esac

#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
#
# Everything that must pass before a change is merged:
#   1. typecheck (node + web projects)
#   2. the whole test suite under Electron's Node (npm run test:db), which
#      includes the secret scan, and, because REQUIRE_SIGNED_COMMITS=1, the
#      check that this branch's commits are all GPG-signed.
# Runs every step even if an earlier one fails, then prints a summary and exits
# non-zero if anything failed.
set -u
cd "$(dirname "$0")/.."

failed=()
step() {
  local name="$1"
  shift
  echo
  echo "=== $name ==="
  if "$@"; then
    results+=("PASS  $name")
  else
    results+=("FAIL  $name")
    failed+=("$name")
  fi
}
results=()

step "typecheck" npm run --silent typecheck
step "tests (full suite, secret scan, signed commits)" env REQUIRE_SIGNED_COMMITS=1 npm run --silent test:db

echo
echo "=== summary ==="
printf '%s\n' "${results[@]}"
if [ "${#failed[@]}" -gt 0 ]; then
  echo
  echo "Not ready to merge: ${#failed[@]} step(s) failed."
  exit 1
fi
echo
echo "All pre-merge checks passed."

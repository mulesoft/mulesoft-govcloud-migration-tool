#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Copies the govcloud-cicd repo into resources/govcloud-cicd/: the copy the CI/CD Setup guide hands out as a zip
# (src/main/cicd/cicdBundle.ts). Run it again after a change to govcloud-cicd, then commit resources/govcloud-cicd/.
#
# Only the repo's files are copied: tracked ones, and new ones git doesn't ignore. Never its secrets folders
# (jenkins/secrets/, Backup_secrets/), the local reference/ code, key files or .env files.
# The GitHub owner of the repo (from its origin URL) becomes the placeholder <owner> everywhere, so the copy names
# no one's account: the guide's govcloud-cicd step has the user put their own.
#
# Usage: scripts/sync-govcloud-cicd.sh <path to the govcloud-cicd repo>
set -euo pipefail
SRC=${1:?usage: scripts/sync-govcloud-cicd.sh <path to the govcloud-cicd repo>}
cd "$(dirname "$0")/.."
DEST=resources/govcloud-cicd

origin=$(git -C "$SRC" remote get-url origin)
OWNER=$(printf '%s\n' "$origin" | sed -nE 's#.*github\.com[:/]([^/]+)/.*#\1#p')
[[ -n $OWNER ]] || { echo "can't read the GitHub owner from origin $origin" >&2; exit 1; }

EXCLUDE='^(Backup_secrets|jenkins/secrets|reference)/|\.(pem|key|p12|jks)$|(^|/)\.env|(^|/)\.DS_Store$'
files=$(git -C "$SRC" ls-files -co --exclude-standard | grep -Ev "$EXCLUDE" || true)
[[ -n $files ]] || { echo "no files found in $SRC" >&2; exit 1; }

rm -rf "$DEST"
mkdir -p "$DEST"
n=0
while IFS= read -r f; do
  [[ -f $SRC/$f ]] || continue   # deleted but not yet committed
  mkdir -p "$DEST/$(dirname "$f")"
  cp -p "$SRC/$f" "$DEST/$f"
  n=$((n + 1))
done <<<"$files"

# The owner becomes <owner> in every text file.
grep -rlIF -- "$OWNER" "$DEST" | while IFS= read -r f; do
  OWNER=$OWNER perl -pi -e 's/\Q$ENV{OWNER}\E/<owner>/g' "$f"
done
if grep -rqIF -- "$OWNER" "$DEST"; then echo "the owner $OWNER is still in $DEST" >&2; exit 1; fi

echo "copied $n files from $SRC into $DEST, with $OWNER as <owner>"

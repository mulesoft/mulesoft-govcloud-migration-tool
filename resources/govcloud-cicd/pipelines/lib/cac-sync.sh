#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# cac-sync (B1.6, B1.6a): turns what `cac sync-source` + `cac seed-target` changed in a migration-cac checkout of <base>
# into one branch and one PR per app, cac/<bg>/<app> (B1_MIGRATION_CAC §6). Run from the central repo root by cac/sync.
#   cac-sync.sh <cac checkout> <owner/repo> <base branch> <true|false dry run> apps <sync log>
#   cac-sync.sh <cac checkout> <owner/repo> <base branch> <true|false dry run> platform <orgs json>
# platform (cac/sync-platform, B1.7 C3): the saved org read (`cac sync-platform --orgs-out`) -> cac.yaml on its own
# branch and PR, cac/_platform, by the same PR rules, except: a closed PR whose branch was deleted gets a new PR (F53).
# The app branches never carry cac.yaml.
# Per app, by its newest PR from cac/<bg>/<app>:
# - open: the branch gets a commit on top (never forced) and the PR a comment.
# - closed without merging: the app is skipped (people said no). Reopening the PR brings it back.
# - merged, or none: the branch restarts from <base>. A leftover branch is replaced with --force-with-lease.
# - source/ files belong to the sync: written, unless only syncedAt changed. target/ files belong to people once they
#   exist: a new proposal for a file already on the branch is not written; the comment shows how the proposal changed.
# - An app `gone` from the source org (sync log) gets one comment on its open PR.
# An error in one app is reported and the loop goes on. Exit: 0 done, 1 some apps failed (listed at the end),
# 3 dry run with changes waiting (commits locally and lists them, pushes nothing).
# Needs GH_TOKEN (github.sh) and git push access (Jenkins gitUsernamePassword). Logs file names, never contents.
set -euo pipefail
cac=$(cd "${1:?cac checkout}" && pwd); repo=${2:?owner/repo}; base=${3:?base branch}; dry=${4:-true}
mode=${5:?apps|platform}; [[ $mode == apps || $mode == platform ]] || { echo "cac-sync: mode is apps or platform, not $mode" >&2; exit 2; }
input=$(cd "$(dirname "${6:?sync log or orgs json}")" && pwd)/$(basename "$6")
here=$(cd "$(dirname "$0")/../.." && pwd)
gh() { bash "$here/pipelines/lib/github.sh" "$@"; }
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
BOT=(-c user.name=govcloud-cicd-bot -c user.email=govcloud-cicd-bot@users.noreply.github.com)
run="[${JOB_NAME:-cac-sync} #${BUILD_NUMBER:-local}](${BUILD_URL:-})"
: > "$W/pending"; : > "$W/failed"

# seed-target's proposal for target file $1 when source folder $2 holds file $3. Run alone in a scratch tree, so the
# proposal before and after this sync follow the same rules.
propose() {
  local t; t=$(mktemp -d "$W/propose.XXXXXX")
  cp cac.yaml "$t/"; mkdir -p "$t/$2"; cp "$3" "$t/$2/app.yaml"
  node "$here/cac/cli.js" seed-target "$t" >/dev/null
  cat "$t/$1" 2>/dev/null || true
}

sync_app() {
  local branch=$1 app bg pr num state url mode old p src ns paths pats notes text
  app=${branch##*/}; bg=${branch#cac/}; bg=${bg%%/*}
  git reset -q --hard; git clean -fdq -- source target
  mapfile -t paths < <(awk -v b="$branch" '$1 == b {print $2}' "$W/branches")
  # A failed lookup stops this app: guessing "no PR" would restart a branch that has one.
  pr=$(gh last-pr "$repo" "$branch" "$base"); read -r num state url <<<"$pr" || true
  if [[ ${state:-} == closed ]]; then
    echo "$branch: skipped, PR #$num was closed without merging ($url). Reopen it to sync this app again."; return
  fi
  old=$(git rev-parse -q --verify "refs/remotes/origin/$branch" || true)
  if [[ ${state:-} == open ]]; then mode=update; git checkout -qB "$branch" "origin/$branch"
  elif [[ -n $old ]]; then mode=restart; git checkout -qB "$branch" "origin/$base"
  else mode=new; git checkout -qB "$branch" "origin/$base"; fi

  : > "$W/kept"
  for p in "${paths[@]}"; do
    if [[ $p == target/* && -e $p ]]; then
      # People's file: kept. Show only how seed-target's proposal moved (before this sync's source vs after).
      src=$(sed -n 's/^source: *//p' "$W/new/$p" | head -1)
      if [[ -n $src ]] && git cat-file -e "HEAD:$src/app.yaml" 2>/dev/null; then
        git show "HEAD:$src/app.yaml" > "$W/old-src"
        propose "$p" "$src" "$W/old-src" > "$W/old-prop"
        ns=$W/new/$src/app.yaml; [[ -f $ns ]] || ns=$src/app.yaml
        propose "$p" "$src" "$ns" > "$W/new-prop"
        cmp -s "$W/old-prop" "$W/new-prop" \
          || { echo "$p"; diff -u --label "$p (proposed before)" --label "$p (proposed now)" "$W/old-prop" "$W/new-prop" || true; } >> "$W/kept"
      fi
      continue
    fi
    # A source file whose only change is syncedAt is not news.
    if [[ $p == source/* && -e $p ]] && cmp -s <(grep -v '^syncedAt:' "$p") <(grep -v '^syncedAt:' "$W/new/$p"); then continue; fi
    mkdir -p "$(dirname "$p")"; cp "$W/new/$p" "$p"
  done
  git add -A -- "${paths[@]}"
  if git diff --cached --quiet; then echo "$branch: already up to date${url:+ ($url)}"; return; fi
  git "${BOT[@]}" commit -qm "CAC sync: $app ($bg)"
  echo "$branch: $mode, $(git diff --shortstat HEAD~1 | sed 's/^ //')"
  git diff --name-status HEAD~1 | sed 's/^/  /'
  [[ ! -s $W/kept ]] || echo "  kept (people's): $(grep -c '^target/' "$W/kept") target file(s) whose proposal changed"
  if [[ $dry != false ]]; then echo "$branch" >> "$W/pending"; return; fi

  if [[ $mode == restart ]]; then
    git push -q --force-with-lease="refs/heads/$branch:$old" origin "HEAD:refs/heads/$branch"
  else
    git push -q origin "HEAD:refs/heads/$branch"
  fi
  # The sync log lines for this app's folders (added/changed/flagged/todo).
  mapfile -t pats < <(printf '%s\n' "${paths[@]%/app.yaml}")
  notes=$(grep -F "${pats[@]/#/-e}" "$log" || true)
  if [[ $mode == update ]]; then
    text="Re-sync by $run: commit $(git rev-parse --short HEAD)."$'\n\n```\n'"$notes"$'\n```'
    if [[ -s $W/kept ]]; then
      text+=$'\n\nThe target files on this branch were kept (people own them). seed-target\'s proposal for them changed like this:\n\n```diff\n'
      text+="$(head -c 50000 "$W/kept")"$'\n```'
    fi
    gh comment "$repo" "$num" "$text" >/dev/null
    echo "$branch: commented on PR #$num"
  else
    text="Source sync for **$app** ($bg) by $run."$'\n\n```\n'"$notes"$'\n```\n\n'
    text+="Before merging: set \`git.url\` (https://github.com/<owner>/<repo>) and replace every \`TODO\` in the target files. "
    text+="Squash-merge (GitHub signs the squash commit on $base). The merge runs cac/apply: the app's jobs and webhook, and an empty Vault placeholder for each new secure key (UNSTABLE until you fill them in Vault)."
    echo "$branch: PR $(gh open-pr "$repo" "$branch" "$base" "CAC: $app ($bg)" "$text")"
  fi
}

# The orgs' BGs, envs and spaces -> cac.yaml on cac/_platform (B1.7 C3). Applied to the branch's own cac.yaml, so
# what people set on an open PR (tier, approvers, defaultSpace) stays. Names and ids only: the diff is printed.
sync_platform() {
  local branch=cac/_platform pr num state url mode old report text
  git reset -q --hard; git clean -fdq -- source target
  pr=$(gh last-pr "$repo" "$branch" "$base"); read -r num state url <<<"$pr" || true
  old=$(git rev-parse -q --verify "refs/remotes/origin/$branch" || true)
  # A closed PR whose branch was deleted: people start over, so a new PR (F53).
  if [[ ${state:-} == closed && -n $old ]]; then
    echo "$branch: skipped, PR #$num was closed without merging ($url). Reopen it, or delete the branch to start a new PR."; return
  fi
  [[ ${state:-} == closed ]] && echo "$branch: PR #$num was closed and its branch deleted: a new PR"
  if [[ ${state:-} == open ]]; then mode=update; git checkout -qB "$branch" "origin/$branch"
  elif [[ -n $old ]]; then mode=restart; git checkout -qB "$branch" "origin/$base"
  else mode=new; git checkout -qB "$branch" "origin/$base"; fi

  node "$here/cac/cli.js" sync-platform . --orgs "$input" > "$W/platform.log"
  report=$(grep -v '^wrote ' "$W/platform.log")
  node "$here/cac/cli.js" validate . > "$W/platform-validate.log" || { cat "$W/platform-validate.log"; return 1; }
  git add -- cac.yaml
  if git diff --cached --quiet; then echo "$branch: cac.yaml already matches the orgs${url:+ ($url)}"; return; fi
  git "${BOT[@]}" commit -qm "CAC sync: platform (business groups, environments, spaces)"
  echo "$branch: $mode, $(git diff --shortstat HEAD~1 | sed 's/^ //')"
  git diff HEAD~1 -- cac.yaml | sed 's/^/  /'
  if [[ $dry != false ]]; then echo "$branch" >> "$W/pending"; return; fi

  if [[ $mode == restart ]]; then
    git push -q --force-with-lease="refs/heads/$branch:$old" origin "HEAD:refs/heads/$branch"
  else
    git push -q origin "HEAD:refs/heads/$branch"
  fi
  if [[ $mode == update ]]; then
    gh comment "$repo" "$num" "Re-sync by $run: commit $(git rev-parse --short HEAD)."$'\n\n```\n'"$report"$'\n```' >/dev/null
    echo "$branch: commented on PR #$num"
  else
    text="Business groups, environments and spaces from both orgs, by $run (docs/B1_7_CAC_PLATFORM.md)."$'\n\n```\n'"$report"$'\n```\n\n'
    text+="Before merging: for each new target env pick \`tier\` (dev or uat; a TODO tier gets no deploy job), set \`approvers\` on prod envs and \`defaultSpace\` (one of its \`spaces\`). "
    text+="\`renamed\` and \`gone\` lines need a person: sync never renames or deletes. Squash-merge; app syncs read the merged cac.yaml."
    echo "$branch: PR $(gh open-pr "$repo" "$branch" "$base" "CAC: platform (business groups, environments, spaces)" "$text")"
  fi
}

# Runs one step in a subshell with errexit, so a failure stops that step only.
guarded() {
  local rc=0
  set +e; ( set -e; "$@" ); rc=$?; set -e
  (( rc == 0 )) || { echo "$2: FAILED (exit $rc), going on with the next app"; echo "$2" >> "$W/failed"; }
}

gone_notice() {
  local p=$1 branch pr num state url marker told
  branch=$(node "$here/cac/cli.js" branches . "$p/app.yaml" | cut -d' ' -f1)
  pr=$(gh last-pr "$repo" "$branch" "$base"); read -r num state url <<<"$pr" || true
  if [[ ${state:-} != open ]]; then echo "$p: gone from the source org (no open PR)"; return; fi
  marker="<!-- cac-sync:gone:$p -->"
  told=$(gh has-comment "$repo" "$num" "$marker")
  if [[ $told == yes ]]; then echo "$p: gone from the source org (PR #$num already told)"; return; fi
  if [[ $dry != false ]]; then echo "$p: gone from the source org, would comment on PR #$num"; echo "$p" >> "$W/pending"; return; fi
  gh comment "$repo" "$num" "$marker"$'\n'"\`$p\` is no longer deployed in the source org (sync by $run). Its source file is kept. Close this PR if the app is not migrating; keep it if it is." >/dev/null
  echo "$p: gone from the source org, commented on PR #$num"
}

cd "$cac"
# A repo with no apps yet has neither folder; git add fails on a missing pathspec.
mkdir -p source target
if [[ $mode == platform ]]; then
  guarded sync_platform cac/_platform
  git reset -q --hard; git checkout -q "$base"
else
  log=$input
  git add -A -- source target
  mapfile -t changed < <(git diff --cached --name-only --diff-filter=AM -- source target)
  git reset -q
  mapfile -t gone < <(sed -n 's/^gone  *//p' "$log")
  if (( ${#changed[@]} == 0 && ${#gone[@]} == 0 )); then echo "cac-sync: the source matches $base, nothing to do"; exit 0; fi

  : > "$W/branches"
  if (( ${#changed[@]} )); then
    node "$here/cac/cli.js" branches . "${changed[@]}" > "$W/branches"
    # Keep the new files, then go back to a clean <base>.
    mkdir -p "$W/new"; tar -cf - "${changed[@]}" | tar -C "$W/new" -xf -
    git reset -q --hard; git clean -fdq -- source target
  fi
  for branch in $(cut -d' ' -f1 "$W/branches" | sort -u); do guarded sync_app "$branch"; done
  git reset -q --hard; git clean -fdq -- source target; git checkout -q "$base"
  for p in "${gone[@]}"; do guarded gone_notice "$p"; done
fi

if [[ -s $W/failed ]]; then echo "cac-sync: $(wc -l < "$W/failed" | tr -d ' ') failed: $(sort -u "$W/failed" | tr '\n' ' ')"; exit 1; fi
if [[ -s $W/pending ]]; then echo "cac-sync: dry run, nothing pushed"; exit 3; fi

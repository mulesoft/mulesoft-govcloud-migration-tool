#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# GitHub helpers for the pipelines (curl + jq). Needs $GH_TOKEN; never prints it.
#   github.sh status  <owner/repo> <sha> <pending|success|failure|error> <context> <description> [target_url]
#   github.sh release <owner/repo> <tag> <sha> <title> <body>     -> creates tag + release; prints the release URL.
#                                                                    A re-run reuses them; a tag on another commit fails.
#   github.sh comment <owner/repo> <issue/PR number> <body>
#   github.sh open-pr <owner/repo> <head branch> <base branch> <title> <body> [true|false draft]
#                                                                    -> prints the PR URL (reuses an open one)
#   github.sh last-pr <owner/repo> <head branch> <base branch>                -> "<number> <open|closed|merged> <url>" of the
#                                                                    newest PR from that branch, or nothing
#   github.sh has-comment <owner/repo> <issue/PR number> <marker>  -> "yes" if a comment contains <marker>, else "no"
#   github.sh put-file <owner/repo> <branch> <path> <local file> <message>     -> commits the file; prints the commit SHA.
#                                                                    Unsigned with a PAT; a GitHub App token makes them Verified (F33).
#   github.sh commit <owner/repo> <ref>                           -> "<sha> <first parent sha>" | "missing"
#   github.sh compare <owner/repo> <base> <head>                  -> identical | ahead | behind | diverged (head vs base)
#   github.sh release-commit <owner/repo> <base sha> <path> <local file> <message> <tag> [new|move]
#                                                                    -> commit on top of base, tagged <tag>, on no branch; prints its SHA
#   github.sh ensure-hook <owner/repo> <relay url file> <token file> <hmac file> <events> <true|false rewrite> <true|false dry run>
#                                                                    -> the repo's one webhook (B5 §7): <relay>?token=<token>,
#                                                                    <events> (comma-separated), the HMAC secret. Prints the plan,
#                                                                    never the URL, token or secret. A hook that already matches
#                                                                    is left alone (no write, no ping) unless rewrite is true.
#   github.sh latest-tag <owner/repo>                             -> the highest vX.Y.Z tag, or nothing (release catch-up)
#   github.sh branches <owner/repo> <prefix>                      -> the branch names starting with <prefix>, one per line
#   github.sh file <owner/repo> <ref> <path> <local file>         -> the file at <ref> into <local file>; "missing" if none
#   github.sh ensure-branch <owner/repo> <branch> <sha>           -> "created" (the branch at <sha>) | "exists <its sha>"
#   github.sh commit-files <owner/repo> <branch> <base sha> <dir> <message> <path>...
#                                                                    -> one commit of the text files <dir>/<path> on top of <base sha>;
#                                                                    <branch> is created at it, or moved to it only if it is still at
#                                                                    <base sha> (never forced). Prints the commit SHA.
set -euo pipefail
GITHUB_API="${GITHUB_API:-https://api.github.com}"

die() { echo "github.sh: $*" >&2; exit 1; }

# The token goes through a 0600 header file, so it never appears in a process list.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# api_code <method> <path> [json-body | @file] -> HTTP code on stdout, body in $TMP/body
api_code() {
  : "${GH_TOKEN:?not set}"
  [[ -f $TMP/auth ]] || (umask 077; printf 'Authorization: Bearer %s\n' "$GH_TOKEN" > "$TMP/auth")
  : > "$TMP/body"
  curl -sS -o "$TMP/body" -w '%{http_code}' -X "$1" "$GITHUB_API$2" \
    -H @"$TMP/auth" -H 'Accept: application/vnd.github+json' \
    -H 'X-GitHub-Api-Version: 2022-11-28' ${3:+-d "$3"} || die "$1 $2: network error"
}
err_text() { jq -r '[.message, (.errors[]?.message // .errors[]?.code // empty)] | map(select(.)) | join(": ")' "$TMP/body" 2>/dev/null; }

# api <method> <path> [json-body] -> response body on stdout; dies on HTTP >= 300
api() {
  local code; code=$(api_code "$@")
  (( code < 300 )) || die "$1 $2: HTTP $code $(err_text)"
  cat "$TMP/body"
}

cmd_status() {
  local repo=${1:?repo} sha=${2:?sha} state=${3:?state} context=${4:?context} desc=${5:?description} url=${6:-}
  [[ $state =~ ^(pending|success|failure|error)$ ]] || die "bad state: $state"
  local body
  body=$(jq -n --arg s "$state" --arg c "$context" --arg d "${desc:0:140}" --arg u "$url" \
    '{state:$s, context:$c, description:$d} + (if $u == "" then {} else {target_url:$u} end)')
  api POST "/repos/$repo/statuses/$sha" "$body" >/dev/null
  echo "status: $context = $state on ${sha:0:7}"
}

cmd_release() {
  local repo=${1:?repo} tag=${2:?tag} sha=${3:?sha} title=${4:?title} notes=${5:?body} code at
  code=$(api_code GET "/repos/$repo/commits/$tag")
  if [[ $code == 200 ]]; then
    at=$(jq -r .sha "$TMP/body")
    [[ $at == "$sha" ]] || die "tag $tag is on ${at:0:7}, not ${sha:0:7}: that version belongs to other code"
    code=$(api_code GET "/repos/$repo/releases/tags/$tag")
    [[ $code == 200 ]] && { jq -r .html_url "$TMP/body"; return; }
  fi
  # GitHub creates the tag at target_commitish when it doesn't exist yet.
  api POST "/repos/$repo/releases" "$(jq -n --arg t "$tag" --arg s "$sha" --arg n "$title" --arg b "$notes" \
    '{tag_name:$t, target_commitish:$s, name:$n, body:$b}')" | jq -r .html_url
}

cmd_comment() {
  local repo=${1:?repo} num=${2:?number} text=${3:?body}
  api POST "/repos/$repo/issues/$num/comments" "$(jq -n --arg b "$text" '{body:$b}')" | jq -r .html_url
}

cmd_open_pr() {
  local repo=${1:?repo} head=${2:?head} base=${3:?base} title=${4:?title} text=${5:?body} draft=${6:-false}
  local url
  [[ $draft =~ ^(true|false)$ ]] || die "bad draft: $draft"
  url=$(api GET "/repos/$repo/pulls?head=${repo%%/*}:$head&base=$base&state=open" | jq -r '.[0].html_url // empty')
  [[ -n $url ]] && { echo "$url"; return; }
  api POST "/repos/$repo/pulls" "$(jq -n --arg t "$title" --arg h "$head" --arg b "$base" --arg d "$text" --arg dr "$draft" \
    '{title:$t, head:$h, base:$b, body:$d, draft:($dr == "true")}')" | jq -r .html_url
}

cmd_last_pr() {
  local repo=${1:?repo} head=${2:?head} base=${3:?base}
  api GET "/repos/$repo/pulls?head=${repo%%/*}:$head&base=$base&state=all&sort=created&direction=desc&per_page=1" \
    | jq -r '.[0] // empty | "\(.number) \(if .state == "open" then "open" elif .merged_at then "merged" else "closed" end) \(.html_url)"'
}

cmd_has_comment() {
  local repo=${1:?repo} num=${2:?number} marker=${3:?marker}
  api GET "/repos/$repo/issues/$num/comments?per_page=100" | MARK=$marker jq -r 'if any(.[]; .body | contains(env.MARK)) then "yes" else "no" end'
}

cmd_put_file() {
  local repo=${1:?repo} branch=${2:?branch} path=${3:?path} file=${4:?local file} msg=${5:?message} blob
  [[ -f $file ]] || die "missing $file"
  # The current blob SHA: GitHub refuses the commit if the file changed on the branch since.
  blob=$(api GET "/repos/$repo/contents/$path?ref=$branch" | jq -r .sha)
  api PUT "/repos/$repo/contents/$path" "$(jq -n --rawfile c "$file" --arg m "$msg" --arg b "$branch" --arg s "$blob" \
    '{message:$m, content:($c | @base64), branch:$b, sha:$s}')" | jq -r .commit.sha
}

cmd_commit() {
  local repo=${1:?repo} ref=${2:?ref} code
  code=$(api_code GET "/repos/$repo/commits/$ref")
  case $code in
    200) jq -r '"\(.sha) \(.parents[0].sha // "-")"' "$TMP/body" ;;
    404|422) echo missing ;;
    *) die "GET commit $ref: HTTP $code $(err_text)" ;;
  esac
}

cmd_compare() {
  local repo=${1:?repo} base=${2:?base} head=${3:?head}
  api GET "/repos/$repo/compare/$base...$head" | jq -r .status
}

cmd_latest_tag() {
  local repo=${1:?repo}
  api GET "/repos/$repo/git/matching-refs/tags/v?per_page=100" | jq -r '[.[].ref | ltrimstr("refs/tags/") | select(test("^v[0-9]+\\.[0-9]+\\.[0-9]+$"))]
    | sort_by(ltrimstr("v") | split(".") | map(tonumber)) | last // empty'
}

cmd_branches() {
  local repo=${1:?repo} prefix=${2:?prefix}
  api GET "/repos/$repo/git/matching-refs/heads/$prefix?per_page=100" | jq -r '.[].ref | ltrimstr("refs/heads/")'
}

cmd_file() {
  local repo=${1:?repo} ref=${2:?ref} path=${3:?path} out=${4:?local file} code
  code=$(api_code GET "/repos/$repo/contents/$path?ref=$ref")
  case $code in
    200) jq -r .content "$TMP/body" | base64 -d > "$out" ;;
    404) echo missing ;;
    *) die "GET $path at $ref: HTTP $code $(err_text)" ;;
  esac
}

cmd_ensure_branch() {
  local repo=${1:?repo} branch=${2:?branch} sha=${3:?sha} code
  code=$(api_code GET "/repos/$repo/git/ref/heads/$branch")
  case $code in
    200) echo "exists $(jq -r .object.sha "$TMP/body")" ;;
    404) api POST "/repos/$repo/git/refs" "$(jq -n --arg r "refs/heads/$branch" --arg s "$sha" '{ref:$r, sha:$s}')" >/dev/null
         echo created ;;
    *) die "GET branch $branch: HTTP $code $(err_text)" ;;
  esac
}

# Job 1's commit (G4): several files in one commit, and a new branch that has it from its first push, so the push
# that creates the branch is the only one. The Contents API (put-file) makes one commit per file.
cmd_commit_files() {
  local repo=${1:?repo} branch=${2:?branch} base=${3:?base sha} dir=${4:?dir} msg=${5:?message}; shift 5
  local p tree sha code at
  (( $# )) || die "commit-files: no files"
  tree=$(api GET "/repos/$repo/git/commits/$base" | jq -r .tree.sha)
  # A changed file keeps its mode in the base tree.
  api GET "/repos/$repo/git/trees/$tree?recursive=1" > "$TMP/tree.json"
  echo '[]' > "$TMP/entries.json"
  for p in "$@"; do
    [[ -f $dir/$p ]] || die "missing $dir/$p"
    jq -c --arg p "$p" --rawfile c "$dir/$p" --slurpfile t "$TMP/tree.json" \
      '. + [{path:$p, type:"blob", content:$c, mode:([$t[0].tree[] | select(.path == $p) | .mode][0] // "100644")}]' \
      "$TMP/entries.json" > "$TMP/next.json"
    mv "$TMP/next.json" "$TMP/entries.json"
  done
  jq -c --arg b "$tree" '{base_tree:$b, tree:.}' "$TMP/entries.json" > "$TMP/new-tree.json"
  tree=$(api POST "/repos/$repo/git/trees" "@$TMP/new-tree.json" | jq -r .sha)
  sha=$(api POST "/repos/$repo/git/commits" "$(jq -n --arg m "$msg" --arg t "$tree" --arg p "$base" \
    '{message:$m, tree:$t, parents:[$p]}')" | jq -r .sha)
  code=$(api_code GET "/repos/$repo/git/ref/heads/$branch")
  case $code in
    404) api POST "/repos/$repo/git/refs" "$(jq -n --arg r "refs/heads/$branch" --arg s "$sha" '{ref:$r, sha:$s}')" >/dev/null ;;
    200) at=$(jq -r .object.sha "$TMP/body")
         [[ $at == "$base" ]] || die "$branch moved to ${at:0:7} since ${base:0:7} (someone pushed): the branch is left as it is, re-run"
         api PATCH "/repos/$repo/git/refs/heads/$branch" "$(jq -n --arg s "$sha" '{sha:$s, force:false}')" >/dev/null ;;
    *) die "GET branch $branch: HTTP $code $(err_text)" ;;
  esac
  echo "$sha"
}

# The release commit is not added to any branch (V1 §4): its parent is <base sha>, and only the tag points to it.
# The Contents API commits onto a branch only, so it goes through a scratch branch
# release-<tag> that is deleted afterwards. move = point an existing, unreleased tag at the new commit.
cmd_release_commit() {
  local repo=${1:?repo} base=${2:?base sha} path=${3:?path} file=${4:?local file} msg=${5:?message} tag=${6:?tag} mode=${7:-new}
  local scratch="release-$tag" code sha
  [[ $mode =~ ^(new|move)$ ]] || die "bad mode: $mode"
  [[ -f $file ]] || die "missing $file"
  if [[ $mode == move ]]; then
    code=$(api_code GET "/repos/$repo/releases/tags/$tag")
    [[ $code == 404 ]] || die "tag $tag has a GitHub release (HTTP $code): not moving it"
  fi
  code=$(api_code DELETE "/repos/$repo/git/refs/heads/$scratch")   # left over from a failed run
  [[ $code =~ ^(204|404|422)$ ]] || die "DELETE branch $scratch: HTTP $code $(err_text)"
  api POST "/repos/$repo/git/refs" "$(jq -n --arg r "refs/heads/$scratch" --arg s "$base" '{ref:$r, sha:$s}')" >/dev/null
  sha=$(cmd_put_file "$repo" "$scratch" "$path" "$file" "$msg")
  if [[ $mode == new ]]; then
    api POST "/repos/$repo/git/refs" "$(jq -n --arg r "refs/tags/$tag" --arg s "$sha" '{ref:$r, sha:$s}')" >/dev/null
  else
    api PATCH "/repos/$repo/git/refs/tags/$tag" "$(jq -n --arg s "$sha" '{sha:$s, force:true}')" >/dev/null
  fi
  code=$(api_code DELETE "/repos/$repo/git/refs/heads/$scratch")
  [[ $code == 204 ]] || echo "github.sh: could not delete branch $scratch (HTTP $code); delete it by hand" >&2
  echo "$sha"
}

# One webhook per repo (B5 §7): every hook whose URL starts with the relay is ours. None: create one; else update
# the first and report the others. The URL holds the token and the body the HMAC secret, so the body goes through a
# 0600 file, not an argument. GitHub never returns the secret (it shows "********"), so a hook with one is taken as
# right; rewrite=true writes every hook again (after a webhook-hmac or token rotation).
cmd_ensure_hook() {
  local repo=${1:?repo} relay_file=${2:?relay url file} token_file=${3:?token file} hmac_file=${4:?hmac file}
  local events=${5:?events, e.g. push,pull_request} rewrite=${6:-false} dry=${7:-true} relay token ids id code why
  local f; for f in "$relay_file" "$token_file" "$hmac_file"; do [[ -r $f ]] || die "missing $f"; done
  relay=$(tr -d '[:space:]' < "$relay_file"); token=$(tr -d '[:space:]' < "$token_file")
  [[ $relay =~ ^https://[^?#[:space:]]+$ ]] || die "$relay_file: not an https URL without query"
  [[ $token =~ ^[0-9a-f]{32,}$ ]] || die "$token_file: not a hex token"
  [[ $(tr -d '[:space:]' < "$hmac_file") =~ ^[0-9a-f]{32,}$ ]] || die "$hmac_file: not a hex secret"
  [[ $events =~ ^[a-z_]+(,[a-z_]+)*$ ]] || die "bad events: $events"
  ids=$(api GET "/repos/$repo/hooks?per_page=100" | RELAY=$relay jq -r '.[] | select(.config.url // "" | startswith(env.RELAY)) | .id')
  id=${ids%%$'\n'*}
  (umask 077; HOOK_URL="$relay?token=$token" HMAC=$(tr -d '[:space:]' < "$hmac_file") EV=$events jq -n \
    '{config: {url: env.HOOK_URL, content_type: "json", insecure_ssl: "0", secret: env.HMAC},
      events: (env.EV | split(",")), active: true}' > "$TMP/hook.json")
  if [[ -z $id ]]; then
    echo "$repo: create the webhook ($events) to the relay"
  else
    [[ $ids == "$id" ]] || echo "$repo: more webhooks to the relay, delete them by hand: $(tr '\n' ' ' <<<"${ids#*$'\n'}")"
    # Same URL (token included), events, content type and active, and a secret set: nothing to change, no ping.
    api GET "/repos/$repo/hooks/$id" > "$TMP/cur.json"
    why=$(jq -r --slurpfile want "$TMP/hook.json" '$want[0] as $w | [
        (if .config.url != $w.config.url then "URL" else empty end),
        (if .config.content_type != $w.config.content_type then "content type" else empty end),
        (if (.events | sort) != ($w.events | sort) then "events" else empty end),
        (if .active != $w.active then "inactive" else empty end),
        (if (.config.secret // "") == "" then "no secret" else empty end)] | join(", ")' "$TMP/cur.json")
    if [[ -z $why && $rewrite != true ]]; then echo "$repo: webhook $id up to date"; return; fi
    echo "$repo: update webhook $id (${why:-rewrite}) -> $events, the relay URL with its token, the HMAC secret"
  fi
  [[ $dry == false ]] || { echo "$repo: dry run, nothing changed"; return; }
  if [[ -z $id ]]; then
    id=$(api POST "/repos/$repo/hooks" "@$TMP/hook.json" | jq -r .id)
  else
    api PATCH "/repos/$repo/hooks/$id" "@$TMP/hook.json" >/dev/null
  fi
  code=$(api_code POST "/repos/$repo/hooks/$id/pings")
  [[ $code == 204 ]] || die "ping webhook $id: HTTP $code $(err_text)"
  echo "$repo: webhook $id set, ping sent (Jenkins answers it 200 with no job triggered)"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  status)  cmd_status "$@" ;;
  release) cmd_release "$@" ;;
  comment) cmd_comment "$@" ;;
  open-pr) cmd_open_pr "$@" ;;
  last-pr) cmd_last_pr "$@" ;;
  has-comment) cmd_has_comment "$@" ;;
  put-file) cmd_put_file "$@" ;;
  commit)  cmd_commit "$@" ;;
  compare) cmd_compare "$@" ;;
  release-commit) cmd_release_commit "$@" ;;
  ensure-hook) cmd_ensure_hook "$@" ;;
  latest-tag) cmd_latest_tag "$@" ;;
  branches) cmd_branches "$@" ;;
  file)    cmd_file "$@" ;;
  ensure-branch) cmd_ensure_branch "$@" ;;
  commit-files) cmd_commit_files "$@" ;;
  *) die "usage: github.sh status|release|comment|open-pr|last-pr|has-comment|put-file|commit|compare|release-commit|ensure-hook|latest-tag|branches|file|ensure-branch|commit-files ..." ;;
esac

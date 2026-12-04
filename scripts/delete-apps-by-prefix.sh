#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Deletes Mule applications whose name starts with one of the given prefixes from one
# Anypoint organization + environment: CloudHub 2.0 deployments and CloudHub 1.0 apps.
#
# DRY RUN BY DEFAULT: it only lists what would be deleted. Pass --yes to delete.
# Deleting an application is permanent.
#
# Usage:
#   ANYPOINT_TOKEN=<bearer token> ./scripts/delete-apps-by-prefix.sh \
#     --org <orgId> --env <envId> [--host stgx.anypoint.mulesoft.com] \
#     [--prefix slt --prefix pbo] [--yes]
#
# The token is read from the environment (never a flag, so it stays out of shell history
# and `ps`). Needs curl and jq.

set -euo pipefail

HOST="anypoint.mulesoft.com"
ORG="" ENV_ID="" YES=0
PREFIXES=()
EXCLUDES=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --org) ORG="$2"; shift 2 ;;
    --env) ENV_ID="$2"; shift 2 ;;
    --host) HOST="$2"; shift 2 ;;
    --prefix) PREFIXES+=("$2"); shift 2 ;;
    --exclude) EXCLUDES+=("$2"); shift 2 ;;
    --exclude-file) # one app name or id per line; blank lines and # comments are ignored
      while IFS= read -r line; do line="${line%%#*}"; line="${line//[[:space:]]/}"; [[ -n "$line" ]] && EXCLUDES+=("$line"); done <"$2"
      shift 2 ;;
    --yes) YES=1; shift ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ ${#PREFIXES[@]} -eq 0 ]] && PREFIXES=(slt pbo)
[[ -z "$ORG" || -z "$ENV_ID" ]] && { echo "--org and --env are required" >&2; exit 2; }
[[ -z "${ANYPOINT_TOKEN:-}" ]] && { echo "Set ANYPOINT_TOKEN" >&2; exit 2; }
command -v jq >/dev/null || { echo "jq is required" >&2; exit 2; }

BASE="https://$HOST"
AUTH=(-H "Authorization: Bearer $ANYPOINT_TOKEN")

# jq filter: name starts with any prefix (case-insensitive).
FILTER=$(printf '%s\n' "${PREFIXES[@]}" | jq -R . | jq -sc 'map(ascii_downcase)')
# Apps never deleted: exact app name (case-insensitive) or id.
if [[ ${#EXCLUDES[@]} -gt 0 ]]; then EXCL=$(printf '%s\n' "${EXCLUDES[@]}" | jq -R . | jq -sc 'map(ascii_downcase)'); else EXCL='[]'; fi

api() { # method path [extra curl args...] -> body on stdout, fails on HTTP >= 400
  local method="$1" path="$2"; shift 2
  curl -sS --fail-with-body -X "$method" "${AUTH[@]}" "$@" "$BASE$path"
}

echo "Org $ORG, env $ENV_ID on $HOST; prefixes: ${PREFIXES[*]}; excluded: ${#EXCLUDES[@]}"
[[ $YES -eq 1 ]] || echo "(dry run: nothing is deleted without --yes)"

# Reads one listing; prints the failure (HTTP status and body) instead of treating it as empty.
fetch() { # name path [extra curl args...] -> body on stdout; returns 1 on failure
  local name="$1" path="$2"; shift 2
  local out code
  out=$(curl -sS -w '\n%{http_code}' "${AUTH[@]}" "$@" "$BASE$path") || { echo "$name: request failed" >&2; return 1; }
  code="${out##*$'\n'}"; out="${out%$'\n'*}"
  if [[ "$code" != 2* ]]; then echo "$name: HTTP $code ${out:0:300}" >&2; return 1; fi
  printf '%s' "$out"
}

CH2_PATH="/amc/application-manager/api/v2/organizations/$ORG/environments/$ENV_ID/deployments"
CH1_HEADERS=(-H "X-ANYPNT-ORG-ID: $ORG" -H "X-ANYPNT-ENV-ID: $ENV_ID")
PAGE=100

# All CH2 deployments, page by page (limit/offset), as a JSON array. Stops on an empty page
# or when the reported total is reached.
list_ch2() {
  local offset=0 all='[]' body items n total
  while :; do
    body=$(fetch "CH2 deployments (offset $offset)" "$CH2_PATH?limit=$PAGE&offset=$offset") || return 1
    items=$(jq -c '(.items // .)' <<<"$body")
    n=$(jq 'length' <<<"$items")
    total=$(jq -r '.total // empty' <<<"$body")
    all=$(jq -c --argjson a "$all" --argjson b "$items" -n '$a + $b')
    offset=$((offset + n))
    [[ $n -eq 0 || ( -n "$total" && $offset -ge $total ) || ( -z "$total" && $n -lt $PAGE ) ]] && break
  done
  printf '%s' "$all"
}

failed=0
for round in 1 2 3 4 5 6 7 8 9 10; do
  ch2="" ch1=""
  if all=$(list_ch2); then
    echo "CH2: $(jq 'length' <<<"$all") deployment(s) in the environment"
    jq -r '.[0:50][] | "     " + (.name // .id // "?")' <<<"$all"
    ch2=$(jq -r --argjson p "$FILTER" --argjson e "$EXCL" \
      '.[] | select(((.name // "") | ascii_downcase) as $n | (.id // "") as $i | any($p[]; . as $x | $n | startswith($x)) and (any($e[]; . == $n or . == $i) | not)) | [.id, .name] | @tsv' <<<"$all")
  fi
  if body=$(fetch "CH1 applications" "/cloudhub/api/applications" "${CH1_HEADERS[@]}"); then
    echo "CH1: $(jq -r 'length' <<<"$body") application(s) in the environment"
    jq -r '.[0:50][] | "     " + (.domain // .name // "?")' <<<"$body"
    ch1=$(jq -r --argjson p "$FILTER" --argjson e "$EXCL" \
      '.[] | (.domain // .name) as $d | ($d | ascii_downcase) as $n | select(any($p[]; . as $x | $n | startswith($x)) and (any($e[]; . == $n) | not)) | $d' <<<"$body")
  fi

  [[ -z "$ch2" && -z "$ch1" ]] && { echo "No more matching applications."; break; }

while IFS=$'\t' read -r id name; do
  [[ -z "$id" ]] && continue
  if [[ $YES -eq 1 ]]; then
    if api DELETE "$CH2_PATH/$id" >/dev/null; then echo "deleted  CH2  $name ($id)"; else echo "FAILED   CH2  $name ($id)" >&2; failed=$((failed+1)); fi
  else
    echo "would delete  CH2  $name ($id)"
  fi
done <<<"$ch2"

while IFS= read -r domain; do
  [[ -z "$domain" ]] && continue
  if [[ $YES -eq 1 ]]; then
    if api DELETE "/cloudhub/api/applications/$domain" "${CH1_HEADERS[@]}" >/dev/null; then echo "deleted  CH1  $domain"; else echo "FAILED   CH1  $domain" >&2; failed=$((failed+1)); fi
  else
    echo "would delete  CH1  $domain"
  fi
done <<<"$ch1"

  [[ $YES -eq 1 && $failed -eq 0 ]] || break   # dry run: one pass; a failed delete stops the retries
done

[[ $failed -eq 0 ]] || { echo "$failed deletion(s) failed" >&2; exit 1; }

#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Vault helpers for the pipelines (curl + jq; B5 §5). Never prints a token or a secret value; values are read in-process
# only to tell "empty" from "filled in", or by fetch into a 0600 file.
# Env: VAULT_ADDR (http://vault:8200), VAULT_MOUNT (govcloud), VAULT_TOKEN_FILE (the token; written by login).
#   secrets.sh login                       AppRole login with $VAULT_ROLE_ID / $VAULT_SECRET_ID -> $VAULT_TOKEN_FILE (0600)
#   secrets.sh keys <path>                 the key names of <mount>/<path>, one per line (none if it doesn't exist)
#   secrets.sh ensure-keys <path> <key>... adds the missing keys as "" (never changes a value);
#                                          prints "<path>: 2 keys, 1 added, 1 empty"
#   secrets.sh check <path> <key>...       names only; exit 1 if a key is missing or empty
#   secrets.sh fetch <out.json> <path> <key>...
#                                          merges the values into <out.json> ({property: value}, 0600; call it once per
#                                          path); exit 1 if a key is missing or empty
#   secrets.sh revoke                      revokes the token and deletes $VAULT_TOKEN_FILE
#   secrets.sh apply <vault-plan.json> <logins.json> <true|false rotate> <true|false dry run>
#                                          cac/apply's Vault stage: the AppRoles (env-read), the placeholders, and a login
#                                          for every role that has none (rotate: for every role) into <logins.json> (0600).
#                                          Deletes the AppRoles of envs that left the CAC (their data stays).
#                                          Exit 3 = done, but keys are waiting for values. On any other failure,
#                                          <logins.json> holds the logins issued so far (destroy-logins).
#   secrets.sh destroy-logins <logins.json> destroys the logins in the file (cac/apply, when Jenkins could not store them:
#                                          the next run issues new ones)
set -euo pipefail
VAULT_ADDR="${VAULT_ADDR:-http://vault:8200}"
VAULT_MOUNT="${VAULT_MOUNT:-govcloud}"

die() { echo "secrets.sh: $*" >&2; exit 1; }

# The token goes through a 0600 header file, so it never appears in a process list.
umask 077
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
HDR=$TMP/auth

use_token() {
  [[ -s ${VAULT_TOKEN_FILE:?not set} ]] || die "no token in \$VAULT_TOKEN_FILE (secrets.sh login)"
  printf 'X-Vault-Token: %s\n' "$(<"$VAULT_TOKEN_FILE")" > "$HDR"
}

# vc <method> <path> [json] [content type] -> sets CODE and BODY. The JSON goes on stdin; BODY stays in memory.
vc() {
  local out
  [[ -f $HDR ]] || use_token
  out=$(printf '%s' "${3:-}" | curl -sS -H @"$HDR" -X "$1" -w '\n%{http_code}' \
    ${3:+-H "Content-Type: ${4:-application/json}" --data-binary @-} "$VAULT_ADDR/v1/$2") || die "$1 $2: network error"
  CODE=${out##*$'\n'}; BODY=${out%$'\n'*}
}
err_text() { printf '%s' "$BODY" | jq -r '.errors // [] | join("; ")' 2>/dev/null; }
ok() { (( CODE < 300 )) || die "$1: HTTP $CODE $(err_text)"; }
js() { printf '%s' "$BODY" | jq "$@"; }

cmd_login() {
  local out code
  : "${VAULT_ROLE_ID:?not set}" "${VAULT_SECRET_ID:?not set}"
  out=$(jq -n '{role_id: env.VAULT_ROLE_ID, secret_id: env.VAULT_SECRET_ID}' \
    | curl -sS -X POST -w '\n%{http_code}' -H 'Content-Type: application/json' --data-binary @- \
      "$VAULT_ADDR/v1/auth/approle/login") || die "login: network error (Vault at $VAULT_ADDR sealed or down?)"
  code=${out##*$'\n'}; out=${out%$'\n'*}
  (( code < 300 )) || die "login: HTTP $code $(printf '%s' "$out" | jq -r '.errors // [] | join("; ")' 2>/dev/null)"
  printf '%s' "$out" | jq -j .auth.client_token > "${VAULT_TOKEN_FILE:?not set}"
  chmod 600 "$VAULT_TOKEN_FILE"
  echo "vault: logged in ($(printf '%s' "$out" | jq -r '.auth.metadata.role_name // "?"'), $(printf '%s' "$out" | jq -r .auth.lease_duration)s)"
}

cmd_revoke() {
  [[ -s ${VAULT_TOKEN_FILE:-} ]] || return 0
  vc POST auth/token/revoke-self
  rm -f "$VAULT_TOKEN_FILE"
  (( CODE < 300 )) && echo "vault: token revoked" || echo "secrets.sh: revoke: HTTP $CODE (the token expires by itself)" >&2
}

# read_secret <path> -> CODE (200 / 404) and BODY. A deleted latest version is an error: it needs a person.
read_secret() {
  vc GET "$VAULT_MOUNT/data/$1"
  case $CODE in
    200) ;;
    404) [[ $(js -r '.data.metadata.version // 0') == 0 ]] \
           || die "$1: its latest version is deleted in Vault; undelete or destroy it there first" ;;
    *) die "read $1: HTTP $CODE $(err_text)" ;;
  esac
}

cmd_keys() {
  local path=${1:?path}
  read_secret "$path"
  [[ $CODE == 200 ]] && js -r '.data.data // {} | keys[]'
  return 0
}

names() { printf '%s\n' "$@" | jq -R . | jq -sc 'unique'; }   # names <key>... -> a JSON list

# survey <path> <key>... -> after read_secret: WANT, MISSING (JSON lists), EMPTY (count of the listed keys that are
# missing or ""). Only names leave jq.
survey() {
  local path=$1; shift
  WANT=$(names "$@")
  read_secret "$path"
  [[ $CODE == 200 ]] || BODY='{"data": {"data": {}, "metadata": {"version": 0}}}'
  MISSING=$(js -c --argjson w "$WANT" '(.data.data // {}) as $d | $w | map(select(. as $k | $d | has($k) | not))')
  EMPTY=$(js -r --argjson w "$WANT" '(.data.data // {}) as $d | $w | map(select(($d[.] // "") == "")) | length')
}

# ensure <path> <dry> <key>... -> one line; sets EMPTY.
ensure() {
  local path=$1 dry=$2 ver n body try
  shift 2
  for try in 1 2 3; do
    survey "$path" "$@"
    ver=$(js -r .data.metadata.version); n=$(jq -r length <<<"$MISSING")
    if (( n == 0 )); then echo "  $path: $# key(s), 0 added, $EMPTY empty"; return; fi
    if [[ $dry == true ]]; then echo "  $path: $# key(s), $n to add, $EMPTY empty"; return; fi
    # cas: create only while it doesn't exist (0), patch only the version just read. Never a full write (no update).
    body=$(jq -nc --argjson m "$MISSING" --argjson v "$ver" '{options: {cas: $v}, data: ($m | map({(.): ""}) | add)}')
    if (( ver == 0 )); then vc POST "$VAULT_MOUNT/data/$path" "$body"
    else vc PATCH "$VAULT_MOUNT/data/$path" "$body" application/merge-patch+json; fi
    if (( CODE < 300 )); then echo "  $path: $# key(s), $n added, $EMPTY empty"; return; fi
    [[ $(err_text) == *check-and-set* ]] || die "write $path: HTTP $CODE $(err_text)"
  done
  die "write $path: changed by someone else 3 times in a row; run again"
}

cmd_ensure_keys() {
  local path=${1:?path}; shift; (( $# )) || die "ensure-keys: no keys"
  ensure "$path" false "$@"
}

# require <path> <key>...: exits 1 with the names if a listed key is missing or "". Leaves BODY for fetch.
require() {
  local path=$1 gap; shift
  survey "$path" "$@"
  (( EMPTY == 0 )) && return
  gap=$(js -r --argjson w "$WANT" '(.data.data // {}) as $d | $w | map(select(($d[.] // "") == "")) | join(", ")')
  echo "$path: missing or empty: $gap (fill them in Vault)" >&2
  exit 1
}

cmd_check() {
  local path=${1:?path}; shift; (( $# )) || die "check: no keys"
  require "$path" "$@"
  echo "$path: $# key(s) filled in"
}

cmd_fetch() {
  local out=${1:?out.json} path=${2:?path}; shift 2; (( $# )) || die "fetch: no keys"
  require "$path" "$@"
  [[ -s $out ]] || echo '{}' > "$out"
  js -c --argjson w "$WANT" --slurpfile cur "$out" \
    '$cur[0] + (.data.data | with_entries(select(.key as $k | $w | index($k))))' > "$TMP/fetch"
  cat "$TMP/fetch" > "$out"; rm -f "$TMP/fetch"; chmod 600 "$out"
  echo "$path: $# value(s) fetched"
}

# --- cac/apply ----------------------------------------------------------------------------------------------------------
SECS='def secs: if type == "number" then . else capture("^(?<n>[0-9]+)(?<u>[smhd]?)$") | (.n | tonumber) * {"": 1, s: 1, m: 60, h: 3600, d: 86400}[.u] end;'

# login_new <name> <tier> -> appends {name, tier, role_id, secret_id, accessor} to $LOGINS and $LOGINS_FILE (0600: umask)
login_new() {
  local rid sid acc
  vc GET "auth/approle/role/$1/role-id"; ok "role-id $1"; rid=$(js -r .data.role_id)
  vc POST "auth/approle/role/$1/secret-id" '{}'; ok "secret-id $1"
  sid=$(js -r .data.secret_id); acc=$(js -r .data.secret_id_accessor)
  # Written after every login, so a run that fails later still knows what it issued (destroy-logins).
  N=$1 T=$2 R=$rid S=$sid A=$acc jq -c '. + [{name: env.N, tier: env.T, role_id: env.R, secret_id: env.S, accessor: env.A}]' \
    <<<"$LOGINS" > "$LOGINS_FILE"
  LOGINS=$(<"$LOGINS_FILE")
}

cmd_apply() {
  local plan=${1:?vault-plan.json} logins=${2:?logins.json} rotate=${3:-false} dry=${4:-true}
  local i n name tier role want cur state accs a verb waiting=0 wpaths=0 known
  [[ -r $plan ]] || die "missing $plan"
  [[ $(jq -r '.backend // "vault"' "$plan") == vault ]] || die "cac.yaml secrets.backend is $(jq -r .backend "$plan"); this secrets.sh is for Vault"
  VAULT_MOUNT=$(jq -r .mount "$plan")
  LOGINS='[]'; LOGINS_FILE=$logins
  [[ $dry == true ]] || printf '[]' > "$LOGINS_FILE"
  [[ $dry == true ]] && echo "DRY RUN: nothing is changed in Vault"
  n=$(jq '.envs | length' "$plan")
  for ((i = 0; i < n; i++)); do
    name=$(jq -r ".envs[$i].name" "$plan"); tier=$(jq -r ".envs[$i].tier // empty" "$plan")
    [[ -n $tier ]] || die "$name: no tier (cac validate)"
    [[ $name != cac-apply && $name != org-logins && $name != ci-publish && $name != ci-build && $name != jenkins ]] || die "the name $name is reserved (cac validate)"
    echo "$name ($tier)"
    # 1. The AppRole: policy env-read, TTLs. Only these fields are compared and written.
    role=$(jq -c ".envs[$i].role | del(.name)" "$plan")
    want=$(jq -c "$SECS"' {token_policies, token_ttl: (.token_ttl | secs), token_max_ttl: (.token_max_ttl | secs),
      secret_id_ttl: (.secret_id_ttl | secs), secret_id_num_uses}' <<<"$role")
    vc GET "auth/approle/role/$name"
    case $CODE in
      200) cur=$(js -c '.data | {token_policies, token_ttl, token_max_ttl, secret_id_ttl, secret_id_num_uses}')
           if jq -e --argjson w "$want" '. == $w' <<<"$cur" >/dev/null; then state=ok; else state=update; fi ;;
      404) state=create ;;
      *) die "read role $name: HTTP $CODE $(err_text)" ;;
    esac
    if [[ $state == ok ]]; then echo "  role: ok"
    elif [[ $dry == true ]]; then echo "  role: would $state"
    else vc POST "auth/approle/role/$name" "$role"; ok "write role $name"; echo "  role: ${state}d"; fi
    # 2. The placeholders.
    while IFS=$'\t' read -r p keys; do
      # shellcheck disable=SC2086  # keys: names without spaces (cac validate)
      ensure "$p" "$dry" $keys
      (( EMPTY == 0 )) || { waiting=$((waiting + EMPTY)); wpaths=$((wpaths + 1)); }
    done < <(jq -r ".envs[$i].paths[] | [.path, (.keys | join(\" \"))] | @tsv" "$plan")
    # 3. The login: only for a role without one, or all on rotate.
    if [[ $state == create ]]; then
      if [[ $dry == true ]]; then echo "  login: would issue"; else login_new "$name" "$tier"; echo "  login: issued"; fi
      continue
    fi
    vc LIST "auth/approle/role/$name/secret-id"
    case $CODE in 200) accs=$(js -r '.data.keys[]') ;; 404) accs="" ;; *) die "list logins $name: HTTP $CODE $(err_text)" ;; esac
    if [[ -n $accs && $rotate != true ]]; then echo "  login: kept"; continue; fi
    verb=issue; [[ -n $accs ]] && verb=rotate
    if [[ $dry == true ]]; then echo "  login: would $verb"; continue; fi
    for a in $accs; do
      vc POST "auth/approle/role/$name/secret-id-accessor/destroy" "$(jq -nc --arg a "$a" '{secret_id_accessor: $a}')"
      ok "destroy a login of $name"
    done
    login_new "$name" "$tier"; echo "  login: ${verb%e}ed"
  done
  # 4. Envs that left the CAC: the AppRoles with policy env-read that the plan no longer has. org-logins,
  # ci-publish and ci-build are vault-init.sh's (env-read too: each reads its own <name>/*); so is jenkins (Jenkins' own login).
  known=$(jq -c '[.envs[].name]' "$plan")
  vc LIST auth/approle/role
  case $CODE in 200) ;; 404) BODY='{"data":{"keys":[]}}' ;; *) die "list roles: HTTP $CODE $(err_text)" ;; esac
  for name in $(js -r --argjson k "$known" '.data.keys[] | select((. as $n | ["cac-apply", "org-logins", "ci-publish", "ci-build", "jenkins"] | index($n) | not) and (. as $n | $k | index($n) | not))'); do
    vc GET "auth/approle/role/$name"; ok "read role $name"
    if [[ $(js -c .data.token_policies) != '["env-read"]' ]]; then echo "left alone: AppRole $name (not a CAC env)"; continue; fi
    if [[ $dry == true ]]; then echo "left the CAC: $name, would delete its AppRole, data kept"; continue; fi
    vc DELETE "auth/approle/role/$name"; ok "delete role $name"
    echo "left the CAC: $name, AppRole deleted (its logins with it), data kept"
  done
  echo "logins issued: $(jq length <<<"$LOGINS")"
  if (( waiting )); then
    echo "waiting for values: $waiting key(s) in $wpaths path(s). Fill them in at $VAULT_ADDR/ui ($VAULT_MOUNT/<bg>-<env>/...)."
    exit 3
  fi
}

cmd_destroy_logins() {
  local file=${1:?logins.json} name a
  [[ -s $file ]] || return 0
  while IFS=$'\t' read -r name a; do
    vc POST "auth/approle/role/$name/secret-id-accessor/destroy" "$(jq -nc --arg a "$a" '{secret_id_accessor: $a}')"
    (( CODE < 300 )) && echo "$name: new login destroyed (the next cac/apply issues one)" \
      || echo "secrets.sh: $name: destroy failed, HTTP $CODE $(err_text); run cac/apply with ROTATE_LOGINS=true" >&2
  done < <(jq -r '.[] | [.name, .accessor] | @tsv' "$file")
}

cmd="${1:-}"; shift || true
case "$cmd" in
  login)  cmd_login "$@" ;;
  keys)   cmd_keys "$@" ;;
  ensure-keys) cmd_ensure_keys "$@" ;;
  check)  cmd_check "$@" ;;
  fetch)  cmd_fetch "$@" ;;
  revoke) cmd_revoke "$@" ;;
  apply)  cmd_apply "$@" ;;
  destroy-logins) cmd_destroy_logins "$@" ;;
  *) die "usage: secrets.sh login|keys|ensure-keys|check|fetch|revoke|apply|destroy-logins ..." ;;
esac

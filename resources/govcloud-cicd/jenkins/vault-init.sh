#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Sets up the sandbox Vault for Jenkins and cac/apply (B5 §5). Run it after `docker compose up -d vault`; safe to re-run.
#   0. Vault is initialised by you once (the CI/CD Setup tab, Vault chapter, Start Vault, step 2): you keep the unseal key and the root token in
#      your password manager. This script asks for them with hidden typing (or VAULT_UNSEAL_KEY / VAULT_TOKEN), uses
#      them and stores them nowhere. It prints and writes none of them, nor the secret_id of AppRole jenkins.
#   1. unseals Vault (./vault-unseal.sh)
#   2. enables the KV v2 mount govcloud, AppRole and the file audit log
#   3. writes the policies env-read, cac-apply and jenkins-read, and the AppRoles:
#        cac-apply   admin of cac/apply (creates the <bg>-<env> AppRoles, issues their logins, writes placeholders)
#        org-logins  credential cac/vault-org-logins (cac/sync, cac/sync-platform)
#        ci-publish  credential ci/vault-ci-publish (publish, deploy, versions)
#        ci-build    credential ci/vault-ci-build and migration/vault-ci-build (mvn package on a build agent)
#        jenkins     Jenkins' own login (role id `jenkins`; reads govcloud/jenkins/* only). You issue its secret_id
#                    (Start Vault, step 4, on the CI/CD Setup tab) and give it to Jenkins and smee at start (./up.sh): it is the one login that
#                    cannot live in Vault.
#   4. govcloud/jenkins/*: everything Jenkins reads from Vault at its start (casc/jobs.groovy, smee):
#        approle-<cac-apply|org-logins|ci-publish|ci-build>  role_id, secret_id (issued here, only while empty)
#        webhooks   webhook_hmac, webhook_token, cac_webhook_token (random, generated here, never overwritten)
#        inputs     github_pat, smee_url (empty placeholders: you fill them in Vault)
#   5. the Anypoint logins: empty placeholders with host, client_id, idp_id, username, private_key (a connected app
#      acting on behalf of a federated user, JWT bearer: GovCloud allows no app acting on its own behalf; F54, F55):
#        govcloud/org-logins/source, /target   the two orgs, read-only
#        govcloud/ci-publish/login             the target org: publish, deploy
#        govcloud/ci-build/login               the target org: Exchange Viewer only
#      You fill them in Vault; a re-run lists the ones still empty and never overwrites a value.
# Only key names are printed. A secret_id is issued only while its approle-<name> secret_id is empty in Vault (empty it and
# re-run to rotate: the old ones are destroyed).
#   ./vault-init.sh              VAULT_ADDR defaults to http://127.0.0.1:$VAULT_PORT (8200)
set -euo pipefail
cd "$(dirname "$0")"
umask 077
# Vault's port on this machine: VAULT_PORT, from the environment or .env (the file docker compose reads), else 8200.
VAULT_PORT=${VAULT_PORT:-$(sed -n 's/^VAULT_PORT=\([0-9]\{1,5\}\)$/\1/p' .env 2>/dev/null || true)}
ADDR=${VAULT_ADDR:-http://127.0.0.1:${VAULT_PORT:-8200}}
MOUNT=govcloud
HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT

api() {  # api <method> <path> [json]: Vault API with the root token; prints the body. The body goes on stdin.
  local out code body=()
  [[ -n ${3:-} ]] && body=(-H 'Content-Type: application/json' --data-binary @-)
  out=$(curl -sS -H @"$HDR" -X "$1" -w '\n%{http_code}' ${body[@]+"${body[@]}"} "$ADDR/v1/$2" <<<"${3:-}")
  code=${out##*$'\n'}; out=${out%$'\n'*}
  if (( code >= 400 )); then
    echo "Vault $1 $2: HTTP $code $(jq -c '.errors // empty' <<<"$out" 2>/dev/null)" >&2; return 1
  fi
  printf '%s' "$out"
}

for _ in $(seq 30); do curl -s -o /dev/null "$ADDR/v1/sys/health" && break; sleep 1; done
initialized=$(curl -fsS "$ADDR/v1/sys/init" | jq -r .initialized) || { echo "Vault does not answer at $ADDR" >&2; exit 1; }
if [[ $initialized == false ]]; then
  cat >&2 <<'EOF'
Vault is not initialised. Do it once yourself and save the two values it prints (unseal key, root token):
  docker compose exec vault vault operator init -key-shares=1 -key-threshold=1
Then run ./vault-init.sh again.
EOF
  exit 1
fi

# 1. Unseal, then the root token
./vault-unseal.sh
TOKEN=${VAULT_TOKEN:-}
if [[ -z $TOKEN ]]; then
  [[ -t 0 ]] || { echo "set VAULT_TOKEN (the root token) or run this in a terminal" >&2; exit 1; }
  read -rsp "Vault root token: " TOKEN; echo
fi
printf 'X-Vault-Token: %s\n' "$TOKEN" > "$HDR"
unset TOKEN
api GET auth/token/lookup-self >/dev/null || { echo "That token is not accepted by Vault" >&2; exit 1; }

# 2. Mount, AppRole, audit log
mounts=$(api GET sys/mounts)
case $(jq -r --arg m "$MOUNT/" '.data[$m] | if . == null then "none" elif .type == "kv" and .options.version == "2" then "ok" else "other" end' <<<"$mounts") in
  none)  api POST "sys/mounts/$MOUNT" '{"type": "kv", "options": {"version": "2"}}' >/dev/null; echo "mount $MOUNT: enabled (KV v2)" ;;
  ok)    echo "mount $MOUNT: ok" ;;
  *)     echo "mount $MOUNT exists but is not KV v2" >&2; exit 1 ;;
esac
if [[ $(api GET sys/auth | jq -r '.data["approle/"].type // empty') == approle ]]; then echo "auth approle: ok"
else api POST sys/auth/approle '{"type": "approle"}' >/dev/null; echo "auth approle: enabled"; fi
if [[ $(api GET sys/audit | jq -r '.data["file/"].type // empty') == file ]]; then echo "audit file: ok"
else
  api PUT sys/audit/file '{"type": "file", "options": {"file_path": "/vault/logs/audit.log"}}' >/dev/null
  echo "audit file: enabled (/vault/logs/audit.log, volume vault-logs)"
fi

# 3. The policies. Only this script writes policies (root token); cac/apply never does: a login that can write
# policies can grant itself anything (B5 §5).
#   env-read:    every pipeline login (AppRole <bg>-<env>, org-logins, ci-publish, ci-build) reads
#                $MOUNT/data/<its own role name>/* and nothing else.
#   cac-apply:   creates and deletes the <bg>-<env> AppRoles (policy env-read, TTLs; no other setting), issues their logins
#                and the empty placeholders. It can't change its own role or a value (data: create + patch, no update),
#                and it can't see Jenkins' own values (jenkins/*) or touch the reserved roles.
#   jenkins-read: Jenkins and smee read $MOUNT/data/jenkins/* at their start.
accessor=$(api GET sys/auth | jq -r '.data["approle/"].accessor')
read -r -d '' ENV_READ <<HCL || true
path "$MOUNT/data/{{identity.entity.aliases.$accessor.metadata.role_name}}/*" {
  capabilities = ["read"]
}
HCL
read -r -d '' CAC_APPLY <<HCL || true
path "auth/approle/role" {
  capabilities = ["list"]
}
path "auth/approle/role/+" {
  capabilities = ["create", "read", "update", "delete"]
  allowed_parameters = {
    "token_policies"     = ["env-read"]
    "token_ttl"          = []
    "token_max_ttl"      = []
    "secret_id_ttl"      = []
    "secret_id_num_uses" = []
  }
}
path "auth/approle/role/+/role-id" {
  capabilities = ["read"]
}
path "auth/approle/role/+/secret-id" {
  capabilities = ["update", "list"]
}
path "auth/approle/role/+/secret-id-accessor/destroy" {
  capabilities = ["update"]
}
path "auth/approle/role/cac-apply" {
  capabilities = ["deny"]
}
path "auth/approle/role/cac-apply/*" {
  capabilities = ["deny"]
}
path "auth/approle/role/org-logins" {
  capabilities = ["deny"]
}
path "auth/approle/role/org-logins/*" {
  capabilities = ["deny"]
}
path "auth/approle/role/ci-publish" {
  capabilities = ["deny"]
}
path "auth/approle/role/ci-publish/*" {
  capabilities = ["deny"]
}
path "auth/approle/role/ci-build" {
  capabilities = ["deny"]
}
path "auth/approle/role/ci-build/*" {
  capabilities = ["deny"]
}
path "auth/approle/role/jenkins" {
  capabilities = ["deny"]
}
path "auth/approle/role/jenkins/*" {
  capabilities = ["deny"]
}
path "$MOUNT/data/*" {
  capabilities = ["create", "read", "patch"]
}
path "$MOUNT/metadata/*" {
  capabilities = ["list", "read"]
}
path "$MOUNT/data/jenkins/*" {
  capabilities = ["deny"]
}
path "$MOUNT/metadata/jenkins/*" {
  capabilities = ["deny"]
}
HCL
read -r -d '' JENKINS_READ <<HCL || true
path "$MOUNT/data/jenkins/*" {
  capabilities = ["read"]
}
HCL
api PUT sys/policies/acl/env-read "$(jq -n --arg p "$ENV_READ" '{policy: $p}')" >/dev/null
api PUT sys/policies/acl/cac-apply "$(jq -n --arg p "$CAC_APPLY" '{policy: $p}')" >/dev/null
api PUT sys/policies/acl/jenkins-read "$(jq -n --arg p "$JENKINS_READ" '{policy: $p}')" >/dev/null
echo "policies env-read, cac-apply, jenkins-read: written"
api POST auth/approle/role/cac-apply '{"token_policies": ["cac-apply"], "token_ttl": "30m", "token_max_ttl": "1h",
  "secret_id_ttl": "0", "secret_id_num_uses": 0}' >/dev/null
echo "approle cac-apply: written"
# org-logins, ci-publish, ci-build: pipeline logins like every <bg>-<env> (env-read), so each reads $MOUNT/<its
# name>/* and nothing else. cac/apply leaves them alone and cac validate keeps the names from any <bg>-<env>.
ROLES=(org-logins ci-publish ci-build)
for r in "${ROLES[@]}"; do
  api POST "auth/approle/role/$r" '{"token_policies": ["env-read"], "token_ttl": "15m", "token_max_ttl": "30m",
    "secret_id_ttl": "0", "secret_id_num_uses": 0}' >/dev/null
  echo "approle $r: written"
done
# jenkins: the role and its fixed role id. Its secret_id is yours (never issued, printed or stored here).
api POST auth/approle/role/jenkins '{"token_policies": ["jenkins-read"], "token_ttl": "15m", "token_max_ttl": "1h",
  "secret_id_ttl": "0", "secret_id_num_uses": 0}' >/dev/null
api POST auth/approle/role/jenkins/role-id '{"role_id": "jenkins"}' >/dev/null
echo "approle jenkins: written (role id jenkins)"
if ! api LIST auth/approle/role/jenkins/secret-id >/dev/null 2>&1; then
  echo "approle jenkins: no secret_id yet: issue yours (the CI/CD Setup tab, Vault chapter, Start Vault, step 4), then ./up.sh"
fi

# 4. govcloud/jenkins/*: what Jenkins reads at its start.
placeholders() {  # placeholders <label> <path> <key>...: adds the missing keys as "" (never overwrites a value) and lists the empty ones
  local label=$1 vpath="$MOUNT/$2" path="$MOUNT/data/$2" keys cur body empty
  shift 2
  keys=$(printf '%s\n' "$@" | jq -R . | jq -sc .)
  # Not there yet (404) -> {}: written with cas 0, so one that does exist (any other error) fails the write.
  cur=$(api GET "$path" 2>/dev/null) || cur='{}'
  # A login without all of its keys (the older password login: client_secret, password) gets a new version with them,
  # client_id and username carried over; the old version stays in the KV history.
  if ! jq -e --argjson k "$keys" '(.data.data // {}) as $d | $k | all(. as $x | $d | has($x))' <<<"$cur" >/dev/null; then
    body=$(jq -c --argjson k "$keys" '{options: {cas: (.data.metadata.version // 0)},
      data: ((.data.data // {}) as $d | $k | map({key: ., value: ($d[.] // "")}) | from_entries)}' <<<"$cur")
    api POST "$path" "$body" >/dev/null
    unset body
    cur=$(api GET "$path")
    echo "$label: placeholders written ($vpath)"
  fi
  empty=$(jq -r --argjson k "$keys" '.data.data as $d | $k | map(select(($d[.] // "") == "")) | join(", ")' <<<"$cur")
  unset cur
  if [[ -n $empty ]]; then echo "$label: fill in Vault $vpath: $empty"
  else echo "$label: filled ($vpath)"; fi
}

random_keys() {  # random_keys <path> <key>...: a random value for every key that is missing or empty; the others stay
  local path="$MOUNT/data/$2" label=$1 cur missing k gen body
  shift 2
  cur=$(api GET "$path" 2>/dev/null) || cur='{}'
  missing=$(jq -r --args '(.data.data // {}) as $d | $ARGS.positional | map(select(($d[.] // "") == "")) | .[]' "$@" <<<"$cur")
  if [[ -z $missing ]]; then echo "$label: kept (${path/\/data\//\/})"; return; fi
  # The values go through stdin only (never a command line).
  gen=$(for k in $missing; do printf '%s\t%s\n' "$k" "$(openssl rand -hex 24)"; done | jq -Rn '[inputs | split("\t") | {key: .[0], value: .[1]}] | from_entries')
  body=$(printf '%s\n%s\n' "$cur" "$gen" | jq -sc '.[0] as $c | .[1] as $g | {options: {cas: ($c.data.metadata.version // 0)}, data: (($c.data.data // {}) + $g)}')
  unset gen
  api POST "$path" "$body" >/dev/null
  unset body
  echo "$label: generated ($(tr '\n' ' ' <<<"$missing" | sed 's/ $//' | tr ' ' ','))"
}

approle_login() {  # approle_login <role>: role_id always; a new secret_id (old ones destroyed) only while it is empty in Vault
  local role=$1 path="$MOUNT/data/jenkins/approle-$1" rid cur ver a body
  cur=$(api GET "$path" 2>/dev/null) || cur='{}'
  if [[ -n $(jq -r '.data.data.secret_id // empty' <<<"$cur") ]]; then echo "login $role: kept (jenkins/approle-$role)"; return; fi
  rid=$(api GET "auth/approle/role/$role/role-id" | jq -r .data.role_id)
  ver=$(jq '.data.metadata.version // 0' <<<"$cur")
  for a in $(api LIST "auth/approle/role/$role/secret-id" 2>/dev/null | jq -r '.data.keys[]?'); do
    api POST "auth/approle/role/$role/secret-id-accessor/destroy" "$(jq -n --arg a "$a" '{secret_id_accessor: $a}')" >/dev/null
  done
  body=$(api POST "auth/approle/role/$role/secret-id" '{}' | jq -c --arg r "$rid" --argjson v "$ver" '{options: {cas: $v}, data: {role_id: $r, secret_id: .data.secret_id}}')
  api POST "$path" "$body" >/dev/null
  unset body
  echo "login $role: issued into Vault jenkins/approle-$role"
}

approle_login cac-apply
for r in "${ROLES[@]}"; do approle_login "$r"; done
random_keys "webhooks" jenkins/webhooks webhook_hmac webhook_token cac_webhook_token
placeholders "inputs" jenkins/inputs github_pat smee_url

# 5. The Anypoint logins.
for p in org-logins/source org-logins/target ci-publish/login ci-build/login; do
  placeholders "login $p" "$p" host client_id idp_id username private_key
done
echo "Jenkins and smee read govcloud/jenkins/* when they start: after a change, docker compose restart jenkins smee"
exit 0

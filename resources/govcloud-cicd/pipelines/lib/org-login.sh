#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# The Anypoint token of the source or target org for the cac/ jobs (read-only use; B1.7 C3, F54). The login is a
# connected app acting on behalf of a federated user (JWT bearer grant), kept in Vault at <mount>/org-logins/<side>:
# host, client_id, idp_id, username, private_key (you fill them in Vault; placeholders by jenkins/vault-init.sh). Prints only the token: the
# Vault token is revoked before it returns, and the login and the key stay in 0600 temp files that are deleted.
#   org-login.sh <cac-dir> <source|target> [<host-file>]   needs VAULT_ROLE_ID / VAULT_SECRET_ID (credential cac/vault-org-logins)
#   <host-file>: gets the login's host (the org's control plane), for the job's API calls.
# Vault address and mount: cac.yaml secrets. A cac.yaml <side>.controlPlaneUri, where set, must be the login's host.
set -euo pipefail
dir=${1:?cac-dir}; side=${2:?source|target}; host_file=${3:-}
[[ $side == source || $side == target ]] || { echo "org-login.sh: the side is source or target, not $side" >&2; exit 2; }
lib=$(cd "$(dirname "$0")" && pwd)
umask 077
TMP=$(mktemp -d)
export VAULT_TOKEN_FILE=$TMP/vault-token
trap 'bash "$lib/secrets.sh" revoke >&2; rm -rf "$TMP"' EXIT

node "$lib/../../cac/cli.js" vault-plan "$dir" > "$TMP/plan.json"
VAULT_ADDR=$(jq -r .address "$TMP/plan.json"); VAULT_MOUNT=$(jq -r .mount "$TMP/plan.json")
export VAULT_ADDR VAULT_MOUNT
bash "$lib/secrets.sh" login >&2
bash "$lib/secrets.sh" fetch "$TMP/login.json" "org-logins/$side" host client_id idp_id username private_key >&2 \
  || { echo "org-login.sh: fill $VAULT_MOUNT/org-logins/$side in Vault (placeholders: jenkins/vault-init.sh)" >&2; exit 1; }
bash "$lib/secrets.sh" revoke >&2

host=$(jq -r .host "$TMP/login.json"); host=${host%/}
[[ $host =~ ^https://[^/]+$ ]] || { echo "org-login.sh: $VAULT_MOUNT/org-logins/$side host is not https://<host>: $host" >&2; exit 1; }
uri=$(sed -n "/^$side:/,/^[a-z]/s/^  controlPlaneUri: *//p" "$dir/cac.yaml" | head -1); uri=${uri%/}
[[ -z $uri || $uri == "$host" ]] \
  || { echo "org-login.sh: cac.yaml $side.controlPlaneUri ($uri) is not the $side login's host ($host, $VAULT_MOUNT/org-logins/$side): make them the same" >&2; exit 1; }
[[ -z $host_file ]] || printf '%s\n' "$host" > "$host_file"

jq -j '.private_key | gsub("\\\\n"; "\n")' "$TMP/login.json" > "$TMP/key.pem"   # a one-line key with literal \n works too
ANYPOINT_URI=$host ANYPOINT_CLIENT_ID=$(jq -r .client_id "$TMP/login.json") ANYPOINT_IDP_ID=$(jq -r .idp_id "$TMP/login.json") \
  ANYPOINT_USERNAME=$(jq -r .username "$TMP/login.json") ANYPOINT_PRIVATE_KEY_FILE=$TMP/key.pem \
  bash "$lib/anypoint.sh" token

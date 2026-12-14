#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# The target org's Anypoint token for the ci/ and migration/ jobs (F55). GovCloud allows no connected app acting on
# its own behalf, so both CI logins are connected apps acting on behalf of a federated CI user (JWT bearer grant), kept
# in Vault at <mount>/ci-<login>/login: host, client_id, idp_id, username, private_key (you fill them in Vault;
# placeholders by jenkins/vault-init.sh).
#   publish: publish, deploy, versions (the ci/ jobs on trusted)
#   build:   Exchange Viewer only, the read-only token of mvn package on a build agent (B5 §4)
# Prints only the token: the Vault token is revoked before it returns, and the login and the key stay in 0600 temp
# files that are deleted.
#   ci-login.sh <publish|build>   needs VAULT_ADDR, VAULT_MOUNT (cac.yaml secrets), ANYPOINT_URI (cac.yaml
#                                 target.controlPlaneUri: the login's host must be the same) and CI_ROLE_ID /
#                                 CI_SECRET_ID (credential vault-ci-<login>)
set -euo pipefail
login=${1:?publish|build}
[[ $login == publish || $login == build ]] || { echo "ci-login.sh: the login is publish or build, not $login" >&2; exit 2; }
: "${VAULT_ADDR:?not set}" "${VAULT_MOUNT:?not set}" "${ANYPOINT_URI:?not set}" "${CI_ROLE_ID:?not set}" "${CI_SECRET_ID:?not set}"
lib=$(cd "$(dirname "$0")" && pwd)
path=ci-$login/login
umask 077
TMP=$(mktemp -d)
export VAULT_TOKEN_FILE=$TMP/vault-token
trap 'bash "$lib/secrets.sh" revoke >&2; rm -rf "$TMP"' EXIT

VAULT_ROLE_ID=$CI_ROLE_ID VAULT_SECRET_ID=$CI_SECRET_ID bash "$lib/secrets.sh" login >&2
bash "$lib/secrets.sh" fetch "$TMP/login.json" "$path" host client_id idp_id username private_key >&2 \
  || { echo "ci-login.sh: fill $VAULT_MOUNT/$path in Vault (placeholders: jenkins/vault-init.sh)" >&2; exit 1; }
bash "$lib/secrets.sh" revoke >&2

host=$(jq -r .host "$TMP/login.json"); host=${host%/}
[[ $host =~ ^https://[^/]+$ ]] || { echo "ci-login.sh: $VAULT_MOUNT/$path host is not https://<host>: $host" >&2; exit 1; }
[[ ${ANYPOINT_URI%/} == "$host" ]] \
  || { echo "ci-login.sh: cac.yaml target.controlPlaneUri (${ANYPOINT_URI%/}) is not the $login login's host ($host, $VAULT_MOUNT/$path): make them the same" >&2; exit 1; }

jq -j '.private_key | gsub("\\\\n"; "\n")' "$TMP/login.json" > "$TMP/key.pem"   # a one-line key with literal \n works too
ANYPOINT_URI=$host ANYPOINT_CLIENT_ID=$(jq -r .client_id "$TMP/login.json") ANYPOINT_IDP_ID=$(jq -r .idp_id "$TMP/login.json") \
  ANYPOINT_USERNAME=$(jq -r .username "$TMP/login.json") ANYPOINT_PRIVATE_KEY_FILE=$TMP/key.pem \
  bash "$lib/anypoint.sh" token

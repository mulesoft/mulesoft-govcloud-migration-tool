#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Starts Vault, then Jenkins and the rest (docker compose up -d). The two values that cannot live in Vault come from
# your password manager, with hidden typing (or the environment: JENKINS_ADMIN_PASSWORD, VAULT_JENKINS_SECRET_ID). They
# reach the containers as Docker secrets from the environment of this one command: nothing is written to disk.
#   ./up.sh                      starts everything
#   ./up.sh jenkins              only that service (after vault)
# Vault must be unsealed (./vault-unseal.sh): Jenkins and smee read govcloud/jenkins/* when they start.
set -euo pipefail
cd "$(dirname "$0")"

ask() {  # ask <ENV NAME> <prompt>
  local v
  if [[ -z ${!1:-} ]]; then
    [[ -t 0 ]] || { echo "set $1 or run this in a terminal" >&2; exit 1; }
    read -rsp "$2: " v; echo
    export "$1=$v"
  fi
}
ask JENKINS_ADMIN_PASSWORD "Jenkins admin password"
ask VAULT_JENKINS_SECRET_ID "Secret id of AppRole jenkins"

# Vault's port on this machine: VAULT_PORT, from the environment or .env (the file docker compose reads), else 8200.
VAULT_PORT=${VAULT_PORT:-$(sed -n 's/^VAULT_PORT=\([0-9]\{1,5\}\)$/\1/p' .env 2>/dev/null || true)}
ADDR=${VAULT_ADDR:-http://127.0.0.1:${VAULT_PORT:-8200}}

docker compose up -d vault
for _ in $(seq 30); do curl -s -o /dev/null "$ADDR/v1/sys/health" && break; sleep 1; done
sealed=$(curl -fsS "$ADDR/v1/sys/seal-status" | jq -r .sealed) || { echo "Vault does not answer at $ADDR" >&2; exit 1; }
[[ $sealed == false ]] || { echo "Vault is sealed: run ./vault-unseal.sh, then ./up.sh again" >&2; exit 1; }
docker compose up -d "$@"

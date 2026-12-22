#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Unseals the sandbox Vault (B5 §5): needed after every restart of the vault container. Also run by vault-init.sh.
# The unseal key is yours (1Password): it is asked for with hidden typing, or taken from VAULT_UNSEAL_KEY. It is never
# stored; it goes to curl on stdin, never on a command line or the screen.
#   ./vault-unseal.sh            VAULT_ADDR defaults to http://127.0.0.1:$VAULT_PORT (8200)
set -euo pipefail
cd "$(dirname "$0")"
# Vault's port on this machine: VAULT_PORT, from the environment or .env (the file docker compose reads), else 8200.
VAULT_PORT=${VAULT_PORT:-$(sed -n 's/^VAULT_PORT=\([0-9]\{1,5\}\)$/\1/p' .env 2>/dev/null || true)}
ADDR=${VAULT_ADDR:-http://127.0.0.1:${VAULT_PORT:-8200}}

status=$(curl -fsS "$ADDR/v1/sys/seal-status") || { echo "Vault does not answer at $ADDR" >&2; exit 1; }
[[ $(jq -r .initialized <<<"$status") == true ]] || { echo "Vault is not initialised: see the CI/CD Setup tab, Vault chapter, Start Vault, step 2" >&2; exit 1; }
if [[ $(jq -r .sealed <<<"$status") == false ]]; then echo "Vault is unsealed"; exit 0; fi

KEY=${VAULT_UNSEAL_KEY:-}
if [[ -z $KEY ]]; then
  [[ -t 0 ]] || { echo "Vault is sealed: set VAULT_UNSEAL_KEY or run this in a terminal" >&2; exit 1; }
  read -rsp "Vault unseal key: " KEY; echo
fi
sealed=$(printf '%s\n' "$KEY" | jq -R '{key: .}' | curl -fsS -X PUT --data-binary @- "$ADDR/v1/sys/unseal" | jq -r .sealed)
unset KEY
[[ $sealed == false ]] || { echo "Vault is still sealed: is that the unseal key of this Vault?" >&2; exit 1; }

# A raft node takes a moment to become active after the unseal.
for _ in $(seq 30); do
  [[ $(curl -s -o /dev/null -w '%{http_code}' "$ADDR/v1/sys/health") == 200 ]] && { echo "Vault is unsealed"; exit 0; }
  sleep 1
done
echo "Vault is unsealed but not active after 30 s: docker compose logs vault" >&2
exit 1

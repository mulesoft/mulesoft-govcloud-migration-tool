#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Saves a raft snapshot of the sandbox Vault into vault/backups/ (git-ignored; B5 §5). Run it before each upgrade and at
# least weekly. The snapshot is encrypted; a restore needs this Vault's unseal key:
#   vault operator raft snapshot restore <file>        (as root, e.g. docker exec -i govcloud-vault …)
# The root token is yours (1Password): asked for with hidden typing, or taken from VAULT_TOKEN; sent in a 0600 header file.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
# Vault's port on this machine: VAULT_PORT, from the environment or .env (the file docker compose reads), else 8200.
VAULT_PORT=${VAULT_PORT:-$(sed -n 's/^VAULT_PORT=\([0-9]\{1,5\}\)$/\1/p' .env 2>/dev/null || true)}
ADDR=${VAULT_ADDR:-http://127.0.0.1:${VAULT_PORT:-8200}}

TOKEN=${VAULT_TOKEN:-}
if [[ -z $TOKEN ]]; then
  [[ -t 0 ]] || { echo "set VAULT_TOKEN (the root token) or run this in a terminal" >&2; exit 1; }
  read -rsp "Vault root token: " TOKEN; echo
fi
mkdir -p vault/backups
HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT
printf 'X-Vault-Token: %s\n' "$TOKEN" > "$HDR"
unset TOKEN

out=vault/backups/vault-$(date -u +%Y%m%dT%H%M%SZ).snap
curl -fsS -H @"$HDR" -o "$out" "$ADDR/v1/sys/storage/raft/snapshot" || { rm -f "$out"; exit 1; }
echo "saved $out ($(wc -c <"$out" | tr -d ' ') bytes)"

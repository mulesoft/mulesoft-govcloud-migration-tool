#!/usr/bin/env bash
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Anypoint helpers for the pipelines (curl + jq). Never prints secrets.
# The deploy route copies govcloud-migration-tool src/main/anypoint/runtimeDeploy.ts (F16).
#   anypoint.sh token                                  -> bearer token on stdout (capture it, don't echo it)
#   anypoint.sh whoami                                 -> org name/id behind $ANYPOINT_TOKEN
#   anypoint.sh targets <org>                          -> JSON list of the org's shared and private spaces
#   anypoint.sh publish <org> <artifactId> <version> <pom> <jar> [<sha>]
#                                                      -> publishes to Exchange, labels it sha-<sha>; prints the artifactId used
#   anypoint.sh wait-asset <org> <artifactId> <version>
#   anypoint.sh deploy <manifest> <envKey> <org> <artifactId> <version> <appRuntime> <out.json>
#                                                      -> creates or updates the CH2 app, waits for RUNNING,
#                                                         writes {deploymentId, publicUrl, runtimeVersion, action, target*}
#   anypoint.sh env-state <manifest> <envKey> <org>    -> JSON {environment, type, production, tier, running}: tier is the
#                                                         one the deploy enforces; running = {version, runtimeVersion, status, application} or null
#   anypoint.sh smoke <url> <path>                     -> passes on HTTP 2xx/401/403
# Versions (docs/V1_VERSIONING.md): stable X.Y.Z; snapshot X.Y.Z-SNAPSHOT-<UTC yyyyMMddHHmmss>.
#   anypoint.sh versions <org> <assetId>               -> JSON [{version, stable, createdAt}] newest first; [] if no asset
#   anypoint.sh version-info <org> <assetId> <version> -> JSON {exists, sha}: the git commit it was built from (null if no label)
#   anypoint.sh next-release <pomVersion> < versions.json -> max(pom X.Y.Z, latest stable + 1 patch)
#   anypoint.sh latest-stable < versions.json          -> highest X.Y.Z by number; empty if none
#   anypoint.sh snapshot-version <pomVersion>          -> X.Y.Z-SNAPSHOT-<UTC now>; the pom must be X.Y.Z-SNAPSHOT
# Env:
#   ANYPOINT_URI                                  control plane (default https://anypoint.mulesoft.com)
#   ANYPOINT_CLIENT_ID / ANYPOINT_IDP_ID /        token: JWT bearer grant, a connected app acting on behalf of a
#     ANYPOINT_USERNAME / ANYPOINT_PRIVATE_KEY_FILE  federated user; the PEM key signs it. No client_credentials:
#                                                 GovCloud allows no app acting on its own behalf (F54, F55)
#   ANYPOINT_TOKEN                                every command except token
#   SECURE_FILE                                   deploy: JSON {property: value} (secrets.sh fetch); the environment's
#                                                 secureKeys + sharedSecure are sent, and each must have a value
#   ANYPOINT_DRY_RUN=1                            deploy: resolve and print the request (secure values masked), send nothing
set -euo pipefail
ANYPOINT_URI="${ANYPOINT_URI:-https://anypoint.mulesoft.com}"
ANYPOINT_URI="${ANYPOINT_URI%/}"
AMC=/amc/application-manager/api/v2/organizations
STABLE='^[0-9]+\.[0-9]+\.[0-9]+$'

die() { echo "anypoint.sh: $*" >&2; exit 1; }
log() { echo "$*" >&2; }

# The bearer header goes through a 0600 file, so the token never appears in a process list.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
auth() {
  [[ -f $TMP/auth ]] || { : "${ANYPOINT_TOKEN:?not set}"; (umask 077; printf 'Authorization: Bearer %s\n' "$ANYPOINT_TOKEN" > "$TMP/auth"); }
  printf '%s' "$TMP/auth"
}

# api <method> <path> [curl args...] -> body in $TMP/body, HTTP code on stdout
api() {
  local m=$1 p=$2; shift 2
  [[ -n ${ANYPOINT_TOKEN:-} ]] || die 'ANYPOINT_TOKEN is not set: export ANYPOINT_TOKEN=$(anypoint.sh token) first'
  curl -sS -g -o "$TMP/body" -w '%{http_code}' -X "$m" "$ANYPOINT_URI$p" -H @"$(auth)" -H 'Accept: application/json' "$@" \
    || die "$m $p: network error"
}
# get <path> -> body on stdout; dies on HTTP >= 300
get() {
  local code; code=$(api GET "$1")
  (( code < 300 )) || die "GET $1: HTTP $code $(err_text)"
  cat "$TMP/body"
}
err_text() { jq -r '.message // .error // .errors[0].message // empty' "$TMP/body" 2>/dev/null | head -c 300 || head -c 300 "$TMP/body"; }

# The JWT bearer assertion (help article 001116436): iss = client id, sub = v2|<idp id>|<username> (v2 takes the
# given identity provider; v1 only the org's default), aud = the token endpoint; 5 minutes. RS256 with Node's crypto.
JWT_JS='
const crypto = require("crypto"), fs = require("fs"), e = process.env;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const body = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({
  iss: e.ANYPOINT_CLIENT_ID, sub: `v2|${e.ANYPOINT_IDP_ID}|${e.ANYPOINT_USERNAME}`,
  aud: `${e.ANYPOINT_URI}/accounts/api/v2/oauth2/token`, iat: now, nbf: now - 30, exp: now + 300, jti: crypto.randomUUID()
});
const sig = crypto.sign("sha256", Buffer.from(body), fs.readFileSync(e.ANYPOINT_PRIVATE_KEY_FILE));
process.stdout.write(body + "." + sig.toString("base64url"));'

cmd_token() {
  : "${ANYPOINT_CLIENT_ID:?not set}" "${ANYPOINT_IDP_ID:?not set}" "${ANYPOINT_USERNAME:?not set}" "${ANYPOINT_PRIVATE_KEY_FILE:?not set}"
  local res token code
  # The key stays in its file and the assertion goes to curl from a 0600 file: neither is in argv.
  (umask 077; ANYPOINT_URI=$ANYPOINT_URI node -e "$JWT_JS" > "$TMP/assertion") || die "could not sign the JWT (ANYPOINT_PRIVATE_KEY_FILE)"
  res=$(curl -sS -X POST -w '\n%{http_code}' "$ANYPOINT_URI/accounts/api/v2/oauth2/token" \
    --data-urlencode 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer' --data-urlencode "assertion@$TMP/assertion") \
    || die "token request failed (network)"
  rm -f "$TMP/assertion"
  code=${res##*$'\n'}; res=${res%$'\n'*}
  token=$(jq -r '.access_token // empty' <<<"$res" 2>/dev/null) || token=
  # An error body holds no token; a non-JSON one (a proxy or a wrong host) is shown as text.
  [[ -n $token ]] || die "no token (HTTP $code): $(jq -r '.error_description // .message // .error // empty' <<<"$res" 2>/dev/null | head -c 300 | grep . || printf '%s' "$res" | head -c 200 | tr -d '\r' | tr '\n' ' ')"
  printf '%s\n' "$token"
}

cmd_whoami() {
  get /accounts/api/me | jq -r '(.user.organization // .client) as $o | "org: \($o.name // "?") \($o.id // $o.org_id // "")"'
}

# CH2 spaces the org can see: its own, and private spaces shared to it by the root org.
cmd_targets() {
  local org=${1:?org} id envs
  get "/runtimefabric/api/organizations/$org/targets" | jq '
    [.[] | select(.type == "shared-space" or .type == "private-space")
     | {name, id, type, region: (.region // .nodes[0]?.location // null), status: (.status // null),
        available: (.isAvailableForDeployments != false)}] | sort_by(.type, .name)' > "$TMP/targets.json"
  # A private space accepts only some environment types and business groups.
  for id in $(jq -r '.[] | select(.type == "private-space") | .id' "$TMP/targets.json"); do
    envs=$(get "/runtimefabric/api/organizations/$org/privatespaces/$id" | jq -c '.environments // null')
    jq --arg id "$id" --argjson e "$envs" 'map(if .id == $id then . + {environments: $e} else . end)' "$TMP/targets.json" > "$TMP/t"
    mv "$TMP/t" "$TMP/targets.json"
  done
  cat "$TMP/targets.json"
}

# missing | app | other  (other = an asset that is not a Mule app owns the id, e.g. an API Manager http-api)
asset_kind() {
  local code; code=$(api GET "/exchange/api/v2/assets/$1/$2/$3")
  case $code in
    404) echo missing ;;
    2??) jq -e 'any(.files[]?; .classifier == "mule-application")' "$TMP/body" >/dev/null && echo app || echo other ;;
    *) die "GET asset $2:$3: HTTP $code $(err_text)" ;;
  esac
}

cmd_publish() {
  local org=${1:?org} id=${2:?artifactId} ver=${3:?version} pom=${4:?pom} jar=${5:?jar} sha=${6:-} kind code
  [[ -f $pom && -f $jar ]] || die "missing $pom or $jar"
  [[ -z $sha || $sha =~ ^[0-9a-f]{40}$ ]] || die "'$sha' is not a full git commit SHA"
  kind=$(asset_kind "$org" "$id" "$ver")
  if [[ $kind == other ]]; then
    id="${id}-app"; id=${id:0:60}
    log "Exchange id is taken by a non-application asset; publishing the app as $id"
    kind=$(asset_kind "$org" "$id" "$ver")
  fi
  # Exchange versions are immutable. The tool reuses an existing version; CI must not ship old bytes as new.
  [[ $kind == missing ]] || die "$id:$ver already exists in Exchange; versions are immutable, bump the version"
  # First <artifactId> is the project's (the tool's rekeyedPom does the same; a <parent> pom is rejected).
  grep -q '<parent>' "$pom" && die "pom has a <parent>; not supported yet"
  sed "0,/<artifactId>[^<]*<\/artifactId>/s//<artifactId>$id<\/artifactId>/" "$pom" > "$TMP/pom.xml"
  log "POST Exchange $org/$id/$ver ($(wc -c < "$jar" | tr -d ' ') bytes)"
  code=$(api POST "/exchange/api/v2/organizations/$org/assets/$org/$id/$ver" -H 'x-sync-publication: true' \
    -F "files.pom=@$TMP/pom.xml;type=application/xml;filename=pom.xml" \
    -F "files.mule-application.jar=@$jar;type=application/java-archive;filename=$id-$ver-mule-application.jar")
  (( code < 300 )) || die "Exchange publish failed: HTTP $code $(err_text)"
  log "published $org:$id:$ver"
  # The label ties the version to its commit: a release re-run checks it before reusing the version (V1 §4).
  if [[ -n $sha ]]; then
    code=$(api PUT "/exchange/api/v2/assets/$org/$id/$ver/tags" -H 'Content-Type: application/json' --data-binary "[{\"value\":\"sha-$sha\"}]")
    (( code < 300 )) || die "published $id:$ver, but labelling it sha-$sha failed: HTTP $code $(err_text)"
    log "labelled $id:$ver sha-$sha"
  fi
  printf '%s\n' "$id"
}

cmd_versions() {
  local org=${1:?org} id=${2:?assetId} code
  code=$(api GET "/exchange/api/v2/assets/$org/$id")
  [[ $code == 404 ]] && { echo '[]'; return; }
  (( code < 300 )) || die "GET asset $id: HTTP $code $(err_text)"
  # The detail is the latest version; versions/otherVersions list the rest (as the tool reads them, exchangeDiscover.ts).
  jq --arg re "$STABLE" '[., (.versions // [])[], (.otherVersions // [])[]
    | if type == "string" then {version: .} else . end | select(.version != null)
    | {version, stable: (.version | test($re)), createdAt: (.createdAt // .createdDate // null)}]
    | group_by(.version) | map(max_by(.createdAt // "")) | sort_by(.createdAt // "") | reverse' "$TMP/body"
}

cmd_version_info() {
  local org=${1:?org} id=${2:?assetId} ver=${3:?version} code
  code=$(api GET "/exchange/api/v2/assets/$org/$id/$ver")
  [[ $code == 404 ]] && { echo '{"exists":false,"sha":null}'; return; }
  (( code < 300 )) || die "GET asset $id:$ver: HTTP $code $(err_text)"
  jq -c '{exists: true, sha: ([.labels[]? | if type == "string" then . else .value end | strings
    | select(startswith("sha-")) | .[4:]] | first)}' "$TMP/body"
}

# Snapshots are ignored; the pom wins when someone bumped it on purpose (1.1.0-SNAPSHOT releases as 1.1.0).
cmd_next_release() {
  local pom=${1:?pomVersion} base=${1%-SNAPSHOT}
  [[ $base =~ $STABLE ]] || die "pom version '$pom' is not X.Y.Z or X.Y.Z-SNAPSHOT"
  jq -r --arg base "$base" --arg re "$STABLE" '
    def num: split(".") | map(tonumber);
    ([.[] | .version | select(test($re)) | num] | max) as $latest
    | ($base | num) as $pom
    | [$pom, (if $latest then [$latest[0], $latest[1], $latest[2] + 1] else $pom end)] | max
    | map(tostring) | join(".")'
}

cmd_latest_stable() {
  jq -r --arg re "$STABLE" '[.[] | .version | select(test($re))] | max_by(split(".") | map(tonumber)) // empty'
}

# Only X.Y.Z-SNAPSHOT is committed; the timestamp is added in the workspace at build time (V1 §3).
cmd_snapshot_version() {
  local pom=${1:?pomVersion}
  [[ $pom =~ ^[0-9]+\.[0-9]+\.[0-9]+-SNAPSHOT$ ]] || die "pom version '$pom' must be X.Y.Z-SNAPSHOT on a govcloud-* work branch"
  printf '%s-%s\n' "$pom" "$(date -u +%Y%m%d%H%M%S)"
}

# Exchange publishes asynchronously; deploying a GAV it can't resolve yet fails.
cmd_wait_asset() {
  local org=${1:?org} id=${2:?artifactId} ver=${3:?version} delay=2 waited=0 code
  while (( waited < 240 )); do
    code=$(api GET "/exchange/api/v2/assets/$org/$id/$ver")
    if [[ $code == 2?? ]] && jq -e '(.status // "published") == "published" and any(.files[]?; .classifier == "mule-application")' "$TMP/body" >/dev/null; then
      log "Exchange asset $id:$ver is available"; return
    fi
    [[ $code == 2?? || $code == 404 || $code == 409 ]] || die "GET asset $id:$ver: HTTP $code $(err_text)"
    sleep "$delay"; waited=$((waited + delay)); delay=$(( delay < 8 ? delay * 2 : 8 ))
  done
  die "Exchange asset $id:$ver not available after 240s"
}

# env_json <org> <envName> -> the Anypoint environment
env_json() {
  local j; j=$(get "/accounts/api/organizations/$1/environments" | jq -c --arg n "$2" 'first(.data[] | select(.name == $n)) // empty')
  [[ -n $j ]] || die "environment '$2' not found in org $1"
  printf '%s\n' "$j"
}

# tier_of <manifest env> <Anypoint env> -> the CAC tier, or prod if Anypoint marks the env as production (V1 §6)
tier_of() {
  if jq -e '.isProduction == true or ((.type // "") | ascii_downcase) == "production"' <<<"$2" >/dev/null; then echo prod
  else jq -r '.tier // "dev"' <<<"$1"; fi
}

# The deploy job's Resolve stage: the tier it enforces, and what runs now (for the log and the prod confirmation).
cmd_env_state() {
  local manifest=${1:?manifest} envKey=${2:?envKey} org=${3:?org} cfg envJson envId depId running=null
  cfg=$(jq -ce --arg e "$envKey" '.environments[] | select(.id == $e)' "$manifest") || die "no environment '$envKey' in $manifest"
  envJson=$(env_json "$org" "$(jq -r .name <<<"$cfg")"); envId=$(jq -r .id <<<"$envJson")
  depId=$(get "$AMC/$org/environments/$envId/deployments" | jq -r --arg n "$(jq -r .applicationName <<<"$cfg")" 'first(.items[]? | select(.name == $n) | .id) // empty')
  if [[ -n $depId ]]; then
    running=$(get "$AMC/$org/environments/$envId/deployments/$depId" | jq -c '{version: .application.ref.version,
      runtimeVersion: (.target.deploymentSettings.runtimeVersion // .currentRuntimeVersion // null), status, application: (.application.status // null)}')
  fi
  jq -nc --argjson e "$envJson" --arg tier "$(tier_of "$cfg" "$envJson")" --argjson r "$running" \
    '{environment: $e.name, type: ($e.type // null), production: ($e.isProduction == true), tier: $tier, running: $r}'
}

cmd_deploy() {
  local manifest=${1:?manifest} envKey=${2:?envKey} org=${3:?org} id=${4:?artifactId} ver=${5:?version} appRuntime=${6:?appRuntime} out=${7:?out}
  local cfg envName envId envType spaceName targetId targetType region runtime java channel name existing body code depId
  cfg=$(jq -ce --arg e "$envKey" '.environments[] | select(.id == $e)' "$manifest") || die "no environment '$envKey' in $manifest"
  envName=$(jq -r .name <<<"$cfg"); spaceName=$(jq -r .target <<<"$cfg"); name=$(jq -r .applicationName <<<"$cfg")
  java=$(jq -r '.runtime.javaVersion // "17"' "$manifest"); channel=$(jq -r '.runtime.releaseChannel // "LTS"' "$manifest")

  local envJson; envJson=$(env_json "$org" "$envName")
  envId=$(jq -r .id <<<"$envJson"); envType=$(jq -r '.type // "?"' <<<"$envJson")

  # Tier guard, last line of defence (V1 §6): uat/prod, or any env Anypoint marks as production, take
  # stable versions with a pinned runtime only.
  local tier; tier=$(tier_of "$cfg" "$envJson")
  if [[ $tier != dev ]]; then
    [[ $ver =~ $STABLE ]] || die "$envName is tier $tier: only stable X.Y.Z versions deploy there, not $ver"
    [[ -n $(jq -r '.runtimeVersion // empty' <<<"$cfg") ]] || die "$envName is tier $tier: pin artifact.runtimeVersion in the CAC"
  fi

  # Target: exactly one CH2 space with this name, available.
  local targets t n
  targets=$(get "/runtimefabric/api/organizations/$org/targets")
  t=$(jq -c --arg n "$spaceName" '[.[] | select(.name == $n)]' <<<"$targets"); n=$(jq length <<<"$t")
  (( n > 0 )) || die "target '$spaceName' not found in org $org; available: $(jq -r '[.[] | select((.type == "shared-space" or .type == "private-space") and .isAvailableForDeployments != false) | .name] | join(", ")' <<<"$targets")"
  (( n == 1 )) || die "$n targets are named '$spaceName' in org $org"
  t=$(jq -c '.[0]' <<<"$t")
  targetId=$(jq -r .id <<<"$t"); targetType=$(jq -r .type <<<"$t"); region=$(jq -r '.region // .nodes[0]?.location // "?"' <<<"$t")
  [[ $targetType == shared-space || $targetType == private-space ]] || die "'$spaceName' is a $targetType, not a CloudHub 2.0 space"
  jq -e '.isAvailableForDeployments != false' <<<"$t" >/dev/null || die "target '$spaceName' is not available for deployments (status $(jq -r '.status // "?"' <<<"$t"))"
  if [[ $targetType == private-space ]]; then
    local pe; pe=$(get "/runtimefabric/api/organizations/$org/privatespaces/$targetId" | jq -c '.environments // {}')
    jq -e --arg t "$envType" --arg o "$org" '((.type // "all") | ascii_downcase) as $pt | ($pt == "all" or $pt == ($t | ascii_downcase))
      and ((.businessGroups // ["all"]) | (index("all") or index($o)))' <<<"$pe" >/dev/null \
      || die "private space '$spaceName' does not accept environment $envName (type $envType) of org $org: $pe"
  fi
  log "target: $spaceName ($targetType, $region, id $targetId)"

  # Runtime: the manifest's runtimeVersion if set, else the newest patch of the pom's app.runtime minor
  # for this Java version; LTS skips Edge tags ("…e-java17").
  runtime=$(jq -r '.runtimeVersion // empty' <<<"$cfg")
  if [[ -z $runtime ]]; then
    runtime=$(jq -r --arg n "$targetId" --arg mm "$(cut -d. -f1-2 <<<"$appRuntime")." --arg j "java$java" --arg ch "$channel" '
      [.[] | select(.id == $n) | .runtimes[]? | select(.type == "mule") | .versions[]?
       | select((.baseVersion | startswith($mm)) and (.tag | endswith($j)) and ($ch != "LTS" or (.tag | test("e-java") | not)))]
      | sort_by(.baseVersion | split(".") | map(tonumber)) | last | if . then "\(.baseVersion):\(.tag)" else empty end' <<<"$targets")
    [[ -n $runtime ]] || die "no $channel runtime ${appRuntime%.*}.x / java$java on $spaceName"
  fi

  # Secure values: SECURE_FILE, the JSON {property: value} from `secrets.sh fetch` (0600). Only the keys the environment
  # lists (secureKeys + sharedSecure) are sent, and every one of them must be there.
  local want; want=$(jq -c '(.secureKeys // []) + (.sharedSecure // []) | unique' <<<"$cfg")
  if [[ -n ${SECURE_FILE:-} ]]; then
    [[ -r $SECURE_FILE ]] || die "SECURE_FILE $SECURE_FILE is not readable"
    (umask 077; jq --argjson w "$want" 'with_entries(select(.key as $k | $w | index($k)))' "$SECURE_FILE" > "$TMP/secure.json") \
      || die "SECURE_FILE is not a JSON object"
  else
    echo '{}' > "$TMP/secure.json"
  fi
  local gap; gap=$(jq -r --argjson w "$want" '. as $s | $w | map(select(($s[.] // "") == "")) | join(", ")' "$TMP/secure.json")
  [[ -z $gap ]] || die "secure properties without a value: $gap"
  log "properties (plain):$(jq -r '.properties // {} | keys | join(", ")' <<<"$cfg")"
  log "properties (secure): $(jq -r 'keys | join(", ")' "$TMP/secure.json")"
  log "CH2 replaces the whole property set on every deploy: keys not listed above are removed."

  # Mirrors runtimeDeploy.ts createDeployment (the Runtime Manager UI payload). Leaving out
  # `configuration` makes the CH2 agent crash with a ResourceRef NPE.
  (umask 077; jq -n --argjson c "$cfg" --slurpfile s "$TMP/secure.json" \
     --arg name "$name" --arg tid "$targetId" --arg rt "$runtime" --arg g "$org" --arg a "$id" --arg v "$ver" '{
    name: $name,
    target: { provider: "MC", targetId: $tid, replicas: ($c.replicas // 1), deploymentSettings: {
      clustered: false, enforceDeployingReplicasAcrossNodes: true,
      http: { inbound: { publicUrl: null, pathRewrite: null, lastMileSecurity: false, forwardSslSession: false } },
      jvm: {}, outbound: {}, updateStrategy: "rolling", disableAmLogForwarding: false,
      persistentObjectStore: false, generateDefaultPublicUrl: true, runtimeVersion: $rt } },
    application: {
      ref: { groupId: $g, artifactId: $a, version: $v, packaging: "jar" }, assets: [], desiredState: "STARTED",
      vCores: (($c.vCores // 0.1) | tostring),
      configuration: {
        "mule.agent.application.properties.service": { applicationName: $name,
          properties: ($c.properties // {}), secureProperties: $s[0] },
        "mule.agent.logging.service": { scopeLoggingConfigurations: [] } },
      integrations: { services: { objectStoreV2: { enabled: false } } } } }' > "$TMP/deploy.json")
  rm -f "$TMP/secure.json"

  existing=$(get "$AMC/$org/environments/$envId/deployments" | jq -r --arg n "$name" '.items[]? | select(.name == $n) | .id')
  local method=POST path="$AMC/$org/environments/$envId/deployments" action=created
  if [[ -n $existing ]]; then
    # CH2 can't move an app to another space; a PATCH would leave it where it is.
    local cur; cur=$(get "$AMC/$org/environments/$envId/deployments/$existing" | jq -r '.target.targetId // empty')
    [[ $cur == "$targetId" ]] || die "$name already runs on target $cur in $envName, not $spaceName; delete it first or pick that target"
    method=PATCH; path="$path/$existing"; action=updated
  fi
  log "$method deployment $name -> $envName / $spaceName, runtime $runtime, $(jq -r '"\(.target.replicas) x \(.application.vCores) vCores"' "$TMP/deploy.json")"
  if [[ ${ANYPOINT_DRY_RUN:-} == 1 ]]; then
    jq '.application.configuration["mule.agent.application.properties.service"].secureProperties |= map_values("****")' "$TMP/deploy.json" >&2
    log "dry run: nothing sent"; return
  fi
  for attempt in 1 2 3 4 5 6; do
    code=$(api "$method" "$path" -H 'Content-Type: application/json' --data-binary @"$TMP/deploy.json")
    (( code < 300 )) && break
    # Exchange can list the asset a moment before the deployment service can resolve it.
    if [[ $attempt -lt 6 ]] && grep -q 'No application with the provided GAV' "$TMP/body"; then
      log "deployment service can't resolve the GAV yet; retry $attempt/5"; sleep 5; continue
    fi
    die "$method deployment failed: HTTP $code $(err_text)"
  done
  rm -f "$TMP/deploy.json"
  depId=$(jq -r '.id // empty' "$TMP/body"); depId=${depId:-$existing}
  [[ -n $depId ]] || die "no deployment id in the response"

  # Wait until this version is applied and running.
  local waited=0 d st app v
  while :; do
    d=$(get "$AMC/$org/environments/$envId/deployments/$depId")
    st=$(jq -r .status <<<"$d"); app=$(jq -r '.application.status // ""' <<<"$d"); v=$(jq -r .application.ref.version <<<"$d")
    log "  status=$st application=$app version=$v (${waited}s)"
    [[ $st == APPLIED && $app == RUNNING && $v == "$ver" ]] && break
    [[ $st == FAILED ]] && die "deployment FAILED: $(jq -r '[.replicas[]? | .reason | select(. != "")] | join("; ")' <<<"$d")"
    (( waited < 480 )) || die "app not RUNNING after ${waited}s (status=$st application=$app)"
    sleep 10; waited=$((waited + 10))
  done
  # Confirm where it landed.
  [[ $(jq -r '.target.targetId // empty' <<<"$d") == "$targetId" ]] || die "deployment is on target $(jq -r '.target.targetId' <<<"$d"), expected $spaceName ($targetId)"
  log "replicas: $(jq -r '[.replicas[]? | "\(.state // "?") @ \(.deploymentLocation // "?")"] | join(", ")' <<<"$d")"
  jq -n --arg id "$depId" --arg env "$envName" --arg envId "$envId" --arg rt "$runtime" --arg action "$action" \
    --arg url "$(jq -r '.target.deploymentSettings.http.inbound.publicUrl // empty' <<<"$d")" \
    --arg tn "$spaceName" --arg tt "$targetType" --arg tr "$region" --arg tid "$targetId" \
    '{deploymentId:$id, environment:$env, environmentId:$envId, runtimeVersion:$rt, action:$action, publicUrl:$url,
      targetName:$tn, targetType:$tt, targetRegion:$tr, targetId:$tid}' > "$out"
  log "deployment $action: $name $ver RUNNING"
}

cmd_smoke() {
  local url=${1:?url} path=${2:?path} code
  [[ -n $url ]] || die "no public URL"
  for attempt in 1 2 3 4 5 6; do
    code=$(curl -s -o /dev/null -m 20 -w '%{http_code}' "${url%/}$path") || code=000
    log "smoke GET ${url%/}$path -> HTTP $code"
    [[ $code == 2?? || $code == 401 || $code == 403 ]] && return
    sleep 10
  done
  die "smoke test failed (last HTTP $code)"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  token)      cmd_token ;;
  whoami)     cmd_whoami ;;
  targets)    cmd_targets "$@" ;;
  publish)    cmd_publish "$@" ;;
  wait-asset) cmd_wait_asset "$@" ;;
  deploy)     cmd_deploy "$@" ;;
  env-state)  cmd_env_state "$@" ;;
  smoke)      cmd_smoke "$@" ;;
  versions)   cmd_versions "$@" ;;
  version-info) cmd_version_info "$@" ;;
  next-release) cmd_next_release "$@" ;;
  latest-stable) cmd_latest_stable ;;
  snapshot-version) cmd_snapshot_version "$@" ;;
  *) die "usage: anypoint.sh token|whoami|targets|publish|wait-asset|deploy|env-state|smoke|versions|version-info|next-release|latest-stable|snapshot-version" ;;
esac

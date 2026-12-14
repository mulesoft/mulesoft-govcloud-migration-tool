// Shared steps for the ci/ jobs (branch-init, snapshot, release, <tier>/deploy; docs/V1_VERSIONING.md, B5_GLOBAL_JOBS.md).
// Loaded with `load 'pipelines/lib/cac.groovy'` after the default checkout of the central repo.
// Rules: every `sh` that holds ANYPOINT_TOKEN or a Vault login starts with `set +x`; secure properties by name only,
// their values only in the 0600 SECURE_FILE of a deploy.

// ci/<tier>/deploy: CAC_FILE of CAC_REPO @ CAC_REF. Returns the config (loadConfig).
def readConfig() {
  if (params.CAC_FILE?.startsWith('(')) error("${params.CAC_FILE}: nothing to deploy (cac/apply lists this tier's CAC files here)")
  cloneCac(params.CAC_REF)
  return loadConfig(params.CAC_FILE)
}

// migration-cac (CAC_REPO) at ref -> cac-repo/, and the packages of the cac CLI. Empties out/.
def cloneCac(String ref) {
  if (!(params.CAC_REPO ==~ /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/) || !(ref ==~ /[A-Za-z0-9._\/-]+/)) error('Invalid CAC_REPO or CAC ref')
  sh 'rm -rf cac-repo out && mkdir out'
  withEnv(["CAC_REF=${ref}"]) {
    withCredentials([gitUsernamePassword(credentialsId: 'github-pat')]) {
      sh 'git clone -q --depth 1 -b "$CAC_REF" "https://github.com/$CAC_REPO.git" cac-repo'
    }
  }
  sh 'npm ci --prefix cac --no-audit --no-fund --loglevel=error'
}

// A run started by the GitHub webhook (Generic Webhook Trigger), not by hand or by cron.
def isWebhook() { !currentBuild.getBuildCauses('org.jenkinsci.plugins.gwt.GenericCause').isEmpty() }

// The app of a branch-init, snapshot or release run (B5 §7), in migration-cac main: a webhook run looks up the
// payload's repo (GIT_REPO), a hand run takes APP (<bg>/<app>, any folder of the repo). The app is the repo (F58):
// APP_ID is its app id (the first of its folders), the same for every folder, so one repo has one lock and one
// release. Sets APP_ID and, from the first CAC file, loadConfig's env. Returns {bg, app, repo, git, appIds,
// files: [{cacFile, env, tier}]} (files: every env of the repo, in all its folders), or null when the webhook's repo
// is not in the CAC (the caller ends the run as NOT_BUILT).
def resolveApp() {
  def webhook = isWebhook()
  if (!webhook && (params.APP ?: '(').startsWith('(')) error("APP ${params.APP} is for webhook and nightly runs: pick an app")
  def by = webhook ? 'repo' : 'app', value = webhook ? (env.GIT_REPO ?: '') : params.APP
  if (!(value ==~ /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/)) error("Invalid ${by} '${value}'")
  cloneCac('main')
  def rc = withEnv(["BY=${by}", "VALUE=${value}"]) { sh(script: 'node cac/cli.js lookup cac-repo "$BY" "$VALUE" > lookup.json', returnStatus: true) }
  if (rc != 0) {
    if (!webhook) error("${value}: not found in ${params.CAC_REPO} main (the error is above)")
    echo "${value} is not an app repo in ${params.CAC_REPO} main (above): nothing to do"
    return null
  }
  def app = readJSON(file: 'lookup.json', returnPojo: true)
  env.APP_ID = "${app.bg}/${app.app}"
  loadConfig(app.files[0].cacFile)
  echo "app ${env.APP_ID}: repo ${env.TARGET_REPO}, CAC files ${app.files.collect { "${it.cacFile} (${it.tier})" }.join(', ')}" +
       (app.appIds.size() > 1 ? "; folders ${app.appIds.join(', ')}" : '')
  return app
}

// cacFile of cac-repo/ -> deploy-config.json (`cac deploy-config`). Sets DEPLOY_CONFIG, DEPLOY_ENV, TARGET_REPO,
// TARGET_ORG, ANYPOINT_URI. Returns the config.
def loadConfig(String cacFile) {
  if (!(cacFile ==~ /target\/[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+/)) error("Invalid CAC file '${cacFile}'")
  withEnv(["CAC_FILE=${cacFile}"]) { sh 'node cac/cli.js deploy-config cac-repo "$CAC_FILE" > deploy-config.json' }
  env.DEPLOY_CONFIG = 'deploy-config.json'
  def config = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true)
  env.DEPLOY_ENV = config.environments[0].id
  env.TARGET_REPO = config.app.repo
  env.TARGET_ORG = config.target.orgId
  env.ANYPOINT_URI = config.target.controlPlaneUri
  if (!(env.TARGET_REPO ==~ /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/)) error("Invalid repo '${env.TARGET_REPO}'")
  return config
}

// This job's environment in the deploy config.
def deployEnv() {
  def config = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true)
  for (e in config.environments) { if (e.id == env.DEPLOY_ENV) { return e } }
  error("No environment '${env.DEPLOY_ENV}' in ${env.DEPLOY_CONFIG}")
}

// Secure properties live in Vault (B5 §5): the app's keys in vault.path, the env-wide ones in vault.shared, read with
// the login vault-<bg>-<env> of this tier folder. Returns [[path, [keys]], …] without the paths that have no keys.
def vaultPaths() {
  def config = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true)
  if (config.secrets.backend != 'vault') error("cac.yaml secrets.backend is ${config.secrets.backend}; secrets.sh is for Vault")
  def e = deployEnv()
  return [[config.vault.path, e.secureKeys ?: []], [config.vault.shared, e.sharedSecure ?: []]].findAll { it[1] }
}

def shq(String s) { "'" + s.replace("'", "'\\''") + "'" }

// `secrets.sh <cmd> [first] <path> <keys>` for every Vault path of the app+env, one line each.
def secretsLines(String cmd, String first = '') {
  vaultPaths().collect { p -> (["bash pipelines/lib/secrets.sh ${cmd}", first, shq(p[0])] + p[1].collect { shq(it) }).findAll { it }.join(' ') }.join('\n')
}

// Runs script after a Vault login with vault-<bg>-<env>; the token is revoked when it ends. Never prints a value.
def withVault(String script) {
  def config = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true)
  def tmp = env.WORKSPACE_TMP ?: "${env.WORKSPACE}@tmp"
  withEnv(["VAULT_ADDR=${config.secrets.address}", "VAULT_MOUNT=${config.secrets.mount}", "VAULT_TOKEN_FILE=${tmp}/vault-token"]) {
    withCredentials([usernamePassword(credentialsId: "vault-${config.vault.role}", usernameVariable: 'VAULT_ROLE_ID', passwordVariable: 'VAULT_SECRET_ID')]) {
      sh 'set +x\nmkdir -p "$(dirname "$VAULT_TOKEN_FILE")"\nbash pipelines/lib/secrets.sh login\n' +
         'trap \'rm -f "${SECURE_FILE:-/nonexistent}"; bash pipelines/lib/secrets.sh revoke\' EXIT\n' + script
    }
  }
}

// Every secure key of the app+env has a value in Vault; names only, never values. Fails the run before any deploy.
def secretsCheck() {
  def lines = secretsLines('check')
  if (!lines) { echo 'no secure properties in the CAC file'; return }
  withVault(lines)
}

// TARGET_REPO at ref -> dir (detached, depth 1). Returns the pom.
def fetchApp(String dir, String ref) {
  if (!(ref ==~ /[A-Za-z0-9._\/-]+/)) error("Invalid ref '${ref}'")
  withEnv(["DIR=${dir}", "REF=${ref}"]) {
    withCredentials([gitUsernamePassword(credentialsId: 'github-pat')]) {
      sh '''
        rm -rf "$DIR" && git init -q "$DIR"
        git -C "$DIR" fetch -q --depth 1 "https://github.com/$TARGET_REPO.git" "$REF"
        git -C "$DIR" checkout -q --detach FETCH_HEAD
      '''
    }
  }
  return readMavenPom(file: "${dir}/pom.xml")
}

// TARGET_REPO at TARGET_REF -> app/. Sets APP_SHA, APP_ARTIFACT, APP_RUNTIME. Returns the pom.
def checkoutApp() {
  def pom = fetchApp('app', env.TARGET_REF)
  env.APP_SHA = sh(script: 'git -C app rev-parse HEAD', returnStdout: true).trim()
  env.APP_ARTIFACT = pom.artifactId
  env.APP_RUNTIME = pom.properties['app.runtime'] ?: ''
  if (pom.groupId != env.TARGET_ORG) error("pom groupId ${pom.groupId} must be the target org ${env.TARGET_ORG} (Exchange owner)")
  if (!env.APP_RUNTIME) error('pom has no app.runtime property')
  return pom
}

// Stopgap until the P3 rescan: a source org id left in the app fails at deploy time on CH2 (F20).
def sourceOrgCheck() {
  sh '''
    ids=$(jq -r '.source.orgIds // [] | join("|")' "$DEPLOY_CONFIG")
    [ -n "$ids" ] || exit 0
    if grep -rnE "$ids" app/pom.xml app/mule-artifact.json app/src/main; then
      echo "Source org ids are still referenced (above): migrate them to the target org $TARGET_ORG" >&2
      exit 1
    fi
    echo "no source org ids in pom.xml, mule-artifact.json, src/main"
  '''
}

// Maven reads the image's read-only seed (M2_SEED, F44) after the build's own empty ~/.m2: no download for what the
// seed has, and nothing a build fetches is kept for the next one.
def mvnSeed() { '-Dmaven.repo.local.tail="$M2_SEED" -Dmaven.repo.local.tail.ignoreAvailability=true' }

// version into <dir>/pom.xml, in the workspace only; the repo keeps its own version.
def stampVersion(String dir, String version) {
  withEnv(["DIR=${dir}", "VER=${version}"]) {
    sh 'cd "$DIR" && JAVA_HOME=$JDK17_HOME mvn -B ' + mvnSeed() + ' org.codehaus.mojo:versions-maven-plugin:2.18.0:set -DnewVersion="$VER" -DgenerateBackupPoms=false'
    sh 'grep -m1 -o "<version>$VER</version>" "$DIR/pom.xml"'
  }
}

// Before a version commit or a publish, for a pom stamped on a build agent (B5 §4): after differs from before in one
// line only, and that line is <version>version</version>. Files, not git: a stash keeps no empty directories, so an
// unstashed .git is no repo.
def onlyVersionChanged(String before, String after, String version) {
  withEnv(["BEFORE=${before}", "AFTER=${after}", "VER=${version}"]) {
    sh '''
      diff -U0 "$BEFORE" "$AFTER" | grep -E '^[-+][^-+]' || { echo "the version stamp changed nothing" >&2; exit 1; }
      [ "$(diff "$BEFORE" "$AFTER" | grep -c '^[<>]')" = 2 ] || { echo "the version stamp changed more than one line" >&2; exit 1; }
      diff "$BEFORE" "$AFTER" | grep -qE "^> *<version>$VER</version> *$" || { echo "the changed line is not <version>$VER</version>" >&2; exit 1; }
    '''
  }
}

// Runs body with the Vault login vault-ci-<login> (CI_ROLE_ID / CI_SECRET_ID) and the Vault of the deploy config, for
// `ci-login.sh <login>` (publish or build; F55): the target org's token, on trusted.
def withCiLogin(String login, Closure body) {
  def config = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true)
  withEnv(["VAULT_ADDR=${config.secrets.address}", "VAULT_MOUNT=${config.secrets.mount}"]) {
    withCredentials([usernamePassword(credentialsId: "vault-ci-${login}", usernameVariable: 'CI_ROLE_ID', passwordVariable: 'CI_SECRET_ID')]) {
      return body()
    }
  }
}

// Runs script with ANYPOINT_TOKEN set (never printed); returns its stdout.
def withToken(String script) {
  withCiLogin('publish') {
    return sh(script: 'set +x\nANYPOINT_TOKEN=$(bash pipelines/lib/ci-login.sh publish)\nexport ANYPOINT_TOKEN\n' + script, returnStdout: true).trim()
  }
}

// Runs script with GH_TOKEN set (github.sh); returns its stdout.
def withGitHub(String script) {
  withCredentials([usernamePassword(credentialsId: 'github-pat', usernameVariable: 'GH_USER', passwordVariable: 'GH_TOKEN')]) {
    return sh(script: script, returnStdout: true).trim()
  }
}

// Why branch is not a work branch of the resolved app (git.branchPrefix*, not git.deployBranch), or null if it is.
def notWorkBranch(Map app, String branch) {
  if (!(branch ==~ /[A-Za-z0-9._\/-]+/)) error("Invalid branch '${branch}'")
  if (branch.startsWith(app.git.branchPrefix) && branch != app.git.deployBranch) return null
  return "${branch} is not a work branch of ${env.APP_ID}: it must start with ${app.git.branchPrefix} (git.branchPrefix) and not be ${app.git.deployBranch}"
}

// A read-only Exchange token for a build agent (B5 §4), minted on trusted with the build login (ci-login.sh build) and
// stashed as 'token' (a 0600 file; Jenkins deletes stashes when the build ends). Never in env or a step argument: the
// build keeps those in its records.
def stashBuildToken() {
  withCiLogin('build') {
    sh 'set +x\nrm -rf token && mkdir -m 700 token && (umask 077; bash pipelines/lib/ci-login.sh build > token/anypoint)'
  }
  stash name: 'token', includes: 'token/anypoint'
  sh 'rm -rf token'
}

// On a build agent (no checkout, no credential): the stashed app stamped to version (null: built as fetched) and
// packaged with the stashed read-only token (managed maven-settings), which Maven needs for the app's Exchange
// dependencies (the RAML spec). MUnit is skipped until EE repo access exists (plan R1). Stashes 'built': the pom and the jar.
def packageApp(String version) {
  unstash 'app'
  unstash 'token'
  if (version) stampVersion('app', version)
  configFileProvider([configFile(fileId: 'maven-settings', variable: 'SETTINGS')]) {
    sh '''
      set +x
      ANYPOINT_TOKEN=$(cat token/anypoint)
      rm -rf token
      export ANYPOINT_TOKEN
      cd app
      JAVA_HOME=$JDK17_HOME mvn -B -s "$SETTINGS" ''' + mvnSeed() + ''' -DskipMunitTests clean package
    '''
  }
  stash name: 'built', includes: 'app/pom.xml, app/target/*-mule-application.jar'
}

// On trusted: the fetched app, then the build agent's pom and jar over it. The pom may differ in the version line only
// (version), or not at all (null: packaged as fetched).
def unstashBuilt(String version) {
  sh 'rm -rf app out && mkdir out'
  unstash 'app'
  sh 'cp app/pom.xml out/pom.fetched.xml'
  unstash 'built'
  if (version) onlyVersionChanged('out/pom.fetched.xml', 'app/pom.xml', version)
  else sh 'cmp out/pom.fetched.xml app/pom.xml || { echo "the build agent changed the pom" >&2; exit 1; }'
}

// version to every dev-tier env of the app, one ci/dev/deploy run each, in order. Call it with no node: the wait
// holds no executor. Returns the runs as markdown links.
def deployDev(Map app, String version) {
  def files = app.files.findAll { it.tier == 'dev' }.collect { it.cacFile }
  if (!files) { echo "${env.APP_ID} has no dev-tier env in the CAC: nothing to deploy"; return [] }
  return files.collect { f ->
    def run = build(job: '/ci/dev/deploy', parameters: [
      string(name: 'CAC_FILE', value: f), string(name: 'CAC_REPO', value: params.CAC_REPO),
      string(name: 'CAC_REF', value: 'main'), string(name: 'VERSION', value: version)])
    "[${run.fullProjectName} #${run.number}](${run.absoluteUrl})".toString()
  }
}

// ci/release's nightly dry run (B5 §7): every app with a git.url in migration-cac main, GitHub API only. Lists
//   unreleased merge: the deploy branch head is not the commit the latest vX.Y.Z tag released;
//   branch without branch-init: a work branch that contains the deploy head and still has its pom version, when
//   that version is behind the next snapshot (latest tag + 1 patch).
// Returns the findings, one line each; the caller ends UNSTABLE if there are any.
def catchUp() {
  cloneCac('main')
  sh 'node cac/cli.js jobs cac-repo > out/jobs.json'
  def seen = [] as Set
  def found = []
  readJSON(file: 'out/jobs.json', returnPojo: true).apps.each { a ->
    def id = a.appId.toString()
    if (!seen.add(id)) return   // one line per env file: one check per repo (F58)
    env.TARGET_REPO = a.repo
    def head = commitOf(a.deployBranch)
    // The migration assistant creates the deploy branch: not migrated yet, nothing missed.
    if (!head) { echo "${id}: no ${a.deployBranch} branch in ${a.repo} yet (migration assistant not run): not counted"; return }
    def tag = withGitHub('bash pipelines/lib/github.sh latest-tag "$TARGET_REPO"')
    if (!tag) {
      echo "${id}: no vX.Y.Z tag yet (${a.deployBranch} ${head.sha.take(7)}): nothing released, not counted"
    } else {
      def released = commitOf(tag).parent
      def cmp = compare(released, head.sha)
      if (cmp != 'identical') found << "${id}: ${a.deployBranch} ${head.sha.take(7)} is ${cmp} of ${tag} (released ${released.take(7)}): run ci/release APP=${id}"
    }
    withEnv(["DEPLOY_REF=${head.sha}"]) { withGitHub('bash pipelines/lib/github.sh file "$TARGET_REPO" "$DEPLOY_REF" pom.xml out/pom.deploy.xml') }
    def deployVersion = readMavenPom(file: 'out/pom.deploy.xml').version
    // branch-init leaves a pom already at the next snapshot as it is (e.g. nothing released yet): not missed.
    // The latest tag stands in for the latest Exchange release.
    def nextSnapshot = withEnv(["POM_VERSION=${deployVersion}", "TAG=${tag ?: ''}"]) {
      sh(script: '''jq -n --arg t "${TAG#v}" '[$t | select(. != "") | {version: .}]' | bash pipelines/lib/anypoint.sh next-release "$POM_VERSION"''',
        returnStdout: true).trim() + '-SNAPSHOT'
    }
    def branches = withEnv(["PREFIX=${a.branchPrefix}"]) { withGitHub('bash pipelines/lib/github.sh branches "$TARGET_REPO" "$PREFIX"') }
    branches.readLines().findAll { it && it != a.deployBranch && !it.startsWith('release-') }.each { b ->
      if (!(compare(head.sha, b) in ['identical', 'ahead'])) return
      def got = withEnv(["BRANCH_REF=${b}"]) { withGitHub('bash pipelines/lib/github.sh file "$TARGET_REPO" "$BRANCH_REF" pom.xml out/pom.branch.xml') }
      if (got == 'missing') return
      if (deployVersion != nextSnapshot && readMavenPom(file: 'out/pom.branch.xml').version == deployVersion) found << "${id}: branch ${b} still has pom ${deployVersion}: run ci/branch-init APP=${id} BRANCH=${b}"
    }
    echo "${id}: checked"
  }
  return found
}

// APP_VERSION to Exchange, labelled sha-<APP_SHA>, then waits until it can be deployed. Sets EXCHANGE_ARTIFACT.
def publish() {
  withCiLogin('publish') {
    sh '''
      set +x
      ANYPOINT_TOKEN=$(bash pipelines/lib/ci-login.sh publish)
      export ANYPOINT_TOKEN
      JAR=$(ls app/target/*-mule-application.jar)
      bash pipelines/lib/anypoint.sh publish "$TARGET_ORG" "$APP_ARTIFACT" "$APP_VERSION" app/pom.xml "$JAR" "$APP_SHA" > out/exchange-artifact
      bash pipelines/lib/anypoint.sh wait-asset "$TARGET_ORG" "$(cat out/exchange-artifact)" "$APP_VERSION"
    '''
  }
  env.EXCHANGE_ARTIFACT = readFile('out/exchange-artifact').trim()
}

// EXCHANGE_ARTIFACT:APP_VERSION to DEPLOY_ENV (CAC target space). Sets PUBLIC_URL and DEPLOY_SUMMARY.
// Callers hold the app+env lock `deploy:<CAC_FILE>` (V1 §5), shared by every job that deploys there.
// Secure values: fetched from Vault into a 0600 file in WORKSPACE_TMP (SECURE_FILE), the Vault token revoked right after,
// the file deleted when the step ends. The Anypoint token comes after that, from its own Vault login (ci-login.sh).
def deploy() {
  def fetch = secretsLines('fetch', '"$SECURE_FILE"')
  def run = '''
    ANYPOINT_TOKEN=$(bash pipelines/lib/ci-login.sh publish)
    export ANYPOINT_TOKEN
    bash pipelines/lib/anypoint.sh deploy "$DEPLOY_CONFIG" "$DEPLOY_ENV" "$TARGET_ORG" "$EXCHANGE_ARTIFACT" "$APP_VERSION" "$APP_RUNTIME" out/deploy.json
  '''
  withEnv(["SECURE_FILE=${env.WORKSPACE_TMP ?: env.WORKSPACE + '@tmp'}/secure.json"]) {
    withCiLogin('publish') {
      if (fetch) {
        withVault('rm -f "$SECURE_FILE"\n' + fetch + '\nbash pipelines/lib/secrets.sh revoke\n' + run)
      } else {
        sh 'set +x\nunset SECURE_FILE\n' + run
      }
    }
  }
  def d = readJSON(file: 'out/deploy.json', returnPojo: true)
  env.PUBLIC_URL = d.publicUrl ?: ''
  env.DEPLOY_SUMMARY = "${d.action} in ${d.environment} on ${d.targetName} (${d.targetType}, ${d.targetRegion}), runtime ${d.runtimeVersion}"
  echo "deployment ${d.deploymentId}: ${env.DEPLOY_SUMMARY}, ${env.PUBLIC_URL}"
}

// Only when the CAC file sets smokePath: there is no default path (an APIkit app answers 404 on `/`).
def smoke() {
  def path = deployEnv().smokePath
  if (!path) {
    echo "${params.CAC_FILE} has no smokePath: smoke test skipped"
    return
  }
  withEnv(["SMOKE_PATH=${path}"]) {
    sh 'bash pipelines/lib/anypoint.sh smoke "$PUBLIC_URL" "$SMOKE_PATH"'
  }
}

// GitHub commit status on sha (default APP_SHA).
def status(String state, String context, String desc, String sha = null) {
  withEnv(["STATE=${state}", "CONTEXT=${context}", "DESC=${desc}", "STATUS_SHA=${sha ?: env.APP_SHA}"]) {
    echo withGitHub('bash pipelines/lib/github.sh status "$TARGET_REPO" "$STATUS_SHA" "$STATE" "$CONTEXT" "$DESC" "$BUILD_URL"')
  }
}

// [sha:, parent:] of a commit or tag in TARGET_REPO, or null if there is none.
def commitOf(String ref) {
  def out = withEnv(["REF=${ref}"]) { withGitHub('bash pipelines/lib/github.sh commit "$TARGET_REPO" "$REF"') }
  if (out == 'missing') return null
  def p = out.split(' ')
  return [sha: p[0], parent: p[1]]
}

// head vs base in TARGET_REPO: identical | ahead | behind | diverged.
def compare(String base, String head) {
  withEnv(["BASE_REF=${base}", "HEAD_REF=${head}"]) { withGitHub('bash pipelines/lib/github.sh compare "$TARGET_REPO" "$BASE_REF" "$HEAD_REF"') }
}

// The work-branch version (V1 §5): max(pom X.Y.Z, latest stable + 1 patch)-SNAPSHOT. Needs out/versions.json.
def nextSnapshot(String pomVersion) {
  withEnv(["POM_VERSION=${pomVersion}"]) {
    return sh(script: 'bash pipelines/lib/anypoint.sh next-release "$POM_VERSION" < out/versions.json', returnStdout: true).trim() + '-SNAPSHOT'
  }
}

return this

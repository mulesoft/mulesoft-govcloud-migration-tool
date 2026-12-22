// Job DSL, run by JCasC on every Jenkins start and reload (B5 §2, §3):
//   - the folders cac, ci, ci/dev, ci/uat, ci/prod, migration, created through the Jenkins API if missing (loaded from
//     disk at a start). Job DSL would rewrite a folder it declares and drop its credentials (F28), so no DSL script here
//     or in jenkins/dsl declares a folder.
//   - every static credential, from Vault govcloud/jenkins/* (AppRole jenkins): the global github-pat
//     and webhook-hmac, and the cac/, ci/ and migration/ folder credentials. A value that is empty (not filled in yet) or
//     unreadable (Vault sealed or down) is skipped with one line and the credential from the last start stays. Values are
//     never printed.
//   - the jobs migration/govcloud-migration-assistant, cac/sync-platform, cac/sync and cac/apply. Parameters live here (not in the Jenkinsfiles) so
//     they exist before the first run. The ci/ jobs are created by cac/apply (jenkins/dsl/ci_jobs.groovy).
import com.cloudbees.hudson.plugins.folder.Folder
import com.cloudbees.hudson.plugins.folder.properties.FolderCredentialsProvider.FolderCredentialsProperty
import com.cloudbees.plugins.credentials.CredentialsScope
import com.cloudbees.plugins.credentials.domains.Domain
import com.cloudbees.plugins.credentials.domains.DomainCredentials
import com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl
import com.cloudbees.plugins.credentials.SystemCredentialsProvider
import groovy.json.JsonOutput
import groovy.json.JsonSlurper
import hudson.model.Items
import hudson.util.Secret
import jenkins.model.Jenkins
import org.jenkinsci.plugins.plaincredentials.impl.StringCredentialsImpl

def centralRepo = 'https://github.com/<owner>/govcloud-cicd.git'
def cacRepo = '<owner>/migration-cac'

// --- Folders --------------------------------------------------------------------------------------------------------
// At a start JCasC runs before Jenkins loads the jobs from disk. Creating a folder that is on disk would overwrite its
// config.xml and drop its credentials (the Vault logins cac/apply writes into ci/<tier>), so a top-level folder on
// disk is loaded instead, with everything in it.
def ensureFolder = { String path, String description ->
  def jenkins = Jenkins.get()
  def f = jenkins.getItemByFullName(path, Folder)
  if (f) return f
  def cut = path.lastIndexOf('/')
  def name = path.substring(cut + 1)
  def dir = new File(jenkins.rootDir, "jobs/${name}")
  if (cut < 0 && new File(dir, 'config.xml').exists()) {
    f = Items.load(jenkins, dir)
    jenkins.putItem(f)
    return f
  }
  def parent = cut < 0 ? jenkins : jenkins.getItemByFullName(path.substring(0, cut), Folder)
  f = parent.createProject(Folder, name)
  f.description = description
  println "folder ${path}: created"
  return f
}

def cac = ensureFolder('cac', 'Jobs that work on the migration-cac repo.')
def ci = ensureFolder('ci', 'The build jobs of every app in migration-cac (created by cac/apply).')
['dev', 'uat', 'prod'].each { tier ->
  ensureFolder("ci/${tier}", "Deploys to the ${tier}-tier envs. Holds one Vault login per ${tier}-tier <bg>-<env> (cac/apply).")
}
// Job 1 only needs the read-only build token (F47), so it does not live in ci/ (publish / deploy login).
def migration = ensureFolder('migration', 'Job 1, the migration assistant. Holds only the read-only build login.')

// --- Vault: the values come from govcloud/jenkins/<path> ------------------------------------------------------------
// Logs in as AppRole jenkins (VAULT_ROLE_ID + /run/secrets/vault_jenkins_secret_id), reads the paths asked for, and
// revokes its token at the end of the script. Only paths and key names are ever printed.
def vaultAddr = (System.getenv('VAULT_ADDR') ?: 'http://vault:8200').replaceAll('/+$', '')
def vaultCall = { String method, String path, Map body, String token ->
  def c = new URL("${vaultAddr}/v1/${path}").openConnection()
  c.requestMethod = method
  c.connectTimeout = 5000
  c.readTimeout = 10000
  c.setRequestProperty('Content-Type', 'application/json')
  if (token) c.setRequestProperty('X-Vault-Token', token)
  if (body != null) {
    c.doOutput = true
    c.outputStream.withWriter('UTF-8') { it << JsonOutput.toJson(body) }
  }
  int code = c.responseCode
  if (code >= 400) throw new IOException("Vault ${method} ${path}: HTTP ${code}")
  def text = c.inputStream.getText('UTF-8')
  return text ? new JsonSlurper().parseText(text) : [:]
}
def vaultToken = null
try {
  def secretIdFile = new File('/run/secrets/vault_jenkins_secret_id')
  def secretId = secretIdFile.canRead() ? secretIdFile.text.trim() : ''
  if (!secretId) throw new IOException('/run/secrets/vault_jenkins_secret_id is empty: start Jenkins with jenkins/up.sh')
  vaultToken = vaultCall('POST', 'auth/approle/login', [role_id: System.getenv('VAULT_ROLE_ID') ?: 'jenkins', secret_id: secretId], null).auth.client_token
} catch (Exception e) {
  println "vault: login as AppRole jenkins failed (${e.message}): no credential is loaded; the ones from the last start stay"
}
def vaultCache = [:]
// vaultValue('<path>/<key>') -> the value of govcloud/jenkins/<path> key <key>, or null (empty, missing, no Vault).
def vaultValue = { String ref ->
  if (!vaultToken) return null
  def cut = ref.lastIndexOf('/')
  def path = ref.substring(0, cut)
  def key = ref.substring(cut + 1)
  if (!vaultCache.containsKey(path)) {
    try { vaultCache[path] = vaultCall('GET', "govcloud/data/jenkins/${path}", null, vaultToken).data.data }
    catch (Exception e) { println "vault: govcloud/jenkins/${path}: ${e.message}"; vaultCache[path] = [:] }
  }
  def v = (vaultCache[path][key] ?: '').toString().trim()
  return v ?: null
}

// --- Global credentials ---------------------------------------------------------------------------------------------
def globalStore = SystemCredentialsProvider.getInstance().store
def upsertGlobal = { c ->
  def old = globalStore.getCredentials(Domain.global()).find { it.id == c.id }
  old ? globalStore.updateCredentials(Domain.global(), old, c) : globalStore.addCredentials(Domain.global(), c)
}
def pat = vaultValue('inputs/github_pat')
if (pat) {
  upsertGlobal(new UsernamePasswordCredentialsImpl(CredentialsScope.GLOBAL, 'github-pat',
    'GitHub fine-grained PAT (the app repos, migration-cac, govcloud-cicd)', 'x-access-token', pat))
} else println 'credentials github-pat: skipped (govcloud/jenkins/inputs github_pat is not filled in)'
def hmac = vaultValue('webhooks/webhook_hmac')
if (hmac) {
  upsertGlobal(new StringCredentialsImpl(CredentialsScope.GLOBAL, 'webhook-hmac',
    'GitHub webhook secret: the Generic Webhook Trigger whitelist checks every signature (B5 §7)', Secret.fromString(hmac)))
} else println 'credentials webhook-hmac: skipped (govcloud/jenkins/webhooks webhook_hmac is not filled in)'

// --- Folder credentials ---------------------------------------------------------------------------------------------

def upsert = { Folder target, c ->
  def prop = target.properties.get(FolderCredentialsProperty)
  if (!prop) { prop = new FolderCredentialsProperty(new DomainCredentials[0]); target.addProperty(prop) }
  def store = prop.store
  def old = store.getCredentials(Domain.global()).find { it.id == c.id }
  old ? store.updateCredentials(Domain.global(), old, c) : store.addCredentials(Domain.global(), c)
}

def secretText = { Folder target, String id, String ref, String description ->
  def v = vaultValue(ref)
  if (!v) { println "credentials ${target.fullName}/${id}: skipped (govcloud/jenkins/${ref} is not filled in)"; return }
  upsert(target, new StringCredentialsImpl(CredentialsScope.GLOBAL, id, description, Secret.fromString(v)))
}

def usernamePassword = { Folder target, String id, String userRef, String passwordRef, String description ->
  def user = vaultValue(userRef)
  def password = vaultValue(passwordRef)
  if (!user || !password) {
    println "credentials ${target.fullName}/${id}: skipped (govcloud/jenkins/${userRef} or ${passwordRef} is not filled in)"
    return
  }
  upsert(target, new UsernamePasswordCredentialsImpl(CredentialsScope.GLOBAL, id, description, user, password))
}

// The org logins and the CI logins moved into Vault (org-logins/<side>, ci-publish/login, ci-build/login;
// jenkins/vault-init.sh): their old credentials go.
def remove = { Folder target, String id ->
  def store = target.properties.get(FolderCredentialsProperty)?.store
  def old = store?.getCredentials(Domain.global())?.find { it.id == id }
  if (old) { store.removeCredentials(Domain.global(), old); println "credentials ${target.fullName}/${id}: removed (the login is in Vault now)" }
}
['anypoint-source-app', 'anypoint-source-user', 'anypoint-target-reader'].each { remove(cac, it) }
['anypoint-ci-app', 'anypoint-build-app'].each { remove(ci, it) }
remove(migration, 'anypoint-build-app')
usernamePassword(cac, 'vault-org-logins', 'approle-org-logins/role_id', 'approle-org-logins/secret_id',
  'Vault AppRole org-logins: role_id / secret_id (reads org-logins/source and /target: cac/sync, cac/sync-platform; jenkins/vault-init.sh)')
usernamePassword(cac, 'vault-cac-apply', 'approle-cac-apply/role_id', 'approle-cac-apply/secret_id',
  'Vault AppRole cac-apply: role_id / secret_id (written by jenkins/vault-init.sh; B5 §5)')
secretText(cac, 'cac-webhook-token', 'webhooks/cac_webhook_token', 'Selects cac/apply in the migration-cac webhook URL (B5 §7)')
secretText(cac, 'ci-webhook-token', 'webhooks/webhook_token', 'The token cac/apply writes into every app-repo webhook URL (= ci/webhook-token)')
secretText(cac, 'webhook-url', 'inputs/smee_url', 'The URL every webhook delivers to (sandbox: the smee.io channel)')
secretText(ci, 'webhook-token', 'webhooks/webhook_token', 'Selects ci/branch-init, snapshot and release in the app-repo webhook URLs (B5 §7)')
usernamePassword(ci, 'vault-ci-publish', 'approle-ci-publish/role_id', 'approle-ci-publish/secret_id',
  'Vault AppRole ci-publish: role_id / secret_id (reads ci-publish/login, the target login for publish, deploy, versions; jenkins/vault-init.sh)')
usernamePassword(ci, 'vault-ci-build', 'approle-ci-build/role_id', 'approle-ci-build/secret_id',
  'Vault AppRole ci-build: role_id / secret_id (reads ci-build/login, Exchange Viewer only: the read-only token for mvn package on the build agents, B5 §4)')
usernamePassword(migration, 'vault-ci-build', 'approle-ci-build/role_id', 'approle-ci-build/secret_id',
  'Vault AppRole ci-build: Job 1\'s build check (= ci/vault-ci-build)')
cac.save()
ci.save()
migration.save()
if (vaultToken) { try { vaultCall('POST', 'auth/token/revoke-self', [:], vaultToken) } catch (Exception ignored) { } }

// --- Jobs ---------------------------------------------------------------------------------------------------------------
def fromCentralRepo = { String path ->
  return {
    cpsScm {
      scm {
        git {
          remote {
            url(centralRepo)
            credentials('github-pat')
          }
          branch('*/main')
        }
      }
      scriptPath(path)
      lightweight(true)
    }
  }
}

pipelineJob('migration/govcloud-migration-assistant') {
  description('Job 1: rewrite an app repo for the target org on its migration branch and open a draft PR into its deploy branch (repo and branches from the app\'s CAC git block). Manual.')
  logRotator { numToKeep(30) }
  properties { disableConcurrentBuilds() }
  parameters {
    stringParam('APP', 'migration-bg/clinical-read-api', 'The app: <bg>/<app> in migration-cac main (git.url, git.deployBranch, git.migrationBranch)')
    stringParam('CAC_REPO', cacRepo, 'migration-cac repo (owner/name)')
    stringParam('SOURCE_BRANCH', 'master', 'Branch the deploy branch is created from (only if it does not exist yet)')
    booleanParam('DRY_RUN', true, 'Report, diff and build check only: push nothing')
    stringParam('WORK_ITEM', '', 'Optional ticket id for the commit and PR title')
  }
  definition(fromCentralRepo('pipelines/migration-assistant.Jenkinsfile'))
}

// Step 1 of a migration: the orgs -> cac.yaml. Step 2, per wave: cac/sync (B1.7 C3).
pipelineJob('cac/sync-platform') {
  description('Both orgs\' business groups, environments and spaces -> cac.yaml in migration-cac, one branch and PR (cac/_platform). Never renames or deletes. Run it and merge its PR before cac/sync. Nightly around 02:00: dry run (UNSTABLE = changes waiting, or drift a person must fix).')
  logRotator { numToKeep(30) }
  properties {
    disableConcurrentBuilds()
    pipelineTriggers { triggers { cron { spec('H 2 * * *') } } }
  }
  parameters {
    stringParam('CAC_REPO', cacRepo, 'migration-cac repo (owner/name)')
    stringParam('CAC_REF', 'main', 'migration-cac branch the PR goes into')
    booleanParam('DRY_RUN', true, 'Show the cac.yaml diff only: no push, no PR, no comment')
  }
  definition(fromCentralRepo('pipelines/cac-platform.Jenkinsfile'))
}

pipelineJob('cac/sync') {
  description('Source org -> source/ + proposed target/ in migration-cac, one branch and PR per app (cac/<bg>/<app>), one wave at a time: a run that pushes needs SCOPE_BG + SCOPE_ENV. Reads cac.yaml from main (cac/sync-platform). Skips apps with sourceFrozen: true and apps whose PR was closed without merging. Nightly around 03:00: dry run of every mapped BG/env (UNSTABLE = changes waiting).')
  logRotator { numToKeep(30) }
  properties {
    disableConcurrentBuilds()
    pipelineTriggers { triggers { cron { spec('H 3 * * *') } } }
  }
  parameters {
    stringParam('CAC_REPO', cacRepo, 'migration-cac repo (owner/name)')
    stringParam('CAC_REF', 'main', 'migration-cac branch the sync PRs go into')
    stringParam('SCOPE_BG', '', 'The wave: one source business group (a name under cac.yaml source.businessGroups). Required unless DRY_RUN')
    stringParam('SCOPE_ENV', '', 'The wave: one source environment of that BG (by name). Required unless DRY_RUN')
    booleanParam('DRY_RUN', true, 'List the changes only: no push, no PR, no comment. Empty SCOPE_* = every mapped BG/env')
  }
  definition(fromCentralRepo('pipelines/cac-sync.Jenkinsfile'))
}

// Runs on every push to migration-cac main (its webhook carries cac-webhook-token), or by hand.
pipelineJob('cac/apply') {
  description('migration-cac main -> Vault (AppRoles, empty placeholders), Jenkins (the ci/ jobs, the Vault logins in ci/<tier>) and GitHub (one webhook per app repo + the migration-cac hook). Never changes a secret value. Empty keys = waiting for values (UNSTABLE).')
  logRotator { numToKeep(50) }
  properties {
    disableConcurrentBuilds()
    pipelineTriggers {
      triggers {
        genericTrigger {
          genericVariables {
            genericVariable { key('GIT_REF'); value('$.ref') }
            genericVariable { key('GIT_REPO'); value('$.repository.full_name') }
            genericVariable { key('GIT_AFTER'); value('$.after') }
          }
          genericHeaderVariables {
            genericHeaderVariable { key('X-GitHub-Event'); regexpFilter('') }   // -> $x_github_event
          }
          tokenCredentialId('cac-webhook-token')
          causeString('migration-cac push to $GIT_REF ($GIT_AFTER)')
          printContributedVariables(true)
          printPostContent(false)
          silentResponse(false)
          regexpFilterText('$x_github_event:$GIT_REPO:$GIT_REF')
          regexpFilterExpression("^push:(?i:${cacRepo}):refs/heads/main\$".toString())
        }
      }
    }
  }
  parameters {
    stringParam('CAC_REPO', cacRepo, 'migration-cac repo (owner/name)')
    stringParam('CAC_REF', 'main', 'migration-cac branch to read (a webhook run always reads main)')
    booleanParam('ROTATE_LOGINS', false, 'Destroy every Vault login (cac-apply excepted) and issue new ones into ci/<tier>')
    booleanParam('REWRITE_HOOKS', false, 'Rewrite every webhook, also the up-to-date ones (after a webhook-hmac or token rotation)')
    booleanParam('DRY_RUN', true, 'Hand runs: print the plan, change nothing. A webhook run (merge to main) applies.')
  }
  definition(fromCentralRepo('pipelines/cac-apply.Jenkinsfile'))
}

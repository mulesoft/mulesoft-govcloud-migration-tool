// Job DSL, run by cac/apply (pipelines/cac-apply.Jenkinsfile, stage Jobs). Input: the workspace file cac-jobs.json
// (`cac jobs`) and cacRepo. The 6 ci/ jobs every app shares (B5 §2, §7):
//   ci/branch-init, ci/snapshot, ci/release    webhook (token ci/webhook-token) or by hand with APP
//   ci/dev/deploy, ci/uat/deploy, ci/prod/deploy   by hand with CAC_FILE (a choice of that tier's files)
// What changes with the CAC is written into the jobs on every run: the APP and CAC_FILE choices and the branch filters
// (the distinct deployBranch / branchPrefix pairs). The folders ci, ci/<tier> come from casc/jobs.groovy; if one is
// missing it is created through the Jenkins API. Job DSL never declares a folder: that would drop its credentials (F28).
import com.cloudbees.hudson.plugins.folder.Folder
import jenkins.model.Jenkins
import java.util.regex.Pattern

def cac = new groovy.json.JsonSlurper().parseText(readFileFromWorkspace('cac-jobs.json'))
def centralRepo = 'https://github.com/<owner>/govcloud-cicd.git'
def tiers = ['dev', 'uat', 'prod']
def q = { String s -> Pattern.quote(s) }

def ensureFolder = { String path ->
  def jenkins = Jenkins.get()
  if (jenkins.getItemByFullName(path, Folder)) return
  def cut = path.lastIndexOf('/')
  def parent = cut < 0 ? jenkins : jenkins.getItemByFullName(path.substring(0, cut), Folder)
  parent.createProject(Folder, path.substring(cut + 1))
  println "folder ${path}: created (casc/jobs.groovy gives it its description at the next start)"
}
ensureFolder('ci')
tiers.each { ensureFolder("ci/${it}") }

// GitHub webhook payload -> build variables (Generic Webhook Trigger). Empty ones are null in the Jenkinsfile.
def webhookVariables = [
  GIT_REF:          '$.ref',                           // push
  GIT_AFTER:        '$.after',                         // push: new head SHA
  GIT_CREATED:      '$.created',                       // push: branch created
  GIT_DELETED:      '$.deleted',                       // push: branch deleted
  GIT_ACTION:       '$.action',                        // pull_request
  GIT_PR_MERGED:    '$.pull_request.merged',
  GIT_PR_BASE_REF:  '$.pull_request.base.ref',
  GIT_PR_NUMBER:    '$.pull_request.number',
  GIT_PR_MERGE_SHA: '$.pull_request.merge_commit_sha',
  GIT_REPO:         '$.repository.full_name',          // -> cac lookup
]
// Adds the trigger to a properties {} block: runs only if `text` (GWT variables joined) matches `regex`. Every app
// repo's hook carries the same token; the HMAC whitelist (casc/jenkins.yaml) has checked the signature before.
def webhook = { ctx, String text, String regex ->
  ctx.pipelineTriggers {
    triggers {
      genericTrigger {
        genericVariables {
          webhookVariables.each { k, v -> genericVariable { key(k); value(v) } }
        }
        genericHeaderVariables {
          genericHeaderVariable { key('X-GitHub-Event'); regexpFilter('') }   // -> $x_github_event
        }
        tokenCredentialId('webhook-token')   // folder ci
        causeString('GitHub $x_github_event on $GIT_REPO')
        printContributedVariables(true)
        printPostContent(false)
        silentResponse(false)
        regexpFilterText(text)
        regexpFilterExpression(regex)
      }
    }
  }
}

// A push to a work branch: <branchPrefix>* but not the deploy branch (the merge's own push goes there). One alternative
// per distinct pair; the Jenkinsfile checks the branch against the app's own pair again.
def pairs = cac.branchPairs ?: []
def workBranchPush = { String created ->
  def alt = pairs.collect { "(?!${q(it.deployBranch)}:)${q(it.branchPrefix)}[^:]*" }.join('|')
  (pairs ? "^push:refs/heads/(?:${alt}):${created}:false\$" : '^$ no app has a git.url$').toString()
}
def mergedIntoDeploy = (pairs
  ? "^pull_request:closed:true:(?:${pairs.collect { q(it.deployBranch) }.unique().join('|')})\$"
  : '^$ no app has a git.url$').toString()

def appIds = cac.appIds ?: []
def apps = appIds ? "${appIds.size()} app(s): ${appIds.join(', ')}" : 'no app with a git.url in the CAC yet'
def fromCentralRepo = { String path ->
  return {
    cpsScm {
      scm {
        git {
          remote { url(centralRepo); credentials('github-pat') }
          branch('*/main')
        }
      }
      scriptPath(path)
      lightweight(true)
    }
  }
}

def perApp = [
  'branch-init': [
    text: 'The first commit of a new work branch: its pom to the next X.Y.Z-SNAPSHOT. Webhook: the push that creates a <branchPrefix>* branch.',
    filter: '$x_github_event:$GIT_REF:$GIT_CREATED:$GIT_DELETED', regex: workBranchPush('true'),
    first: '(webhook)'],
  snapshot: [
    text: 'A snapshot (X.Y.Z-SNAPSHOT-<UTC ts>) to Exchange, deployed to the app\'s dev-tier envs. Webhook: a push to a <branchPrefix>* branch.',
    filter: '$x_github_event:$GIT_REF:$GIT_CREATED:$GIT_DELETED', regex: workBranchPush('false'),
    first: '(webhook)'],
  release: [
    text: 'The deploy branch head as X.Y.Z to Exchange (tag vX.Y.Z), deployed to the app\'s dev-tier envs. Webhook: a PR merged into a deploy branch. ' +
      'Nightly around 04:00: catch-up, a dry run listing unreleased merges and work branches without branch-init (UNSTABLE = some).',
    filter: '$x_github_event:$GIT_ACTION:$GIT_PR_MERGED:$GIT_PR_BASE_REF', regex: mergedIntoDeploy,
    first: '(catch-up)'],
]
perApp.each { name, p ->
  pipelineJob("ci/${name}") {
    description("${p.text} Shared by every app; runs of one app queue (lock app:<bg>/<app>). ${apps}. Written by cac/apply.")
    logRotator { numToKeep(200) }
    properties {
      webhook(delegate, p.filter, p.regex)
      if (name == 'release') pipelineTriggers { triggers { cron { spec('H 4 * * *') } } }
    }
    parameters {
      choiceParam('APP', [p.first] + appIds, "${p.first}: ${p.first == '(webhook)' ? 'the app of the webhook\'s repo' : 'every app, a dry run'}. Or one app (<bg>/<app>).")
      if (name == 'branch-init') stringParam('BRANCH', '', 'Hand runs: the new work branch (<branchPrefix>*) of APP')
      if (name == 'snapshot') stringParam('REF', '', 'Hand runs: branch, tag or SHA of APP to build (its pom: X.Y.Z-SNAPSHOT)')
      choiceParam('CAC_REPO', [cacRepo], 'migration-cac repo; the app is looked up on main')
    }
    definition(fromCentralRepo("pipelines/${name}.Jenkinsfile"))
  }
}

// Deploy: a version from Exchange, nothing built. uat/prod read the CAC from main and the version from the CAC only (V1 §6).
tiers.each { tier ->
  def files = cac.tiers?."${tier}" ?: []
  pipelineJob("ci/${tier}/deploy") {
    description("Deploys one ${tier}-tier app+env from Exchange: " +
      (tier == 'dev' ? 'VERSION, else the CAC artifact.version' : 'the CAC artifact.version on main' + (tier == 'prod' ? ', after a confirmation' : '')) +
      ". Vault login vault-<bg>-<env> from this folder. Runs of one CAC file queue (lock deploy:<CAC_FILE>). Written by cac/apply.")
    logRotator { numToKeep(100) }
    parameters {
      choiceParam('CAC_FILE', files ?: ["(no ${tier} env in the CAC)".toString()], "A ${tier}-tier app+env in migration-cac")
      choiceParam('CAC_REPO', [cacRepo], 'migration-cac repo (owner/name)')
      if (tier == 'dev') {
        stringParam('CAC_REF', 'main', 'migration-cac branch to read the config from')
        stringParam('VERSION', '', 'Exchange version (X.Y.Z or X.Y.Z-SNAPSHOT-<yyyyMMddHHmmss>); empty = the CAC artifact.version. The log lists the versions.')
      } else {
        choiceParam('CAC_REF', ['main'], "Tier ${tier}: the CAC is read from main only")
      }
    }
    definition(fromCentralRepo('pipelines/deploy.Jenkinsfile'))
  }
}

println "ci/branch-init, ci/snapshot, ci/release, ci/{${tiers.join(',')}}/deploy: written (${apps})"
println "branch filters: ${pairs.collect { "${it.branchPrefix}* (deploy ${it.deployBranch})" }.join(', ') ?: 'none'}"

// Job 1: migration/govcloud-migration-assistant (G4; plan §3, F47). Parameters are defined in jenkins/casc/jobs.groovy.
// APP (<bg>/<app> in migration-cac main) names the repo and, in its CAC git block, the branches:
//   git.deployBranch     created from SOURCE_BRANCH if missing (that push runs nothing: the webhook filters skip it);
//   git.migrationBranch  gets the bot commit (migration-assistant/cli.js, input = the app's `cac deploy-config`) on top
//                        of its head, or of the deploy head when it is new. Never forced: a person's commits stay.
// Then a draft PR migration -> deploy with report.md as its body; a re-run with new changes comments the report.
// A new migration branch is created with the bot commit already in it: one push, so ci/branch-init (it waits for the
// app lock) stamps the -SNAPSHOT version once, and that commit runs the branch's first ci/snapshot.
// DRY_RUN (default): report.md, report.json and migration.patch archived, the build check runs, nothing is pushed.
// Blockers (CLI exit 2): the changes are still committed and the PR lists what a person fixes; the run is UNSTABLE.
// Agents (B5 §4): trusted resolves, fetches, rewrites (our CLI reads the app as text: no app code runs) and commits
// through the GitHub API; the build check (mvn package of the rewritten app, read-only Exchange token) runs on a build agent.
def cac

pipeline {
  agent none
  options { timestamps(); timeout(time: 30, unit: 'MINUTES') }

  stages {
    stage('Resolve') {
      agent { label 'trusted' }
      steps {
        script {
          cac = load 'pipelines/lib/cac.groovy'
          def app = cac.resolveApp()
          env.DEPLOY_BRANCH = app.git.deployBranch
          env.MIGRATION_BRANCH = app.git.migrationBranch ?: ''
          if (!env.MIGRATION_BRANCH) error("${env.APP_ID}: no git.migrationBranch in the CAC")
          // Its creation must run ci/branch-init and its pushes ci/snapshot.
          def why = cac.notWorkBranch(app, env.MIGRATION_BRANCH)
          if (why) error("git.migrationBranch: ${why}")
          env.SOURCE_BRANCH = (params.SOURCE_BRANCH ?: '').trim()
          if (!(env.SOURCE_BRANCH ==~ /[A-Za-z0-9._\/-]+/)) error("Invalid SOURCE_BRANCH '${env.SOURCE_BRANCH}'")
          env.WORK_ITEM = (params.WORK_ITEM ?: '').trim()
          if (!(env.WORK_ITEM ==~ /[A-Za-z0-9._-]*/)) error("Invalid WORK_ITEM '${env.WORK_ITEM}'")
          sh 'node migration-assistant/cli.js validate --config "$DEPLOY_CONFIG"'
          currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID}${params.DRY_RUN ? ' (dry run)' : ''}"
          stash name: 'config', includes: 'deploy-config.json'
        }
      }
    }

    // The lock is a step, not a stage option: stage options are evaluated before Resolve sets APP_ID (F42).
    stage('Migrate') {
      steps {
        script {
          lock("app:${env.APP_ID}") {
            stage('Fetch') {
              node('trusted') {
                checkout scm
                unstash 'config'
                sh 'rm -rf out && mkdir out'
                def deploy = cac.commitOf(env.DEPLOY_BRANCH), migration = cac.commitOf(env.MIGRATION_BRANCH)
                if (migration) {
                  if (!deploy) error("${env.MIGRATION_BRANCH} exists but ${env.DEPLOY_BRANCH} doesn't: create ${env.DEPLOY_BRANCH} by hand, or delete ${env.MIGRATION_BRANCH} and re-run")
                  def cmp = cac.compare(env.DEPLOY_BRANCH, env.MIGRATION_BRANCH)
                  if (!(cmp in ['identical', 'ahead'])) error("${env.MIGRATION_BRANCH} doesn't contain the ${env.DEPLOY_BRANCH} head (${cmp}): merge ${env.DEPLOY_BRANCH} into it, or delete it and re-run")
                  env.BASE_SHA = migration.sha
                  env.BASE_LABEL = env.MIGRATION_BRANCH
                } else if (deploy) {
                  env.BASE_SHA = deploy.sha
                  env.BASE_LABEL = env.DEPLOY_BRANCH
                } else {
                  def source = cac.commitOf(env.SOURCE_BRANCH)
                  if (!source) error("No branch ${env.SOURCE_BRANCH} in ${env.TARGET_REPO} (SOURCE_BRANCH)")
                  env.BASE_SHA = source.sha
                  env.BASE_LABEL = env.SOURCE_BRANCH
                  env.CREATE_DEPLOY = 'true'
                }
                env.NEW_MIGRATION = migration ? '' : 'true'
                echo "repo=${env.TARGET_REPO} ${env.DEPLOY_BRANCH}: ${deploy ? deploy.sha.take(7) : 'missing'}, ${env.MIGRATION_BRANCH}: ${migration ? migration.sha.take(7) : 'missing'}; rewrite ${env.BASE_LABEL} ${env.BASE_SHA.take(7)}"
                cac.fetchApp('app', env.BASE_SHA)
                def rc = sh(script: 'node migration-assistant/cli.js migrate --repo app --config "$DEPLOY_CONFIG" --out out', returnStatus: true)
                if (rc == 1) error('migration-assistant failed (the error is above)')
                if (rc == 2) env.BLOCKERS = 'true'
                // The changed files for commit-files: NUL-separated, so -z leaves every path unquoted.
                sh '''
                  git -C app diff > out/migration.patch
                  git -C app diff --name-only -z > out/changed-files
                '''
                archiveArtifacts artifacts: 'out/report.md, out/report.json, out/migration.patch'
                env.CHANGES = sh(script: 'jq -r ".changes | length" out/report.json', returnStdout: true).trim()
                env.CHANGED_FILES = sh(script: 'git -C app diff --name-only | wc -l | tr -d " "', returnStdout: true).trim()
                currentBuild.description = "${env.CHANGES} change(s) in ${env.CHANGED_FILES} file(s)${env.BLOCKERS ? ', blockers' : ''}"
                stash name: 'app', includes: 'app/**', excludes: 'app/.git/**'
                stash name: 'out', includes: 'out/**'
                if (env.CHANGES != '0' && !env.BLOCKERS) cac.stashBuildToken()
              }
            }

            // The rewritten app resolves its dependencies (the RAML spec) from the target Exchange. Skipped with
            // blockers: a source reference left can't resolve there.
            if (env.CHANGES != '0' && !env.BLOCKERS) {
              stage('Build check') {
                node('build') { cac.packageApp(null) }
              }
            }

            stage('Push') {
              node('trusted') {
                checkout scm
                sh 'rm -rf app out'
                unstash 'app'
                unstash 'out'
                if (params.DRY_RUN) {
                  echo "dry run, nothing pushed. A real run would:"
                  if (env.CREATE_DEPLOY) echo "  create ${env.DEPLOY_BRANCH} at ${env.SOURCE_BRANCH} ${env.BASE_SHA.take(7)} (runs no job)"
                  if (env.CHANGES != '0') echo "  commit ${env.CHANGED_FILES} file(s) on top of ${env.BASE_LABEL} ${env.BASE_SHA.take(7)} " +
                    (env.NEW_MIGRATION ? "as the new branch ${env.MIGRATION_BRANCH} (runs ci/branch-init, then ci/snapshot)" : "on ${env.MIGRATION_BRANCH} (runs ci/snapshot)")
                  else echo "  commit nothing: no change"
                  echo "  open the draft PR ${env.MIGRATION_BRANCH} -> ${env.DEPLOY_BRANCH} with out/report.md as its body, or comment the report on the open one"
                  return
                }
                if (env.CHANGES == '0' && env.NEW_MIGRATION) {
                  echo "no change to commit: no branch, no PR created"
                  return
                }
                if (env.CREATE_DEPLOY) {
                  echo "${env.DEPLOY_BRANCH}: " + cac.withGitHub('bash pipelines/lib/github.sh ensure-branch "$TARGET_REPO" "$DEPLOY_BRANCH" "$BASE_SHA"')
                }
                def committed = null
                if (env.CHANGES != '0') {
                  env.COMMIT_MSG = "chore(govcloud): migrate to the target org (Job 1 #${env.BUILD_NUMBER})${env.WORK_ITEM ? " [${env.WORK_ITEM}]" : ''}"
                  committed = cac.withGitHub('xargs -0 bash pipelines/lib/github.sh commit-files "$TARGET_REPO" "$MIGRATION_BRANCH" "$BASE_SHA" app "$COMMIT_MSG" < out/changed-files')
                  echo "${env.MIGRATION_BRANCH}: commit ${committed} on top of ${env.BASE_SHA.take(7)}"
                }
                env.PR_TITLE = "GovCloud migration: ${env.APP_ID}${env.WORK_ITEM ? " [${env.WORK_ITEM}]" : ''}"
                def pr = cac.withGitHub('bash pipelines/lib/github.sh last-pr "$TARGET_REPO" "$MIGRATION_BRANCH" "$DEPLOY_BRANCH"').tokenize(' ')
                if (pr && pr[1] == 'open') {
                  if (committed) {
                    env.PR_NUMBER = pr[0]
                    env.COMMIT_SHA = committed
                    cac.withGitHub('bash pipelines/lib/github.sh comment "$TARGET_REPO" "$PR_NUMBER" "$(printf "Job 1 #%s committed %s:\\n\\n" "$BUILD_NUMBER" "$COMMIT_SHA"; cat out/report.md)"')
                  }
                  echo "PR ${pr[2]}${committed ? ': report commented' : ': unchanged'}"
                  currentBuild.description += ", PR ${pr[2]}"
                } else if (committed || cac.compare(env.DEPLOY_BRANCH, env.MIGRATION_BRANCH) == 'ahead') {
                  def url = cac.withGitHub('bash pipelines/lib/github.sh open-pr "$TARGET_REPO" "$MIGRATION_BRANCH" "$DEPLOY_BRANCH" "$PR_TITLE" "$(cat out/report.md)" true')
                  echo "draft PR ${url}"
                  currentBuild.description += ", PR ${url}"
                }
              }
            }
          }
          if (env.BLOCKERS) unstable('blockers left (out/report.md): a person fixes them on the migration branch')
        }
      }
    }
  }
}

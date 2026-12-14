// ci/branch-init (B5 §2, §4; V1_VERSIONING §5), shared by every app; written by cac/apply (jenkins/dsl/ci_jobs.groovy).
// A new work branch <git.branchPrefix>* created from git.deployBranch gets one commit: its pom set to
// max(pom X.Y.Z, latest stable + 1 patch)-SNAPSHOT. That push then runs ci/snapshot; a pom already at that version
// gets no commit, and this run starts ci/snapshot itself.
// The branch's work is done once it is merged into the deploy branch (ci/release); nothing is merged back into it.
// Webhook: the push that creates a work branch; the app is the one whose repo it is in migration-cac main.
// By hand: APP and BRANCH. Runs of one app queue (lock app:<bg>/<app>).
// Agents (B5 §4): trusted resolves, fetches and commits through the GitHub API. The stamp (`versions:set`) loads the
// pom's plugins, so it runs on a build agent, which gets the app files and no credential.
def cac

pipeline {
  agent none
  options { timestamps(); timeout(time: 15, unit: 'MINUTES') }

  stages {
    stage('Resolve') {
      agent { label 'trusted' }
      steps {
        script {
          cac = load 'pipelines/lib/cac.groovy'
          def app = cac.resolveApp()
          if (!app) { env.SKIP = 'not an app repo in the CAC'; currentBuild.result = 'NOT_BUILT'; return }
          env.DEPLOY_BRANCH = app.git.deployBranch
          env.BRANCH_PREFIX = app.git.branchPrefix
          env.BRANCH = (cac.isWebhook() ? (env.GIT_REF ?: '').replaceFirst('^refs/heads/', '') : (params.BRANCH ?: '')).trim()
          def why = cac.notWorkBranch(app, env.BRANCH)
          if (why) {
            if (!cac.isWebhook()) error(why)
            // The trigger's filter matched another app's branch pair.
            echo why; env.SKIP = why; currentBuild.result = 'NOT_BUILT'; return
          }
          currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID} ${env.BRANCH}"
        }
      }
    }

    // The lock is a step, not a stage option: stage options are evaluated before Resolve sets APP_ID. Inside it,
    // scripted nodes: trusted checks out the central repo (pipelines/lib), the build agent checks out nothing.
    stage('Init') {
      when { expression { !env.SKIP } }
      steps {
        script {
          lock("app:${env.APP_ID}") {
            stage('Fetch') {
              node('trusted') {
                checkout scm
                // Created from the deploy branch = it contains the deploy head. behind/diverged: from another branch,
                // or the deploy branch moved first; the version is then left to you.
                env.FROM_DEPLOY = cac.compare(env.DEPLOY_BRANCH, env.BRANCH)
                echo "repo=${env.TARGET_REPO} ${env.BRANCH} vs ${env.DEPLOY_BRANCH}: ${env.FROM_DEPLOY}"
                if (!(env.FROM_DEPLOY in ['identical', 'ahead'])) {
                  env.SKIP = "${env.BRANCH} doesn't contain the ${env.DEPLOY_BRANCH} head (${env.FROM_DEPLOY})"
                  currentBuild.description = "skipped: ${env.SKIP}"
                  unstable("${env.SKIP}: set its pom to the next X.Y.Z-SNAPSHOT by hand, or merge ${env.DEPLOY_BRANCH} into it and re-run")
                  return
                }
                def pom = cac.fetchApp('app', env.BRANCH)
                env.APP_ARTIFACT = pom.artifactId
                env.POM_VERSION = pom.version
                sh 'rm -rf out && mkdir out'
                cac.withToken('bash pipelines/lib/anypoint.sh versions "$TARGET_ORG" "$APP_ARTIFACT" > out/versions.json')
                env.NEXT_SNAPSHOT = cac.nextSnapshot(pom.version)
                currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID} ${env.BRANCH} ${env.NEXT_SNAPSHOT}"
                if (pom.version == env.NEXT_SNAPSHOT) {
                  // No version commit, so no push runs the branch's first snapshot (e.g. nothing released yet, the pom
                  // is already 1.0.0-SNAPSHOT): start it here. It queues on this run's lock.
                  def head = sh(script: 'git -C app rev-parse HEAD', returnStdout: true).trim()
                  build(job: '/ci/snapshot', wait: false, parameters: [
                    string(name: 'APP', value: env.APP_ID), string(name: 'REF', value: head),
                    string(name: 'CAC_REPO', value: params.CAC_REPO)])
                  env.SKIP = "already at ${pom.version}"
                  echo "${env.BRANCH} is ${env.SKIP}: ci/snapshot started for ${head.take(7)}"
                  currentBuild.description = "${env.SKIP}, ci/snapshot started"
                  return
                }
                stash name: 'app', includes: 'app/**', excludes: 'app/.git/**'
              }
            }
            if (env.SKIP) return

            stage('Stamp') {
              node('build') {
                unstash 'app'
                cac.stampVersion('app', env.NEXT_SNAPSHOT)
                stash name: 'pom', includes: 'app/pom.xml'
              }
            }

            stage('Commit') {
              node('trusted') {
                checkout scm
                // The fetched pom from trusted's own stash; only the stamped pom comes from the build agent.
                sh 'rm -rf app out && mkdir out'
                unstash 'app'
                sh 'cp app/pom.xml out/pom.fetched.xml'
                unstash 'pom'
                cac.onlyVersionChanged('out/pom.fetched.xml', 'app/pom.xml', env.NEXT_SNAPSHOT)
                // No [skip ci]: this push is what runs the first snapshot of the branch.
                def sha = cac.withGitHub('bash pipelines/lib/github.sh put-file "$TARGET_REPO" "$BRANCH" pom.xml app/pom.xml "chore: version $NEXT_SNAPSHOT for $BRANCH"')
                echo "${env.BRANCH}: ${env.POM_VERSION} -> ${env.NEXT_SNAPSHOT} (${sha})"
                currentBuild.description = "${env.POM_VERSION} -> ${env.NEXT_SNAPSHOT}"
              }
            }
          }
        }
      }
    }
  }
}

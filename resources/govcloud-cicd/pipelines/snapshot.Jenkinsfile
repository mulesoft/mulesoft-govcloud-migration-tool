// ci/snapshot (B5 §2, §4; V1_VERSIONING §5), shared by every app; written by cac/apply (jenkins/dsl/ci_jobs.groovy).
//   fetch the commit -> package as X.Y.Z-SNAPSHOT-<UTC yyyyMMddHHmmss> -> Exchange publish (label sha-<commit>)
//   -> ci/dev/deploy for each dev-tier env of the app -> commit status `snapshot`.
// Webhook: a push to a work branch (<git.branchPrefix>*, not the deploy branch) other than the one that creates it
// (branch-init runs on that, and its version commit runs this job). Builds the pushed SHA. By hand: APP and REF.
// Runs of one app queue (lock app:<bg>/<app>).
// Agents (B5 §4): trusted fetches, publishes and posts statuses; the build agent stamps and packages the app with a
// read-only Exchange token and no other credential; the deploys run as ci/dev/deploy, from no agent.
// Rules: every `sh` that holds a token starts with `set +x` (pipelines/lib/cac.groovy).
def cac
def app

pipeline {
  agent none
  options { timestamps(); timeout(time: 60, unit: 'MINUTES') }

  stages {
    stage('Resolve') {
      agent { label 'trusted' }
      steps {
        script {
          cac = load 'pipelines/lib/cac.groovy'
          app = cac.resolveApp()
          if (!app) { env.SKIP = 'not an app repo in the CAC'; currentBuild.result = 'NOT_BUILT'; return }
          if (cac.isWebhook()) {
            def branch = (env.GIT_REF ?: '').replaceFirst('^refs/heads/', '')
            def why = cac.notWorkBranch(app, branch)
            // The trigger's filter matched another app's branch pair.
            if (why) { echo why; env.SKIP = why; currentBuild.result = 'NOT_BUILT'; return }
            env.TARGET_REF = env.GIT_AFTER ?: ''
            env.REF_LABEL = branch
          } else {
            env.TARGET_REF = (params.REF ?: '').trim()
            env.REF_LABEL = env.TARGET_REF
          }
          if (!env.TARGET_REF) error('No ref: set REF (a branch, tag or SHA of the app)')
          echo "app ${env.APP_ID}: build ${env.REF_LABEL} (${env.TARGET_REF})"
          // Another app's run may use this workspace between two nodes: later nodes unstash the config.
          stash name: 'config', includes: 'deploy-config.json'
        }
      }
    }

    // The lock is a step, not a stage option: stage options are evaluated before Resolve sets APP_ID (F42).
    stage('Snapshot') {
      when { expression { !env.SKIP } }
      steps {
        script {
          lock("app:${env.APP_ID}") {
            stage('Fetch') {
              node('trusted') {
                checkout scm
                unstash 'config'
                sh 'rm -rf out && mkdir out'
                def pom = cac.checkoutApp()
                // The repo pom is X.Y.Z-SNAPSHOT; the build adds the UTC timestamp (V1 §3).
                withEnv(["POM_VERSION=${pom.version}"]) {
                  env.APP_VERSION = sh(script: 'bash pipelines/lib/anypoint.sh snapshot-version "$POM_VERSION"', returnStdout: true).trim()
                }
                currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID} ${env.REF_LABEL.take(24)}@${env.APP_SHA.take(7)} ${env.APP_VERSION}"
                cac.status('pending', 'snapshot', "Build #${env.BUILD_NUMBER} running")
                cac.sourceOrgCheck()
                stash name: 'app', includes: 'app/**', excludes: 'app/.git/**'
                cac.stashBuildToken()
              }
            }
            stage('Package') {
              node('build') { cac.packageApp(env.APP_VERSION) }
            }
            stage('Publish') {
              node('trusted') {
                checkout scm
                cac.unstashBuilt(env.APP_VERSION)
                cac.publish()
              }
            }
            stage('Dev deploy') { cac.deployDev(app, env.APP_VERSION) }
          }
        }
      }
    }
  }

  post {
    always {
      script {
        if (cac && env.APP_SHA) {
          def ok = currentBuild.currentResult == 'SUCCESS'
          node('trusted') {
            checkout scm
            cac.status(ok ? 'success' : 'failure', 'snapshot',
              ok ? "Build #${env.BUILD_NUMBER} published ${env.APP_VERSION} and deployed it to dev" : "Build #${env.BUILD_NUMBER} failed")
          }
        }
      }
    }
  }
}

// ci/release (B5 §2, §4, §7; V1_VERSIONING §4), shared by every app; written by cac/apply (jenkins/dsl/ci_jobs.groovy).
// Releases the head of git.deployBranch as max(pom X.Y.Z, latest stable + 1 patch):
//   package as X.Y.Z -> release commit (pom X.Y.Z, parent = the head, on no branch) + tag vX.Y.Z -> Exchange publish
//   (label sha-<release commit>) -> GitHub release -> ci/dev/deploy for each dev-tier env -> PR comment.
// No branch gets a commit: the deploy branch keeps the -SNAPSHOT pom its work branch had (set by branch-init), so
// work branches created in parallel never conflict on the version line, and none needs a merge-back.
// A tag whose commit sits on this head and is not in Exchange yet is resumed: its commit is built as it is (V1 §4).
// Webhook: a PR merged into the deploy branch; the app is the one whose repo it is in migration-cac main, and the merge
// commit must be in the deploy branch. By hand: APP. Timer (APP=(catch-up)): the nightly dry run over every app (§7).
// Runs of one app queue (lock app:<bg>/<app>).
// Agents (B5 §4): trusted fetches, commits, tags, publishes and posts; the build agent packages the app with a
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
          if (!cac.isWebhook() && params.APP == '(catch-up)') {
            env.SKIP = 'catch-up'
            def found = cac.catchUp()
            currentBuild.displayName = "#${env.BUILD_NUMBER} catch-up: ${found.size()} to fix"
            if (found) { found.each { echo it }; unstable("${found.size()} missed event(s), listed above") }
            else echo 'catch-up: nothing missed'
            return
          }
          app = cac.resolveApp()
          if (!app) { env.SKIP = 'not an app repo in the CAC'; currentBuild.result = 'NOT_BUILT'; return }
          env.DEPLOY_BRANCH = app.git.deployBranch
          if (!(env.DEPLOY_BRANCH ==~ /[A-Za-z0-9._\/-]+/)) error("Invalid branch '${env.DEPLOY_BRANCH}'")
          if (cac.isWebhook()) {
            // The trigger's filter matched another app's deploy branch.
            if (env.GIT_PR_BASE_REF != env.DEPLOY_BRANCH) {
              env.SKIP = "PR into ${env.GIT_PR_BASE_REF}, not ${env.DEPLOY_BRANCH} (git.deployBranch of ${env.APP_ID})"
              echo env.SKIP; currentBuild.result = 'NOT_BUILT'; return
            }
            env.PR_NUMBER = env.GIT_PR_NUMBER ?: ''
            env.PR_MERGE_SHA = env.GIT_PR_MERGE_SHA ?: ''
            if (!(env.PR_NUMBER ==~ /[0-9]+/) || !(env.PR_MERGE_SHA ==~ /[0-9a-f]{40}/)) error('The webhook has no valid PR number or merge commit')
          }
          env.CAC_ASSET = readJSON(file: env.DEPLOY_CONFIG, returnPojo: true).artifact?.assetId ?: ''
          currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID}"
          echo "app ${env.APP_ID}: release ${env.DEPLOY_BRANCH}" + (env.PR_NUMBER ? " (PR #${env.PR_NUMBER})" : '')
          // Another app's run may use this workspace between two nodes: later nodes unstash the config.
          stash name: 'config', includes: 'deploy-config.json'
        }
      }
    }

    // The lock is a step, not a stage option: stage options are evaluated before Resolve sets APP_ID (F42).
    stage('Release') {
      when { expression { !env.SKIP } }
      steps {
        script {
          lock("app:${env.APP_ID}") {
            stage('Version') {
              node('trusted') {
                checkout scm
                unstash 'config'
                sh 'rm -rf out && mkdir out'
                env.TARGET_REF = env.DEPLOY_BRANCH
                def pom = cac.checkoutApp()
                env.HEAD_SHA = env.APP_SHA
                // A webhook run: the PR's merge commit must be in the deploy branch (the payload alone is not trusted).
                if (env.PR_MERGE_SHA && !(cac.compare(env.PR_MERGE_SHA, env.HEAD_SHA) in ['identical', 'ahead'])) {
                  error("PR #${env.PR_NUMBER}: merge commit ${env.PR_MERGE_SHA.take(7)} is not in ${env.DEPLOY_BRANCH} (${env.HEAD_SHA.take(7)})")
                }
                if (env.CAC_ASSET && env.CAC_ASSET != pom.artifactId) error("CAC artifact.assetId ${env.CAC_ASSET} is not the pom artifactId ${pom.artifactId}")
                if (!pom.version.endsWith('-SNAPSHOT')) error("pom ${pom.version} on ${env.DEPLOY_BRANCH} must be X.Y.Z-SNAPSHOT: branch-init sets it on work branches, and only the release commit carries X.Y.Z")
                env.EXCHANGE_ARTIFACT = pom.artifactId
                cac.withToken('bash pipelines/lib/anypoint.sh versions "$TARGET_ORG" "$EXCHANGE_ARTIFACT" > out/versions.json')
                withEnv(["POM_VERSION=${pom.version}"]) {
                  env.RELEASE_VERSION = sh(script: 'bash pipelines/lib/anypoint.sh next-release "$POM_VERSION" < out/versions.json', returnStdout: true).trim()
                }
                def latest = sh(script: 'bash pipelines/lib/anypoint.sh latest-stable < out/versions.json', returnStdout: true).trim()

                // 1. This head is already released: the latest stable was built from a release commit on top of it.
                if (latest) {
                  def info = withEnv(["LATEST=${latest}"]) {
                    readJSON(text: cac.withToken('bash pipelines/lib/anypoint.sh version-info "$TARGET_ORG" "$EXCHANGE_ARTIFACT" "$LATEST"'))
                  }
                  if (info.sha && cac.commitOf(info.sha)?.parent == env.HEAD_SHA) {
                    env.RELEASE_VERSION = latest
                    env.RELEASE_SHA = info.sha
                    env.PUBLISHED = 'true'
                  }
                }
                // 2. The tag. Missing: new release. On a commit on top of this head: resume, build that commit. On an
                //    older head: that release never reached Exchange (it is above the latest stable), and this head
                //    contains it, so the tag moves here.
                if (env.PUBLISHED != 'true') {
                  def tag = cac.commitOf("v${env.RELEASE_VERSION}")
                  if (!tag) {
                    env.RELEASE_MODE = 'new'
                  } else if (tag.parent == env.HEAD_SHA) {
                    env.RELEASE_SHA = tag.sha
                  } else if (cac.compare(tag.parent, env.HEAD_SHA) == 'ahead') {
                    echo "tag v${env.RELEASE_VERSION} is on a release commit of ${tag.parent.take(7)}, which never reached Exchange; moving it to ${env.HEAD_SHA.take(7)}"
                    env.RELEASE_MODE = 'move'
                  } else {
                    error("tag v${env.RELEASE_VERSION} is on ${tag.sha.take(7)} (parent ${tag.parent.take(7)}), which ${env.DEPLOY_BRANCH} doesn't contain: check the tag by hand")
                  }
                }
                echo "head ${env.HEAD_SHA.take(7)} pom ${pom.version} -> release ${env.RELEASE_VERSION}" +
                  (env.PUBLISHED == 'true' ? ': already in Exchange, finishing the release' : env.RELEASE_SHA ? ': resuming from the tag' : '')
                currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_ID} v${env.RELEASE_VERSION}"

                if (env.PUBLISHED != 'true') {
                  if (env.RELEASE_SHA) {
                    // Resume: build exactly what the tag points to.
                    env.TARGET_REF = env.RELEASE_SHA
                    def tagged = cac.checkoutApp()
                    if (tagged.version != env.RELEASE_VERSION) error("tag v${env.RELEASE_VERSION} (${env.RELEASE_SHA.take(7)}) has pom ${tagged.version}")
                  }
                  cac.status('pending', 'release', "Build #${env.BUILD_NUMBER} releasing v${env.RELEASE_VERSION}", env.HEAD_SHA)
                  cac.sourceOrgCheck()
                  stash name: 'app', includes: 'app/**', excludes: 'app/.git/**'
                  cac.stashBuildToken()
                }
              }
            }

            if (env.PUBLISHED != 'true') {
              // New or moved: the head stamped to X.Y.Z here is the content of the release commit made after it.
              stage('Package') {
                node('build') { cac.packageApp(env.RELEASE_MODE ? env.RELEASE_VERSION : null) }
              }
            }

            stage('Publish') {
              node('trusted') {
                checkout scm
                if (env.PUBLISHED != 'true') {
                  unstash 'config'
                  cac.unstashBuilt(env.RELEASE_MODE ? env.RELEASE_VERSION : null)
                  if (env.RELEASE_MODE) {
                    // The pom checked above is the one committed: the jar was built from the release commit's content.
                    env.RELEASE_SHA = cac.withGitHub('bash pipelines/lib/github.sh release-commit "$TARGET_REPO" "$HEAD_SHA" pom.xml app/pom.xml "release: $RELEASE_VERSION" "v$RELEASE_VERSION" "$RELEASE_MODE"')
                    echo "release commit ${env.RELEASE_SHA} (parent ${env.HEAD_SHA.take(7)}), tag v${env.RELEASE_VERSION}"
                  }
                  env.APP_SHA = env.RELEASE_SHA
                  env.APP_VERSION = env.RELEASE_VERSION
                  cac.publish()
                }
                env.APP_SHA = env.RELEASE_SHA
                env.RELEASE_URL = cac.withGitHub('''
                  NOTES=$(printf 'Released by [%s #%s](%s).\\n\\n- Exchange: `%s:%s:%s` (label `sha-%s`)\\n- Source: %s @ %s (release commit %s on top of it)' \
                    "$JOB_NAME" "$BUILD_NUMBER" "$BUILD_URL" "$TARGET_ORG" "$EXCHANGE_ARTIFACT" "$RELEASE_VERSION" "$RELEASE_SHA" "$DEPLOY_BRANCH" "$HEAD_SHA" "$RELEASE_SHA")
                  bash pipelines/lib/github.sh release "$TARGET_REPO" "v$RELEASE_VERSION" "$RELEASE_SHA" "v$RELEASE_VERSION" "$NOTES"
                ''')
                echo "release: ${env.RELEASE_URL}"
              }
            }

            // A re-run deploys again: the same version, so CH2 only re-applies it.
            stage('Dev deploy') { env.DEV_DEPLOY_RUNS = cac.deployDev(app, env.RELEASE_VERSION).join(', ') }
          }
        }
      }
    }
  }

  post {
    always {
      script {
        if (cac && env.HEAD_SHA && env.RELEASE_VERSION) {
          def ok = currentBuild.currentResult == 'SUCCESS'
          def desc = ok ? "Build #${env.BUILD_NUMBER} released v${env.RELEASE_VERSION}" : "Build #${env.BUILD_NUMBER} failed"
          node('trusted') {
            checkout scm
            cac.status(ok ? 'success' : 'failure', 'release', desc, env.HEAD_SHA)
            if (env.RELEASE_SHA) cac.status(ok ? 'success' : 'failure', 'release', desc, env.RELEASE_SHA)
            // The PR comment (V1 §4 step 6), webhook runs only.
            if (env.PR_NUMBER) {
              def text = ok
                ? "Released **v${env.RELEASE_VERSION}** by [${env.JOB_NAME} #${env.BUILD_NUMBER}](${env.BUILD_URL}).\n\n" +
                  "- Exchange: `${env.TARGET_ORG}:${env.EXCHANGE_ARTIFACT}:${env.RELEASE_VERSION}`\n- GitHub release: ${env.RELEASE_URL}\n" +
                  (env.DEV_DEPLOY_RUNS ? "- Deployed to dev: ${env.DEV_DEPLOY_RUNS}" : '- No dev-tier env in the CAC: not deployed')
                : "Release failed: [${env.JOB_NAME} #${env.BUILD_NUMBER}](${env.BUILD_URL}) (${currentBuild.currentResult}). Fix and re-run ci/release with APP=${env.APP_ID}; it picks up where it stopped."
              try {
                withEnv(["COMMENT=${text}"]) { echo 'PR comment: ' + cac.withGitHub('bash pipelines/lib/github.sh comment "$TARGET_REPO" "$PR_NUMBER" "$COMMENT"') }
              } catch (e) {
                echo "PR #${env.PR_NUMBER}: comment failed (${e.message}); the release result above stands"
              }
            }
          }
        }
      }
    }
  }
}

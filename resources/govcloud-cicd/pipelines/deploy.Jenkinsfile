// ci/dev/deploy, ci/uat/deploy, ci/prod/deploy (B5 §2, §7; V1_VERSIONING §5-6), written by cac/apply
// (jenkins/dsl/ci_jobs.groovy). One app+env (CAC_FILE, a choice of this tier's files) gets a version that is already in
// Exchange; nothing is built and no app code runs:
//   the file's tier = the job's tier -> its Vault keys all filled (names only) -> version (dev: VERSION, else the CAC
//   artifact.version; uat/prod: the CAC on main only) -> it exists in Exchange -> prod: confirmation by the CAC
//   approvers -> deploy (lock per app+env; secure values fetched from Vault just before) -> smoke test.
// Manual (promotion and rollback: a CAC PR changes artifact.version, then a run), or called by ci/snapshot and
// ci/release for the dev-tier envs with VERSION. The Vault login vault-<bg>-<env> is a credential of this tier folder.
// Rules: every `sh` that holds ANYPOINT_TOKEN or a Vault login starts with `set +x` (pipelines/lib/cac.groovy).
def cac

pipeline {
  agent none
  options { timestamps(); timeout(time: 40, unit: 'MINUTES') }

  stages {
    stage('Resolve') {
      agent { label 'trusted' }
      steps {
        script {
          cac = load 'pipelines/lib/cac.groovy'
          def config = cac.readConfig()
          def e = cac.deployEnv()
          // The folder ci/<tier> holds the Vault logins of its tier only: the CAC file must be of that tier.
          def jobTier = env.JOB_NAME.split('/')[1]   // ci/<tier>/deploy
          if ((e.tier ?: 'dev') != jobTier) error("${params.CAC_FILE} is tier ${e.tier ?: 'dev'}: deploy it with ci/${e.tier ?: 'dev'}/deploy, not ${env.JOB_NAME}")
          if (config.todo) error("${params.CAC_FILE} still has TODO values: ${config.todo.join(', ')}")
          cac.secretsCheck()

          // The tier this deploy enforces: the CAC tier, or prod if Anypoint marks the env as production (V1 §6).
          def state = readJSON(text: cac.withToken('bash pipelines/lib/anypoint.sh env-state "$DEPLOY_CONFIG" "$DEPLOY_ENV" "$TARGET_ORG"'), returnPojo: true)
          env.TIER = state.tier
          if (env.TIER != (e.tier ?: 'dev')) echo "Anypoint marks ${e.name} as production: tier prod (the CAC says ${e.tier})"
          env.RUNNING = state.running ? "${state.running.version} (runtime ${state.running.runtimeVersion}, ${state.running.status}/${state.running.application})" : '(not deployed)'

          def requested = (params.VERSION ?: '').trim()
          def pinned = config.artifact.version ?: ''
          if (env.TIER == 'dev') {
            env.APP_VERSION = requested ?: pinned
            if (!env.APP_VERSION) error('No version: set VERSION, or pin artifact.version in the CAC file')
          } else {
            if (requested) error("${e.name} is tier ${env.TIER}: the version comes from the CAC (artifact.version), not VERSION")
            if (params.CAC_REF != 'main') error("${e.name} is tier ${env.TIER}: the CAC is read from main only, not ${params.CAC_REF}")
            if (!(pinned ==~ /\d+\.\d+\.\d+/)) error("${e.name} is tier ${env.TIER}: pin a stable X.Y.Z in artifact.version (now '${pinned}')")
            if (!config.artifact.runtimeVersion) error("${e.name} is tier ${env.TIER}: pin artifact.runtimeVersion in the CAC file")
            env.APP_VERSION = pinned
          }
          if (!(env.APP_VERSION ==~ /\d+\.\d+\.\d+(-SNAPSHOT-\d{14})?/)) error("Invalid version '${env.APP_VERSION}': X.Y.Z or X.Y.Z-SNAPSHOT-<yyyyMMddHHmmss>")
          env.DEPLOY_BRANCH = config.git.deployBranch
          env.CAC_ASSET = config.artifact.assetId ?: ''
          env.RUNTIME_PIN = config.artifact.runtimeVersion ?: ''
          env.ENV_NAME = e.name
          env.APPROVERS = (e.approvers ?: []).join(',')
          echo "repo=${env.TARGET_REPO} cac=${params.CAC_FILE}@${params.CAC_REF} env=${env.DEPLOY_ENV} (${e.name}, tier ${env.TIER}) space=${e.target}"
          // Each stage has its own agent (B5 §4): later stages get the config by stash, not by sharing a workspace.
          stash name: 'config', includes: 'deploy-config.json'
        }
      }
    }

    stage('Version') {
      agent { label 'trusted' }
      steps {
        unstash 'config'
        sh 'rm -rf out && mkdir out'
        script {
          // The asset: the CAC artifact.assetId, else the deploy branch's pom artifactId.
          env.EXCHANGE_ARTIFACT = env.CAC_ASSET ?: cac.fetchApp('app', env.DEPLOY_BRANCH).artifactId
          cac.withToken('bash pipelines/lib/anypoint.sh versions "$TARGET_ORG" "$EXCHANGE_ARTIFACT" > out/versions.json')
          withEnv(["WITH_SNAPSHOTS=${env.TIER == 'dev'}"]) {
            sh '''
              jq -r --arg snap "$WITH_SNAPSHOTS" '
                "Exchange \\(env.EXCHANGE_ARTIFACT), stable (newest 10 by number): " + ([.[] | select(.stable) | .version]
                  | sort_by(split(".") | map(tonumber)) | reverse | .[:10] | join(", ")),
                (if $snap == "true" then "snapshots (newest 5): " + ([.[] | select(.stable | not) | .version] | .[:5] | join(", ")) else empty end)
              ' out/versions.json
            '''
          }
          def info = readJSON(text: cac.withToken('bash pipelines/lib/anypoint.sh version-info "$TARGET_ORG" "$EXCHANGE_ARTIFACT" "$APP_VERSION"'), returnPojo: true)
          if (!info.exists) error("${env.EXCHANGE_ARTIFACT}:${env.APP_VERSION} is not in Exchange (the versions are listed above)")

          // app.runtime picks the runtime when the CAC doesn't pin one: from the commit the version was built from.
          if (!info.sha) echo "${env.APP_VERSION} has no sha- label (published before V1): app.runtime from ${env.DEPLOY_BRANCH}"
          env.APP_SHA = info.sha ?: ''
          def pom = cac.fetchApp('app', info.sha ?: env.DEPLOY_BRANCH)
          env.APP_RUNTIME = pom.properties['app.runtime'] ?: env.RUNTIME_PIN
          if (!env.APP_RUNTIME) error('No runtime: the pom has no app.runtime and the CAC pins no artifact.runtimeVersion')

          currentBuild.displayName = "#${env.BUILD_NUMBER} ${env.APP_VERSION} -> ${env.DEPLOY_ENV}"
          currentBuild.description = "was ${env.RUNNING}"
          echo "deploy ${env.EXCHANGE_ARTIFACT}:${env.APP_VERSION}" + (info.sha ? " (commit ${info.sha.take(7)})" : '') +
            " to ${env.DEPLOY_ENV}, tier ${env.TIER}; running now: ${env.RUNNING}"
        }
      }
    }

    // V1 §6: a prod deploy waits for one of the CAC approvers, before it takes the lock. No agent: waiting holds no executor.
    stage('Confirm') {
      when { expression { env.TIER == 'prod' } }
      steps {
        script {
          def e = [name: env.ENV_NAME, approvers: env.APPROVERS ? env.APPROVERS.split(',') as List : []]
          if (!e.approvers) error("${e.name} is tier prod: set target.businessGroups.<bg>.environments.${e.name}.approvers in cac.yaml")
          timeout(time: 15, unit: 'MINUTES') {
            input(message: "Deploy ${env.EXCHANGE_ARTIFACT} to ${e.name} (prod)?\n" +
              "now running: ${env.RUNNING}\nnew: ${env.APP_VERSION} on runtime ${env.RUNTIME_PIN}",
              ok: 'Deploy', submitter: e.approvers.join(','))
          }
        }
      }
    }

    // One deploy at a time per app+env, across the snapshot, release and deploy jobs (V1 §5).
    stage('Deploy') {
      agent { label 'trusted' }
      options { lock(resource: "deploy:${params.CAC_FILE}") }
      stages {
        stage('Prepare') { steps { unstash 'config'; sh 'rm -rf out && mkdir out' } }
        stage('Deploy to CloudHub 2.0') { steps { script { cac.deploy() } } }
        stage('Smoke test')            { steps { script { cac.smoke() } } }
      }
    }
  }
}

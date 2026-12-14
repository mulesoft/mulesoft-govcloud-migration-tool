// cac/sync-platform (B1.7 C3): both orgs' business groups, environments and spaces -> cac.yaml in migration-cac, on
// one branch and PR, cac/_platform (pipelines/lib/cac-sync.sh platform, docs/B1_7_CAC_PLATFORM.md). Run it first and
// merge its PR (tiers, approvers, defaultSpace set by people); then cac/sync brings the apps in, one BG/env at a time.
// Parameters and the nightly trigger are defined in jenkins/casc/jobs.groovy. The nightly run is always a dry run:
// SUCCESS = cac.yaml matches the orgs; UNSTABLE = changes waiting, or drift sync doesn't fix (renamed / gone / nosource).
// Rules: every `sh` that holds a token starts with `set +x`.
// On trusted (B5 §4): it runs no app code, only the central cac CLI on migration-cac files.
pipeline {
  agent { label 'trusted' }
  options { timestamps(); disableConcurrentBuilds(); timeout(time: 30, unit: 'MINUTES') }

  stages {
    stage('Read CAC') {
      steps {
        script {
          def nightly = !currentBuild.getBuildCauses('hudson.triggers.TimerTrigger$TimerTriggerCause').isEmpty()
          env.DRY = (nightly || params.DRY_RUN) ? 'true' : 'false'
          currentBuild.displayName = "#${env.BUILD_NUMBER} " + (nightly ? 'nightly' : 'platform') + (env.DRY == 'true' ? ' (dry run)' : '')
        }
        sh 'rm -rf cac-repo platform.log platform-orgs.json'
        // A full clone: cac-sync.sh needs the remote cac/_platform branch.
        withCredentials([gitUsernamePassword(credentialsId: 'github-pat')]) {
          sh 'git clone -q -b "$CAC_REF" "https://github.com/$CAC_REPO.git" cac-repo'
        }
        sh '''
          npm ci --prefix cac --no-audit --no-fund --loglevel=error
          node cac/cli.js validate cac-repo
        '''
      }
    }

    stage('Read orgs') {
      steps {
        // Read-only use of both org logins (Vault org-logins/source and /target: a connected app acting on behalf of a
        // federated user, JWT bearer; each login's host is its org's control plane, F54). Nothing is written here (--dry-run); the read is saved and applied to cac/_platform in the next
        // stage, without a token.
        withCredentials([usernamePassword(credentialsId: 'vault-org-logins', usernameVariable: 'VAULT_ROLE_ID', passwordVariable: 'VAULT_SECRET_ID')]) {
          sh '''
            set +x
            SOURCE_TOKEN=$(bash pipelines/lib/org-login.sh cac-repo source source-host)
            TARGET_TOKEN=$(bash pipelines/lib/org-login.sh cac-repo target target-host)
            SOURCE_URI=$(cat source-host); TARGET_URI=$(cat target-host); rm -f source-host target-host
            export SOURCE_TOKEN TARGET_TOKEN SOURCE_URI TARGET_URI
            unset VAULT_SECRET_ID
            node cac/cli.js sync-platform cac-repo --dry-run --orgs-out platform-orgs.json > platform.log || { cat platform.log; exit 1; }
            cat platform.log
          '''
        }
        script {
          if (readFile('platform.log').readLines().any { it ==~ /(renamed|gone|nosource) .*/ }) {
            unstable('cac.yaml drift that sync does not fix (renamed / gone / nosource lines above): a person renames, removes or maps them in cac.yaml.')
          }
        }
      }
    }

    stage('Branch + PR') {
      steps {
        script {
          def rc
          withCredentials([gitUsernamePassword(credentialsId: 'github-pat'),
                           usernamePassword(credentialsId: 'github-pat', usernameVariable: 'GH_USER', passwordVariable: 'GH_TOKEN')]) {
            rc = sh(returnStatus: true, script: 'bash pipelines/lib/cac-sync.sh cac-repo "$CAC_REPO" "$CAC_REF" "$DRY" platform platform-orgs.json')
          }
          if (rc == 3) unstable('Dry run: cac.yaml differs from the orgs (diff above) and no PR carries it yet. Run with DRY_RUN unticked to push it.')
          else if (rc != 0) error("cac-sync.sh platform failed (exit ${rc})")
        }
      }
    }
  }
}

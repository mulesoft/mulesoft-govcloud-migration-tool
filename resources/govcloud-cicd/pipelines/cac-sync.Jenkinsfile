// cac/sync (B1.6a): source org -> source/ + proposed target/ in migration-cac -> one branch and PR per app
// (pipelines/lib/cac-sync.sh, docs/B5_GLOBAL_JOBS.md §11). Apps with sourceFrozen: true are skipped.
// Waves (B1.7 C3): a run that pushes must name one source BG and env (SCOPE_BG + SCOPE_ENV), so it opens one wave of
// PRs, not one per app in the org. A dry run may cover every mapped BG/env. cac.yaml comes from cac/sync-platform.
// Parameters and the nightly trigger are defined in jenkins/casc/jobs.groovy. The nightly run is always a dry run:
// SUCCESS = the source matches main; UNSTABLE = changes waiting (run by hand with DRY_RUN unticked to push them).
// One app's error doesn't stop the others; the run fails at the end with the list.
// Rules: every `sh` that holds ANYPOINT_TOKEN starts with `set +x`.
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
          currentBuild.displayName = "#${env.BUILD_NUMBER} " + (nightly ? 'nightly' : 'sync') +
            ([params.SCOPE_BG, params.SCOPE_ENV].findAll { it } ? " ${[params.SCOPE_BG, params.SCOPE_ENV].findAll { it }.join('/')}" : '') +
            (env.DRY == 'true' ? ' (dry run)' : '')
          if (env.DRY == 'false' && !(params.SCOPE_BG?.trim() && params.SCOPE_ENV?.trim())) {
            error('A run that pushes syncs one wave: set SCOPE_BG and SCOPE_ENV (a source BG and env from cac.yaml). A dry run may leave them empty.')
          }
        }
        sh 'rm -rf cac-repo sync.log'
        // A full clone: cac-sync.sh needs the remote cac/* branches.
        withCredentials([gitUsernamePassword(credentialsId: 'github-pat')]) {
          sh 'git clone -q -b "$CAC_REF" "https://github.com/$CAC_REPO.git" cac-repo'
        }
        sh '''
          npm ci --prefix cac --no-audit --no-fund --loglevel=error
          node cac/cli.js validate cac-repo
        '''
      }
    }

    stage('Source org') {
      steps {
        // The source org login from Vault (org-logins/source: a connected app acting on behalf of a federated user, JWT
        // bearer; its host is the source control plane, F54), read-only.
        withCredentials([usernamePassword(credentialsId: 'vault-org-logins', usernameVariable: 'VAULT_ROLE_ID', passwordVariable: 'VAULT_SECRET_ID')]) {
          sh '''
            set +x
            ANYPOINT_TOKEN=$(bash pipelines/lib/org-login.sh cac-repo source source-host)
            ANYPOINT_URI=$(cat source-host); rm -f source-host
            export ANYPOINT_TOKEN ANYPOINT_URI
            unset VAULT_SECRET_ID
            set --
            [ -z "$SCOPE_BG" ] || set -- "$@" --bg "$SCOPE_BG"
            [ -z "$SCOPE_ENV" ] || set -- "$@" --env "$SCOPE_ENV"
            node cac/cli.js sync-source cac-repo "$@" > sync.log || { cat sync.log; exit 1; }
            cat sync.log
          '''
        }
        sh '''
          node cac/cli.js seed-target cac-repo > seed.log
          cat seed.log >> sync.log
          cat seed.log
          node cac/cli.js validate cac-repo
        '''
      }
    }

    stage('Branches + PRs') {
      steps {
        script {
          def rc
          withCredentials([gitUsernamePassword(credentialsId: 'github-pat'),
                           usernamePassword(credentialsId: 'github-pat', usernameVariable: 'GH_USER', passwordVariable: 'GH_TOKEN')]) {
            rc = sh(returnStatus: true, script: 'bash pipelines/lib/cac-sync.sh cac-repo "$CAC_REPO" "$CAC_REF" "$DRY" apps sync.log')
          }
          if (rc == 3) unstable('Dry run: the source has changes that no PR carries yet (listed above). Run with DRY_RUN unticked and SCOPE_BG + SCOPE_ENV set to push one wave.')
          else if (rc == 1) error('Some apps failed (listed at the end of the log); the others were synced.')
          else if (rc != 0) error("cac-sync.sh failed (exit ${rc})")
        }
      }
    }
  }
}

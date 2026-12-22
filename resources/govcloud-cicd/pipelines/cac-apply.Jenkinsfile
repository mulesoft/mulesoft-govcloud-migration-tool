// cac/apply (B5 §2, §5, §7): migration-cac main -> Vault, Jenkins and GitHub. Never changes a secret value.
//   Validate  clone migration-cac, `cac validate`, `cac jobs` -> cac-jobs.json, `cac vault-plan` -> vault-plan.json
//   Vault     secrets.sh apply: the AppRoles (env-read), the empty placeholders, new logins into logins.json (0600)
//   Jobs      jenkins/dsl/ci_jobs.groovy: the 6 ci/ jobs (app lists, branch filters)
//   Logins    jenkins/dsl/folder_credentials.groovy: vault-<bg>-<env> into ci/<tier>; logins.json is deleted. If Jenkins
//             could not store them, the new logins are destroyed in Vault, so the next run issues them again.
//   Webhooks  github.sh ensure-hook: one hook per app repo (ci-webhook-token; push, pull_request) and the migration-cac
//             hook (cac-webhook-token; push), each with the webhook-hmac secret
// A webhook run (a push to migration-cac main) applies. A hand run applies only with DRY_RUN=false; a dry run reads
// Vault and GitHub and changes nothing. Empty keys = waiting for values: the run ends UNSTABLE.
// Parameters and the trigger are defined in jenkins/casc/jobs.groovy.
def apply = false
def waiting = false

pipeline {
  agent { label 'trusted' }
  options { timestamps(); disableConcurrentBuilds(); timeout(time: 20, unit: 'MINUTES') }
  environment {
    SECRETS_TMP = "${env.WORKSPACE_TMP ?: env.WORKSPACE + '@tmp'}"
    VAULT_TOKEN_FILE = "${env.WORKSPACE_TMP ?: env.WORKSPACE + '@tmp'}/vault-token"
  }

  stages {
    stage('Validate') {
      steps {
        script {
          def webhook = !currentBuild.getBuildCauses('org.jenkinsci.plugins.gwt.GenericCause').isEmpty()
          apply = webhook || !params.DRY_RUN
          env.CAC_BRANCH = webhook ? 'main' : params.CAC_REF
          currentBuild.displayName = "#${env.BUILD_NUMBER} " + (apply ? 'apply' : 'dry run') + (webhook ? ' (merge)' : '') +
            (params.ROTATE_LOGINS ? ' + rotate logins' : '') + (params.REWRITE_HOOKS ? ' + rewrite hooks' : '')
        }
        sh 'rm -rf cac-repo cac-jobs.json vault-plan.json logins.json; mkdir -p "$SECRETS_TMP"'
        withCredentials([gitUsernamePassword(credentialsId: 'github-pat')]) {
          sh 'git clone -q --depth 1 -b "$CAC_BRANCH" "https://github.com/$CAC_REPO.git" cac-repo'
        }
        sh '''
          echo "migration-cac $CAC_BRANCH @ $(git -C cac-repo rev-parse --short HEAD)"
          npm ci --prefix cac --no-audit --no-fund --loglevel=error
          node cac/cli.js validate cac-repo
          node cac/cli.js jobs cac-repo > cac-jobs.json
          node cac/cli.js vault-plan cac-repo > vault-plan.json
          jq -r '"apps: \\(.appIds | length), repos: \\(.repos | length), skipped: \\(.skipped | length)", (.skipped[] | "  skipped: \\(.)")' cac-jobs.json
        '''
      }
    }

    stage('Vault') {
      steps {
        withCredentials([usernamePassword(credentialsId: 'vault-cac-apply', usernameVariable: 'VAULT_ROLE_ID', passwordVariable: 'VAULT_SECRET_ID')]) {
          script {
            def rc = sh(returnStatus: true, script: """
              set +x
              export VAULT_ADDR=\$(jq -r .address vault-plan.json)
              bash pipelines/lib/secrets.sh login
              trap 'bash pipelines/lib/secrets.sh revoke' EXIT
              rc=0; bash pipelines/lib/secrets.sh apply vault-plan.json logins.json ${params.ROTATE_LOGINS} ${!apply} || rc=\$?
              # Failed half-way: the logins issued so far never reach Jenkins, so they are destroyed (the next run issues them).
              if [ \$rc -ne 0 ] && [ \$rc -ne 3 ] && [ -s logins.json ]; then
                bash pipelines/lib/secrets.sh destroy-logins logins.json; rm -f logins.json
              fi
              exit \$rc
            """)
            if (rc == 3) waiting = true
            else if (rc != 0) error("secrets.sh apply failed (exit ${rc}; see above)")
          }
        }
      }
    }

    stage('Jobs') {
      steps {
        script {
          if (apply) {
            jobDsl(targets: 'jenkins/dsl/ci_jobs.groovy', additionalParameters: [cacRepo: params.CAC_REPO],
              removedJobAction: 'IGNORE', removedViewAction: 'IGNORE', removedConfigFilesAction: 'IGNORE')
          } else {
            sh '''
              echo "DRY RUN: would write ci/branch-init, ci/snapshot, ci/release, ci/{dev,uat,prod}/deploy"
              jq -r '"  APP choices: \\(.appIds | join(", "))", (.tiers | to_entries[] | "  ci/\\(.key)/deploy CAC_FILE: \\(.value | join(", "))"),
                     "  branches: \\([.branchPairs[] | "\\(.branchPrefix)* (deploy \\(.deployBranch))"] | join(", "))"' cac-jobs.json
            '''
          }
        }
      }
    }

    stage('Logins') {
      when { expression { apply } }
      steps {
        script {
          try {
            jobDsl(targets: 'jenkins/dsl/folder_credentials.groovy',
              removedJobAction: 'IGNORE', removedViewAction: 'IGNORE', removedConfigFilesAction: 'IGNORE')
          } catch (e) {
            withCredentials([usernamePassword(credentialsId: 'vault-cac-apply', usernameVariable: 'VAULT_ROLE_ID', passwordVariable: 'VAULT_SECRET_ID')]) {
              sh '''
                set +x
                export VAULT_ADDR=$(jq -r .address vault-plan.json)
                bash pipelines/lib/secrets.sh login
                trap 'bash pipelines/lib/secrets.sh revoke' EXIT
                bash pipelines/lib/secrets.sh destroy-logins logins.json
              '''
            }
            throw e
          } finally {
            sh 'rm -f logins.json'
          }
        }
      }
    }

    stage('Webhooks') {
      steps {
        withCredentials([
          usernamePassword(credentialsId: 'github-pat', usernameVariable: 'GH_USER', passwordVariable: 'GH_TOKEN'),
          string(credentialsId: 'webhook-url', variable: 'RELAY'),
          string(credentialsId: 'ci-webhook-token', variable: 'CI_TOKEN'),
          string(credentialsId: 'cac-webhook-token', variable: 'CAC_TOKEN'),
          string(credentialsId: 'webhook-hmac', variable: 'HMAC'),
        ]) {
          sh """
            set +x
            umask 077
            d="\$SECRETS_TMP/hooks"; mkdir -p "\$d"; trap 'rm -rf "\$d"' EXIT
            printf '%s' "\$RELAY" > "\$d/relay"; printf '%s' "\$CI_TOKEN" > "\$d/ci"
            printf '%s' "\$CAC_TOKEN" > "\$d/cac"; printf '%s' "\$HMAC" > "\$d/hmac"
            failed=''
            for repo in \$(jq -r '.repos[].repo' cac-jobs.json | sort -u); do
              bash pipelines/lib/github.sh ensure-hook "\$repo" "\$d/relay" "\$d/ci" "\$d/hmac" push,pull_request ${params.REWRITE_HOOKS} ${!apply} < /dev/null \
                || failed="\$failed \$repo"
            done
            bash pipelines/lib/github.sh ensure-hook "\$CAC_REPO" "\$d/relay" "\$d/cac" "\$d/hmac" push ${params.REWRITE_HOOKS} ${!apply} < /dev/null \
              || failed="\$failed \$CAC_REPO"
            [ -z "\$failed" ] || { echo "failed:\$failed (a 403 = the PAT lacks Webhooks RW on that repo)"; exit 1; }
          """
        }
      }
    }
  }

  post {
    always { sh 'rm -f logins.json' }
    success {
      script { if (waiting) unstable('keys waiting for values in Vault (listed in the Vault stage)') }
    }
  }
}

# GovCloud CI/CD Migration

Companion to the govcloud-migration-tool. The tool migrates **running** Mule apps. This project migrates the customer's **source repo and CI/CD pipeline**, so their next build deploys to the new org on CloudHub 2.0 instead of the old one.

## What's here

| Piece | What it does |
|---|---|
| `migration-assistant/` | Node CLI (plain JS, like `cac/`). Makes the 4 changes an app repo needs for the target org (pom groupId, the RAML dependency groupId, the Exchange repo URL, the APIkit `resource::` reference), from `cac deploy-config`; any source reference left is a blocker. |
| `pipelines/migration-assistant.Jenkinsfile` | **Job 1** (`APP=<bg>/<app>`; repo and branches from the app's CAC git block): creates `govcloud-deploy` from `master` if missing, runs the CLI, builds the result, commits it onto `govcloud-migration` through the GitHub API (never forced) and opens a draft PR into `govcloud-deploy`. `DRY_RUN` (default) pushes nothing. |
| `pipelines/{branch-init,snapshot,release,deploy}.Jenkinsfile` | **The global `ci/` jobs**: one `ci/branch-init`, `ci/snapshot`, `ci/release` for every app, and `ci/<tier>/deploy`. A work branch gets a `-SNAPSHOT` version and snapshots in dev; a PR merged into `govcloud-deploy` is released to Exchange and deployed to dev; uat/prod deploy the CAC version by hand. Config: the app's `target/<bg>/<env>/<app>/app.yaml` in migration-cac; app secrets in Vault. |
| `pipelines/cac-sync.Jenkinsfile`, `cac-apply.Jenkinsfile` | **cac/sync**: source org → one PR per app on migration-cac (nightly dry run). **cac/apply**: on a merge to migration-cac `main`, the Vault logins and placeholders, the `ci/` jobs (`jenkins/dsl/`) and one webhook per app repo. |
| `cac/` | `cac` CLI for migration-cac: validate, sync-source, seed-target, deploy-config, jobs, lookup, vault-plan, branches. |
| `jenkins/` | Local Docker Jenkins: JCasC, Vault, the agent image (`agent-trusted` + Docker-cloud build containers), smee webhook relay. |

## Branch model

```
master ──► govcloud-deploy ──► govcloud-migration (or any govcloud-* work branch)
            (merge = release     (bot + human commits; snapshots deployed to dev)
             + dev deploy)
```

The "Jenkins pipelines" chapter on the tool's CI/CD Setup tab walks through each job.

## Quick start

The step-by-step setup is on the **CI/CD Setup** tab of the GovCloud Migration Tool: the repo and its tools, Vault and
Jenkins, the migration-cac repo, and the pipelines. The starting files of the migration-cac repo are in [starter/migration-cac/](starter/migration-cac/).

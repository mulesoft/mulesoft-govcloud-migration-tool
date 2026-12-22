# CI/CD Setup: Jenkins pipelines

## The jobs {#about}

Sign in to Jenkins at http://localhost:8080. The jobs are in three folders. Every app shares the same jobs: you pick
the app with a parameter, or a webhook picks it from the repo it came from.

| Folder | Jobs | What they're for |
|---|---|---|
| `cac/` | `sync-platform`, `sync`, `apply` | Read both orgs into [migration-cac](#cicd-migration-cac/about), then apply its `main` to Vault, Jenkins and GitHub |
| `migration/` | `govcloud-migration-assistant` | Rewrite an app repo once so it builds and deploys in the target org |
| `ci/` | `branch-init`, `snapshot`, `release`, and `dev/deploy`, `uat/deploy`, `prod/deploy` | Build, release and deploy the apps. Written by `cac/apply` |

To run one by hand: open it, **Build with Parameters**, set the parameters, **Build**. The run's **Console Output** is
its log.

| Result | Meaning |
|---|---|
| **SUCCESS** | Done, nothing waiting |
| **UNSTABLE** | Done, but something waits for a person. The log says what. Each job's section lists its causes |
| **FAILURE** | Stopped. The log's last lines say why |

> [!IMPORTANT]
> Every job that pushes, opens pull requests, writes Vault or creates webhooks has **DRY_RUN**, ticked by default. A
> dry run changes nothing: read its log, then run again with **DRY_RUN** unticked.

## The order to run them in {#order}

| # | Job | When | Run by |
|---|---|---|---|
| 1 | [`cac/sync-platform`](#sync-platform) | First, then whenever the orgs' business groups, environments or spaces change | You, by hand. Nightly dry run |
| 2 | [`cac/sync`](#sync) | After the `cac/_platform` pull request is merged. Once per wave | You, by hand. Nightly dry run |
| 3 | [`cac/apply`](#apply) | After the first app pull requests are merged | You, by hand the first time. After that, every merge into migration-cac `main` |
| 4 | [`migration/govcloud-migration-assistant`](#migration-assistant) | Once per app, after `cac/apply` set it up and its secrets are filled | The app team, by hand |
| 5 | [`ci/branch-init`](#branch-init) | A work branch is created | Webhook |
| 6 | [`ci/snapshot`](#snapshot) | A push to a work branch | Webhook |
| 7 | [`ci/release`](#release) | A pull request merged into the deploy branch | Webhook. Nightly catch-up |
| 8 | [`ci/dev/deploy`, `ci/uat/deploy`, `ci/prod/deploy`](#deploy) | dev: by `ci/snapshot` and `ci/release`. uat and prod: to promote or roll back | dev: the jobs, or by hand. uat and prod: by hand |

Steps 1 to 3 are the platform admin's. From step 4 on, see [the app team's flow](#developer-flow).

## cac/sync-platform {#sync-platform}

**What it does:** reads both orgs' root org, business groups, environments and the target environments' spaces, and
writes them into `cac.yaml` on the branch `cac/_platform`, with a pull request into `main`. It never renames or deletes
anything, and it never changes Anypoint. A target business group or environment is added only when the source has one
of the same name.

**Before you run it:** [the Vault values](#cicd-vault/values) are filled, Jenkins is started, and migration-cac has its
`controlPlaneUri`s (see [create](#cicd-migration-cac/create)).

| Parameter | Default | Set to |
|---|---|---|
| **CAC_REPO** | Your migration-cac | Leave it |
| **CAC_REF** | `main` | The branch the pull request goes into. Leave it |
| **DRY_RUN** | Ticked | Ticked: the log shows the `cac.yaml` changes, nothing is pushed. Unticked: pushes and opens or updates the pull request |

**Step by step:**

1. Run it with **DRY_RUN** ticked. The log lists the root orgs, every business group and environment, and the spaces
   of each target environment. Compare them with both orgs in Anypoint. Lines that start with `note` are expected,
   e.g. a target business group with no source one of the same name is skipped.
2. Run it with **DRY_RUN** unticked. It opens the pull request from `cac/_platform`.
3. [Finish the pull request](#cicd-migration-cac/platform-pr): `tier`, `approvers`, `defaultSpace`, `source`. Merge it.

**Nightly:** around 02:00, always a dry run. **UNSTABLE** = the orgs changed since `main`, or a business group or
environment was renamed, is gone or has no source. Run it by hand to open the pull request.

## cac/sync {#sync}

**What it does:** reads the source org's apps into migration-cac: per app a copy of the source (`source/…`) and a
proposed target file (`target/…`), each app on its own branch `cac/<bg>/<app>` with its own pull request. It reads only
the source environments a target environment maps. Per app:

| The app's pull request | What the sync does |
|---|---|
| None, or merged | Opens a new one if something changed |
| Open | Adds a commit with the changes, and a comment |
| Closed without merging | Skips the app |
| The app is gone from the source | Comments on it once |
| The app's target files have `sourceFrozen: true` | Skips the app |

**Before you run it:** the `cac/_platform` pull request is merged.

| Parameter | Default | Set to |
|---|---|---|
| **CAC_REPO**, **CAC_REF** | Your migration-cac, `main` | Leave them |
| **SCOPE_BG** | Empty | The wave: one source business group, by its name in `cac.yaml`. Required unless **DRY_RUN** |
| **SCOPE_ENV** | Empty | One environment of that business group, by name. Required unless **DRY_RUN** |
| **DRY_RUN** | Ticked | Ticked: lists the changes. With both scopes empty, of every mapped business group and environment |

**Step by step:**

1. Run it with **DRY_RUN** ticked and both scopes empty: the log lists the apps of every mapped source environment.
2. Per wave: **SCOPE_BG** and **SCOPE_ENV** set, **DRY_RUN** unticked. It opens one pull request per app.
3. Add the wave's [CODEOWNERS](#cicd-migration-cac/protection) lines.
4. Hand each pull request to its app team to [finish and merge](#cicd-migration-cac/app-yaml).

One app's error doesn't stop the others: the run fails at the end with the list. **Nightly:** around 03:00, a dry run
of every mapped environment. **UNSTABLE** = the source changed since `main`.

## cac/apply {#apply}

**What it does:** brings Vault, Jenkins and GitHub in line with migration-cac `main`. It never writes a secret value.

| Stage | What it does |
|---|---|
| **Validate** | Checks the whole repo (see [the rules](#cicd-migration-cac/rules)), and works out the jobs and Vault paths |
| **Vault** | Per target environment a Vault login that reads only that environment's paths; an empty key per secret name; lists the keys still empty |
| **Jobs** | Writes the `ci/` jobs, with each app in their choices, and the branch filters of each repo |
| **Logins** | Puts each environment's Vault login, `vault-<bg>-<env>`, into the folder of its tier: `ci/dev`, `ci/uat` or `ci/prod` |
| **Webhooks** | One webhook per app repo (pushes and pull requests) and one on migration-cac (pushes), all to the smee channel, signed |

| Parameter | Default | Set to |
|---|---|---|
| **CAC_REPO**, **CAC_REF** | Your migration-cac, `main` | Leave them. A webhook run always reads `main` |
| **ROTATE_LOGINS** | Unticked | Ticked: destroys every environment's Vault login and issues new ones |
| **REWRITE_HOOKS** | Unticked | Ticked: rewrites every webhook, the up-to-date ones too. After a rotation of the webhook secrets |
| **DRY_RUN** | Ticked | A hand run with it ticked prints the plan and changes nothing. A webhook run always applies |

**Before the first run:** the first wave's app pull requests are merged. The webhook that runs it on every merge
doesn't exist yet: the first run creates it.

**Step by step (first run):**

1. Run it with **DRY_RUN** ticked: it prints the plan, per app its webhook and Vault keys, per environment its login,
   the `ci/` jobs and the migration-cac webhook.
2. Run it with **DRY_RUN** unticked. Then check:
   - each merged app's repo, and migration-cac: **Settings → Webhooks** shows one webhook;
   - Jenkins `ci/` has its jobs, and `ci/dev`, `ci/uat`, `ci/prod` hold a `vault-<bg>-<env>` credential per
     environment of that tier.
3. Fill the [app secrets](#cicd-vault/app-secrets) the **Vault** stage lists. This is the moment to read that
   section. If app teams should fill their own values, give them [Vault logins](#cicd-vault/team-access) first.

From then on, every merge into migration-cac `main` runs it by itself.

**UNSTABLE**, "keys waiting for values in Vault": expected until every secret is filled. The **Vault** stage lists them.

## migration/govcloud-migration-assistant {#migration-assistant}

**What it does:** rewrites an app's repo once, so it builds and deploys in the target org. On the migration branch
(`git.migrationBranch`), it makes these changes:

| Change | From | To |
|---|---|---|
| The pom's `groupId` | The source org id | The target business group's org id (the Exchange owner) |
| The RAML dependency's `groupId` | The source org id | The target org id |
| The Exchange repository URL in the pom | The source Exchange, or a host in `source.exchangeHosts` | `target.exchangeMavenUrl` |
| The APIkit `resource::` reference in the flow XML | The source org id | The target org id |

It then builds the rewritten app to check it, commits the changes in one commit, and opens a **draft** pull request
from the migration branch into the deploy branch, with the report as its description. If the deploy branch doesn't
exist yet, it's created from **SOURCE_BRANCH** first. A person's commits on the migration branch are never
overwritten; a re-run with new changes adds a commit and comments the report.

**Before you run it:** the app's pull request is merged with `git.url` set, and `cac/apply` ran. Fill its secrets
first too: the migration branch is a work branch, so its first push already deploys a snapshot to dev.

| Parameter | Default | Set to |
|---|---|---|
| **APP** | An example | The app, as `<bg>/<app>` of its folder in migration-cac, e.g. `migration-bg/clinical-read-api` |
| **CAC_REPO** | Your migration-cac | Leave it |
| **SOURCE_BRANCH** | `master` | The branch the deploy branch is created from, if it's missing. E.g. `main` |
| **DRY_RUN** | Ticked | Ticked: the report, the patch and the build check, archived with the run; nothing pushed |
| **WORK_ITEM** | Empty | Optional: a ticket id for the commit and pull request title |

**Step by step:**

1. Run it with **DRY_RUN** ticked. Read the archived report and patch (the run's **Build Artifacts**).
2. Run it with **DRY_RUN** unticked. It creates the migration branch and opens the draft pull request.
3. Add any other change the app needs as normal commits on the migration branch. Each push builds a snapshot to dev.
4. When it works in dev, mark the pull request ready, get it reviewed and merge it with a **merge commit**: that is
   the app's first release.

**UNSTABLE**, "blockers left": a reference to the source the tool can't rewrite. The changes are still committed, and
the pull request lists what a person fixes on the migration branch.

## ci/branch-init {#branch-init}

**What it does:** gives a new work branch its version. When a branch whose name starts with `git.branchPrefix`
(`govcloud-` unless set) is created, it commits the pom's next version, `X.Y.Z-SNAPSHOT`: the higher of the pom's and
the latest release plus one patch. That commit then runs `ci/snapshot`. A pom already at that version gets no commit,
and the job starts `ci/snapshot` itself.

| Parameter | Default | Set to (hand runs only) |
|---|---|---|
| **APP** | `(webhook)` | The app, `<bg>/<app>` |
| **BRANCH** | Empty | The new work branch |

**UNSTABLE**: the branch wasn't created from the current deploy branch. Set its pom to the next `X.Y.Z-SNAPSHOT` by
hand, or merge the deploy branch into it and run again.

## ci/snapshot {#snapshot}

**What it does:** on every push to a work branch, builds the pushed commit as `X.Y.Z-SNAPSHOT-<UTC timestamp>`,
publishes it to the target Exchange, deploys it to every `dev`-tier environment of the app, and sets a `snapshot`
status on the commit in GitHub (green or red, with a link to the run). The build runs in a container with no
credential but a read-only Exchange login.

| Parameter | Default | Set to (hand runs only) |
|---|---|---|
| **APP** | `(webhook)` | The app, `<bg>/<app>` |
| **REF** | Empty | A branch, tag or commit of the app. Its pom must be `X.Y.Z-SNAPSHOT` |

Several people can work on separate branches at once: the latest push is what runs in dev. Runs of one app wait for
each other.

## ci/release {#release}

**What it does:** when a pull request is merged into the deploy branch, releases the branch's head as a stable
`X.Y.Z`:

1. Builds it as `X.Y.Z`: the higher of the pom's version and the latest release plus one patch.
2. Makes a release commit and the tag `vX.Y.Z`. No branch gets the commit: the deploy branch keeps its `-SNAPSHOT`
   pom, so work branches never conflict on the version.
3. Publishes to the target Exchange, and creates the GitHub release.
4. Deploys to every `dev`-tier environment of the app.
5. Comments on the pull request with the version and the result.

So the pom version, the Exchange version and the git tag are always the same.

| Parameter | Default | Set to |
|---|---|---|
| **APP** | `(catch-up)` | By hand: the app, `<bg>/<app>`, to release its deploy branch's head. A failed release picks up where it stopped |

**Nightly:** around 04:00, `(catch-up)`: a dry run over every app. **UNSTABLE** = merges that weren't released, or
work branches without their version commit; the log lists them. Run it by hand for each app it lists.

## ci/dev/deploy, ci/uat/deploy, ci/prod/deploy {#deploy}

**What they do:** deploy one app to one environment, with a version that is already in the target Exchange. Nothing is
built. In order, the job:

1. checks the app file's tier is the job's tier;
2. checks every Vault key of the app is filled;
3. picks the version (see the table) and checks it's in Exchange;
4. for prod, waits for an approver;
5. deploys, with the secret values read from Vault just before;
6. runs the smoke test on `smokePath`, if the file has one.

| Parameter | Job | Set to |
|---|---|---|
| **CAC_FILE** | All three | The app and environment: a list of this tier's app files |
| **VERSION** | dev only | A version in Exchange, `X.Y.Z` or `X.Y.Z-SNAPSHOT-<timestamp>`. Empty = the file's `artifact.version`. The log lists the versions |
| **CAC_REF** | dev: any branch, default `main`. uat, prod: `main` only | Leave `main` |

| Tier | Version deployed | Runtime |
|---|---|---|
| `dev` | **VERSION**, else `artifact.version` | `artifact.runtimeVersion`, else the newest patch of the pom's `app.runtime` |
| `uat` | `artifact.version` on `main`, a stable `X.Y.Z` | `artifact.runtimeVersion` on `main` |
| `prod` | The same, after an approver confirms | The same |

**Prod approval:** the run stops at "Deploy … to *env* (prod)?". One of the environment's `approvers` in `cac.yaml`
checks the current version against the new one, then confirms or aborts.

**Promote to UAT or Prod:**

1. Open a pull request on migration-cac that sets, in the app's `uat` (or `prod`) file:
   ```yaml
   artifact:
     version: 1.0.24                  # a released version in Exchange
     runtimeVersion: 4.9.23:4-java17  # the one it ran on in dev: from the dev deploy's log
   ```
2. Get it reviewed and merge it.
3. Run `ci/uat/deploy` (or `ci/prod/deploy`) with the app's **CAC_FILE**.

**Roll back:** every version stays in Exchange, so a rollback is a deploy of an older one. Dev: `ci/dev/deploy` with
**VERSION** set to it. UAT and Prod: pin the older version as above, merge, run the tier's deploy.

## The app team's flow {#developer-flow}

After the platform admin's steps, each app goes through this:

| # | You do | What runs | You get |
|---|---|---|---|
| 1 | Finish and **squash-merge** the app's pull request in migration-cac (see [A target app.yaml](#cicd-migration-cac/app-yaml)) | `cac/apply` | The repo's webhook, the empty Vault keys, the app in the `ci/` jobs |
| 2 | Check the `cac/apply` run: **UNSTABLE** "keys waiting" is expected. Your repo's **Settings → Webhooks** shows one webhook | | |
| 3 | Give your secret values to the platform admin to put in Vault, or fill them yourself with a Vault login the admin gives you (see [App secrets](#cicd-vault/app-secrets) and [Team access](#cicd-vault/team-access)) | | A deploy can run |
| 4 | Run the [migration assistant](#migration-assistant): dry run, then real | `migration/govcloud-migration-assistant` | The migration branch, a draft pull request |
| 5 | Create a work branch **from the deploy branch**, named `govcloud-<topic>`. Wait a minute, then `git pull` | `ci/branch-init` | The pom at the next `X.Y.Z-SNAPSHOT`. Don't change it by hand unless you mean to bump it, e.g. to `1.1.0-SNAPSHOT` |
| 6 | Commit and push | `ci/snapshot` | A snapshot in Exchange, deployed to dev, a `snapshot` status on the commit |
| 7 | Open a pull request into the deploy branch, get it reviewed, merge it with a **merge commit** (not squash or rebase). Then delete the branch | `ci/release` | `X.Y.Z` released and deployed to dev, a comment on the pull request after a few minutes |
| 8 | [Promote](#deploy) to UAT, then Prod | `ci/uat/deploy`, `ci/prod/deploy` | The pinned version in UAT, then in Prod after approval |

Rules of thumb:

- Never put a secret value in git.
- Never push straight to the deploy branch. Every change goes through a work branch and a pull request.
- Merge into the deploy branch with a merge commit.
- Change UAT and Prod only through a migration-cac pull request.

## Running it day to day {#operations}

| When | What |
|---|---|
| Every night | `cac/sync-platform` (02:00) and `cac/sync` (03:00) do a dry run; **UNSTABLE** = the orgs changed since `main`: run them by hand to open the pull requests. `ci/release` (04:00) lists missed releases |
| A new wave | `cac/sync` with its **SCOPE_BG** and **SCOPE_ENV**, then CODEOWNERS lines, then the teams merge; `cac/apply` runs by itself |
| A new business group, environment or space in an org | `cac/sync-platform`, finish its pull request, merge |
| An app is cut over | Set `sourceFrozen: true` in its target files, so `cac/sync` leaves it alone |
| Restarts, token expiry, rotations | See [Vault](#cicd-vault/operations) |

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| No job ran after a push | The branch doesn't start with the app's `git.branchPrefix` (`govcloud-`), or it's the deploy branch, or the app isn't in migration-cac `main`, or its repo has no webhook yet (run `cac/apply`) |
| `… is not a work branch of …: it must start with …` | Push to a `govcloud-…` branch made from the deploy branch |
| `ci/branch-init` made no commit, or is **UNSTABLE** | The branch wasn't made from the current deploy branch. Make it again from the deploy branch |
| `snapshot` is red at the package stage | A build or dependency problem: open the run's log. Check the Exchange dependency exists in the target org |
| `pom groupId … must be the target org …` | The app wasn't rewritten for the target. Run the [migration assistant](#migration-assistant) and merge its pull request |
| `pom … on <deploy branch> must be X.Y.Z-SNAPSHOT` | Someone set a stable version on the deploy branch. Set it back to `X.Y.Z-SNAPSHOT` through a work branch |
| The release comment says "Release failed" | Fix the cause in the log, then run `ci/release` with **APP** = `<bg>/<app>`: it picks up where it stopped |
| `APP (webhook) is for webhook and nightly runs: pick an app` | A hand run needs **APP** set to an app |
| A deploy fails: `<path>: missing or empty: …` | Secret values aren't in Vault yet. See [App secrets](#cicd-vault/app-secrets) |
| `… is tier uat: the version comes from the CAC (artifact.version), not VERSION`, or `pin a stable X.Y.Z in artifact.version` | uat and prod deploy only what `main` pins. See [Promote](#deploy) |
| `… pin artifact.runtimeVersion in the CAC file` | Add `artifact.runtimeVersion` to the uat or prod file |
| `… is not in Exchange (the versions are listed above)` | Pick a version from the list in the log |
| `… is tier prod: set … approvers in cac.yaml` | Add `approvers` to the prod environment, merge, run again |
| `… is tier dev: deploy it with ci/dev/deploy, not …` | Use the deploy job of the file's tier |
| `(no uat env in the CAC): nothing to deploy` | No environment has that tier, or `cac/apply` hasn't run since. Set the `tier`, merge |
| `<bg>/<app>: not found in … main` | The app's pull request isn't merged, or **APP** is mistyped. Use `<bg>/<app>` of its folder |
| `… exists but … doesn't: create … by hand, or delete … and re-run` (migration assistant) | The migration branch exists but the deploy branch doesn't. Create the deploy branch, or delete the migration branch and run again |
| `… doesn't contain the … head …: merge … into it, or delete it and re-run` (migration assistant) | Merge the deploy branch into the migration branch, then run again |
| `No branch … in … (SOURCE_BRANCH)` | Set **SOURCE_BRANCH** to the repo's main branch, e.g. `main` |
| `Could not resolve host` | A network or DNS outage, not your code. Run again when it's back |
| `make them the same`, `fill govcloud/<path> in Vault`, HTTP 401 | See [Vault](#cicd-vault/problems) |
| A validation error from a `cac/` job | See [The migration-cac repo](#cicd-migration-cac/problems) |

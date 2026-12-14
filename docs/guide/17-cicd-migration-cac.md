# CI/CD Setup: The migration-cac repo

## What it's for {#about}

migration-cac ("configuration as code") is the one place that says what the migration is. Nothing in it is secret.

- **`cac.yaml`**: both orgs, their business groups and environments, and per target environment its tier, its
  approvers and the spaces it can deploy to.
- **One `app.yaml` per app and environment**: which repo builds the app, and where and how it runs in the target.
- **A copy of each source app**, as the source org runs it, to compare with.

Every change goes through a pull request. The jobs open most of them: `cac/sync-platform` for `cac.yaml`, and
`cac/sync` one per app. A person reviews and merges. Each merge into `main` runs [`cac/apply`](#cicd-pipelines/apply),
which brings Jenkins, Vault and the GitHub webhooks in line with `main`.

So `main` decides what gets built and deployed where. In particular, only a merged change can deploy a new version to a
UAT or prod environment.

## What's in it {#layout}

| Path | What it is | Written by |
|---|---|---|
| `cac.yaml` | The orgs, business groups, environments and spaces. See [cac.yaml](#cac-yaml) | You start it; `cac/sync-platform` fills it |
| `source/<bg>/<env>/<app>/app.yaml` | What the source org runs: runtime, size, region, properties (secret ones by name only). Don't edit it | `cac/sync` |
| `target/<bg>/<env>/<app>/app.yaml` | What the target will run. See [A target app.yaml](#app-yaml) | `cac/sync` proposes it; the app team finishes it |
| `CODEOWNERS` | Who reviews which files. See [Protecting main](#protection) | You |
| `README.md` | A short note on the repo | Starter file |

`<bg>`, `<env>` and `<app>` are the names in lower case, with a dash for every run of other characters:
**Migration-BG** / **Sandbox** becomes `migration-bg/sandbox`. The same pair names the environment's Vault path,
`migration-bg-sandbox` (see [App secrets](#cicd-vault/app-secrets)).

## Step by step: create it {#create}

1. On GitHub, create an empty **private** repo `<owner>/migration-cac`: no README, no `.gitignore`, no license.
2. Start it from the starter files in the govcloud-cicd repo:
   ```bash
   mkdir migration-cac && cd migration-cac && git init -b main
   cp -R <path-to>/govcloud-cicd/starter/migration-cac/. .
   ```
3. In `cac.yaml`, replace the three `TODO`s:

   | Field | Value | Example |
   |---|---|---|
   | `source.controlPlaneUri` | The source org's control plane, `https://<host>`, no path | `https://gov.anypoint.mulesoft.com` |
   | `target.controlPlaneUri` | The target org's control plane | `https://anypoint.mulesoft.com` |
   | `target.exchangeMavenUrl` | The target Exchange Maven repository the app poms will point at | US commercial: `https://maven.anypoint.mulesoft.com/api/v3/maven` |

   Each host must be exactly the `host` of that side's logins in Vault (see [Every value to fill](#cicd-vault/values)).
   The jobs stop if they differ. Leave the rest: `cac/sync-platform` fills it.
4. In `CODEOWNERS`, replace every `@OWNER` with your GitHub user or `@org/team`.
5. Commit and push:
   ```bash
   git add . && git commit -m "migration-cac: start"
   git remote add origin https://github.com/<owner>/migration-cac.git
   git push -u origin main
   ```
6. [Protect `main`](#protection).

## cac.yaml {#cac-yaml}

| Field | What it is | Who sets it |
|---|---|---|
| `schemaVersion` | `2` | Starter file |
| `source.controlPlaneUri`, `target.controlPlaneUri` | The two control planes | You, at [create](#create) |
| `target.exchangeMavenUrl` | The target Exchange Maven repository | You, at [create](#create) |
| `source.exchangeHosts` (optional) | Exchange or Maven hosts outside Anypoint that app poms point at, e.g. a private Nexus. The migration assistant points them at `target.exchangeMavenUrl` | You |
| `source.orgIds` (optional) | Org ids outside the source business group tree that appear in app code. The root org and the business groups count already | You |
| `<side>.rootOrg` | The root org's name and id | `cac/sync-platform` |
| `<side>.businessGroups.<name>.orgId` | Each business group's id | `cac/sync-platform` |
| `<side>.businessGroups.<name>.environments.<name>` `id`, `type` | Each environment's id, and `production` or `sandbox` | `cac/sync-platform` |
| target environment `spaces` | The spaces the environment can deploy to, with their ids | `cac/sync-platform` |
| target environment `tier` | `dev`, `uat` or `prod`. See [Finish the platform pull request](#platform-pr) | You |
| target environment `approvers` | Who confirms a prod deploy | You |
| target environment `defaultSpace` | The space new apps are proposed with | You |
| target business group or environment `source` | The source name, when it differs from the target's | You |
| `tooling.muleMavenPlugin` | The Mule Maven plugin version the builds use | Starter file |
| `secrets` | Where the secret values live: `backend: vault`, `address`, `mount: govcloud`. Keep them as they are | Starter file |

Keep comments on lines of their own: `cac/sync-platform` rewrites the file, and keeps only those.

## Step by step: finish the platform pull request {#platform-pr}

[`cac/sync-platform`](#cicd-pipelines/sync-platform) opens a pull request from the branch `cac/_platform` with both
orgs read in. A target business group or environment is added only when the source has one of the same name. Before
you merge, set in it, per target environment:

| Field | Set to |
|---|---|
| `tier` | `dev`, `uat` or `prod`. A new environment comes in as `TODO` and gets no deploy job until you set it. A `production` environment should be `prod` |
| `approvers` | For a `prod` environment, the Jenkins users or groups who confirm each deploy, as a list, e.g. `[admin]`. Required for `prod` |
| `defaultSpace` | One of the environment's `spaces`. New apps are proposed with it; without it their `target.space` is `TODO` |
| `source` | When the source environment has another name, e.g. `source: Sandbox` on the target environment `Dev`. The same on a business group |

A target business group with another name than its source isn't added by the sync. Add it by hand with its
`source`, and the next sync fills its ids.

| Tier | What it gets |
|---|---|
| `dev` | Every push to a work branch and every release deploy to it by themselves. `ci/dev/deploy` can deploy any version, snapshots too |
| `uat` | Deploys only by hand with `ci/uat/deploy`, and only the stable version pinned in the app's `artifact` block on `main` |
| `prod` | As `uat`, with `ci/prod/deploy`, and the run waits for an approver |

Example, one target environment:

```yaml
Prod:
  id: eae43b22-8b9d-442e-ad15-503499f05369
  type: production
  tier: prod
  approvers: [admin]
  defaultSpace: payments-prod
  spaces:
    payments-prod: { id: 046817c9-7a9f-4928-8bab-a8032aa89963, type: private-space, region: us-gov-east-1 }
```

Commit the fields on `cac/_platform` (or edit them in the pull request), then merge it. Do this before
[`cac/sync`](#cicd-pipelines/sync): it reads only the source environments a target environment maps.

## A target app.yaml {#app-yaml}

`cac/sync` proposes one per app and target environment, in a pull request `cac/<bg>/<app>`. The app team finishes it:

```yaml
schemaVersion: 1
app: clinical-read-api-impl
source: source/migration-bg/sandbox/clinical-read-api-impl
git:
  url: https://github.com/<owner>/clinical-read-api
  deployBranch: govcloud-deploy
  migrationBranch: govcloud-migration
target:
  businessGroup: Migration-BG
  orgId: 37b248f7-174b-48fd-985e-3da1c598fb67
  environment: Sandbox
  space: Cloudhub-US-East-2
  applicationName: clinical-read-api-impl
runtime:
  releaseChannel: LTS
  javaVersion: "17"
size:
  replicas: 1
  vCores: 0.2
properties:
  api.instance.id: "21260827"
secureProperties:
  keys: [encryption.key]
  shared:
    - anypoint.platform.client_id
    - anypoint.platform.client_secret
smokePath: /api/patients
```

| Field | What it is | Proposed as |
|---|---|---|
| `app` | The app's name; must be its folder's | The source app's |
| `source` | Its source file. `null` for an app the source org doesn't run | The source file |
| `git.url` | The app's repo, `https://github.com/<owner>/<repo>`. Until it's set, the app gets no jobs and no webhook | Empty: **fill it** |
| `git.deployBranch` | The branch releases are made from | `govcloud-deploy` |
| `git.migrationBranch` | The branch the migration assistant commits to | `govcloud-migration` |
| `git.branchPrefix` (optional) | Work branches start with it | Not set: `govcloud-` |
| `target.businessGroup`, `target.environment` | The target names; must match the folder | From `cac.yaml` |
| `target.orgId` | The target business group's id; must be the one in `cac.yaml` | From `cac.yaml` |
| `target.space` | One of the environment's `spaces` in `cac.yaml` | Its `defaultSpace`, or `TODO` |
| `target.applicationName` | The app's name in the target: 3 to 42 lower-case letters, digits or dashes | The source app's |
| `runtime.releaseChannel`, `runtime.javaVersion` | The runtime line | The source app's |
| `size.replicas`, `size.vCores` | Replicas (1 or more) and vCores: 0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5 or 4 | From the source's workers and size |
| `properties` | Plain properties, each a quoted string. They replace the app's whole property set at every deploy | The source's. An API instance id property comes as `TODO`: **put the target instance id** |
| `secureProperties.keys` | The **names** of the app's own secrets; values in Vault `<bg>-<env>/<app>` | The source's secure property names |
| `secureProperties.shared` | The **names** of values every app of the environment shares; values in Vault `<bg>-<env>/_shared` | Empty |
| `smokePath` (optional) | A path that answers after a deploy, e.g. `/api/patients`. Without it, deploys run no smoke test | Not set |
| `artifact.version` | The version to deploy. For `uat` and `prod`: a stable `X.Y.Z`, required. For `dev`, optional | `TODO` in `uat` and `prod` files |
| `artifact.runtimeVersion` | The Mule runtime, e.g. `4.9.23:4-java17`. Required for `uat` and `prod`, so they run what was tested | `TODO` in `uat` and `prod` files |
| `sourceFrozen` (optional) | `true` after cut-over: `cac/sync` stops changing this app's source file | Not set |

A property whose name looks secret (e.g. `encryption.key`) isn't copied: the source file lists it under
`flaggedProperties` by name. If it is a secret, add its name to `secureProperties.keys`.

> [!IMPORTANT]
> Never put a secret value in this repo. Names only; values go in Vault (see [App secrets](#cicd-vault/app-secrets)).

### Step by step: finish an app's pull request (app team)

1. In migration-cac, open the pull request `cac/<bg>/<app>`.
2. In each `target/<bg>/<env>/<app>/app.yaml`: set `git.url`; replace every `TODO`; check `size`, `target.space` and
   `runtime`; list the secret names in `secureProperties`; add `smokePath` if the app has a path to check.
3. Get it reviewed, then **Squash and merge** it.

After the merge, [`cac/apply`](#cicd-pipelines/apply) creates an empty Vault key for each secret name you listed.
Filling them is the next step: see [App secrets](#cicd-vault/app-secrets). If your team should fill its own values,
ask the platform admin for a Vault login (see [Team access](#cicd-vault/team-access)).

## The rules the jobs check {#rules}

The `cac/` jobs check the whole repo before they do anything, and stop on an error, so `cac/apply` never applies a
`main` that breaks a rule. A `TODO` is only a warning there, but a deploy refuses an app file that still has one.

- One app file per repo and environment. An app in several environments has one file per environment.
- `git.url`, `git.deployBranch`, `git.migrationBranch` and `git.branchPrefix` are the same in every file of an app,
  and of a repo: one repo has one release job.
- A property name is set once, across `properties`, `secureProperties.keys` and `shared`.
- A property whose name looks secret can't be in `properties`: move it to `secureProperties.keys`.
- Two environments whose folders give the same Vault name (`<bg>-<env>`) are refused: rename a folder. The names
  `cac-apply`, `org-logins`, `ci-publish` and `ci-build` are taken.
- `uat` and `prod` files take a stable `X.Y.Z` only, with `artifact.runtimeVersion`.

## Protecting main {#protection}

A merge into `main` changes Vault, Jenkins and the webhooks by itself. So `main` takes reviewed pull requests only.

1. On GitHub: migration-cac → **Settings → Branches → Add branch protection rule** for `main`.
2. Tick **Require a pull request before merging**, with **1** required approval and **Require review from Code
   Owners**.
3. Leave force pushes and deletion blocked.

With a single admin, you merge with the admin bypass.

`CODEOWNERS` says who must approve a change to each path; the last matching line wins. The starter has `*`,
`/cac.yaml`, `/CODEOWNERS` and `/.github/` for the platform admins. After [`cac/sync`](#cicd-pipelines/sync) brings
in a wave, add one line per target environment for the team that owns its apps. For a `prod` environment, use the
prod approvers:

```text
/target/payments-bg/sandbox/   @org/payments-team
/target/payments-bg/prod/      @org/payments-approvers
```

The jobs warn about a target environment with no line.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| `<side>.controlPlaneUri must be an https URL` | A `TODO` is left in `cac.yaml`, or the host lacks `https://`. See [create](#create) |
| `… is not the … login's host …: make them the same` | `controlPlaneUri` and that login's `host` in Vault differ. Make them exactly equal |
| `….tier must be one of dev, uat, prod` | Set the environment's `tier` (see [Finish the platform pull request](#platform-pr)) |
| `….approvers is required for a prod env` | Add `approvers` to that `prod` environment |
| `….defaultSpace '…' is not in its spaces` or `target.space '…' is not in cac.yaml …` | Use a name from the environment's `spaces`. A space missing there doesn't exist in the target yet: create it (see [Network Configurations](#network-configurations/about)), then run `cac/sync-platform` |
| `cac.yaml has no target.businessGroups.<bg>.environments.<env>` | The app's target environment isn't in `cac.yaml`. Run `cac/sync-platform`, or fix the app's names |
| `target.orgId differs from cac.yaml …` | Copy the business group's `orgId` from `cac.yaml` |
| `target.applicationName must be 3-42 lower-case letters, digits or dashes` | Shorten or rename it |
| `properties.<name> looks secret: move it to secureProperties.keys` | Move it, and put its value in Vault |
| `properties.<name> must be a quoted string` | Quote the value, e.g. `"true"`, `"8081"` |
| `'<name>' is set more than once` | Keep it in one of `properties`, `keys`, `shared` |
| `git.url … differ between …` | Make the git block the same in every file of the app, or of the repo |
| `deployed to <bg>/<env> by …: one file per env for a repo` | Two app folders deploy one repo to the same environment. Keep one |
| `both become the Vault name '<name>': rename a folder` | Two folder pairs give the same `<bg>-<env>`. Rename one |
| `artifact.version … is a snapshot: uat envs take stable X.Y.Z versions only` | Pin a released `X.Y.Z` |
| `artifact.runtimeVersion is required for a uat env` (or `prod`) | Pin the runtime that ran in dev, e.g. from the dev deploy's log |
| A deploy fails: `… still has TODO values: …` | Replace each `TODO` it lists, merge, deploy again |
| `target/<bg>/<env>/: no line in CODEOWNERS` | Add the environment's line (see [Protecting main](#protection)) |

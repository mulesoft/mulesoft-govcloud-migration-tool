# CI/CD Setup

## What this guide is for {#about}

The tool's tabs move the platform: business groups, environments, Exchange assets, APIs, queues and networks. The
CI/CD setup moves the **apps**. It builds each Mule app from its own GitHub repo, publishes it to the target
Exchange and deploys it to the target org's environments, the same way for every app.

This chapter and the next three take you through it from an empty machine to the first app running in the target:

| Chapter | What it covers |
|---|---|
| **CI/CD Setup** (this one) | What the pieces are, who does what, what you need and how to install it, and the order of everything |
| [**CI/CD Setup: Vault**](#cicd-vault/about) | Where every secret lives, how to start Vault, each value to fill and where to get it |
| [**CI/CD Setup: The migration-cac repo**](#cicd-migration-cac/about) | The repo that describes the migration: what it's for, how to create it, every field |
| [**CI/CD Setup: Jenkins pipelines**](#cicd-pipelines/about) | Each job: what it does, when it runs, what it needs, and the order to run them in |

Read them in that order the first time. Afterwards, use [The order of everything](#order) as your checklist.

> [!TIP]
> The Jenkins setup, the pipelines and the command-line tool come as one zip:
> [**Download govcloud-cicd**](#download/govcloud-cicd). What to do with it is in
> [the govcloud-cicd repo](#cicd-repo).

The Vault chapter ends with two sections, [App secrets](#cicd-vault/app-secrets) and
[Team access](#cicd-vault/team-access), that need the migration-cac repo and the jobs. Skip them on a first read: the
migration-cac and Jenkins pipelines chapters link back to them at the step where you need them.

## The pieces {#pieces}

| Piece | What it is | Where it runs |
|---|---|---|
| **govcloud-cicd** repo | The Jenkins setup, the pipelines and the command-line tool they use. Jenkins loads every pipeline from its `main` branch, so a change there is live once it's pushed | Your GitHub account or org |
| **migration-cac** repo | Describes the migration as files: both orgs' business groups and environments, and per app where and how it runs in the target. You change the migration by merging a pull request here. See [The migration-cac repo](#cicd-migration-cac/about) | Your GitHub account or org (private) |
| **Vault** | Holds every secret: the Anypoint logins the jobs use, and every app's secure property values. Nothing secret is in git or in Jenkins. See [Vault](#cicd-vault/about) | A container on your machine, `http://127.0.0.1:8200` |
| **Jenkins** | Runs the jobs. Its folders are `cac/` (read the orgs, apply the migration-cac repo), `migration/` (rewrite an app repo for the target) and `ci/` (build, release and deploy). See [Jenkins pipelines](#cicd-pipelines/about) | Containers on your machine, `http://localhost:8080` |
| **smee** relay | Brings GitHub's webhooks (a push, a merged PR) to Jenkins, so Jenkins needs no public address. GitHub sends them to a smee.io channel; the relay next to Jenkins forwards them | smee.io and a container on your machine |

Jenkins runs no job on its own controller. App code is built in a throw-away container with no credentials; the
Anypoint logins are used only by a separate trusted agent.

## How it fits with the tool's tabs {#with-the-tool}

The pipelines deploy into a target org that must already have what the apps need. Do these in the tool first:

| In the tool | Why the pipelines need it |
|---|---|
| [Access Management](#access-management/about) | The target business groups and environments. The jobs read them from the target org and never create them. The CI user and the connected apps (see [Vault](#cicd-vault/connected-apps)) need roles in them |
| [Exchange](#exchange/about) | The assets the apps depend on, e.g. their RAML specs and shared fragments. A build that can't find one in the target Exchange fails |
| [API Manager](#api-manager/about) | The target API instances. An app's `api.instance.id` property must be the **target** instance id |
| [Anypoint MQ](#anypoint-mq/about) | The target queues and exchanges. The client id and secret of the target MQ client app go into Vault as the app's secure properties |
| [Network Configurations](#network-configurations/about) | The target private spaces. An app can deploy only to a space the target environment has |

## Who does what {#roles}

| Role | Does |
|---|---|
| **Platform admin** (once per migration) | Installs the prerequisites, creates both repos, the GitHub token, the smee channel and the connected apps, starts Vault and Jenkins, fills the logins in Vault, runs `cac/sync-platform` and `cac/sync`, finishes `cac.yaml`, runs the first `cac/apply`. Keeps the four values in the password manager (see [Vault](#cicd-vault/keep)) |
| **App team** (per app) | Reviews and merges its app's pull request in migration-cac, fills its secret values in Vault (or gives them to the admin), runs the migration assistant, then works on branches: every push deploys to dev, every merged pull request makes a release |
| **Approvers** (prod environments) | Confirm each prod deploy in Jenkins |

> [!NOTE]
> Out of the box, only the Vault root token can sign in to Vault, so the platform admin fills every value. To let
> each app team fill its own secrets, the admin gives its people Vault logins that reach only their business group's
> folders (see [Team access](#cicd-vault/team-access)).

## What you need {#prerequisites}

The setup scripts are bash scripts. On a Mac they run in **Terminal**. On Windows they run in an **Ubuntu**
terminal under WSL 2 (see [On Windows](#windows)), so every command in this guide is the same on both.

| You need | What for | macOS | Windows (in the Ubuntu terminal unless noted) |
|---|---|---|---|
| **Docker Desktop** | Vault, Jenkins, its agents and the relay run as containers | Install it from docker.com and start it | Install it from docker.com (on Windows, not in Ubuntu), with **Use WSL 2** ticked, and start it. See [On Windows](#windows) |
| **git** | Cloning and pushing both repos | `xcode-select --install`, or `brew install git` | `sudo apt install -y git` |
| **openssl** | Making the connected apps' key pairs | Comes with macOS | `sudo apt install -y openssl` (usually there already) |
| **curl**, **jq** | The setup scripts call Vault with them | curl comes with macOS. `brew install jq` | `sudo apt install -y curl jq` |
| **Vault CLI** (optional) | Filling Vault from a terminal; the Vault UI works too | `brew install hashicorp/tap/vault` | From HashiCorp's apt repository: see [On Windows](#windows), step 5 |
| A **password manager** | The four values only you keep (see [Vault](#cicd-vault/keep)) | Your team's, e.g. 1Password | The same |
| A **GitHub account** | Owns both repos and makes the fine-grained token. It needs access to every app repo you will migrate | github.com | The same |
| **Admin** on both Anypoint orgs | Creating the connected apps | Your Anypoint org admin | The same |
| **Federated (SSO) users** | The connected apps act on behalf of a user: in each org, a user for the read-only org login; in the target org, a **CI user** for the build and deploy jobs. Give it its own user, not a person's | Your identity provider. Each must have signed in to Anypoint once through SSO, so Anypoint knows it | The same |

On a Mac, `brew` is Homebrew (https://brew.sh). On both, check the tools with `docker --version`, `git --version`,
`openssl version` and `jq --version`.

## Step by step: on Windows {#windows}

1. Install WSL 2 with Ubuntu. In **PowerShell**, run as administrator:
   ```powershell
   wsl --install -d Ubuntu
   ```
   Restart when it asks. Then open **Ubuntu** from the Start menu and choose a Linux username and password.
2. Install Docker Desktop for Windows from docker.com. In **Settings → General**, tick **Use the WSL 2 based
   engine**. In **Settings → Resources → WSL integration**, turn on **Ubuntu**. **Apply & restart**.
3. In the Ubuntu terminal, install the tools:
   ```bash
   sudo apt update && sudo apt install -y git openssl curl jq unzip
   ```
4. Check that Docker answers from Ubuntu: `docker --version`, then `docker compose version`.
5. Optional, the Vault CLI:
   ```bash
   sudo apt install -y gpg lsb-release
   wget -O- https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor -o /usr/share/keyrings/hashicorp-archive-keyring.gpg
   echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" \
     | sudo tee /etc/apt/sources.list.d/hashicorp.list
   sudo apt update && sudo apt install -y vault
   ```
6. Keep the repos inside Ubuntu, e.g. in `~/work` (`mkdir -p ~/work`), not in a Windows folder such as
   `C:\Users\…` (`/mnt/c/…`). Unzip and clone them there with Ubuntu's `unzip` and git, not with Windows Explorer or
   Git for Windows: those can change the scripts' line endings or drop their permissions, and then they fail with
   errors such as `$'\r': command not found` or `Permission denied`.

Run every command of this guide in the Ubuntu terminal. Vault (http://127.0.0.1:8200) and Jenkins
(http://localhost:8080) open in your Windows browser as usual.

> [!TIP]
> To open the Ubuntu folder in Windows Explorer, run `explorer.exe .` in the Ubuntu terminal.

## Step by step: the govcloud-cicd repo {#cicd-repo}

`<owner>` below is your GitHub user or org, e.g. `acme-integration`.

1. Download [**govcloud-cicd**](#download/govcloud-cicd). The tool saves it as `govcloud-cicd.zip`, in Downloads
   unless you pick another folder.
2. Unzip it where you keep your repos. On Windows, do this in the Ubuntu terminal (see [On Windows](#windows)):
   ```bash
   cd ~/work
   unzip ~/Downloads/govcloud-cicd.zip          # Windows: unzip /mnt/c/Users/<you>/Downloads/govcloud-cicd.zip
   cd govcloud-cicd
   ```
3. On GitHub, create an empty **private** repo `<owner>/govcloud-cicd`: no README, no `.gitignore`, no license.
4. Point the jobs at your repos. In these lines, replace `<owner>` with yours:

   | File | Line as downloaded | Example, after |
   |---|---|---|
   | `jenkins/casc/jobs.groovy` | `def centralRepo = 'https://github.com/<owner>/govcloud-cicd.git'` | `'https://github.com/acme-integration/govcloud-cicd.git'` |
   | `jenkins/casc/jobs.groovy` | `def cacRepo = '<owner>/migration-cac'` | `'acme-integration/migration-cac'` |
   | `jenkins/dsl/ci_jobs.groovy` | `def centralRepo = 'https://github.com/<owner>/govcloud-cicd.git'` | The same URL as the first line |

   Check that none is left: `grep -rn "<owner>" jenkins/casc jenkins/dsl` prints nothing. (The docs keep
   `<owner>` in their examples; that's fine.)
5. Commit and push it to `main`:
   ```bash
   git init -b main
   git add .
   git commit -m "govcloud-cicd: start"
   git remote add origin https://github.com/<owner>/govcloud-cicd.git
   git push -u origin main
   ```

Every command in the Vault chapter runs in this repo's `jenkins/` folder.

## The order of everything {#order}

Steps 1 to 6 are done once per migration. Steps 7 to 9 are done per wave of apps, and step 10 per app.

| # | Step | Who | Where |
|---|---|---|---|
| 1 | Install [what you need](#prerequisites) | Platform admin | |
| 2 | Set up [the govcloud-cicd repo](#cicd-repo) | Platform admin | |
| 3 | Create [the migration-cac repo](#cicd-migration-cac/create) and protect its `main` | Platform admin | |
| 4 | Make the [GitHub token](#cicd-vault/github-token), the [smee channel](#cicd-vault/smee) and the four [connected apps](#cicd-vault/connected-apps) | Platform admin | |
| 5 | [Start Vault](#cicd-vault/start), [fill the logins](#cicd-vault/fill), [start Jenkins](#cicd-vault/start-jenkins) | Platform admin | |
| 6 | Run [`cac/sync-platform`](#cicd-pipelines/sync-platform), finish [`cac.yaml`](#cicd-migration-cac/platform-pr) in its pull request, merge it | Platform admin | |
| 7 | Run [`cac/sync`](#cicd-pipelines/sync) for the wave: one pull request per app. Add the wave's [CODEOWNERS](#cicd-migration-cac/protection) lines | Platform admin | |
| 8 | Each team finishes and merges its [app's pull request](#cicd-migration-cac/app-yaml) | App team | |
| 9 | Run [`cac/apply`](#cicd-pipelines/apply): by hand the first time, by itself after every later merge. Then fill the [app secrets](#cicd-vault/app-secrets), or first give app teams [Vault logins](#cicd-vault/team-access) to fill their own | Platform admin | |
| 10 | Per app: the [migration assistant](#cicd-pipelines/migration-assistant), then [work, release and promote](#cicd-pipelines/developer-flow) | App team | |

> [!IMPORTANT]
> Run each job with **DRY_RUN** ticked first and read its log. A dry run changes nothing. Only then run it for real:
> the real run pushes, opens pull requests, writes Vault and creates webhooks.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| `docker compose` says it can't connect to the Docker daemon | Docker Desktop isn't running. Start it and try again. On Windows, also check **Settings → Resources → WSL integration** has **Ubuntu** on |
| `docker compose` says `port is already allocated` or `address already in use` | Another program on this machine uses 8080 (Jenkins) or 8200 (Vault). In the `jenkins/` folder, create a file `.env` with a free port, e.g. `JENKINS_PORT=8081` or `VAULT_PORT=8201`, and run the command again. `docker compose` and the scripts in that folder read it. Use the new port wherever this guide says 8080 or 8200, including in `VAULT_ADDR` |
| A job fails at checkout, with `<owner>` in the repo URL | A `<owner>` is left in `jenkins/casc/jobs.groovy` or `jenkins/dsl/ci_jobs.groovy`. Replace it (see [the govcloud-cicd repo](#cicd-repo), step 4), push, then `./up.sh` |
| Windows: a script fails with `$'\r': command not found` or `bad interpreter` | The repo was cloned with Git for Windows, or into a Windows folder. Clone it again inside Ubuntu (see [On Windows](#windows), step 6) |
| A job fails at checkout with `Invalid username or token` | The GitHub token has expired, or doesn't include that repo. See [the GitHub token](#cicd-vault/github-token) |
| Jenkins at `http://localhost:8080` doesn't answer after a restart | Vault starts sealed after every restart, and Jenkins isn't started while it's sealed. Run `./vault-unseal.sh`, then `./up.sh` (see [Vault](#cicd-vault/operations)) |
| A job doesn't run after a push or a merge | The webhook isn't there yet (run [`cac/apply`](#cicd-pipelines/apply)), the relay isn't running (`./up.sh`), or the branch isn't a work branch of the app (see [Jenkins pipelines](#cicd-pipelines/problems)) |
| A build can't find a dependency in Exchange | The asset isn't in the target org yet. Migrate it on the [Exchange](#exchange/about) tab |
| A job is missing from the `cac/`, `ci/` or `migration/` folder | The `ci/` jobs are written by `cac/apply`: run it. The others come with Jenkins: check [the govcloud-cicd repo](#cicd-repo) steps were pushed, then `./up.sh` |

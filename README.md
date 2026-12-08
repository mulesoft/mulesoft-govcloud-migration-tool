# GovCloud Plus Migration Tool

A desktop application for migrating MuleSoft/Anypoint Platform control-plane objects from a
source org (**MS Gov Cloud** — CloudHub 1.0 / Hybrid Standalone, FedRAMP Moderate) to a target
org (**GovCloud Plus** — CloudHub 2.0 / Runtime Fabric / HSA, FedRAMP High / IL5).

## Why this project exists

<!-- DRAFT: review and adjust before release. Also used for the release blog and newsletter. -->

Organizations moving from MuleSoft Gov Cloud to GovCloud Plus can't simply copy an org from one
control plane to the other. Business groups, environments, teams, users, connected apps, Exchange
assets, API Manager configuration, Anypoint MQ destinations, runtime applications and network
settings all have to be recreated in the target, and today that means many hours of careful,
error-prone work in the Anypoint UI and APIs. A single typo in a role assignment or a missed
policy can leave the new org subtly different from the one it replaces.

This tool automates that work. It signs in to both orgs, discovers what exists in the source,
compares it with the target, and builds a plan you review before anything is written. Execute then
creates what's missing in dependency order, skips what already matches, and records every step.
Anything that can't be automated is listed as a manual follow-up instead of being dropped silently.
We're releasing it as open source so that customers, partners and MuleSoft teams can run it,
inspect exactly what it does to their orgs, and contribute fixes and support for more object types.

## How it works

The tool authenticates against both orgs' Anypoint Platform APIs, reads live inventory from the
source org, and writes (creates) matching objects in the target org. There is no backend service:
all state is kept in a local SQLite file on your machine (§5). Every screen either calls a real
Anypoint API or is explicitly marked as a manual/guided step where no API exists.

Work is organized into waves (a chosen set of business groups and environments). Each migration
area (Access Management, Exchange, API Manager, Anypoint MQ, Runtime Manager and Network
Configurations) moves through the same stages: **Discover → Plan → Execute → Report**.

## Project status and support

This project is maintained by the MuleSoft GovCloud engineering team at Salesforce (see
[Maintainers](#maintainers)). It is provided
as-is under the [Apache 2.0 license](LICENSE.txt) and is **not** a supported MuleSoft product: it is
not covered by MuleSoft Support or any service-level agreement. Use GitHub Issues for bugs and
questions; maintainers respond on a best-effort basis. Pull requests are welcome; see
[CONTRIBUTING.md](CONTRIBUTING.md).

The tool writes to the target org. Try it against non-production orgs first, and review each Plan
before you run Execute.

## Documentation

| Document | What it covers |
|---|---|
| [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md) | Creating the Connected App each org needs for browser sign-in |
| [RUNTIME_APPLICATION_MIGRATION.md](RUNTIME_APPLICATION_MIGRATION.md) | How CloudHub applications are migrated, and what each control does |
| [ADDING_A_NEW_OBJECT.md](ADDING_A_NEW_OBJECT.md) | Developer guide: adding a new migration object end to end |
| [OPEN_SOURCE_REQUIREMENTS.md](OPEN_SOURCE_REQUIREMENTS.md) | Rules and checks every change must meet to keep the repo releasable as open source |
| [docs/guide/](docs/guide/README.md) | The user guide shown in the app's guide panel, one chapter per page and module tab |
| `*_PLAN.md` and the other design notes in the repo root | Design notes for each feature (cited from code comments by file name) |

---

## 1. How to run it (step by step)

### Prerequisites

- Node.js (the repo was built/tested against a recent Node 22.x)
- npm
- Two things you'll need in hand before you launch the app:
  1. **An Anypoint user in the source org and one in the target org** (can be the same person if
     they have access to both). With browser sign-in you sign in on Anypoint's page (SSO and MFA
     work as usual).
  2. **A Connected App (client ID + client secret) in each org**, set up for browser sign-in as
     described in [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md): acts on behalf of a user,
     Authorization Code + Refresh Token, redirect URIs `http://127.0.0.1:53682/callback` and
     `http://127.0.0.1:53683/callback`. The Advanced (password) sign-in needs an app that allows
     the `password` grant instead.
- Nothing else: the local database is built in (§5).

### Install the desktop app (no Node.js needed)

Download the installer for your computer from the
[Releases page](https://github.com/mulesoft/mulesoft-govcloud-migration-tool/releases):

| Computer | Minimum version | File |
|---|---|---|
| Mac, Apple Silicon (M1 or later) | macOS 13 Ventura or later | `govcloud-migration-tool-<version>-mac-arm64.dmg` |
| Mac, Intel | macOS 13 Ventura or later | `govcloud-migration-tool-<version>-mac-x64.dmg` |
| Windows, 64-bit Intel or AMD | Windows 10 or later | `govcloud-migration-tool-<version>-win-x64.exe` (installer) |

The minimum versions come from the Electron release the app is built on (Electron 44). Older macOS
(12 and earlier) and Windows 7, 8 and 8.1 are not supported. On a Mac, check your version under
the Apple menu → **About This Mac**.

Each also comes as a `.zip` that needs no install (unzip and run the app inside).

The installers are **not code-signed**, because this repository holds no signing certificate. Your
computer warns the first time you open the app. It is safe to continue if you downloaded the file
from this repository's Releases page:

- **macOS:** open the `.dmg`, drag the app to Applications, then right-click the app and choose
  **Open**, then **Open** again. If macOS says the app can't be opened, go to **System Settings →
  Privacy & Security** and choose **Open Anyway**. If it still says the app is damaged, run
  `xattr -dr com.apple.quarantine "/Applications/GovCloud Migration Tool.app"` once.
- **Windows:** run the `.exe`. When SmartScreen shows "Windows protected your PC", choose
  **More info**, then **Run anyway**.

### Install & launch (from source)

```bash
git clone https://github.com/mulesoft/mulesoft-govcloud-migration-tool.git
cd mulesoft-govcloud-migration-tool
npm install
npm run start
```

This starts the Vite servers for the renderer and preload, builds the Electron main process,
and launches the desktop app window automatically. There is no separate server to start and no
`.env` file to configure for the Anypoint side — all connection details are entered in the app
itself. The local database is created on first launch (§5).

### Set up the Connected App

See [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md).

### Using the app

1. **Connect.** In each card, enter the control plane, Connected App client ID and client secret,
   then **Sign in with browser** and sign in on the page that opens. For a control plane without
   browser sign-in, use **Advanced: sign in with client secret, username and password**. Sign in to
   the source, then the target. Both must be signed in to different orgs before you can continue.
2. **Create a wave** and pick its scope: the business groups and environments it covers. A wave is
   saved, so you can close the app and come back to it.
3. **Work through the module tabs in order**: Access Management first, since the other modules need
   its business groups and environments in the target. In each tab:
   - **Discover**: sync, review each object's status and differences, and check what to migrate.
   - **Plan**: build the plan, fill in any options the module asks for, and read the steps. Blocked
     steps say what has to be migrated first.
   - **Execute**: run the plan. Each step's result appears as it runs; **Stop** ends the run after
     the current step. If a sign-in expires, the run waits for you to sign in again.
   - **Report**: check the results and work through the follow-ups. Resolve each one with a note
     once it is done. Export the report as JSON or CSV if you need a record.
   - **◨** next to a page title opens the user guide for that page beside it.
4. The **Overview** tab lists the open waves and the wave's open follow-ups, with the stored logs
   of every session and run.


## 2. How source and target are connected

Both orgs are authenticated **independently**. Each has its own session and its own Connected App
(client ID and secret). Setup for admins: [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md).
Design: [BROWSER_LOGIN_PLAN.md](BROWSER_LOGIN_PLAN.md).

1. On the **Connect** screen, each org card asks for the control plane URL, the Connected App
   client ID and the client secret. The secret is never saved and is entered each session.
2. **Sign in with browser** (the default; `anypoint.mulesoft.com` and `gov.anypoint.mulesoft.com`)
   calls `window.api.browserLogin(...)`. Main opens Anypoint's sign-in page in the system browser
   (OAuth 2.0 authorization code with PKCE, `prompt=login`) and waits on
   `http://127.0.0.1:53682/callback` (or `:53683`) for up to 10 minutes. SSO and MFA happen in the
   browser. An org that signs in only from an SSO portal tile sets **SSO portal link**: the tool
   opens the portal, then **Finish sign-in** reuses that browser session (no `prompt=login`).
   Main exchanges the code for an access token and a refresh token
   (`POST /accounts/api/v2/oauth2/token`, `scope=full offline_access`).
3. **Advanced: sign in with client secret, username and password** calls `window.api.login(...)`,
   which uses the `password` grant. This is for control planes without browser sign-in.
4. Either way, main reads `GET /accounts/api/profile` for the org and user, and keeps the session
   (tokens, org ID, user ID) in an in-memory `Map<'source' | 'target', Session>`. The renderer only
   gets `{ orgName, orgId, userFullName, username, silentRefresh }`, never a token or a secret.
   The card shows the org ID, because two orgs can share a name. Continue stays disabled while
   both sides are the same org.
5. Tokens are refreshed shortly before they expire. When a session can't be refreshed during
   Execute, the run pauses and asks for a sign-in to the same org, then carries on (45 minutes at
   most). **Sign out** and quitting the app revoke the tokens at Anypoint.
6. The control plane, client ID, method and SSO portal link are remembered in `<userData>/login-settings.json`
   for next time. No secret, token or user name is stored.

**Note on Connected App scopes and permissions:** browser sign-in acts as the signed-in user, so
that user needs permission in each org for every module you migrate (Access Management, Exchange,
API Manager, Anypoint MQ, Runtime Manager, CloudHub networking). Missing permissions show up as
`HTTP 401`/`403` on that module's calls; this is an Anypoint setting, not something the app can
work around in code. See [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md) for the app's scopes.

---


## 3. Troubleshooting

- **`npm run dev` fails with `Error: Electron uninstall`, or `Cannot find module
  @rollup/rollup-<platform>`** — these are both npm optional-dependency install glitches, not a
  problem with this project's code. This repo's `package.json` already has a `postinstall` script
  (`node node_modules/electron/install.js`) that prevents the Electron one going forward. If either
  still happens (e.g. after switching Node/npm versions), do one clean reinstall and it will
  resolve:
  ```bash
  rm -rf node_modules package-lock.json
  npm install
  npm run dev
  ```
- **`HTTP 401`/`403` on any org-scoped call** — the Connected App is missing an Access Management
  API scope in Anypoint for that org. Add the scope in **Access Management → Connected Apps** and
  log in again.
- **Browser sign-in problems** (an Anypoint error after sign-in, a rejected secret, no silent
  refresh, busy ports) — see the troubleshooting table in
  [CONNECTED_APP_SETUP.md](CONNECTED_APP_SETUP.md#4-troubleshooting).
- **`HTTP 400` on password login** — double-check the base URL is the correct regional/gov Anypoint control
  plane URL for that org, and that client ID/secret belong to a Connected App that allows the
  `password` grant.
- **A create call fails with a `400`/`403` naming a specific field** — the Anypoint API's error
  message is authoritative; it usually names the exact disallowed/required field. This has already
  been hit and fixed twice during development (an unsupported `activeOrganizationId` field on
  environment creation, and an `entitlements` block that requires parent-org admin rights on
  business group creation) — both are already removed from the request bodies in
  `src/main/anypoint/replicate.ts`.
- **Main-process changes don't seem to take effect** — `electron-vite dev` hot-reloads the
  renderer but does **not** reliably restart the Electron main process on its own. After editing
  anything under `src/main/` or `src/preload/`, fully stop (`Ctrl+C` / kill the Electron process)
  and re-run `npm run dev`.

---

## 4. Architecture overview

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Electron application                                                         │
│                                                                              │
│  ┌──────────────────────────────┐  IPC (contextBridge)  ┌──────────────────┐ │
│  │ Renderer (Chromium + React)  │◄─────────────────────►│ Main process     │ │
│  │                              │  window.api.*         │ (Node.js)        │ │
│  │  Connect screen              │  (named functions     │                  │ │
│  │  Workspace:                  │   only, see §6.2)     │ sign-in, sync,   │ │
│  │   Overview tab               │                       │ plan, execute,   │ │
│  │   one tab per module, each   │                       │ report, logs     │ │
│  │   Discover → Plan →          │                       │        │         │ │
│  │   Execute → Report           │                       │        ▼         │ │
│  │                              │                       │ SQLite file      │ │
│  │ sandbox, contextIsolation,   │                       │ (migration.db)   │ │
│  │ no nodeIntegration           │                       │                  │ │
│  └──────────────────────────────┘                       └────────┬─────────┘ │
└──────────────────────────────────────────────────────────────────┼───────────┘
                                                                   │ HTTPS (fetch)
                                                                   ▼
                                     ┌─────────────────────────────────────────┐
                                     │ Anypoint Platform APIs (§7)             │
                                     │  Source org: MuleSoft Gov Cloud         │
                                     │  Target org: GovCloud Plus              │
                                     └─────────────────────────────────────────┘
```

**Key design principle: the renderer never talks to the network.** All HTTP calls to Anypoint
happen in the Electron **main process** (Node.js runtime, no sandbox restrictions on networking).
The renderer (the React UI, running in a sandboxed, context-isolated Chromium page) can only reach
the main process through a small, explicitly whitelisted IPC surface exposed via
`contextBridge`. This means:

- Access tokens and client secrets are held in memory in the main process only. They are never
  serialized into the renderer, never written to disk, and never logged.
- The renderer has no `require`, no `fetch` to arbitrary hosts, and no Node.js APIs at all —
  standard Electron hardening (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`).

---

## 5. Tech stack by layer

| Layer | Technology | Notes |
|---|---|---|
| Desktop shell | **Electron 44** | Cross-platform (macOS/Windows/Linux) native window host |
| Build/dev tooling | **electron-vite 3** + **Vite 6** | Separate build pipelines for main / preload / renderer; HMR for the renderer in dev |
| Main process | **Node.js** (via Electron) + **TypeScript 5** | All network calls, session/token storage, IPC handlers |
| Preload script | TypeScript, compiled to **CommonJS** | Bridges main ↔ renderer via `contextBridge.exposeInMainWorld` |
| Renderer (UI) | **React 18** + TypeScript | Functional components and hooks, no external state library. Waves, plans and runs are read from the main process; only view preferences (open tab and stage) are kept in `localStorage` |
| Styling | Plain CSS (`src/renderer/src/styles/global.css`) | No CSS framework |
| HTTP client | Native `fetch` (Node's built-in, available in Electron's main process) | No axios/got — kept dependency-free |
| Type safety | `tsc --noEmit` against two project configs (`tsconfig.node.json` for main/preload, `tsconfig.web.json` for renderer) | Run via `npm run typecheck`; also runs automatically before `npm run build` |
| External services | **Anypoint Platform APIs** of the source and target orgs (§7) | The only network dependency: no backend of its own, no message queue |
| Runtime dependencies | `@electron-toolkit/preload`, `@electron-toolkit/utils`, `adm-zip` | `adm-zip` reads and repackages Mule application JARs for Runtime Manager; `react-markdown` and `remark-gfm` (bundled into the renderer) render the in-app guide; see [the license report](docs/oss/dependency-license-report.md) |
| Persistence (main process only) | **SQLite**, embedded via Node's built-in `node:sqlite` | `src/main/db/` — one local file, `migration.db`; no server, no extra dependency (see below) |

There is intentionally **no backend server and no persisted local storage in the renderer**. Login
state is in-memory-only; logging in again is required each launch.

**Local database.** The main process keeps the catalog snapshot, waves, plans, runs and run logs in
one SQLite file ([design](SQLITE_MIGRATION_PLAN.md)). It is created on first launch and upgraded in place
when a new version of the app changes the schema (the previous file is kept as
`migration.db.v<N>.bak`, newest two only). Nothing needs installing or starting.

| | |
|---|---|
| Location | `<userData>/migration.db` (plus `-wal`/`-shm` while the app runs). `<userData>` is `~/Library/Application Support/govcloud-migration-tool` on macOS, `%APPDATA%\govcloud-migration-tool` on Windows, `~/.config/govcloud-migration-tool` on Linux. `MIGRATION_DB_PATH` overrides it (tests/dev). Downloaded Runtime JARs are in `<userData>/runtime-artifacts/`. |
| Access | Files `0600`, directory `0700`. Only the main process opens it; the renderer never sees the path or SQL. One app instance at a time. |
| What's in it | Org structure and Access Management objects, including user names, emails and phone numbers; Exchange/API/runtime metadata; plans; run logs. **No secrets**: no tokens, client secrets or passwords, and log text is redacted before it is written. |
| Encryption at rest | None in the app. Rely on OS disk encryption (FileVault / BitLocker). |
| Delete local data | Quit the app, then delete `<userData>/migration.db*` and `<userData>/runtime-artifacts/`. The next launch starts empty. |
| Inspect it | `sqlite3 -readonly "<userData>/migration.db"` while the app is closed or open (WAL allows readers). |

**One machine, one person.** The file is per user and can't be shared over a network drive, so waves
are single-user (a wave export/import hand-off is planned, not built).

---

## 6. Process breakdown

### 6.1 Main process (`src/main/`)

| Directory | Responsibility |
|---|---|
| `index.ts` | Creates the `BrowserWindow`, opens the database and registers the IPC handlers (`anypoint:*`, `settings:*`, `db:*`, `catalog:*`, `workspace:*`, `runtime:*`, `transform:*`, `logs:*`) |
| `anypoint/` | Sign-in (`authenticate.ts`, `browserLogin.ts`), the shared HTTP client with retry and rate limiting (`httpClient.ts`, `rateLimit.ts`) and the host allowlist (`allowedHosts.ts`). Also the per-product API calls: Access Management read and write (`inventory.ts`, `replicate.ts`), API Manager, Anypoint MQ, Runtime Manager and CloudHub 2.0 Private Spaces |
| `catalog/` | The source org's business group and environment structure the wave scope is picked from |
| `exchange/`, `apiManager/`, `mq/`, `runtime/`, `network/` | Each module's sync from the source and target into the catalog, plus its module-specific logic: Exchange asset publishing and archive rewriting, API Manager policy templates, Mule JAR analysis, the VPC → Private Space mapping and network blueprint |
| `workspace/` | Waves, scope and selection (`workspaceService.ts`), then a Plan and Execute file per module (`accessManagementPlan.ts` / `accessManagementExecute.ts`, `exchangeModulePlan.ts` / `exchangeExecute.ts`, …), stopping a run and pausing it for a sign-in |
| `db/` | The one SQLite handle (`db.ts`), versioned schema (`migrate.ts`, `schema/*.sql`, `PRAGMA user_version`), the launch check (`schemaCheck.ts`), source↔target reconciliation (`reconcile.ts`) and `repositories/*.ts`, the only code that holds SQL |
| `logging/` | Logging, with every Sync, Plan and Execute run's entries stored in the database under its run and login session, and redaction of tokens and secrets before anything is written |
| `settings/` | `login-settings.json` (control plane, client ID, sign-in method; no secrets) |
| `transform/` | Rewrites Maven `pom.xml` files for CloudHub 2.0 deployment, beside the originals |
| `security/` | Keeps the distrusted emSign and AAA CA roots out of the certificates the app trusts, including ones added through `NODE_EXTRA_CA_CERTS` |

### 6.2 Preload (`src/preload/`)

`index.ts` exposes a typed object as `window.api`. Every member is a named function bound to one
IPC channel; there is no generic "invoke any channel" escape hatch. The groups are:

| Group | Examples |
|---|---|
| Sign-in | `browserLogin`, `cancelBrowserLogin`, `reopenBrowserLogin`, `login` (password grant), `logout`, `reauthenticate`, `getLoginSettings` |
| Database | `getDbStatus` (whether the local database opened at launch), `reconcilePhase`, `acknowledgeDifference` |
| Waves and scope | `listWaves`, `createWave`, `updateWave`, `getWaveScope`, `setWaveScope`, `getSourceStructure` |
| Discover | `syncModule`, `queryAssets`, `getAssetDetail`, `getSelection`, `setSelection`, `setSelectionMatching`, `clearSelection`, `recheckAsset`, `setAutoSync` |
| Plan | `getPlan`, `buildPlan`, plus per-module options (`getPlanOptions`, `getNetworkPlanOptions`, `runtimePlanLookups`, `setRuntimeSecureValues`, `chooseTlsFiles`, …) |
| Execute and Report | `executePlan`, `stopRun`, `getLatestRun`, `getReport`, `getConsolidatedReport`, `listFollowUps`, `resolveFollowUp`, `followUpHistory` |
| Files and logs | `exportNetworkBlueprint`, `transformPomFiles`, `exportRuntimeArtifact`, `listSessionLogs`, `logEntries`, `exportLog` |
| Events | `onLog` (live log lines), `onReloginRequired` (Execute is waiting for a sign-in) |

File paths are chosen in native dialogs opened by the main process, so the renderer never names a
path on disk.

### 6.3 Renderer (`src/renderer/src/`)

`App.tsx` shows the **Connect** screen first, then the **workspace**.

| Part | File | What it does |
|---|---|---|
| Connect | `screens/ConnectScreen.tsx` | One card each for the source and target org: control plane, Connected App client ID and secret, then **Sign in with browser** (or the Advanced password sign-in). Continue is enabled once both are signed in to different orgs. |
| Workspace shell | `workspace/WorkspaceShell.tsx` | Header with the org pair, the open wave, its scope and the age of the last sync. Below it, the tabs: **Overview** and one per module, in dependency order (Access Management, Exchange, API Manager, Anypoint MQ, Network Configurations, Runtime Manager). |
| Wave scope | `workspace/ScopePicker.tsx` | Picks the business groups and environments a wave covers. |
| Stage rail | `workspace/StageRail.tsx` | Discover → Plan → Execute → Report for the open module. |
| Discover | `workspace/ModuleDiscover.tsx`, `AssetTable.tsx`, `DetailsDrawer.tsx` | Syncs the module from both orgs. Shows each object with its status (not migrated, differs, migrated, failed, skipped/manual) and the fields that differ. You check the objects to migrate. |
| Plan | `workspace/ModulePlan.tsx`, `NetworkPlanPanel.tsx`, `RuntimePlanPanels.tsx` | Builds the ordered steps (create, update, skip, blocked, manual) with their dependencies, and collects module options such as Runtime Manager destinations and protected property values, or the target business group and TLS files for a Private Space. |
| Execute | `workspace/ModuleExecute.tsx` | Runs the plan against the target, shows each step's result live, and can be stopped. |
| Report | `workspace/ModuleReport.tsx`, `ConsolidatedReport.tsx` | Run results, a consolidated view of every object in the wave's scope with the plan steps and runs on it, and follow-ups (work the tool can't do, with what to do by hand). Follow-ups are resolved with a note. Exports JSON, consolidated CSV, steps CSV and follow-ups CSV. |
| Overview and logs | `workspace/OverviewPanel.tsx`, `RunLogs.tsx`, `components/LogPanel.tsx` | Open waves, the wave's open follow-ups, and the stored session and run logs (export as JSONL or CSV). |
| Sign-in pause | `components/ReloginDialog.tsx` | Shown over any screen when a run needs a fresh sign-in. |
| In-app guide | `help/`, content in `docs/guide/*.md` | The **◨** button on each page opens that page's chapter of the user guide beside it; **ⓘ** buttons open one section. The Markdown is bundled at build time. |

---

## 7. Public Anypoint Platform APIs used

Every call is made from the main process with `fetch`; there is no SDK or wrapper library. Only
hosts on the allowlist in `src/main/anypoint/allowedHosts.ts` can be called. The table below lists
the Access Management (Accounts API) endpoints; the other modules are summarized after it. Every per-item enrichment
call below (limits, roles, members, scopes, etc.) is independently fault-tolerant — implemented via
`tryFetch`/`tryPaginate` in `inventory.ts`, which swallow a single item's 403/404 rather than
aborting the whole category fetch.

| Purpose | Method & path | Used by |
|---|---|---|
| Connected App token (password grant) | `POST /accounts/api/v2/oauth2/token` | `authenticate.ts` |
| Get authenticated user's profile/org | `GET /accounts/api/profile` | `authenticate.ts` |
| Get business group hierarchy | `GET /accounts/api/organizations/{orgId}/hierarchy` | `inventory.ts` (read), `replicate.ts` (read both sides) |
| Get org details (per business group node) | `GET /accounts/api/organizations/{id}` | `inventory.ts` (read) |
| Get org limits (per business group node) | `GET /accounts/api/cs/organizations/{id}/limits` | `inventory.ts` (read) |
| Get audit retention settings (per business group node) | `GET /audit/v2/organizations/{id}/retentionSettings` | `inventory.ts` (read) |
| Get CloudHub org config (root org only) | `GET /cloudhub/api/organization` | `inventory.ts` (read) |
| Create business group (sub-org) | `POST /accounts/api/organizations` | `replicate.ts` (write) |
| List environments | `GET /accounts/api/organizations/{orgId}/environments` | `inventory.ts` (read) |
| Create environment | `POST /accounts/api/organizations/{orgId}/environments` | `replicate.ts` (write) |
| List teams (with capabilities) | `GET /accounts/api/cs/organizations/{orgId}/teams?include_capabilities=true` | `inventory.ts` (read) |
| Get team limits | `GET /accounts/api/cs/organizations/{orgId}/teams/{id}/limits` | `inventory.ts` (read) |
| Get team roles | `GET /accounts/api/cs/organizations/{orgId}/teams/{id}/roles` | `inventory.ts` (read) |
| Get team members | `GET /accounts/api/organizations/{orgId}/teams/{id}/members?identity_type=user&displayUserDetails=true` | `inventory.ts` (read) |
| Create team | `POST /accounts/api/organizations/{orgId}/teams` | `replicate.ts` (write) |
| List users (with profiles) | `GET /accounts/api/organizations/{orgId}/users?includeProfiles=true` | `inventory.ts` (read) |
| Get user detail | `GET /accounts/api/organizations/{orgId}/users/{id}` | `inventory.ts` (read) |
| Get user roles | `GET /accounts/api/cs/organizations/{orgId}/users/{id}/roles` | `inventory.ts` (read) |
| Get user identity provider profiles | `GET /accounts/api/organizations/{orgId}/users/{id}/identityProviderProfiles` | `inventory.ts` (read) |
| Get user limits | `GET /accounts/api/cs/organizations/{orgId}/users/{id}/limits` | `inventory.ts` (read) |
| Get user's role groups (reverse lookup) | `GET /accounts/api/cs/users/{id}/rolegroups` | `inventory.ts` (read) |
| Get user's teams (reverse lookup) | `GET /accounts/api/organizations/{orgId}/users/{id}/teams` | `inventory.ts` (read) |
| Invite user | `POST /accounts/api/organizations/{rootOrgId}/invites` `[{email, teams:[{team_id, membership_type}], role_groups:[{role_group_id, name}]}]` | `replicate.ts` (write) — teams mapped by name, role groups by mapped BG + name (any BG). Access Management order: Business Groups → Environments → Teams → **Role Groups → Users** → Connected Apps → Trusted Domains |
| List connected apps | `GET /accounts/api/organizations/{orgId}/connectedApplications?includeUsage=true` | `inventory.ts` (read), `replicate.ts` (read both sides) |
| Get connected app scopes | `GET /accounts/api/organizations/{orgId}/connectedApplications/{id}/scopes` | `inventory.ts` (read) |
| Create connected app | `POST /accounts/api/organizations/{orgId}/connectedApplications` | `replicate.ts` (write — best-effort, see below) |
| List role groups (per business group) | `GET /accounts/api/organizations/{bgId}/rolegroups?displayProviderId=true` | `inventory.ts` (read, every BG in the hierarchy) |
| Create role group | `POST /accounts/api/organizations/{bgId}/rolegroups` `{org_id, name, description}` | `replicate.ts` (write, custom groups only) |
| Assign role group roles | `POST /accounts/api/organizations/{bgId}/rolegroups/{id}/roles` `[{role_id, context_params}]` | `replicate.ts` (write) |
| Add role group members | `POST /accounts/api/organizations/{bgId}/rolegroups/{id}/users` `[userId]` | `replicate.ts` (write) |
| Get role group roles | `GET /accounts/api/organizations/{orgId}/rolegroups/{id}/roles` | `inventory.ts` (read) |
| Get role group limits | `GET /accounts/api/cs/organizations/{orgId}/rolegroups/{id}/limits` | `inventory.ts` (read) — note: this sub-endpoint keeps the `cs/` prefix, unlike the other role-group endpoints above |
| Get role group members | `GET /accounts/api/organizations/{orgId}/rolegroups/{id}/users` | `inventory.ts` (read) |

**Connected Apps create is real but best-effort.** Unlike the other four categories, there is no
verified example request/response for this endpoint in the Postman reference collection (it only
has GET routes for connected apps: owned apps, authorizations, settings). The create call is still
implemented as a real `POST`, on the basis that Anypoint's broader platform API supports it (the
same shape the official Terraform provider's `anypoint_connected_app` resource uses) — but the
exact required fields haven't been confirmed against a live org yet. If it comes back with a
`400`, the error message will name the actual bad/missing field (this is exactly how the
environment and business-group create bodies were corrected during development); update the
request body in `replicateConnectedApps()` accordingly rather than treating a failure here as
final.

### Other modules

| Module | API families | Main code |
|---|---|---|
| Exchange | `/exchange/api/v1`, `/exchange/api/v2` (assets, versions, files, publishing) | `src/main/exchange/` |
| API Manager | `/apimanager/api/v1`, `/apimanager/xapi/v1` (instances, policies, tiers, API groups, contracts, client apps) | `src/main/apiManager/`, `src/main/anypoint/apiManager.ts` |
| Anypoint MQ | `/mq/admin/api` (queues, exchanges, bindings, per region) | `src/main/anypoint/mq.ts`, `src/main/mq/` |
| Runtime Manager | `/cloudhub/api` (CloudHub 1.0), `/amc/application-manager/api` (CloudHub 2.0 and Runtime Fabric deployments), `/runtimefabric/api`, `/hybrid/api/v1` and `/armui/api/v1` (Hybrid servers) | `src/main/anypoint/runtimeApps.ts`, `runtimeDeploy.ts`, `src/main/runtime/` |
| Network Configurations | `/cloudhub/api` (CloudHub 1.0 VPCs, VPNs, load balancers), `/runtimefabric/api` (CloudHub 2.0 Private Spaces, VPNs, TLS contexts) | `src/main/anypoint/networkConfig.ts`, `privateSpaces.ts`, `src/main/network/` |
| Access Management, Trusted Domains | `/apiconsoleproxy/trusted-domains/api` | `inventory.ts`, `replicate.ts` |

### Security handling of secrets

- `client_secret` values returned by `GET .../connectedApplications` are **stripped in the main
  process** before the response ever reaches the renderer (`inventory.ts`, `fetchConnectedApps`).
  The UI never displays or stores a real Connected App secret.
- Login/Connected App credentials entered on the Connect screen live only in renderer React state
  and main-process memory for the duration of the run — nothing is written to disk, `.env` files,
  or any persistence layer.

---

## 8. What each module migrates

Every module reads the source and target, plans steps, and writes to the target on Execute. Some
things can't be copied: the Anypoint API doesn't allow it, or the value is a secret the tool never
reads. Those become **follow-ups** in the Report, each saying what to do by hand.

| Module | Created or updated in the target | Left as a follow-up or not migrated |
|---|---|---|
| Access Management | Business groups (parents first), environments, teams, custom role groups (roles and members), users (invited by email, with their teams and role groups), connected apps (best-effort, see §7), trusted domains | Built-in role groups (the target provisions its own), connected app secrets (the target issues new ones), identity providers (SAML/OIDC federation is set up by hand) |
| Exchange | Asset versions of the selected assets (RAML fragments, REST, SOAP and HTTP APIs, custom assets, extensions, connectors, policies, templates, examples), dependencies first | API groups (migrated by API Manager instead) |
| API Manager ([design](API_MANAGER_PLAN.md), [test guide](API_MANAGER_TEST_GUIDE.md)) | Automated policies, API instances, SLA tiers, policies, API groups and their tiers, client apps (with new client IDs) and contracts. Source → target instance IDs are recorded so Runtime Manager deploys can use them | Proxies are configured, not deployed. What can't be copied is listed per item |
| Anypoint MQ | Queues, dead-letter queues, exchanges and bindings, in the matching target region. Settings that differ are updated | Messages. MQ client apps (each target environment that got destinations gets a follow-up). FIFO or encryption differences, which MQ can't change after creation |
| Network Configurations ([design](NETWORK_MIGRATION_PLAN.md)) | For each CloudHub 1.0 VPC, a CloudHub 2.0 Private Space with its CIDR, reserved CIDRs, internal DNS, firewall rules, environment associations and load balancer allowlist. VPNs on the new space. TLS contexts from certificate and key files you choose | VPN tunnel keys are new, so the remote device must be reconfigured. Transit Gateways (need the AWS side), peering and Direct Connect, static IPs, and certificates the tool doesn't have. **Export network blueprint** writes the full target design to a file |
| Runtime Manager ([guide](RUNTIME_APPLICATION_MIGRATION.md)) | Applications, one at a time: the JAR is downloaded from the source, published to the target Exchange and deployed to the CloudHub 2.0 space, Runtime Fabric or Hybrid server picked in Plan. Properties get the target's values (control plane, environment client ID and secret, business group, migrated API instance IDs) | Protected property values aren't read from the source: you enter them in Plan, and they are held in memory only. An app is blocked until the API instances, MQ destinations and private Exchange assets it uses are migrated |

Each module's plan lists, per step, whether it is a create, an update, a skip (already in the target),
blocked (something it depends on isn't migrated yet, usually in an earlier module) or manual. A run
can be stopped. Re-planning after a run picks up what is left.

The **Transform Maven poms** action (Network Configurations Plan) writes a CloudHub 2.0 version of
each `pom.xml` you pick beside the original, plus a report of what changed.

---

## 9. Development

### Other useful commands

```bash
npm run typecheck   # tsc --noEmit against both the main/preload and renderer configs
npm run build       # typecheck + production build (out/ directory)
npm run preview     # run the built app without the dev server
npm run dist:mac    # installers for macOS (.dmg and .zip, Apple Silicon and Intel) in dist/
npm run dist:win    # installers for Windows (.exe installer and .zip, x64) in dist/
npm run test:db     # unit tests (see Testing below)
DEV_SESSION_TTL_SECONDS=120 npm run dev   # dev only: sessions lapse after 2 min, to try the sign-in pause
```

### Testing

```bash
npm install
npm run typecheck   # type-checks main/preload and renderer
npm run test:db     # unit tests
```

`npm run test:db` runs Vitest inside Electron's own Node runtime (`ELECTRON_RUN_AS_NODE=1`), so the
database tests use the same `node:sqlite` and SQLite build the app ships with. The suites live in
`src/main/**/__tests__/` and cover the database (schema, migrations, repositories, query
performance on a large catalog), browser sign-in and token refresh, saved login settings, the
Execute sign-in pause, org structure, and network helpers (ingress allowlist, VPN connections).
Anypoint HTTP calls are mocked, so no Anypoint org or credentials are needed.

New behaviour should come with a test in the nearest `__tests__/` folder. Changes that touch the
Anypoint APIs should also be checked by hand against non-production source and target orgs; say in
the pull request what you ran.

## 10. Configuration

The app has no config file to edit for normal use: you enter the control plane URL and Connected
App client ID on the Connect screen, and everything else is kept in `<userData>` (see §5 for where
that is on each OS). What can be changed, and where:

### Sign-in hosts (source code)

| Setting | Where | Notes |
|---|---|---|
| Hosts the app may send credentials to | `ALLOWED_ANYPOINT_HOSTS` in `src/main/anypoint/allowedHosts.ts` | A control plane URL whose host is not on this list is rejected. Add your region or GovCloud domain here and rebuild. Only `https:` is accepted. |
| Hosts that offer **Sign in with browser** | `BROWSER_LOGIN_HOSTS` in `src/shared/loginHosts.ts` | `anypoint.mulesoft.com`, `gov.anypoint.mulesoft.com`. Any other allowed host signs in with client secret, username and password. |
| Control plane pre-filled on the Connect screen | `DEFAULT_CONTROL_PLANE` in `src/shared/loginHosts.ts` | `https://anypoint.mulesoft.com` |

Both lists are compiled into the app, so a change needs `npm run build` (or a restart of `npm run dev`).
Keep them short: credentials are only ever sent to hosts on `ALLOWED_ANYPOINT_HOSTS`.

### Connected App

Browser sign-in uses the OAuth 2.0 authorization code flow with PKCE and a loopback redirect.
Anypoint matches the redirect URI exactly, port included, so register **both** of these on the
Connected App in each org:

```
http://127.0.0.1:53682/callback
http://127.0.0.1:53683/callback
```

The app tries the first port and falls back to the second if it is busy. The requested scope is
`full offline_access`. The client secret is only used by the advanced password sign-in, and is never
saved.

### Saved login settings

The Connect screen remembers each side (`source`, `target`) in `<userData>/login-settings.json`,
written atomically with file mode `0600`:

| Field | Meaning |
|---|---|
| `baseUrl` | Control plane URL. Must be `https` and its host must be in `ALLOWED_ANYPOINT_HOSTS`. |
| `clientId` | Connected App client ID. Letters, digits, `_` and `-`, 1 to 128 characters. |
| `method` | `browser` or `password`. |
| `ssoPortalUrl` | Optional SSO portal link. `https`, no user name or password in the URL, at most 2048 characters. |

No secret, token or user name is stored. An entry that fails validation is ignored (an invalid SSO
portal link is dropped on its own). Delete the file to forget the saved values.

### Environment variables

| Variable | Effect |
|---|---|
| `MIGRATION_DB_PATH` | Use this SQLite file instead of `<userData>/migration.db`. For tests and development. |
| `DEV_SESSION_TTL_SECONDS` | Dev builds only: sessions lapse after this many seconds, with no refresh, to try the sign-in pause. |
| `ELECTRON_RENDERER_URL` | Set by `electron-vite` in dev to point the window at the dev server. Do not set it yourself. |

### Files the app writes under `<userData>`

| Path | What it is |
|---|---|
| `migration.db`, `-wal`, `-shm`, `migration.db.v<N>.bak` | The local database and its upgrade backups (§5). |
| `login-settings.json` | Saved login settings, above. |
| `network-raw/<name>.json` | Raw Network Configurations responses, overwritten on each Discover. |
| `runtime-artifacts/` | Runtime application JARs downloaded for migration. |

### Local development defaults

To skip retyping credentials while developing, copy `src/renderer/src/devDefaults.example.ts` to
`src/renderer/src/devDefaults.local.ts` and fill it in. The file is in `.gitignore`, is loaded only
in dev builds, and only when you click **Fill dev defaults** on the Connect screen. It holds real
credentials: never commit it, and never paste it into an issue or pull request.

### Tool configuration

| File | Configures |
|---|---|
| `electron.vite.config.ts` | Build and dev server for the main, preload and renderer bundles |
| `vitest.config.ts` | Test runner. Test globs are per module, so a new top-level module under `src/main` needs its glob added to `include` |
| `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json` | TypeScript, `strict`: main and preload (`node`), renderer (`web`) |
| `.github/workflows/premerge.yml` | Pull request checks. Runs on GitHub-hosted runners |

## Maintainers

Maintainers triage issues and pull requests and cut releases. The owning team is MS SPARQ AI Gov
Engineering (see [CODEOWNERS](CODEOWNERS)).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Contributors sign the [Salesforce CLA](https://cla.salesforce.com/sign-cla)
on their first pull request. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Do not report security issues in GitHub Issues. See [SECURITY.md](SECURITY.md).

## License

Copyright (c) 2026 Salesforce, Inc. Licensed under the [Apache License 2.0](LICENSE.txt).
Third-party dependency licenses are listed in the dependency license report.

# Changelog

All notable changes to the GovCloud Plus Migration Tool are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **CI/CD Setup chapters** in the in-app guide (15 to 18): Jenkins, Vault, the migration-cac repo and the
  pipelines that build and deploy each app to the target org. The guide hands out the `govcloud-cicd`
  repo as a zip.
- **Idle sign-out**: pick how long the app may sit idle on the sign-in page; it warns, then signs both
  orgs out.
- **Access Management**: identity providers, user matching with target picks, a user access diff, and
  connected app scope and grant updates.
- **Callback ports** for browser sign-in are configurable.
- `JENKINS_PORT` and `VAULT_PORT` (in a `.env` beside the compose file) move the local Jenkins and Vault
  off 8080 and 8200 when those ports are taken.
- `scripts/license-report.py` regenerates and checks the dependency license report.

### Changed

- Browser sign-in is the only sign-in path.
- Drop-down lists open inside the app window instead of in the system's pop-up.
- A temporary Exchange file that can't be deleted no longer fails a publish.
- The Report's CSV export is UTF-8 with a byte-order mark, so Excel reads it correctly.
- Updated Electron 44 to 45, TypeScript 5.9 to 7, React 18 to 19, Vite 6 to 8, electron-vite 3 to 6 and
  vitest 4 to 5, plus patch updates.

### Fixed

- The business group list in the New wave dialog now scrolls when there are many groups, so every group
  can be selected.

## [1.0.1] - 2026-12-09

### Added

- **GovCloud Plus in the Connect screen**: the control plane is a drop-down listing
  `https://gprod1.platform.mulesoft.com` (the default), `https://gov.anypoint.mulesoft.com` and
  `https://anypoint.mulesoft.com`, with **Other…** for any other allowed host.

### Changed

- Browser sign-in is offered on every host on the allow list.
- Corrected `gprod1` spelling in the credentials allow list for the `.com` and `.mil` hosts. The `.mil`
  host name is not verified against a live control plane.
- Removed internal environment details and test data from the source, docs and git history; the
  history was squashed to a single commit.

## [1.0.0] - 2026-12-07

First public release.

The tool is a desktop application that migrates MuleSoft Anypoint Platform control-plane objects
from a source org (MS Gov Cloud) to a target org (GovCloud Plus). It is provided as-is under the
Apache 2.0 license and is not a supported MuleSoft product; try it against non-production orgs first
and review each Plan before you run Execute. See [README.md](README.md).

### Added

- **Migration modules**, each moving through Discover, Plan, Execute and Report:
  Access Management, Exchange, API Manager, Anypoint MQ, Network Configurations and Runtime Manager
  (what each one creates, updates or leaves as a manual follow-up is in README §8).
- **Sign-in** to both orgs with a Connected App, including browser sign-in. Credentials are only sent to
  the Anypoint hosts on the allow list in `src/main/anypoint/allowedHosts.ts`.
- **Waves**: choose the business groups and environments to move, and re-plan after a run to pick up
  what is left.
- **Reports and follow-ups** for anything the Anypoint API cannot do, each saying what to do by hand.
- **Run logs** with secrets redacted in the main process before they are shown, stored or exported.
- **Transform Maven poms** action that writes a CloudHub 2.0 version of each selected `pom.xml` beside
  the original, with a report of what changed.
- **Local state only**: everything is kept in a SQLite file on your machine; there is no backend.
- **User guide** shown in the app, one chapter per page (`docs/guide/`).
- **Test suite** (`npm run test:db`, run under Electron) covering the database, Anypoint clients,
  Exchange packaging, API Manager, network helpers, runtime analysis, transform, logging and shared
  helpers; plus repository checks for secrets in tracked files, license headers and Salesforce-internal
  references, and GPG-signed commits on a branch.
- **Pre-merge checks**: `npm run premerge` (typecheck, tests, secret scan, signed commits) and a
  GitHub Actions workflow for pull requests. The workflow runs on GitHub-hosted runners.
- **Claude Code support**: `CLAUDE.md`, a `code-review` skill, a `premerge-checks` skill and a
  read-only `code-reviewer` agent under `.claude/`.
- A `.gitignore` that keeps `node_modules`, build output, `.env*` and the local dev login defaults
  (`devDefaults.local.ts`, which holds real credentials) out of commits.

### Known limitations

- Anything the Anypoint APIs do not expose, or that is a secret the tool never reads, is left as a
  manual follow-up in the Report. Connected apps are migrated on a best-effort basis (README §7).
- The window-open handler in `src/main/index.ts` passes any URL to `shell.openExternal`, and there are no
  `will-navigate` guards. Planned hardening.
- This release is source only. There are no packaged installers; build and run it with the steps in
  README §1.

[1.0.0]: https://github.com/mulesoft/mulesoft-govcloud-migration-tool/releases/tag/v1.0.0

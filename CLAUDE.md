# CLAUDE.md

Guidance for Claude Code (and other coding agents) working in this repo. Humans: see
[CONTRIBUTING.md](CONTRIBUTING.md) and [README.md](README.md).

## What this is

An Electron desktop app (electron-vite, React, TypeScript, ESM) that migrates MuleSoft Anypoint
control-plane objects from a source org to a target org. It **writes to the target org**, so
correctness, idempotency and not leaking credentials matter more than speed. State lives on the
user's machine (a SQLite file, plus a few settings and diagnostic files); there is no backend.

## Commands

Use Node 22.

| Command | What it does |
|---|---|
| `npm run typecheck` | `tsc` for main (`tsconfig.node.json`) and renderer (`tsconfig.web.json`); both are `strict` |
| `npm run test:db` | the whole vitest suite, **run under Electron** (`ELECTRON_RUN_AS_NODE=1`), because native modules and `runtime.test.ts` only work there. Plain `npx vitest` is not equivalent |
| `npm run premerge` | typecheck + all tests + secret scan + signed-commit check. Required before merging (skill: `premerge-checks`) |
| `npm run dev` / `npm run build` | run / build the app |

The perf tests (`src/main/db/__tests__/perf*.test.ts`) have timing budgets and can miss them on a
busy machine. Rerun on a quiet one. **Never loosen a budget to make them pass.**

## Layout

- `src/main`: Electron main process. `anypoint/` (HTTP client, auth, per-object replication), `apiManager/`, `catalog/`, `exchange/`, `network/`, `runtime/`, `mq/`, `transform/`, `db/` (SQLite, migrations in `db/schema/`), `logging/`, `security/`, `settings/`, `workspace/`. IPC handlers are registered in `src/main/index.ts`.
- `src/preload`: the only bridge to the renderer (`contextBridge.exposeInMainWorld('api', ...)`).
- `src/renderer`: React UI. It never touches Node, the network, or the database directly.
- `src/shared`: types and pure helpers used by both sides. Keep it free of Electron and Node imports.
- Tests live in a `__tests__/` folder next to the code. Test globs in `vitest.config.ts` are per module: a `__tests__` folder in an existing module runs automatically, but a **new top-level module** (for example `src/main/mq`, which has none yet) needs its glob added to `include`, or its tests silently never run.

## Conventions

- Every source file starts with the Apache-2.0 license header (copy it from any file). `openSourceHygiene.test.ts` fails if one is missing.
- Design notes (`*_PLAN.md`; some are in `docs/`) are cited from code comments by file name and section, for example `RUN_LOGS_PLAN.md §2.4`. Not every cited note is in this repo. Follow the style, and keep comments about *why*.
- No Salesforce-internal hostnames, ticket links or customer data in code, tests, fixtures or docs. The repo is public.
- Add dependencies only with a strong reason; prefer Apache-2.0, BSD, MIT, ISC or MPL licenses (CONTRIBUTING.md).
- Maintainers' commit messages start with the work item number and should mention the GitHub issue where there is one. Commits on a PR must be GPG-signed (see `premerge-checks`).

## Things that must stay true

These are the invariants reviews check. Details are in `.claude/skills/code-review/SKILL.md`.

1. **Credentials only go to allowed hosts.** Sign-in hosts are checked against `ALLOWED_ANYPOINT_HOSTS` (`src/main/anypoint/allowedHosts.ts`).
2. **Secrets never reach logs, the database or exports.** Log text goes through `logging/redact.ts`; new secret-bearing field names must be added there.
3. **Electron stays locked down.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`. New `shell.openExternal` calls must only receive `https:` URLs the app controls or has validated. Known gap: the window-open handler in `src/main/index.ts` forwards any URL, and there are no `will-navigate` guards. Do not copy that pattern, and tighten it when touching that code.
4. **Execute is idempotent and never destructive.** A re-run must not create anything twice: existing objects are reported `skipped_exists`. Updating an existing target object is allowed only where the plan calls for it (for example session timeout, audit retention, queue updates) and is reported as `updated`. Nothing is ever deleted.
5. **Anypoint calls go through `anypoint/httpClient.ts`**, which applies the per-org concurrency cap and 429 retry in `rateLimit.ts`. Known exceptions: the token request (`authenticate.ts`, calls `fetchWithRetry` directly), token revoke (plain `fetch`) and the Exchange multipart upload in `runtimeDeploy.ts` (`rateLimited: false`). Flag new ones, not these.
6. **Migrations are append-only.** Add `00N_*.sql` and register it in `db/schema/index.ts`; never change what a shipped one does (adding the license header is the only edit allowed).

## Reviewing changes

Use the `code-review` skill (or the `code-reviewer` agent) on any diff before opening or approving a
PR, then run `premerge-checks`. Review the diff against `main` plus any uncommitted work; do not review the whole repo.

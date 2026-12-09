---
name: code-review
description: Review a change in this repo (the current branch diff against main, a PR number, or given files) for bugs, security problems and breaks of this project's invariants, and report findings ranked by severity. Use before opening or approving a PR, when asked to "review this", "check my changes", or after finishing a non-trivial change. Read-only; it does not edit code.
---

# Code review

This app writes to a customer's target Anypoint org and handles their credentials, so review for
**correctness and safety first, style last**. Review only what the change touches. Do not edit
files; report findings and let the author decide.

## 1. Get the diff

- Branch: `git fetch origin main` then `git diff origin/main...HEAD` (use `github/main` or `upstream/main` if that is the remote name; `git remote -v`). Also run `git status` and `git diff HEAD`: uncommitted and untracked files are part of the change.
- PR: `gh pr diff <number>` and `gh pr view <number>`.
- Files: read them directly.

Read the whole changed files, not just the hunks, for anything non-trivial: most bugs here are in how
a change interacts with the code around it. Skim the PR description and the commit messages for intent,
then judge the code against that intent.

## 2. Check, in this order

### A. Safety invariants (a break here is blocking)

1. **Credential destinations.** Anything that sends a token, secret or password must only target hosts in `ALLOWED_ANYPOINT_HOSTS` (`src/main/anypoint/allowedHosts.ts`) over `https:`. New host lists, redirect-following, or URLs built from user or API data are suspect.
2. **Secrets in logs, DB, exports.** New code that logs, stores or exports request/response bodies, headers or config must go through `src/main/logging/redact.ts`. A new field that holds a secret (a policy field, a connected-app secret, a TLS key) must be added to the redaction keys or `SENSITIVE_FIELDS`. Look for `console.log` of objects, error messages that embed a request body, and values written to `*_json` columns.
3. **Electron hardening.** `sandbox`, `contextIsolation`, `nodeIntegration` unchanged. No `eval`, `new Function`, `dangerouslySetInnerHTML`, `webSecurity: false`, or `shell.openExternal` on a URL taken from remote data without validation. (Known gap, not a new finding: `setWindowOpenHandler` in `src/main/index.ts` forwards any URL, and there are no `will-navigate` guards; flag changes that add to it.) New `child_process` use needs a strong reason and argument arrays, never shell strings.
4. **IPC surface.** A new `ipcMain.handle` in `src/main/index.ts` must validate its arguments (the renderer is not trusted), and be exposed through `src/preload/index.ts` with a type in the preload typings. Exposing a generic "run anything" channel is a finding.
5. **Idempotent, non-destructive writes.** Execute paths must check for an existing target object and return `skipped_exists` (see `anypoint/replicate.ts`); a re-run must not create duplicates. Updating an existing target object is allowed only where the plan calls for it and must be reported as `updated` (existing cases: session timeout, audit retention, connected-app scopes, queue updates). A *new* silent overwrite of target data, or any delete, is a finding.
6. **Failure handling on writes.** A failed step must be recorded and surfaced, not swallowed; partial success must leave the run in a state that can be resumed. Watch for `catch {}`, `.catch(() => undefined)`, and loops that continue after an error without recording it.
7. **Network discipline.** Anypoint calls go through `anypoint/httpClient.ts` (concurrency cap and 429 retry in `rateLimit.ts`). A new direct `fetch` to Anypoint bypasses both. Known exceptions, not findings: the token request and revoke in `authenticate.ts`, and the Exchange upload in `runtimeDeploy.ts` (`rateLimited: false`). Retries must be bounded.
8. **Migrations.** New schema changes are a new `src/main/db/schema/00N_*.sql` plus an import and a `MIGRATIONS` entry in `schema/index.ts`; shipped migrations are never changed (adding the license header is the one allowed edit). A new table must be added to `EXPECTED_TABLES` in `schemaCheck.ts`. Check `NOT NULL` additions have defaults and `CHECK`s match existing style.

### B. Correctness

- Off-by-one, wrong key in a `Map`, mixed-up source vs target ids (the most common bug in this domain: a source id used where the target id is needed, or the reverse).
- `async` code: missing `await`, promises in `forEach`, unhandled rejections, races between concurrent steps for the same org.
- Pagination: lists read only the first page. Zip and path handling: path traversal (`..`), absolute entries, entry names rewritten inconsistently.
- Pure helpers in `src/shared` that import Electron or Node (breaks the renderer build).
- Untrusted JSON read without a shape check before use.

### C. Tests

- New or changed behaviour has a test next to it in `__tests__/`; a bug fix has a test that fails without the fix.
- A `__tests__` folder in a new top-level module is covered by a glob in `vitest.config.ts` `include` (existing modules are already covered; otherwise the tests never run).
- Tests assert behaviour, not implementation; no timing-based flakiness; no real network or real credentials. Perf budgets were not loosened.
- Run `npm run premerge` (skill: `premerge-checks`) and cite the result. Do not claim tests pass without running them.

### D. Open-source hygiene

- Apache-2.0 header on every new source file; no internal hostnames, ticket links or customer data in code, comments, fixtures or docs (`openSourceHygiene.test.ts` and `secretScan.test.ts` enforce part of this).
- New dependencies: necessary, license-compatible, maintained, pinned in the lockfile. Prefer the platform or an existing dependency.

### E. Maintainability (only if it hurts the next reader)

- Names and comments that explain *why*. Cite the design note (`FOO_PLAN.md §x`) where one exists.
- Duplicated logic that already exists in a helper; dead code; speculative abstractions.

## 3. Do not report

- Formatting, import order, quote style, or anything a formatter or `tsc` would catch.
- Pre-existing problems the change did not touch (mention at most once, under "Out of scope").
- Hypotheticals you could not tie to a concrete input or path. If you suspect something but cannot show it, label it **Question**, not a finding.

## 4. Verify before reporting

For each candidate finding, open the code it depends on and confirm: can this input actually reach
this line? Is it already guarded upstream? Is there a test that covers it? Drop it if not. A short
list of real problems is worth more than a long list of maybes.

## 5. Report

Order by severity. For each finding give `file:line`, what is wrong in one sentence, a concrete
failing scenario (inputs or state, then the wrong result), and the suggested fix.

- **Blocking**: breaks an invariant in section A, loses or leaks data, or is wrong in a common path.
- **Should fix**: real bug or gap in an uncommon path, missing test for new behaviour.
- **Nit**: worth knowing, fine to merge without.
- **Question**: something you could not confirm.

End with one line: `Verdict: ready / ready after fixes / not ready`, and what you did and did not
run (for example "premerge passed; did not run the app"). If there are no findings, say so plainly
and say what you checked; do not invent findings to look thorough.

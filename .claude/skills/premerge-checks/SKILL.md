---
name: premerge-checks
description: Run the full pre-merge checks for this repo (typecheck, whole test suite, secret scan, GPG-signed commits) and report whether the change is ready to merge. Use before merging or approving any PR, when asked "is this ready to merge", or after finishing a change here.
---

# Pre-merge checks

Run these before any change is merged into `main`. Do not merge, approve, or call a change "ready" until all of them have passed in a run you actually did.

## 1. Set up

- Be on the PR branch, rebased or merged up to date with `main`.
- Fetch the base so the signature check can find the branch's own commits: `git fetch origin main` (or `github main` / `upstream main`, whichever remote holds the real `main`). The check looks for `github/main`, `origin/main`, then `upstream/main`. If none exists it only checks the tip commit, so say so in the report.
- `npm ci` if `node_modules` is missing or `package-lock.json` changed. The `postinstall` step downloads Electron, which the DB tests need.

## 2. Run everything

```
npm run premerge
```

This runs `scripts/premerge.sh`, which runs every step even if one fails, then prints a summary:

| Step | What it covers |
| --- | --- |
| `npm run typecheck` | `tsc` for the node and web projects |
| `REQUIRE_SIGNED_COMMITS=1 npm run test:db` | the whole vitest suite under Electron's Node, including `src/main/security` (secret scan, and that every commit on the branch is GPG-signed) |

CI (`.github/workflows/premerge.yml`) runs the same checks on every PR to `main`. There the timing tests run in a separate, informational job (shared runners are too noisy to block on), so a green PR check does not replace running `npm run premerge` on a quiet machine when perf code changed.

Run `test:db`, not plain `npx vitest`: `runtime.test.ts` asserts it runs inside Electron and fails under plain Node.

## 3. If something fails

- **Type error.** Fix it. Errors in `src/renderer` such as a missing `remark-gfm` usually mean `node_modules` is stale: `npm ci`, then rerun.
- **Test failure.** Fix the code or the test. Do not skip, `.only`, or delete a test to get green.
- **`perf.test.ts` / `perfRepositories.test.ts` miss a budget by a few ms.** These are timing tests and fail on a busy machine. Close other work, rerun, and if they pass on a quiet machine say so in the report. Never raise a budget to get green; if they fail consistently on an idle machine, report it as a real regression.
- **Secret scan hit** (`possible secrets: path:line: rule`). Remove the value from the file. If it was ever real, treat it as leaked: rotate it, since removing it from the tree does not remove it from history. If it is a false positive, tighten the rule in `src/main/security/__tests__/secretScan.test.ts` and add a case for it to the detector tests. Do not exclude the file.
- **Unsigned or bad signature** (`<sha>: not signed`, `bad signature`, expired, revoked). Re-sign the branch's commits with a valid key:
  ```
  git rebase origin/main --exec 'git commit --amend --no-edit -S<key-id>'
  git push --force-with-lease
  ```
  For GitHub to show "Verified", the public key must be on the GitHub account and the commit's committer email must match an identity on the key (a mismatch shows as `bad_email`). Check the key has not expired: `gpg --list-keys --keyid-format long`.

## 4. Also check by hand

- New source files carry the Apache-2.0 license header (copy it from any existing file).
- New or changed behaviour has tests next to the source in `__tests__/`, and a new test directory is listed in `vitest.config.ts`.
- No internal hostnames, ticket links to private systems, or customer data in code, tests, or fixtures.
- The commit message starts with the work item number (for example `W-123456 ...`).

## 5. Review the diff

Run the `code-review` skill (or the `code-reviewer` agent) on the branch diff and resolve or consciously accept every Blocking and Should-fix finding. The automated checks above cannot see logic errors or broken safety rules.

## 6. Report

Give a short table: each step, pass or fail, and for failures the first error. State what was not run (for example, no `main` ref fetched, so only the tip commit's signature was checked). Say "ready to merge" only if every step passed.

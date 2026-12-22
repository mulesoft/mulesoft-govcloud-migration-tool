# migration-cac

Configuration as code for the GovCloud migration: what each app looked like in the source org, what it should be in the target org, and which git repo builds it.

```
cac.yaml                                  platform-wide settings (no secrets): BGs, their envs (tier, approvers),
                                          each env's spaces, and where the secret values live
source/<bg>/<env>/<app>/app.yaml          source snapshot (written by `cac sync-source`, never by hand)
target/<bg>/<env>/<app>/app.yaml          desired target config + git URL (edit through the app's PR)
CODEOWNERS                                who reviews a change: one line per target/<bg>/<env>/
```

**Keys and names**
- `<app>` is the **source app name**. It names the folder and the branch `cac/<bg>/<app>`.
- `<bg>` and `<env>` are lower-case slugs of the names. The real names and ids are inside the files.
- `<bg>-<env>` is the env's name in Vault, so it must be unique (`cac validate` checks).
- One app per git repo.

**Rules**
- **No secret values, ever.** Secure properties appear as names only:
  - `secureProperties.keys`: the app's own, in Vault at `govcloud/<bg>-<env>/<app>`;
  - `secureProperties.shared`: env-wide, reused by every app in the env, at `govcloud/<bg>-<env>/_shared`.
  - The Jenkins job `cac/apply` creates every listed key empty after a merge to `main`; people fill in the values in Vault.
- **The env file is complete and wins.** There are no base/overlay files.
- **Every change arrives as one PR per app.** `cac.yaml` uses the `cac/_platform` branch.
- **A merge to `main` applies by itself** (`cac/apply`: Vault, the Jenkins jobs, the webhooks), so `main` takes reviewed PRs only.
- **A deploy refuses `TODO` values** and empty secure keys.

**Start:** the CI/CD Setup tab of the GovCloud Migration Tool (this repo starts as `cac.yaml`, `CODEOWNERS` and this
README; `cac/sync-platform` and `cac/sync` add the rest through PRs).

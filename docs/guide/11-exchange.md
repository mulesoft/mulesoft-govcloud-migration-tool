# Exchange

## What this tab migrates {#about}

Exchange copies **asset versions**. For each asset you tick, every version that is in the source but not in the
target is published into the paired business group in the target, after the versions it depends on.

An asset belongs to the business group that owns it in the source. It goes to the business group with the same name
in the target (the root always goes to the target's root).

Each published version carries:

- its files, with the source org's business group ids changed to the target's;
- its name, description, main file, API version and dependencies. Extensions, connectors, templates, examples and
  policies built with Maven carry these inside their files;
- its tags and, if it is deprecated in the source, its deprecated status. These are set after the version is
  published.

A run never overwrites or deletes a version: one that is already in the target is skipped. As the run's
confirmation says, "A published version can't be overwritten, only deleted in the target."

Do this tab after [Access Management](#access-management/plan): a version whose business group isn't in the target
is blocked. Do it before [API Manager](#api-manager/plan), which blocks API instances and custom policies whose
Exchange asset isn't in the target yet.

What it doesn't migrate:

| Not migrated | Why, and what to do |
|---|---|
| Asset types other than the 10 listed in [Discover](#discover) | They aren't read |
| Assets shared with the source org by another org, or provided by MuleSoft | They aren't listed. When a selected version depends on one, it must already be in the target (see [Plan](#plan)) |
| **API Groups** | They aren't listed on this tab. Migrate them on [API Manager](#api-manager/plan): creating the API group there creates its Exchange asset |
| Anything else about an asset or a version | Only what is listed above is copied. Set the rest up in the target's Exchange by hand |

## Discover {#discover}

The categories, in table order:

{{categories:exchange}}

This is also the order Plan publishes in. Every type is per business group: each scoped business group's own
assets are listed. Nothing on this tab is org-level.

A sync reads one business group at a time (see [Sync](#discover/sync)): the source group's assets of these types,
and the paired target group's, each with every version. Assets shared with the business group from elsewhere are
left out.

### What one row is, and how it finds its counterpart

| One row | Matched in the target by |
|---|---|
| An asset, with all its versions | The same asset id, in the paired business group |

So an asset with another id in the target, or in another business group there, stays **Not migrated**.

| Status | On this tab |
|---|---|
| **Not migrated** | The paired business group has no asset with that id, or the business group isn't in the target yet |
| **Differs (*n*)** | The asset is in the target, but *n* of the source's versions aren't |
| **Migrated** | Every source version is in the target |
| **Migrated (acknowledged)** | Its missing versions were [acknowledged](#discover-versions) |

**Failed** and **Skipped / manual** statuses do not appear on this tab. Instead, this information is shown on the **Plan** tab, as determining these statuses requires a recursive dependency check for each asset.

### The table and the drawer

After a [sync](#discover/sync), each asset type (REST APIs, Connectors, Templates …) has its own
[table](#discover/asset-table), with the columns **Name**, **Business group**, **Latest version**, **Status** and
**Updated**.

**Click an asset's row to see more details about it.** A panel (the [drawer](#discover/details-drawer)) opens on the
right, showing the asset's counterpart in the target and every version it has. The table has no **Target** column, so
use the drawer to see what the asset matches in the target.

| Drawer item | On this tab |
|---|---|
| **Source id** | The asset's `groupId/assetId` in the source |
| **Target** | The asset's name and its `groupId/assetId` in the target, or **No counterpart in the target yet** |
| **↻ Recheck** | Reads this asset again from both orgs (see [Recheck](#discover/recheck)) |
| **Versions** | Every source version and whether the target has it: see [Versions on this tab](#discover-versions) |
| **Acknowledge** | On a **Differs** row |
| **Summary** | `latest_version` (the newest source version) and `versions` (how many the source has) |

### Selecting

Tick the assets you want. You
don't need to tick what they depend on: Plan adds it (see [Dependencies](#plan)).

## Versions on this tab {#discover-versions}

On Exchange the drawer's [compared fields](#discover/compared-fields) are a **Versions** table, one row per source
version, newest first. Every version is listed; there is no **Show all** box.

| Column | What it shows |
|---|---|
| **Version** | The version, e.g. `1.0.2`. A pre-release such as `1.0.0-rc1` sorts below its release |
| **Source** | The version's status in the source as Exchange gives it, or `present` when it has none |
| **Target** | The same for the target, or **missing** with **⚠** when the target doesn't have this version |

Only whether the target has each version is compared. A version that is in both orgs counts as the same, even when
its status differs, e.g. deprecated in one org only.

With no counterpart in the target, the drawer says "Nothing to compare until the object exists in the target."

### Acknowledging missing versions

[Acknowledge](#discover/acknowledge) on this tab means "the target can do without these versions". The row shows
**Migrated (acknowledged)**, and Plan skips the whole asset: "Missing versions acknowledged". It stays so while later
syncs find the same missing versions. When that set changes, the row goes back to **Differs**, e.g. when a new
version appears in the source, or when some of the missing versions have been published to the target. When none is
missing any more, it becomes **Migrated**.

### Recheck

**↻ Recheck** reads this asset only, in both orgs, and updates its row. It can say:

| Message | What to do |
|---|---|
| "Asset not in the catalog. Sync its business group first." | Sync the business group |
| "The asset is gone from the source. Sync its business group to drop it." | It was deleted in the source. Sync the business group |

## Plan {#plan}

The plan has one step per version to publish. For each ticked asset, the versions to publish are the source's
versions that the last sync didn't find in the target, oldest first. The plan includes **Create**, **Skip**, and **Blocked** steps. No assets are updated because existing versions cannot be modified in Exchange. 
To resync an asset in the target organization, manually delete it, re-run the tool sync so the asset is recognized as unmigrated, and then migrate it again.

Building the plan reads both orgs again (see [Plan](#plan/about)): each version's dependencies, and whether each
version is already in the target.

### Dependencies

Every version that a version to publish needs gets a step of its own, with **Origin** `dependency`. If the target
already has it, the step is a **Skip** ("already in the target", or "not owned by the source org; already available
in the target" for one shared from another org or provided by MuleSoft). If not, it is a **Create** with the reason
"Not in the target; needed by a selected version", and its own dependencies are added in turn. A version to publish
comes from whichever source business group owns it, also one outside the wave's scope, and goes to that group's pair
in the target.

A dependency always runs before the version that needs it: it shows under **Runs after** in the
[step details](#plan/step-drawer). Versions you ticked run by type in the [Discover](#discover) order, then by group,
asset and version. Each one comes right after the dependencies it needs that haven't run yet. A version whose type
couldn't be read comes last. So the **#** numbers inside a section can skip.

### Sections and step details

There is one section per type, in the order of their first step. A step's name is the asset's name and its version,
e.g. **Orders API 1.0.2**. A step whose type couldn't be read goes under a section titled **external**: a version
blocked with "version not found in the source org", or with "could not check: …" before its type was read (a version
you ticked too), or a shared dependency the target doesn't have. A dependency whose type isn't one of the 11 gets a
section titled with the type as Exchange names it. The skip steps of whole assets come after all version steps, named
by the asset only.

| Detail | What it shows |
|---|---|
| **Group id** | The id of the business group that owns the asset: a source business group, or, for a dependency shared from another org or provided by MuleSoft, that org's id |
| **Asset id**, **Version** | The version to publish |
| **Origin** | `selected` (you ticked its asset) or `dependency` (a selected version needs it) |
| **Target id** | On an asset's skip step: its `groupId/assetId` in the target |

The details don't show which target business group a version goes to: it is the pair of the one in **Group id**.
**Blocked by** names the first blocked dependency (see [Step details](#plan/step-drawer)).

### Actions and reasons

| Action | Reason shown | When |
|---|---|---|
| Create | "Not in the target" | A missing version of an asset you ticked |
| Create | "Not in the target; one of the latest 5 (*n* older version(s) left out)" | The same, with [Only the latest 5 versions](#exchange/plan-latest-versions) on and older missing versions left out |
| Create | "Not in the target; needed by a selected version" | A dependency the target doesn't have |
| Skip | "Every version is in the target" | The asset is **Migrated** |
| Skip | "Missing versions acknowledged" | The asset is **Migrated (acknowledged)** |
| Skip | "The latest 5 versions are in the target; *n* older version(s) left out (Only the latest 5 versions)" | With [Only the latest 5 versions](#exchange/plan-latest-versions) on: only older versions are missing |
| Skip | "No versions to publish. Sync again if that looks wrong." | The last sync found no missing version, though the asset isn't **Migrated** |
| Skip | "already in the target" | A dependency the target already has, or a version found in the target while building, e.g. published since the last sync |
| Skip | "not owned by the source org; already available in the target" | A dependency shared from another org or MuleSoft that the target already has |

### Blocked steps

| Reason | What it means, and the fix |
|---|---|
| "business group "*X*" has no business group with the same name in the target" | Business group *X* isn't in the target. Migrate it on [Access Management](#access-management/plan), sync this tab, then **↻ Re-plan** |
| "asset type *type* is not migrated by this tool" | A dependency of a type this tab doesn't publish, e.g. an API group. The plan can't publish it. Get it into the target first (an API group: on [API Manager](#api-manager/plan)), then **↻ Re-plan** |
| "not owned by the source org and not available in the target" | A dependency shared from another org, or provided by MuleSoft, that the target doesn't have. Make it available in the target, then **↻ Re-plan** |
| "version not found in the source org" | A version the source org doesn't have (any more): a dependency, or a ticked version deleted since the last sync. The plan can't publish it, and blocks every version that needs it. For a ticked one, sync the business group, then **↻ Re-plan** |
| "could not check: *message*" | Reading Anypoint failed. Check you're still signed in ([Sign in: if something goes wrong](#connect/problems)), then **↻ Re-plan** |
| "dependency cycle: *a* → *b* → *a*" | Versions that depend on each other. The plan can't put one before the other, so it doesn't publish them |
| "needs *name* *version*, which is blocked" | A version it needs is blocked. **Blocked by** names it: fix that one, then **↻ Re-plan** |

### Limits

A plan holds up to 2000 versions. Building it stops with one of these:

| Message | Fix |
|---|---|
| "*n* versions to publish; select fewer assets (up to 2000 versions per plan)" | The ticked assets have more than 2000 missing versions. Untick some, **↻ Re-plan**, and tick them again after the run |
| "Exchange plan stopped: more than 2000 versions to resolve" | With their dependencies, the ticked versions come to more than 2000. Tick fewer assets |

### Out of date

The plan goes [Out of date](#plan/out-of-date) when a sync changes which versions of a ticked asset are missing in
the target, or whether the asset is skipped. A change to a dependency isn't noticed: re-plan to pick it up.

## Only the latest versions {#plan-latest-versions}

An asset with a long history can have dozens of versions, and publishing each one takes a while. Above the plan,
**Only the latest 5 versions of each asset** limits what the plan publishes:

- **Off** (the default): every version the target doesn't have, oldest first.
- **On**: of each ticked asset's versions, only the newest 5 (by version number, not publish date) are looked at. Those
  the target doesn't have are published; older missing ones are left out. A version already in the target still counts
  as one of the 5.

The setting is saved with the wave and applies to this tab only. Changing it marks the plan
[Out of date](#plan/out-of-date): **↻ Re-plan** to use it.

Dependencies aren't limited. If a version you publish needs an older version, of the same asset or another, that
version still gets its own step and is published first (see [Dependencies](#exchange/plan)).

Each left-out count shows in the step's reason (see [Actions and reasons](#exchange/plan)). On Discover, an asset with
versions left out stays **Differs**, since the target still lacks them. Acknowledge the missing versions there if
that's what you want, or run again later with the setting off to publish the rest.

## Execute {#execute}

**Run plan** asks: "Publish *n* Exchange version(s) to the target org? Dependencies go first. A published version
can't be overwritten, only deleted in the target." (see [Running the plan](#execute/run)).

Each create step publishes one version, in these stages. An error names the stage it failed in, e.g. "upload: HTTP
400 — *message* [request id …]". Two checks come before the stages, and their errors name no stage (see
[Failures](#execute)).

| Stage | What it does |
|---|---|
| `target check` | Looks for the version in the paired business group. If it's there, nothing is written: the step is **skipped** with "already in *business group*" |
| `fetch_detail` | Reads the version from the source: its files, type and dependencies |
| `dependencies` | Checks that each version it depends on is in the target now |
| `download` | Downloads the files its type needs |
| `verify` | Checks each file against the sha1 or md5 checksum Exchange gives for it. A file without one isn't checked |
| `prepare` | Changes the source org's business group ids in the files to the target's. A file with none is sent as it is |
| `upload` | Publishes the version into the paired business group |
| `metadata` | Sets its tags, then its deprecated status |

A published version's **Details** read "published to *business group*", then the number of dependencies and what the
metadata stage did, separated by **·**, e.g. "published to Sales · 2 dependency(ies) · 3 tag(s) applied · marked
deprecated". *business group* is the target business group's name. The **Target** line under it is the target
business group's id, the asset id and the version.

If the upload answers that the version already exists, the step is **skipped** too: "already in *business group*
(*message*)". A step skipped as already there counts as done when the run's outcome is worked out: if every other
step failed, the run ends "Finished with failures", not "Failed".

If the upload answers HTTP 502, 503 or 504, the tool checks the target six times, ten seconds apart: Exchange may
still finish the publication. If the version shows up, the step goes on; if not, it fails.

### Failures

| Details | What it means |
|---|---|
| "*group/asset/version* is not owned by a source business group", "*group/asset/version*: its business group has no business group with the same name in the target" | The checks before the stages: the business groups changed after the plan was built |
| "target check: …" | The target couldn't be read |
| "fetch_detail: HTTP 403 — There was a problem looking for the specified asset. — …XAPI_ASSET_SEARCH…" | Exchange sometimes answers a burst of reads with this 403 for a minute or so, though the asset is readable. The tool waits and retries 4 times (about a minute in all) first; if it still fails, run the step again a few minutes later |
| "fetch_detail: asset type *X* is not migrated by this tool" | The version's type isn't one this tab publishes |
| "dependencies: … is not in the target yet — it must be published first" | A version it needs isn't in the target, e.g. it was deleted there after the plan was built. (If the step for that version failed in this run, this one isn't run: it's **skipped** with "Not run: step #*n* failed".) |
| "dependencies (…): HTTP …" | The target couldn't be read while checking a dependency |
| "dependencies: … is in an unmapped business group" | A version it needs belongs to a source business group that isn't in the target |
| "dependencies: malformed dependency …" | The version lists a dependency whose ids Exchange can't take. Plan leaves such a dependency out, so it shows up only here |
| "download: no downloadable *file* file (files: …)", "download: *file* has no download link" | The source version has no file of the kind its type needs, or Exchange gives no link to download it |
| "download *file*: the file is *n* MB, larger than this tool's 500 MB limit for one file. Publish … by hand …" | The tool doesn't download files over 500 MB, so it can't publish this version. The message says what to do instead |
| "download *file*: refusing a non-HTTPS download link" | Exchange gave a download link that isn't HTTPS, and the tool doesn't follow it |
| "verify *file*: *sha1* (or *md5*) mismatch (expected …, got …)" | A downloaded file doesn't match its checksum |
| "prepare *file*: … (in *file*) is in an unmapped business group", "… is not available in the target" | A file names a dependency from a source business group that isn't in the target, or one from elsewhere that the target doesn't have |
| "upload: publication failed — …", "upload: HTTP …" | Exchange refused the version. The message says why; the request id is for MuleSoft support |
| "upload: HTTP 400 — There are missing require properties — … apiVersion …" | Exchange needs an API version for an API (REST, SOAP, HTTP). The tool sends the source's API version; for an older version that has none, it sends its version group, or else v*major* (v1 for 1.0.2). If you still see this, check the version's API version in the source's Exchange |

A version that was published but whose tags or deprecated status didn't take ends **created**, with "tags not
applied — …" or "deprecated status not applied — …" in its **Details**.

The tool downloads each version into a temporary folder and deletes it when the version is done. On Windows,
antivirus can hold a file open for a moment, so the tool retries the delete a few times. If the folder still can't be
deleted, the publish stands: the version ends **created**, and **Details** says "Temp files left behind at …" with the
folder and how to delete it on your system. Restarting the tool also clears it.

### After the run

When the run ends, the assets it touched are read again from both orgs, so Discover shows their new state. The rest
of the tab isn't synced.

A [stop](#execute/stop) waits for the version in progress, up to a minute more after a 502, 503 or 504. After
[signing in again](#execute/sign-in-again), the version is looked for in the target first, so it can't be published
twice.

### Follow-ups

Besides the [usual ones](#execute/follow-ups-raised) (blocked, failed), a version published without its tags or
deprecated status, or one whose temporary folder couldn't be deleted, raises a **Manual** follow-up whose **What to do**
is the step's **Details** (for the folder, just the part naming it). Each follow-up is
about one version. [Report](#report) lists what to do for each.

## Report {#report}

The [latest results](#report/latest) have one row per version, named like its plan step. A skip step for a whole
asset (every version in the target, or acknowledged) has one row for the asset. The sections follow the
[Discover](#discover) order, not the order of the plan's sections; one titled as the tool stores it, e.g.
**external**, comes last. The **Target** line is
the target business group's id, the asset id and the version. This tab has no table of its own.

In the [Consolidated report (current state)](#report/consolidated) an asset's own step is the current plan's version
step (else the newest run's); its other version steps are its parts. Dependencies from outside the org are under
**Other plan steps**.

When you **Resolve** a follow-up on this tab, the [Resolve dialog](#report/resolve) shows "No Discover comparison for
this object yet. Run Discover to compare it with the target.", because the follow-up is about a version and Discover
compares assets. Check the asset on Discover instead.

### Follow-ups and what to do

| Follow-up | What to do |
|---|---|
| **Blocked**: "business group "*X*" has no business group…" | Migrate *X* on Access Management, sync, **↻ Re-plan**, run again |
| **Blocked**: any other reason | See [Blocked steps](#plan) |
| **Failed** | Fix the cause in **Details**, **↻ Re-plan**, run again |
| **Failed**: "Not run: step #*n* failed…" | Fix step #*n*'s failure (its own **Failed** follow-up), **↻ Re-plan**, run again |
| **Manual**: "…tags not applied — …" or "…deprecated status not applied — …" | Set the tags or deprecated status on that version in the target's Exchange, then **Resolve** |
| **Manual**: "Temp files left behind at …" | Delete the folder it names (File Explorer or `rmdir /s /q` on Windows, your file manager or `rm -rf` on macOS and Linux), then **Resolve**. Restarting the tool also clears it |

> [!IMPORTANT]
> A version's follow-up is closed by a run only when that run has a step for the same version. Once the version is
> in the target, or its asset is acknowledged, later plans skip the whole asset, so no run closes it. Resolve it by
> hand once the work is done, or the wave can't be marked done (see
> [How follow-ups open, close and reopen](#report/follow-ups)).

### After this tab

1. On API Manager, sync and **↻ Re-plan**. Steps blocked with "Exchange asset … is not in the target — run Exchange
   first" or "Policy … not available in the target — run Exchange first for custom policies" can now run (see
   [API Manager](#api-manager/plan)).
2. Set up in the target's Exchange anything the tab doesn't copy (see [What this tab migrates](#about)).

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| "Business group not found in the source. Refresh the structure (↻) and try again." | The business group is no longer in the stored structure, e.g. it was deleted in the source. Refresh the structure (↻), then sync again |
| A row stays **Not migrated** though the asset is in the target | It has another asset id in the target, sits in another business group there, or its business group isn't in the target yet. See [how rows are matched](#discover) |
| A row is **Differs** on versions you don't need | Acknowledge them. Plan skips the asset until the set of missing versions changes (see [Acknowledging missing versions](#discover-versions)) |
| API groups aren't on this tab | They're migrated on [API Manager](#api-manager/plan), which creates their Exchange asset |
| "*n* versions to publish; select fewer assets (up to 2000 versions per plan)" or "Exchange plan stopped: more than 2000 versions to resolve" | Too many versions for one plan. Tick fewer assets (see [Limits](#plan)) |
| A step is **Blocked** on a dependency | Open it: its **Why** and **Blocked by** say which. See [Blocked steps](#plan) |
| The plan has versions from a business group outside the wave | They are dependencies of versions you ticked (see [Dependencies](#plan)) |
| "could not check: …" while planning, or "target check: …" during a run | Reading Anypoint failed. Check you're still signed in, then re-plan or run again |
| "dependencies: … is not in the target yet — it must be published first" | A version it needs isn't in the target, e.g. it was deleted there after the plan was built. **↻ Re-plan** (it gets a step of its own), run again |
| A version is **skipped** "Not run: step #*n* failed" | A version it needs failed in this run. Fix step #*n*, **↻ Re-plan**, run again |
| "… is not owned by a source business group" or "…: its business group has no business group with the same name in the target" during a run | The business groups changed after planning. Refresh the structure (↻), sync, **↻ Re-plan** |
| "download …: … larger than this tool's 500 MB limit for one file …" | Download the version from the source's Exchange, upload it in the target's Exchange by hand, then resolve its follow-up on the Report tab |
| "dependencies: malformed dependency …" | The version lists a dependency whose ids Exchange can't take. Fix it in the source, or publish the version in the target by hand |
| "verify …: … mismatch …" | A file downloaded wrong. Run again; if it keeps failing, the file in the source is damaged |
| "upload: publication failed — …" or "upload: HTTP …" | Exchange refused the version. Read the message; give the request id to MuleSoft support if you need help |
| **Stopping after the current step…** for over a minute | The version in progress got a gateway error, and the tool is checking whether it was published |
| A version's follow-up stays open though the version is in the target | No later run has a step for it. Resolve it by hand (see [Report](#report)) |

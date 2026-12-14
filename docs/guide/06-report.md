# Report

## What this stage is for {#about}

Report is the last stage of every tab: what the wave's runs did in the target, and what is left to do by hand. On it
you:

- check the **latest result** of every object the tab's runs touched;
- work through the **follow-ups**: the steps the tool couldn't do for you, and **Resolve** each once it's done;
- look back at every **run**, step by step;
- export the results to a file.

You get here with **Continue to Report** at the end of a run, or from the [stage rail](#discover/stage-rail). Report
is always open, also before the first run; until then it says "No runs in this wave yet. Run the plan on the Execute
stage." **Back** returns to Execute.

Everything on Report is for the open wave and this tab only. The open follow-ups of every tab are also listed on
the Overview (see [Follow-ups](#overview/follow-ups)).

The tables some tabs add, such as new client ids, are described in each tab's chapter (see
[Tables only some tabs have](#tab-tables)).

## Refresh and exports {#exports}

| Button | What it does |
|---|---|
| **↻ Refresh** | Reads the report again. Report loads when you open it, and a run that finishes on Execute refreshes it, but while Report is open during a run it doesn't update by itself: select **↻ Refresh**. Greyed out while it reads |
| **Export JSON** | Saves everything on the page as one file: every run with its steps, the latest result per object, and every follow-up, resolved ones too. It also has `consolidated`: the [consolidated report](#consolidated)'s `rows` (each with its own `step` and its `parts`) and `otherSteps`. Available before the first run too |
| **Export consolidated CSV** | Saves the [consolidated report](#consolidated): one row per object Discover found in the wave's scope, with its current state, each followed by a row per plan step on its parts, then the other plan steps. Available before the first run too |
| **Export steps CSV** | Saves every step of every run, one row each. Greyed out until there is a run |
| **Export follow-ups CSV** | Saves every follow-up, open and resolved. Greyed out while there are none |

The files are named `<tab>-wave-<id>-report-<date>.json`, `<tab>-wave-<id>-steps-<date>.csv` and
`<tab>-wave-<id>-follow-ups-<date>.csv`, where `<tab>` is the tab's key (`access_management`, `exchange`,
`api_manager`, `anypoint_mq`, `network_configurations`), `<id>` is the wave's id in the tool's database, and
`<date>` is the date in UTC, e.g. `api_manager-wave-3-steps-2026-11-18.csv`.

| File | Columns |
|---|---|
| Steps CSV | `runId`, `seq` (step number), `category`, `name`, `sourceObjectId`, `action` (the planned action), `status` (the result), `targetObjectId`, `message` (the step's Details), `finishedAt` |
| Follow-ups CSV | `id`, `category`, `sourceObjectId`, `reason`, `whatToDo`, `createdBy`, `createdAt`, `resolvedBy`, `resolvedAt`, `resolutionNote` |
| Consolidated CSV (`<tab>-wave-<id>-consolidated-<date>.csv`) | `rowType` (`object`; `part`: a plan step on the object above it; `step`: an [other plan step](#consolidated)), `type`, `category`, `name`, `sourceObjectId` (a part's or step's plan step key), `parentType`, `parentName`, `parentObjectId` (a part's object), `businessGroup`, `environment`, `status` (as Discover shows it), `reconcileStatus`, `differingFields`, `acknowledgedAt`, `ackReason`, `targetObjectId` (a part's: from its run), `targetObjectName`, `lastSyncedAt`, `selected`, `planAction`, `planReason`, `inCurrentPlan`, `lastRunId`, `lastRunStatus` (`not run` when no run has reached the step), `lastRunMessage`, `lastRunFinishedAt`, `partsDone`, `partsFailed`, `partsSkipped`, `partsNotRun`, `openFollowUps`, `followUpNotes`, `detail`, then the type's Discover fields as `summary.<field>` (e.g. `summary.technology`) |

> [!NOTE]
> A cell that starts with `=`, `+`, `-` or `@` gets a leading `'` in the CSV files, so a spreadsheet shows it as text
> instead of running it as a formula.

The **CSV encoding** list next to the export buttons sets how CSV files are saved. **UTF-8 with BOM (Excel)** is the
default: it starts the file with a small marker that tells Excel the file is UTF-8, so accents and non-Latin names (é,
日本) show correctly when you open it by double-click, on Windows and macOS. Pick **UTF-8** for scripts and database
imports that don't expect the marker. The choice is remembered, and the same list appears next to the Users CSV
download and the session log's **Export CSV**. JSON and JSONL files are never changed.

## Consolidated report (current state) {#consolidated}

A collapsed card under the buttons, on every tab. Open it to list every object Discover found in the wave's scope, selected or not, with its state as of its last sync and every plan step on it: the steps of the current
plan, run or not, and those the wave's runs had. Use it, or **Export consolidated CSV**, to reconcile the source with
the target.

The state comes from Discover's last sync. Every tab but Network Configurations syncs the objects a run touched when
the run ends. On Network Configurations, and for objects changed in the target since, run **↻ Sync from Anypoint** on
Discover first, then **↻ Refresh** on the card.

**Status** narrows the list to one Discover status, with its count. **Selected in the wave only** hides the objects
the wave doesn't migrate.

| Column | What it shows |
|---|---|
| **Name** | The object, with its business group / environment. "Not selected" when the wave doesn't select it |
| **Status** | As on Discover, e.g. **Differs (2)**, with the differing fields under it, and the reason when the differences were acknowledged |
| **Target** | The paired object in the target: its name, and its id under it |
| **Last run** | The result of the object's own step in its latest run of this wave, with the run and the planned action. **planned: create** (or another action) when the current plan has the step and no run has reached it; "Not run" when no plan or run has one. Under it, **▸ *n* part steps: …** counts the steps on its parts: done, failed, skipped, running and not run. Select it to list them |
| **Details** | The last run's message (or, for a planned step, the plan's reason), and this wave's open follow-ups on the object or its parts ("Settings not copied: …") |
| **Synced** | When Discover last compared it with the target |

The parts of an object are the plan steps that belong to it. On API Manager: an API instance's SLA tiers, policies
and contracts; an API group instance's API group, its group SLA tiers and its contracts. On Anypoint MQ: an
exchange's bindings. On Exchange: an asset's other version steps (its own step is the current plan's, else the newest
run's). Access Management, Runtime Manager and Network Configurations steps have no parts: each is its own object.
Each part shows its step (name and type), the planned action ("Not in the current plan" when only a past run had it),
its result or **planned**, the target id its run recorded, and the run's message or the plan's reason.

**Other plan steps**, collapsed at the end, lists the steps on no one object of the list: the plan's follow-up steps,
Exchange dependencies from outside the org, and steps whose object is out of the wave's scope now.

## The summary {#summary}

Once the wave has a run on this tab, a row of chips sums up the [latest result per object](#latest):

| Chip | What it counts |
|---|---|
| ***n* done** | Objects whose latest result is **created**, **updated** or **invited** |
| ***n* failed** | Objects whose latest result is **failed** |
| ***n* skipped** | Objects whose latest result is **skipped** |
| ***n* open follow-up(s)** | This tab's open follow-ups in the wave. Amber while any are open, green at 0 |
| **over *n* run(s), last …** | How many runs the wave has had on this tab, and how long ago the last one started |

## Latest result per object {#latest}

One row per object the tab's runs have touched, with its newest result across all the wave's runs. A **skipped**
result doesn't hide an earlier real one: if a run created an object and a later run skipped it because it was
already there, the row still shows **created**, from the first run. A **skipped** row shows only when the object was
never anything but skipped.

The rows are grouped by category, in the tab's order, one collapsible section each with its count, e.g.
**Queues (4)**. A section title in lower case, such as **external** on Exchange, is shown as the tool stores it; see
the tab's chapter.

| Column | What it shows |
|---|---|
| **Run** | The run the result comes from, e.g. **#12** |
| **Name** | The object |
| **Plan** | What the plan said to do, as stored: **create**, **update**, **skip**, **manual** or **blocked** |
| **Result** | What happened, as on Execute (see [Following a run](#execute/results)) |
| **Details** | The step's message. Under it, **Target …** is the object's ID in the target, on the tabs that record one. A message in a box titled **Follow-up** is work left for you (Network Configurations) |

Select a row to open [the step's result](#execute/step-result): the names behind its message, and what's left to do by
hand. The rows of **Runs** open the same way.

A **running** result is a step that was running when the report was read. In an **aborted** run, the step that was
going on when the tool closed stays **running** for good; the object's row changes only when a later run reaches it.

**Show skipped** (off by default) also lists the objects whose latest result is **skipped**. When there is nothing to
list, the stage says "Every object was skipped.": with **Show skipped** off, every object was skipped; it also shows
when the runs recorded no step yet.

## Follow-ups {#follow-ups}

A **follow-up** is something left for a person to do in the target. Execute raises them at the end of a run (Network
Configurations: after each step; see [Follow-ups from a run](#execute/follow-ups-raised)); each tab's chapter lists
its own. The **Follow-ups** card shows this
tab's follow-ups in the wave:

| Column | What it shows |
|---|---|
| **#** | The follow-up's number, as in **Resolve follow-up #*n*** |
| **Name** | The object, with its category under it |
| **Kind** | Why it was raised (below) |
| **What to do** | The step to do by hand |
| **Status** | **Resolve** while it's open. Once resolved: **Resolved** and how long ago (hover for the exact time), who resolved it, and **Reason:** with the note typed when it was resolved by hand. In amber, e.g. **Discover now shows Differs**, when a later sync found the object not done |

| Kind | Meaning |
|---|---|
| **Manual** | The tool can't do this step, or did it only in part: do it, or finish it, by hand |
| **Blocked** | The step couldn't run until something else is fixed, e.g. its business group isn't in the target yet |
| **Failed** | The step failed, or didn't run because a step it needed failed |
| **New client credentials** … **Mule 3 API**, **Other** | API Manager only: see [API Manager](#api-manager/report) |

The card lists open follow-ups only. **Show resolved** lists the resolved ones too. With nothing to list it says
"Nothing open." (or, with **Show resolved**, "No follow-ups.").

### How follow-ups open, close and reopen

- **One per object and kind.** A later run that hits the same problem doesn't add a second one: it updates the
  existing one's **What to do**. One object can have follow-ups of different kinds.
- **Closed by a run.** When a later run does the object's step (it succeeds, or finds nothing left to do), the tool
  resolves the object's open follow-ups by itself. It also resolves them when the step now raises a different kind,
  e.g. a **Blocked** one closes when the step runs and fails, and a **Failed** one opens instead. These show as resolved
  by the user who started the run, with no reason.
- **Kept by a stop.** Steps that didn't run because you stopped the run keep their follow-ups as they were.
- **Unchanged by a run that didn't finish.** A run that ends **aborted**, or **failed** because it couldn't go on,
  raises and closes no follow-ups. On Network Configurations, those of the steps it had done stay.
- **Reopened by a run.** If a later run hits the same problem again, a resolved follow-up reopens: back to open, with
  its reason cleared. Some are raised by every run that reaches the object, so they reopen even after you've resolved
  them (API Manager, Network Configurations: see their chapters).
- **Closed by Discover.** A sync that finds the object migrated with no differences resolves its open **Failed** and
  **Blocked** follow-ups, as **Discover sync**. **Manual** ones stay open. See [Follow-ups on Discover](#discover/follow-ups).
- **Closed by an acknowledgement.** [Acknowledging](#discover/acknowledge) an object's differences on Discover resolves
  its open follow-ups, with "Differences acknowledged on Discover" and the reason.
- **Access Management: Manual ones stay open on a skip.** A later run where the object is a skip step doesn't close its
  **Manual** follow-ups: resolve them, or acknowledge the object's differences.

**To clear one:** do the work in the target, then select **Resolve** (see [The Resolve dialog](#resolve)).

> [!IMPORTANT]
> A wave with open follow-ups can't be marked done or archived (see [Waves](#overview/waves)). Resolve each one here,
> on its tab's Report.

## The Resolve dialog {#resolve}

**Resolve** on a follow-up opens **Resolve follow-up #*n***, to close it by hand once you've done the work. It shows:

| Part | What it shows |
|---|---|
| **Object**, **Source id**, **Kind**, **What to do** | The follow-up, as in the card |
| **Raised** | When it was first raised, and by whom |
| **Discover comparison** | The object as Discover last compared it (below) |
| **History** | Every change to it (below) |
| **Why is this resolved?** | Your reason: required, up to 1000 characters, e.g. *fixed by hand in the target*. The note under it says "Kept with the follow-up and its history, and written to the session log." and counts the characters, e.g. **42/1000** |

**Discover comparison** is for the object's row on Discover. For a part shown on its parent (an API Manager policy,
tier or contract; an Anypoint MQ binding) it says "Shows *name*, the object this belongs to." It shows **Status** (the comparison's result as stored), **Target** (the counterpart in the
target, or "No counterpart in the target yet"), **Last reconciled** (or "Never") and, when the difference was
acknowledged, **Acknowledged** with when, who and why. Then the [compared fields](#discover/compared-fields), or on
API Manager a one-line summary. It reads the tool's last Discover results, not Anypoint, so run **Sync** on Discover
first if the target has changed. It shows "Loading…" while it reads, or the error in red if it couldn't. You may see
instead:

| Message | Why |
|---|---|
| "This follow-up isn't about one object, so there is no Discover comparison." | It covers more than one object, e.g. Anypoint MQ's client apps or one of API Manager's own follow-ups |
| "Network Configurations objects aren't compared with the target, so there is no Discover comparison." | Network Configurations rows are never compared |
| "No Discover comparison for this object yet. Run Discover to compare it with the target." | Discover hasn't compared this object. Sync its tab on Discover |

**History** lists every change, newest last:

| Column | What it shows |
|---|---|
| **When** | How long ago. Hover for the exact time |
| **Event** | **raised** (first time), **updated** (its What to do changed), **reopened** (raised again after it was resolved), **resolved** |
| **By** | Who: the user who started the run, or who resolved it by hand |
| **Run** | The run that did it, e.g. **run #12**, or **—** when no run was involved |
| **What to do** | The text at the time, with **Reason:** under a resolve by hand |

"No history recorded (raised before history was kept)." means it was raised by an older version of the tool, or
its history couldn't be read.

| Button | What it does |
|---|---|
| **Resolve** | Resolves it with your reason. Greyed out until you type one. Shows **Resolving…** while it saves; then the dialog closes and the follow-up leaves the card (tick **Show resolved** to see it) |
| **Cancel** (or Esc) | Closes without resolving |

> [!TIP]
> Resolving only records that the work is done; it changes nothing in the target. If a later run hits the same
> problem, the follow-up reopens (see [How follow-ups open, close and reopen](#follow-ups)).

## Runs {#runs}

Every run of the wave on this tab, newest first, one collapsible section each:

| Part | What it shows |
|---|---|
| **Run #*n*** | The run's number |
| **plan #*n*** | The plan it ran |
| Age and **by …** | How long ago it started, and who started it |
| Status pill | How it ended (below). It has the same colour whatever the status: read its text |
| ***n* done**, ***n* failed** | Its steps that were **created**, **updated** or **invited**, and those that **failed** |

| Status | Meaning |
|---|---|
| **running** | Still going |
| **succeeded** | No step failed |
| **partial** | Some steps failed, others were done |
| **failed** | Steps failed and none was done, or the run itself couldn't go on |
| **stopped** | You stopped it (see [Stop after the current step](#execute/stop)) |
| **aborted** | The tool closed while it ran (see [If the tool quits mid-run](#execute/aborted)) |

Open a run to see each of its steps: **#** (the step number in the plan), **Name** with the category under it, **Plan**,
**Result** and **Details**, as in [Latest result per object](#latest), without the **Target** line.

## Tables only some tabs have {#tab-tables}

Some tabs add a table of their own after **Latest result per object**:

| Tab | Table |
|---|---|
| [Access Management](#access-management/report) | **New connected app client ids**: the client id of each connected app whose latest result is **created** |
| [API Manager](#api-manager/report) | **Client app client ids**: each client app's source and target client id, while its **New client credentials** follow-up is open |

[Exchange](#exchange/report), [Anypoint MQ](#anypoint-mq/report) and
[Network Configurations](#network-configurations/report) have none; their chapters say what is particular to their
Report.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| The last run's results are missing | Report was open while the run went on. Select **↻ Refresh** |
| An error next to the buttons | The report couldn't be read. Select **↻ Refresh**. If it keeps failing, see [Sign in: if something goes wrong](#connect/problems) |
| "Every object was skipped." | Every object's latest result is **skipped**: tick **Show skipped** to see them and why. Or the runs recorded no step yet: open the run under **Runs** |
| **Export JSON** or **Export steps CSV** greyed out | The wave has no run on this tab yet |
| **Export follow-ups CSV** greyed out | The tab has no follow-ups in this wave |
| **Resolve** in the dialog is greyed out | Type a reason in **Why is this resolved?** first |
| "Follow-up is already resolved" | A run, or someone else, resolved it after you opened the dialog. Close it and select **↻ Refresh** |
| A follow-up you resolved is open again | A later run hit the same problem, or the tab raises it on every run (API Manager's own kinds; on Network Configurations, every manual and blocked step and the VPN tunnel keys). Check the target, then resolve it again |
| "No Discover comparison for this object yet. …" | Discover hasn't compared it yet. Sync its tab on Discover, then open the dialog again |
| A run shows **aborted** | The tool closed while it ran. See [If the tool quits mid-run](#execute/aborted) |
| A row stays **running** after the run ended | The run was **aborted** while that step was going on. Run again: the next run's result replaces it |
| The wave can't be marked done or archived | It still has open follow-ups. Resolve them on each tab's Report; the Overview lists them all (see [Follow-ups](#overview/follow-ups)) |

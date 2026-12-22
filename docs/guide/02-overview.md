# Overview

## What this page is for {#about}

The Overview is the home page of the workspace, and where you land after **Continue to Discover**. From here you:

- choose the **wave** you work in, or create one;
- deal with the wave's **follow-ups**: the action items the tool couldn't do for you;
- read the **session logs** of earlier sign-ins.

The header across the top, and the tabs under it, stay on every page of the workspace. The other tabs (Access
Management, Exchange, …) are where objects are migrated; each has its own chapter in this guide.

> [!TIP]
> The guide follows you: when you move to another page, it switches to that page's chapter, and back again,
> landing where you left each one.

## The header {#header}

| Item | What it does |
|---|---|
| **Source → Target** | The two orgs you're signed in to, with your user on each |
| **Connections** | Back to the sign-in page, to sign out or change an org. Your waves stay saved |
| **Wave** | The wave you're working in. Pick another to switch: every tab then shows that wave's selection, plans and runs |
| **New** | Creates a wave (see [The wave dialog](#wave-dialog)) |
| **Scope** and **Edit** | How many business groups and environments the wave covers. **Edit** changes them |
| **Snapshot** and **↻** | How old the tool's copy of the business groups and environments is; it turns amber after 24 hours. **↻** reads them again from both orgs |
| **Auto-sync** | On (the default): opening a business group or environment refreshes it from Anypoint when the tool's copy is over 10 minutes old. Off: only **Sync** buttons call Anypoint |
| **Tabs** | **Overview**, then one per module. Work through them in order: Access Management, Exchange, API Manager, Anypoint MQ, then the rest |

At the bottom of the window, **API Call Log** opens the live log of this session's calls to Anypoint, with a search
box, **Download** and **Clear**.

The tool remembers, on this machine, the last wave you used for each source and target pair, the tab and stage you
were on in each wave, and whether auto-sync is on.

## Waves {#waves}

A **wave** is a named, saved piece of the migration, such as *Retail: Sandbox and Design*. Its **scope** (the
business groups and environments it covers) filters every list, plan and run in it. A migration takes days, so you
split it into waves and come back to them over as many sessions as you need.

The **Waves** card lists the waves for this source and target org pair:

| Column or button | What it shows or does |
|---|---|
| **Wave** | The name, with the notes under it. The open wave is highlighted |
| **Owner** | Who created it: the source user. It can't be changed |
| **Scope** | Business groups and environments covered |
| **Status** | **open**, **done** when finished, or **archived** (listed only with **Show archived**, greyed) |
| **Last activity** | When the wave was last changed or worked on (a sync, a plan, a run). Hover for the exact time |
| **Open** | Switches to that wave (same as picking it in the header) |
| **Edit** | Changes its name, notes, status or scope |
| **Show archived (*n*)** | Lists the archived waves too, so you can open one to look back at it |
| **New wave** | Creates a wave |

> [!NOTE]
> A **done** or **archived** wave is read-only: only **Overview** opens, the module tabs are greyed out, and its
> scope can't change. A wave with open follow-ups can't be marked done or archived: resolve them first. To archive a
> wave, select **Edit** and set **Status** to **Archived**; it leaves this list and the header. To see it again, tick
> **Show archived**. To work in a done or archived wave again, select **Edit** and set **Status** to **Open**.

**A pattern that works:**

1. **Lower environments first.** The business groups you own, **All Sandbox / Design**. Run the tabs in order.
2. **Then Production.** The same business groups, **All Production**, in a wave of its own, so nothing done on lower
   environments can touch Production.

People who own different business groups can each run their own waves, on their own machines.

## The wave dialog {#wave-dialog}

**New** and **Edit** open this dialog. It also opens by itself the first time, when the org pair has no wave yet.

| Field or button | What it does |
|---|---|
| **Wave name** | Required. Must be unique for this org pair (case doesn't matter) |
| **Owner** | You, the source user. Fixed |
| **Notes** | Optional, e.g. who it's for or what's left |
| **Status** | Edit only: **Open**, **Done** (read-only), or **Archived** (read-only, listed only with **Show archived**). **Done** and **Archived** are greyed out while the wave has open follow-ups. While the wave is done or archived the scope can't change; pick **Open** to edit it |
| **All Sandbox / Design** | Ticks every non-production environment, in every business group |
| **All Production** | Ticks every production environment |
| **Clear** | Unticks everything |
| A business group's box (**whole BG**) | Takes the whole group, with all its environments |
| **+ this BG and its children** | Takes the group and every group under it, whole |
| An environment's box | Takes just that environment. Production ones carry an amber **Production** tag |
| **Create wave** / **Save wave** | Saves. Enabled once there's a name and at least one box ticked |
| **Cancel** | Closes without saving |

The line next to the buttons counts what you picked. The tree comes from the tool's snapshot, so it opens at once; if
a group or environment is missing, close the dialog, select **↻** next to **Snapshot**, and open it again.

**What the scope covers.** Business-group objects (environments, Exchange assets, API instances, queues, apps) show
only for the groups and environments in scope. Org-level objects (teams, users, connected apps, trusted domains, API
Manager client apps) always show.

> [!IMPORTANT]
> Changing the scope of a wave that already has a plan marks the plan **Out of date** on each tab. Build it again
> before you run it.

## Follow-ups {#follow-ups}

A **follow-up** is an action item: something the tool couldn't do and you have to do by hand, such as an identity
provider setting or a secret value. Execute raises them, one per object and reason. The **Open follow-ups in this wave** card
lists the open wave's open follow-ups, across every tab:

| Column | What it shows |
|---|---|
| Tab | The tab it belongs to, with its reason under it (below) |
| Name | The object's name, with its type and its status on Discover, e.g. **Discover: Migrated** |
| What to do | The step to do by hand. **How to resolve** under it: *to be added* |
| **Open in Discover** | Opens the object on its tab's Discover stage, with its drawer open. Not shown for follow-ups that aren't about one object |
| **Resolve** | Opens [the Resolve dialog](#report/resolve) |
| **History** | Shows every change to it: *raised*, *updated*, *reopened*, *resolved*, with when, who and which run |

| Reason | Meaning |
|---|---|
| **manual** | The tool can't do this step |
| **blocked** | The step couldn't run, e.g. its business group or environment isn't in the target yet |
| **failed** | The step failed, or didn't run because a step it needed failed |
| **New client credentials**, **Client provider** … and **Other** | API Manager's own kinds (see the API Manager chapter) |

**To clear one:** do the work, then select **Resolve** here, in the Discover drawer, or on its tab's **Report**. Type
what you did (required) and select **Resolve**. A sync can also close **Failed** and **Blocked** ones: see
[Follow-ups on Discover](#discover/follow-ups). Later runs can also close or reopen it: see
[How follow-ups open, close and reopen](#report/follow-ups).

## Session logs {#session-logs}

A **session** is everything from one sign-in to the next: the sign-in, the pages opened, and every Discover, Plan and
Execute. Each session's log is kept on this machine, across restarts.

| Item | What it does |
|---|---|
| **Search log text** and **Search** | Finds sessions whose log contains the text. **Clear** shows all again |
| **Refresh** | Reloads the list, e.g. to see the current session's latest entries |
| A row | Opens that session's log below the list |
| **Stages run** | One chip per tab and stage that ran, e.g. *Exchange Execute ×2*, coloured by the latest result. Hover for the counts. *Login only* means nothing ran |
| **Status** | **active** (still going), **succeeded**, **partial** (some steps failed), **failed**, **stopped** (by you), **aborted** (the tool closed while it ran) |
| **Entries**, **Errors** | How many lines the log has, and how many are errors |
| **«** **»** | Pages, 10 sessions each |

## Reading a session's log {#log-viewer}

Selecting a session opens its log: every entry in time order, 200 per page. Calls to Anypoint show the method and
path, the HTTP status, how long it took and any retries.

| Item | What it does |
|---|---|
| **Stage**, **Level** | Show one stage, or errors only. They apply at once |
| **Step #**, **Object id**, **HTTP status**, **Search text** | Narrow the entries. Press Enter or select **Apply** |
| **Clear** | Removes every filter |
| **Show all** | On a long message, shows the rest |
| **Export JSONL**, **Export CSV** | Saves the whole session's log as a file. The **CSV encoding** list next to them picks UTF-8 with BOM (for Excel) or plain UTF-8 |
| **Close** | Closes the log |

**To find why a step failed:** change **All levels** to **Errors**. The failed step's line names its step number, type, name
and ID.

> [!CAUTION]
> Passwords, client secrets and tokens are masked before anything is stored, so logs and exports never hold them.
> They do hold org names, object names, user names and emails: share exports only with people allowed to see those.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| "Waves need the database: …" | The local database couldn't be opened, so waves can't be saved. See [Sign in: if something goes wrong](#connect/problems). **Retry** tries again |
| "Could not load business groups: …" | The tool couldn't read the snapshot or the orgs. Check you're still signed in, then select **Retry** |
| **New** and **Edit** are greyed out | The business groups haven't loaded yet, or failed to (see above) |
| A business group or environment is missing from the dialog | The snapshot is older than it. Select **↻** next to **Snapshot**, then open the dialog again |
| "A wave with that name already exists" | Names are unique per org pair, whatever the case. Pick another |
| A wave has disappeared | It was archived. Tick **Show archived** on the **Waves** card to see it |
| "Resolve the *n* open follow-up(s) in this wave before marking it done" (or archived) | Resolve them on each tab's **Report** stage, then change the status |
| The module tabs are greyed out | The wave is done or archived, so it's read-only. **Edit**, set **Status** to **Open** |
| No follow-ups, but you expected some | The card shows the open wave only, and only open ones. Switch wave, or see a tab's **Report** with **Show resolved** |
| **Snapshot** is amber | It's over 24 hours old. Select **↻** before you plan |

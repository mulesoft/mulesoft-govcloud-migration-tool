# Discover

## What this stage is for {#about}

Discover is the first stage of every module tab. It lists the source objects in the open wave's
[scope](#overview/waves), one table per type, each with its migration status from the last sync. Here you:

- **sync** the tab, so the tool knows what is in the source and what is already in the target;
- find what's left to do with the search, the business group filter and the status chips;
- **tick** what to migrate. Ticks are saved to the wave, and they are what Plan works from.

When you have ticked something, select **Continue to Plan**. It stays greyed out ("Select something first") until
at least one object is ticked.

The page title reads *tab* — **Discover**; the **◨** next to it opens this tab's chapter at its Discover section.

This chapter explains the parts every tab shares. Each tab's chapter says what its tables hold, what its sync reads
and what it compares: [Access Management](#access-management/discover), [Exchange](#exchange/discover),
[API Manager](#api-manager/discover), [Anypoint MQ](#anypoint-mq/discover),
[Network Configurations](#network-configurations/discover).

## The stage rail {#stage-rail}

Every module tab has the same four stages down the left side. The current one is marked **●**, the others **○**, and
each shows a one-line status:

| Stage | Status line | When you can open it |
|---|---|---|
| **Discover** | **{n} selected**: how many objects are ticked on this tab in this wave | Always |
| **Plan** | **{n} selected**, or **—** with nothing ticked | Once something is ticked. Until then it is greyed out: "Select something in Discover first" |
| **Execute** | **runs the plan** | Always |
| **Report** | **runs and follow-ups** | Always |

With no wave open, a tab shows "Open or create a wave to work on …" instead: pick or create one on the
[Overview](#overview/waves). The tool remembers the stage you were on, per wave and tab.

## Sync {#sync}

A **sync** reads the tab's objects from Anypoint into the tool's database and compares the source with the target.
The tables show what the tool has straight away and update when a sync finishes.

| Control or text | What it does or means |
|---|---|
| **↻ Sync from Anypoint** | Syncs the whole tab for the wave's scope |
| **Clear all selections** | After a confirm, unticks everything selected on this tab in the wave, whatever the filters. This includes ticks Discover can't list: objects outside the scope or gone from the source. Greyed out when nothing is selected |
| **↻ Sync this business group** | Shown instead when a business group is picked in the filter: syncs only that group. Not on Access Management, which always syncs the whole scope |
| **Syncing…** | A sync is running: "Reading source and target and comparing them. This can take a minute." |
| **Last synced …** | How long ago the oldest part of the tab was synced. It turns amber after 24 hours |
| **Never synced. Sync to load the source and target.** | Part of the tab has never been synced in this scope |
| **⚠ …** | A warning from the last sync: something was read only in part, e.g. a region or a business group that couldn't be read. The rest of the sync still counts. The warning stays, even after you leave the page or restart the app, until a sync reads that part again |
| An error in red | What failed, one item per business group as *name:id: message* (API Manager and Anypoint MQ: per *business group / environment*), separated by **·**. One failing doesn't stop the others. Access Management shows the message alone |

**Auto-sync.** With [Auto-sync](#overview/header) on, opening a tab's Discover syncs once whatever is stale (Access
Management: its whole scope).

Only one sync runs per tab at a time. If you leave the page and come back while one is running, the page joins it
instead of starting another.

What one sync covers differs by tab:

| Tab | Sync reads |
|---|---|
| Access Management | The wave's business groups with all their environments, plus the org-level types, in one pass |
| Exchange | One business group's assets at a time |
| API Manager | One environment at a time (not Design), plus the client apps (not with **↻ Sync this business group**) |
| Anypoint MQ | One environment at a time (Design included), every region in it |
| Network Configurations | One business group at a time, the source only: the target isn't read |

Details are in each tab's chapter. Changes made in Anypoint outside the tool show up after the next sync.

## Search and filters {#filters}

The bar above the tables narrows every table on the page at once.

| Control | What it does |
|---|---|
| Search box (**Search name, email or id**) | Shows rows whose name or match key contains the text, or whose id is exactly the text. Up to 200 characters; it applies as you stop typing |
| **All business groups** | Shows one business group's rows only. Each option reads *name:id (count)* |
| Status chips | See [Statuses](#statuses) |
| **{n} selected** | Shows only what is ticked in this wave. Select it again to show everything |

The counts in the business group list and on the chips follow the other filters, but not their own: the
**Not migrated** count, for example, doesn't change when you turn that chip off.

On Network Configurations, ticking a VPC also narrows the other tables to that VPC (see
[Network Configurations](#network-configurations/discover)).

## Statuses {#statuses}

Every row has one status: {{assetStatuses}}.

| Status | Meaning |
|---|---|
| **Not migrated** | No counterpart found in the target yet |
| **Differs** | A counterpart exists, but some compared fields don't match, or it still has open [follow-ups](#follow-ups). The pill counts both, e.g. **Differs (3)** |
| **Migrated** | The counterpart exists and matches. **Migrated (acknowledged)** means its differences were [acknowledged](#acknowledge); **Invited** (Access Management users) means the invitation was sent |
| **Failed** | The last attempt to migrate it failed |
| **Skipped / manual** | The tool doesn't migrate it; it is done by hand |

The chips filter the tables by status. By default **Not migrated** and **Differs** are on: what's left to do. Select
a chip to turn it on or off; **All** shows every status. Each chip shows how many rows have that status, across every
table on the page.

API Manager has no compared fields: there, a row is **Migrated** or **Not migrated** by existence, and **Differs** only
while it has open follow-ups. Network
Configurations rows are always **Not migrated**, because the target isn't compared.

## The asset table {#asset-table}

Each type of object has its own collapsible table. Its header shows the type, how many rows match the filters, and
small pills counting each status (these ignore the status chips, so they also show what the chips hide). A table
opens by itself when it has matching rows; select its header to open or close it.

On every tab except Access Management, a type with nothing in the scope (for the current search, business group and
**selected** filters) is hidden. Access Management always shows all of its tables.

The columns differ by tab and type; these are common:

| Column | What it shows |
|---|---|
| **Name** | The object's name in the source. On some tables this column is titled after the type, e.g. **API**, **Queue**, **Domain** |
| **Business group** | The source business group, as *name:id*. Tables per environment show **Business group / env** instead |
| **Status** | Its status, as on the [chips](#statuses) |
| **Target** | The counterpart's name or id in the target, or **—** when there is none |
| **Updated** | How long ago the tool last updated it, with who did it underneath. Hover for the exact time |

Select the name column, **Business group** (or **Business group / env**), **Status** or **Updated** to sort by it;
select it again to reverse the order (**▲** / **▼**).

| Control | What it does |
|---|---|
| **«** **»**, **Page X of Y** | Moves between pages |
| **15 / page**, **30 / page**, **50 / page** | Rows per page |
| A row | Opens its [details drawer](#details-drawer). The open row is highlighted |

While a table loads it shows **Loading…**. "Nothing matches the filters." means the table has rows, but none for
the current filters. If reading the table, **Select all** or **Clear all** fails, the message shows in red at the top
of the table. **Org-level** tables
(for example teams, users, client apps) show the whole org whatever the scope; each tab's chapter says which.

## Selecting what to migrate {#selection}

Tick the objects you want to migrate. Ticks are saved to the wave at once, so they survive closing the tool, and every
tick counts towards the **{n} selected** chip and the stage rail.

| Control | What it does |
|---|---|
| A row's box | Ticks or unticks that object |
| The box in the table's header | Ticks or unticks every row on this page |
| **Select all {n}** | Ticks every row the filters match in this table, on every page, not only this one |
| **Clear all {n}** | Unticks every row the filters match in this table |

**Select all** and **Clear all** work on up to 5000 rows at a time; narrow the filters for more. You can tick a
**Migrated** row too: Plan then decides what to do with it.

Some types have no boxes, because the tool can't create them: on Network Configurations, Transit Gateways and load
balancer TLS contexts (see [Network Configurations](#network-configurations/discover)).

## The details drawer {#details-drawer}

Selecting a row opens its drawer beside the tables. **✕** or **Esc** closes it.

| Item | What it shows |
|---|---|
| Title | The object's name, then its type and business group (and environment) |
| Status pill | Its status, as in the table |
| **↻ Recheck** | Reads this object again: see [Recheck](#recheck). Not on every tab |
| **Source id** | Its id in the source |
| **Target** | The counterpart's name and id in the target, or **No counterpart in the target yet** |
| **Last reconciled** | When it was last compared, and by whom, or **Never** |
| **Acknowledged** | When an acknowledgement was made, by whom, and the reason |
| Compared fields | See [Compared fields](#compared-fields) |
| **Acknowledge** | On a **Differs** row only: see [Acknowledge](#acknowledge) |
| **Follow-ups** | Its open follow-ups, with **Resolve**: see [Follow-ups](#follow-ups) |
| **Summary** | The object's fields as the tool saved them, under the tool's own short names (e.g. `latest_version`) |

The drawer shows **Loading…** while it reads the details. On API Manager, the drawer has no compared fields: it says whether the object was found in the target, and that
policies, tiers and contracts are read when you build the plan.

## Compared fields {#compared-fields}

The **Confirmation fields** table compares the source with its counterpart in the target, one field per row.

| Item | What it shows |
|---|---|
| **Field**, **Source**, **Target** | The field and its value on each side. **empty** means no value |
| **⚠** | This field differs |
| **Show all {n} fields** | Only the differing fields show at first. Tick it to see every compared field |

When nothing differs, you see "All {n} compared fields match the target.", or "Every confirmation field matches the
target." when the tool kept no field list for it. With no counterpart yet: "Nothing to compare until the object
exists in the target." "Read from the last reconcile's text. Only differing fields are
listed." means the row was compared by an older version of the tool; sync again for the full table.

Which fields are compared is set per tab and type:

| Tab | What is compared |
|---|---|
| Access Management | Settings per type (see its chapter) |
| Exchange | A **Versions** table instead, with a **Version** column: every version, newest first, and whether it is in the target (**missing** if not). No **Show all** box |
| API Manager | Nothing in Discover |
| Anypoint MQ | A queue's or exchange's settings, and an exchange's bindings |
| Network Configurations | Nothing: the target isn't read |

Each tab's chapter lists its fields.

## Acknowledge {#acknowledge}

Some differences are expected: Gov Cloud Plus is a different platform, so for example a business group's entitlements
may differ by design. **Acknowledge** tells the tool to accept them.

1. Open a **Differs** row and check its compared fields.
2. Under **Acknowledge**, type a **Reason (optional)**, up to 1000 characters, e.g. *target is a different
   subscription tier*.
3. Select **Acknowledge differences**. It shows **Acknowledging…** while it saves.

The drawer explains it as: "Accept these differences as expected. The row counts as migrated until a sync finds a
different set of differing fields."

The row then shows **Migrated (acknowledged)** and counts as migrated. The drawer's **Acknowledged** line shows when,
who and why. It stays acknowledged while later syncs find the same set of differing fields. If a sync finds a
different set (a field added to or gone from the differences), the row goes back to **Differs** and needs a new
look. If a later sync finds no differences at all, the row becomes **Migrated**.

Acknowledging also resolves the object's open [follow-ups](#follow-ups), in every wave between the two orgs, with
"Differences acknowledged on Discover" and your reason. Follow-ups shown on it from its parts (an API instance's policy,
an exchange's binding) stay open.

> [!NOTE]
> An acknowledgement belongs to the source and target org pair, not to one wave. It shows in every wave between the
> two orgs, done ones included, so other wave owners see what was accepted, and why, and decide with it.

## Recheck {#recheck}

**↻ Recheck** in the drawer reads the object again from both orgs, without a full sync, and updates its status and
compared fields. It shows **Rechecking…** while it runs.

| Tab | What Recheck reads again |
|---|---|
| Exchange | This asset only |
| API Manager | The whole environment the object is in (or every client app) |
| Anypoint MQ | The whole environment the object is in |
| Access Management, Network Configurations | No Recheck: use **↻ Sync from Anypoint** |

## Follow-ups {#follow-ups}

A follow-up raised by Execute (see [Report](#report/follow-ups)) shows on its object's row on the next Discover, so you
can see what is still left to do:

- **It counts as a difference.** A **Migrated** row with open follow-ups shows as **Differs**. Rows that are already
  something else (e.g. **Not migrated**) show **· 1 follow-up** after their status.
- **Parts show on their parent.** An API Manager policy, tier or contract shows on its API instance; an Anypoint MQ
  binding on its exchange; an Exchange version on its asset.
- **The drawer lists them** under **Follow-ups**: the kind, what to do, **another wave** when another wave between
  the same orgs raised it, and **Resolve**, which opens [the Resolve dialog](#report/resolve). Once resolved, the row's
  status goes back to its comparison.
- **Sync closes the done ones.** When a sync, or **↻ Recheck**, finds the object migrated with no differences, its
  open **Failed** and **Blocked** follow-ups are resolved by **Discover sync**. **Manual** ones stay open until you
  resolve them.
- **A resolved one is flagged, not reopened.** If you resolve one by hand and a later sync finds the object
  **Differs**, **Not migrated** or **Failed**, the drawer shows it in amber, e.g. **Discover now shows Differs**. Check
  the target; the next run that hits the problem reopens it.

Follow-ups that aren't about one object (API Manager's own kinds, Anypoint MQ client apps) show on no row: find them on the
Overview and the Report.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **Never synced. Sync to load the source and target.** | Part of the tab has never been synced in this wave's scope, e.g. after the scope grew. Select **↻ Sync from Anypoint** |
| **Last synced …** in amber | The tool's copy is over 24 hours old. Sync before you plan |
| **⚠ …** under the sync line | Something was read only in part (a region, a business group, an endpoint). The message says what; fix access if needed and sync again |
| "That business group is not in the wave scope" | You picked a business group that is listed in the filter only for its org-level rows, and selected **↻ Sync this business group**. Example: on API Manager, the root business group is listed for its client apps even when it isn't in the wave. Pick **All business groups** and sync, or [change the scope](#overview/wave-dialog) |
| "That business group has no API Manager environments in the wave scope" (Anypoint MQ: "…no environments…") | The business group picked in the filter has no environment of the kind this tab reads in the wave. Example: on API Manager, the root business group listed for its client apps, with only Design environments in the wave. Pick **All business groups** and sync, or change the scope |
| "*n* rows match; narrow the filter to 5000 or fewer" | **Select all** or **Clear all** works on at most 5000 rows. Narrow the filters and repeat |
| A red message under **↻ Recheck** | The object isn't in the tool's copy any more, or is gone from the source, e.g. "Asset not in the catalog. Sync its business group first." Sync its business group or environment, as the message says |
| A type you expected is missing | It has nothing in the scope for the current filters, so it's hidden. Clear the search and filters, or sync |
| A row stays **Not migrated** though it's in the target | The counterpart has a different name (or email) from the source, or sits in another business group or environment. Each tab's chapter says how it matches |
| **Continue to Plan** is greyed out | Nothing is ticked on this tab in this wave |
| **Acknowledge** isn't shown | The row isn't **Differs**, or the tab has no compared fields (API Manager, Network Configurations) |

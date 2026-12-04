# Plan

## What this stage is for {#about}

Plan turns what you selected in Discover into an ordered list of **steps**: what Execute will create, update or
leave alone in the target, and why. The line under the title says so: *The wave's selection turned into ordered
steps, from the last sync. Nothing is written to the target until Execute.*

- The **Plan** stage opens once something is selected in Discover (see [the stage rail](#discover/stage-rail)).
- Each tab has its own plan, per wave. Building it again (**↻ Re-plan**) replaces it; Execute always runs the
  current one.
- One selected object can need more than one step (an API instance's policies, a queue's dead-letter queue).
- What each step does on a tab, and every reason for **Blocked** or **Manual**, is in that tab's chapter:
  [Access Management](#access-management/plan), [Exchange](#exchange/plan), [API Manager](#api-manager/plan),
  [Anypoint MQ](#anypoint-mq/plan), [Network Configurations](#network-configurations/plan).

The plan comes from the tool's copy of both orgs, as the last [sync](#discover/sync) left it. Two tabs also read
Anypoint while building:

| Tab | Built from |
|---|---|
| Access Management, Anypoint MQ, Network Configurations | The last sync only |
| Exchange | The last sync, plus both orgs read again: each version's dependencies and whether it's already in the target |
| API Manager | The last sync, plus both orgs read again: policies, SLA tiers, contracts and what's already in the target |

> [!TIP]
> Sync just before you plan. A plan built from an old sync shows old answers.

## Build plan and Re-plan {#build}

| Item | What it shows or does |
|---|---|
| **Build plan** | Builds the first plan for this tab and wave. Shown while there is none: *No plan yet for this wave.* |
| **↻ Re-plan** | Builds the plan again from the current selection and sync, and replaces the previous plan |
| **Building…** | The plan is being built. On Exchange and API Manager this reads both orgs, so it can take a while |
| **Plan #n · built … by …** | The current plan: its number, its age (*just now*, *5m ago*, *2h ago*, *3d ago*) and who built it |
| **Out of date: …** | Shown instead of the line above when the plan no longer matches. See [Out of date](#out-of-date) |
| A red message | Building the plan, or loading it when you open the stage, failed; the message says why. See [If something goes wrong](#problems) |

Re-plan whenever you change the selection, sync, acknowledge a difference or fix a **Blocked** step. It's safe:
nothing is written to the target. It's refused while the tab's Execute is running: "*Tab* Execute is running.
Re-plan when it finishes."

Network Configurations has its own options above the plan (where each Private Space is created, which environments
can deploy to it). See [its chapter](#network-configurations/plan).

## Actions {#actions}

Every step has one action. The chips above the plan count them for the whole plan, always all five, in lower case:
**3 create**, **1 update**, **12 skip**, **0 manual**, **2 blocked**.

| Action | What Execute does with it |
|---|---|
| **Create** | Creates the object in the target (on Exchange: publishes the version) |
| **Update** | The object is in the target already; the run changes it to match, as the **Why** column says |
| **Skip** | Nothing: it's already in the target, the difference was acknowledged, or another step takes care of it. Hidden unless **Show skipped** is ticked |
| **Manual** | Doesn't run it: the tool can't do it. Do it by hand in the target, or acknowledge the difference in Discover, as the **Why** column says |
| **Blocked** | Doesn't run it: something else must happen first, such as its business group being created in the target. Fix that, then **↻ Re-plan** |

Manual and blocked steps aren't lost: see [Follow-ups from a run](#execute/follow-ups-raised).

## The plan table {#plan-table}

The steps are grouped in sections, one per kind of object. The sections appear in the order of their first step: on
Access Management, business groups come before environments; on API Manager, API instances come before their
policies. A section's title shows how many steps it has, and a chip for each action it contains. A section can be
folded by selecting its title.

The **#** column is the true run order. A step can sit in its section while running between steps of another (an
Exchange dependency of another asset type, say), so the numbers inside a section can skip.

Not every section is a Discover category. API Manager's plan has sections of its own (one per kind of step, from
automated policies to contracts, then follow-ups); Anypoint MQ adds **Dead-letter queues** and **Bindings**. Each
tab's chapter lists its sections.

| Item | What it shows or does |
|---|---|
| **#** | The step's number: its place in the run order. A step always comes after the steps it depends on |
| **Name** | What the step works on, e.g. an asset and its version, or an API instance and where it runs |
| **Action** | **Create**, **Update**, **Skip**, **Manual** or **Blocked** (see [Actions](#actions)) |
| **Why** | The reason for the action, and for **Manual** or **Blocked** what to do about it |
| A row | Opens the [step's details](#step-drawer) |
| **Show skipped** | Shows the **Skip** steps too. Off by default; a section with only skips then says *Everything here is skipped.* |
| **n step(s). One selected object can need more than one step.** | The plan's size. API Manager and Anypoint MQ add what the extra steps are, before the full stop |
| **n selected object(s) are outside the wave's scope and are left out of the plan.** | Objects ticked in Discover that aren't in the wave's [scope](#overview/waves), or that the last sync no longer finds in the source. To drop them, use **Clear all selections** on [Discover](#discover/sync) |

## Step details {#step-drawer}

Selecting a row opens the step's details beside the table. **✕** or Esc closes them.

| Part | What it shows |
|---|---|
| Title | **#n** and the step's name, with its section under it |
| Action and reason | The action and the **Why** text in full |
| **Runs after** | The steps this one waits for. Select one to open it. *Nothing: this step doesn't wait for another.* when there are none |
| **Blocked by** | Shown only when the tab names what a blocked step waits for (table below), each with its reason. Fix those first |
| **Details** | The step's fields, such as **Where**, **Target business group**, **Version** or **Target id**. Lists are comma-separated; on and off show as *yes* and *no*; other structured values show as raw text. On some tabs, fields show as read from Anypoint, under their own names; the tab's chapter names the ones you need |
| **Step key** | The step's own key, made from the source object's IDs (table below) |

What **Blocked by** lists, and what a **Step key** looks like, differ by tab:

| Tab | **Blocked by** | **Step key** |
|---|---|---|
| Access Management | The business group it needs: "Business group *name* isn't in the target. Select it in Discover too." or "Business group *name* is blocked too" | The object's ID |
| Exchange | The first dependency that is blocked | `groupId/assetId/version`; `groupId/assetId` on a skipped asset |
| API Manager | Never shown: the **Why** text says what's missing | The kind, then the IDs: `ap:…`, `inst:…`, `pol:…`, `tier:…`, `grp:…`, `gtier:…`, `ctr:…`, `app:…`; `fu:` and a hash on **Follow-ups** |
| Anypoint MQ | Each step it needs that is blocked or manual | `queue:…`, `exchange:…`, `binding:…` |
| Network Configurations | Never shown | The business group's ID, then the object's |

## Out of date {#out-of-date}

The plan is checked each time you open the Plan stage. When the selection, the wave's scope or the synced objects
have changed since it was built, it shows:

**Out of date: the selection, scope or sync results changed since this plan was built. Re-plan.**

An out-of-date plan can't run: **Continue to Execute** is greyed out, and Execute refuses it. Select **↻ Re-plan**.

After a run the plan shows Out of date too, because the run changed the target. To run again, re-plan (see
[running again](#execute/rerun)).

What counts as a change differs by tab:

| Tab | Out of date when, besides the selection and scope |
|---|---|
| Access Management | Any step would change: a sync or run changes an object's status or its differing fields, or a business group appears in or leaves the target |
| Exchange | A sync changes which versions of a selected asset are missing in the target, or whether the asset is skipped. What was read while building (dependencies) isn't checked again: re-plan to pick it up |
| API Manager | A sync changes a selected object's status or its match in the target. What was read while building isn't checked again: re-plan to pick it up |
| Anypoint MQ | Any step would change: a sync of either org, an acknowledged difference, a run |
| Network Configurations | Any step would change, including a change to the options above the plan |

## Continue to Execute {#continue}

| Button | What it does |
|---|---|
| **Back** | Back to Discover |
| **Continue to Execute** | Opens the Execute stage, where you start the run |

**Continue to Execute** is greyed out, with the reason on hover, when:

| Hover text | Why |
|---|---|
| *Build the plan first* | There is no plan yet |
| *Re-plan first* | The plan is [out of date](#out-of-date) |
| *Nothing to create or update* | Every step is **Skip**, **Manual** or **Blocked**, so a run would do nothing |

On Network Configurations it opens whenever the plan has a step, even if every step is **Manual**: the run records
them as follow-ups. See [its chapter](#network-configurations/plan).

## Step by step {#steps}

**To build and check a plan:**

1. In Discover, [select](#discover/selection) what to migrate, after a fresh [sync](#discover/sync).
2. Select **Plan** in the stage rail, then **Build plan**.
3. Read the chips. Tick **Show skipped** to see everything, including what's already in the target.
4. Select each **Blocked** row. Its **Why** text and **Blocked by** list say what's missing; often it's a business
   group or environment that Access Management has to create first.
5. Select each **Manual** row. Do it by hand in the target, or [acknowledge](#discover/acknowledge) the difference in
   Discover if the target is right as it is.
6. Select **↻ Re-plan**, and repeat until what's left is what you expect.
7. Select **Continue to Execute**.

> [!IMPORTANT]
> Run Access Management first: every other tab blocks steps whose business group (or environment) isn't in the
> target yet. Run Exchange before API Manager: API Manager blocks API instances and policies whose Exchange asset
> isn't in the target. Anypoint MQ and Network Configurations need only Access Management.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **Plan** is greyed out in the stage rail: *Select something in Discover first* | Nothing is selected on this tab. Select objects in Discover |
| "Nothing selected in the wave's scope. Select objects in Discover first." | Nothing selected is in the wave's scope. Select objects in Discover, or edit the wave's [scope](#overview/waves) |
| "*n* selected object(s) are outside the wave's scope and are left out of the plan." | Some ticks are for objects outside the scope, or that the last sync no longer finds in the source. Discover lists only what's in scope, so to plan them, add their business group or environment to the [scope](#overview/waves). To drop them, select **Clear all selections** on [Discover](#discover/sync), which unticks everything on the tab, also these, and tick again what you want. They're never planned |
| "*Tab* Execute is running. Re-plan when it finishes." | A run is going on this tab. Wait for it to end, then **↻ Re-plan** |
| **Out of date: …** | Something changed since the plan was built. **↻ Re-plan** |
| Another red message next to **Build plan** | Building or loading the plan failed. On Exchange and API Manager it reads both orgs: check you're still signed in ([Sign in: if something goes wrong](#connect/problems)), then try again |
| Many steps are **Blocked** because a business group or environment isn't in the target | Run [Access Management](#access-management/plan) first, sync again, then **↻ Re-plan** |
| A section only says *Everything here is skipped.* | Its steps are all **Skip**. Tick **Show skipped** to see them |
| **Continue to Execute** is greyed out | Hover over it for the reason, see [Continue to Execute](#continue) |
| The plan has steps you didn't select | They're needed by what you selected (a dependency, a dead-letter queue, a policy). Open the step that needs one: its **Runs after** in the [step details](#step-drawer) lists it |

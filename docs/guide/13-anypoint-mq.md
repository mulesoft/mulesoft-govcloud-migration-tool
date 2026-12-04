# Anypoint MQ

## What this tab migrates {#about}

Anypoint MQ copies each environment's queues (dead-letter queues included), exchanges, and the bindings from an
exchange to its queues. Each goes into the paired target environment, in the matching region. A queue that has
fallback on gets fallback turned on in the target too.

Do [Access Management](#access-management/plan) first. Every step needs its business group and environment in the
target, and is blocked until they are there.

What it doesn't migrate:

| Not migrated | Why, and what to do |
|---|---|
| Messages | Only the queues and exchanges are created; the messages in the source stay there. The run's confirmation says so: "Messages are not copied" |
| MQ client apps (their client id and secret) | They aren't read or created. The first run that creates something in a target environment raises a follow-up for it: create a client app there by hand (see [Execute](#execute)) |
| Fallback copies (the queue MQ keeps in a fallback region) | MQ makes them itself when fallback is turned on for their queue. Their step is a skip |

A run creates queues, exchanges and bindings, and changes the settings of existing queues. It doesn't delete anything
in the target. FIFO and encryption can't be changed once a queue or exchange exists: a difference in them is a
manual step (see [Plan](#plan)).

## Discover {#discover}

The categories, in table order:

{{categories:anypoint-mq}}

Bindings aren't a category of their own: an exchange's bindings are in its drawer, among its compared fields.
Dead-letter queues are queues, listed under **Queues**; the plan gives them a section of their own.

Both categories are per environment. Every environment of the wave's scope is read, Design included, in every region
it has (see [Sync](#discover/sync)). A sync reads, for the source environment and its paired target environment:

- the environment's Anypoint MQ regions;
- each queue and exchange in each region;
- each exchange's bindings.

A region that can't be read keeps its last snapshot, and its rows keep their last comparison. The sync goes on with
the other regions and shows a warning: "⚠ *business group* / *environment*: source region *r* couldn't be read
(last snapshot kept): …" (or "target region …").

### What one row is, and how it finds its counterpart

| Type | One row | Matched in the target by |
|---|---|---|
| Queues | A queue in one region of one environment: a standard or FIFO queue, a dead-letter queue, or a fallback copy. Shown by its name | The same name, in the paired environment, in the same region. If the target environment doesn't have that region but has exactly one region, in that one |
| Exchanges | An exchange in one region of one environment | The same way |

The environment is the one Access Management paired it with. The name must be the same, case included. So a queue
renamed in the target, or created in another region of a target environment with more than one, stays **Not
migrated**.

If the target environment has one region and the source has several, objects of the same name in different source
regions all go to that one target object: only the first is created, the others find it **Already in the target**.

### The tables

| Table | Columns |
|---|---|
| **Queues** | **Queue**, **Business group / env**, **Region**, **Type**, **Dead-letter queue**, **Fallback**, **Status**, **Target**, **Updated** |
| **Exchanges** | **Exchange**, **Business group / env**, **Region**, **Type**, **Bindings**, **Status**, **Target**, **Updated** |

- **Type** is *Standard*, *FIFO* or, for a queue, *Fallback copy*.
- **Dead-letter queue** is the queue's dead-letter queue, if it has one.
- **Fallback** shows "*queue* (*region*)" when fallback is on.
- **Bindings** is how many bindings the exchange has.
- **Target** shows the counterpart's name with its region in brackets.

### Selecting

Every row can be selected. You needn't tick a queue's dead-letter queue, or the queues an exchange is bound to: the
plan adds them by itself. Ticking a fallback copy plans only a skip.

### The drawer

- **Target** shows the counterpart's name and region, then its ID. With no counterpart it reads **No counterpart in
  the target yet**, and a line under it says why:

  | Line | Meaning |
  |---|---|
  | "The business group isn't in the target yet. Migrate it in Access Management first." | Run Access Management for it |
  | "The environment isn't in the target yet. Migrate it in Access Management first." | The same, for the environment |
  | "The target environment has no Anypoint MQ region." | Anypoint MQ isn't set up in the target environment |
  | "The target environment has no *r* region (it has *list*): pick the region in Plan." | The plan has no region picker: its step is blocked with "…Picking the region in the Plan isn't built yet." (see [Blocked steps](#plan)) |
  | "Not in the target yet (region *r*)." | The counterpart would be created in region *r* |

- The [compared fields](#discover/compared-fields) follow. What each type compares, and what Execute can change, is
  in [Compared fields on this tab](#discover-compared).
- Under **Summary**, the object's fields under the tool's own short names. Two you may need: `is_dlq` is *yes* when
  another queue uses this one as its dead-letter queue (the plan puts it under **Dead-letter queues**), and on an
  exchange `bound_queues` lists the queues it is bound to.
- **↻ Recheck** reads the row's whole environment again, from both orgs (see [Recheck](#discover/recheck)).

## Compared fields on this tab {#discover-compared}

The drawer's [compared fields](#discover/compared-fields) show the object's settings under the tool's own short
names, as listed below. On and off show as *yes* and *no*, and a setting that isn't set as **empty**.

| Type | Compared | What Execute can change |
|---|---|---|
| Queues | `fifo`, `encrypted`, `default_ttl`, `default_lock_ttl`, `default_delivery_delay`, `max_deliveries`, `dead_letter_queue`, `fallback` (not on a fallback copy) | All of them but `fifo` and `encrypted`, with an update step. A setting the source doesn't have, e.g. no dead-letter queue, isn't sent. A difference in `fifo` or `encrypted` makes the step manual, and then none of the queue's differences is updated |
| Exchanges | `fifo`, `encrypted`, and one field per bound queue, named `binding →` and the queue's name (e.g. `binding → orders`). Its value is the binding's routing rule as raw text, or `bound` when it has none | Nothing on the exchange itself: a difference in `fifo` or `encrypted` is manual. A binding missing from the target gets its own create step. A binding whose rule differs is manual |

Points to know:

- **Only the source's fields are compared.** A binding that exists only in the target doesn't make the exchange
  **Differs**, and nothing removes it.
- **An exchange never gets an update step.** Its own fields can't be changed after create, and its bindings are
  steps of their own.
- **Acknowledging an exchange leaves its bindings out of the plan,** missing ones included. The exchange becomes a
  skip step, and no binding step is planned for it.

## Plan {#plan}

The plan is built from the last sync, and has no options. Its sections, in run order:

- **Dead-letter queues**
- **Queues**
- **Exchanges**
- **Bindings**

Inside a section, steps are in name order, and a step always comes after the steps it needs. A step's name is
"*name* — *business group* / *environment* · *source region*"; a binding's is "*exchange* → *queue*", with the same
suffix. The region the step writes to is its **Target region**, which differs when the target environment has a
single region.

One ticked object can bring more steps: a queue's dead-letter queue, and each queue an exchange is bound to, are
added when they aren't in the target. The line under the plan says so: "*n* step(s). One selected object can need
more than one step (its dead-letter queue, bound queues and bindings)."

| Status in Discover | Action | Reason shown |
|---|---|---|
| **Not migrated** | Create | "Not in the target" |
| Needed by another step, not in the target (ticked or not) | Create | "Not in the target; needed by *queue*" or "Not in the target; needed by the binding from *exchange*" |
| **Migrated** | Skip | "In the target, settings match" |
| **Migrated (acknowledged)** | Skip | "Differences acknowledged" |
| **Differs**, a queue, on fields other than `fifo` and `encrypted` | Update | "Update *field*, *field*", with the compared fields' names |
| **Differs** on `fifo` or `encrypted` | Manual | "fifo differs, and MQ can't change it after create: delete and recreate it in the target (its messages are lost), or Acknowledge the difference in Discover" (or "encrypted differs…", or "fifo and encrypted differ, and MQ can't change them after create: …") |
| A fallback copy | Skip | "Fallback copy: MQ creates it when fallback is enabled on its queue" |
| A binding missing from the target | Create | "Not in the target" |
| A binding with the same rule | Skip | "In the target, same routing rules" |
| A binding whose rule differs | Manual | "Routing rules differ: change them in the target's MQ UI, or Acknowledge the difference in Discover" |

A queue only needed by another step, and already in the target, gets no step. A queue's dead-letter queue gets a step
only when the queue's step creates the queue, or is an update that changes its `dead_letter_queue`. A queue that is a
skip, manual or blocked brings no dead-letter queue step.

### Blocked steps

| Reason | Fix |
|---|---|
| "The business group isn't in the target yet. Migrate it in Access Management first." | Migrate it in [Access Management](#access-management/plan), sync this tab, **↻ Re-plan** |
| "The environment isn't in the target yet. Migrate it in Access Management first." | The same, for the environment |
| "No Anypoint MQ regions saved for the target environment yet. Click Sync in Discover, then Re-plan." | Sync, then **↻ Re-plan**. If it stays, the target environment has no Anypoint MQ region (its rows' drawers say so): set up Anypoint MQ there first |
| "The target environment has no *r* region (it has *list*). Picking the region in the Plan isn't built yet." | The plan can't pick another region. Add region *r* to Anypoint MQ in the target environment, sync, **↻ Re-plan** |
| "*name* isn't in the last sync of *business group* / *environment*. Sync again." | This queue is needed by another step (as a dead-letter queue, or bound to an exchange), but the last sync didn't find it in the source. The step that needs it waits for it. Sync, **↻ Re-plan** |
| "FIFO queues aren't available in the target region *r*" (or "FIFO exchanges…") | The target region doesn't offer FIFO, so the tool can't create it there. Untick it, or the object that needs it, to drop the step |
| "Waits for *name*" | A step it needs is blocked or manual. **Blocked by** in the [step details](#plan/step-drawer) lists them. Fix those first |

When an exchange is blocked, none of its bindings is planned. When it's manual, its missing bindings are planned but
blocked: "Waits for *exchange*".

In the [step details](#plan/step-drawer), **Details** shows **Where** (with the source region), **Target region**, **Target id** (when the
target has the object), **Changes** (on update and manual steps) and, on a binding, **Routing rules** as raw text.

The plan goes [Out of date](#plan/out-of-date) when any step would change. **↻ Re-plan** is refused while a run is
going: "Anypoint MQ Execute is running. Re-plan when it finishes."

> [!TIP]
> Tick the exchanges you need: their bound queues and bindings come with them. A ticked queue brings its dead-letter
> queue.

## Execute {#execute}

The confirmation reads: "Create or update *n* Anypoint MQ object(s) in the target org? Dead-letter queues go first.
Messages are not copied, and FIFO or encryption can't be changed after create."

| Step | What it does in the target |
|---|---|
| Queue, create | Creates the queue in the target region with the source's settings: time to live, lock time to live, delivery delay, maximum deliveries, dead-letter queue and encryption, and FIFO when the source is FIFO. Then turns fallback on if the source has it |
| Queue, update | Checks the queue is still in the target, then sends the source's settings again (not FIFO). A setting the source doesn't have isn't sent. Turns fallback on or off only when `fallback` is among its changes. The step ends **updated** |
| Exchange, create | Creates the exchange, with its encryption and FIFO |
| Binding, create | Binds the queue to the exchange with the source's routing rule |

Under **Details**, **Target** is "*business group id*/*environment id*/*region*/*name*" for queues and exchanges.
Bindings have none.

A create step whose queue or exchange is already in the target writes nothing: "Already in the target". A binding
step does the same when the target answers that the binding already exists.

A step whose dead-letter queue, exchange or bound queue failed in this run isn't run: it shows **skipped**, "Not
run: step #*n* failed".

When the run ends, each source environment a step ran in is synced again, so Discover shows the new state.

### Failures

| Details | What it means |
|---|---|
| "Target region is invalid" | The step's target region isn't a region ID the tool accepts |
| "Region *r* is not available in the target org" | The target environment doesn't have region *r* any more. Sync, **↻ Re-plan** |
| "Invalid queue name "*x*"", "Invalid dead-letter queue name "*x*"", "Invalid exchange name "*x*"" or "Invalid binding exchange or queue name" | The tool sends only names of letters, digits, `_`, `.` and `-`, up to 200 characters. This one isn't |
| "FIFO queues are not available in region *r*" (or "FIFO exchanges…") | The region doesn't offer FIFO |
| "Queue "*x*" isn't in the target any more. Re-plan." | An update step's queue was deleted from the target after the sync |
| "The object isn't in the source's last sync any more. Sync, then re-plan." or "The binding isn't in the source's last sync any more. Sync, then re-plan." | It's gone from the source since the plan was built |
| Any other message | Anypoint's answer, as it came |

A step that writes nothing because its object is already there counts as done. So a run where every other step
failed ends "Finished with failures", not "Failed" (see [Following a run](#execute/results)).

### Follow-ups

Besides the [usual ones](#execute/follow-ups-raised) (manual, blocked, failed), a run raises one **Manual**
follow-up for each target environment in which it **created** something. It reads:

"*business group* / *environment* — MQ client apps aren't migrated. Create a client app in the target environment's
Anypoint MQ (Client Apps), then give the apps that use these queues and exchanges its client id and secret."

The business group and environment are the source's names. It's raised once per target environment, across all
waves: a later run or wave leaves it as it is, open or resolved, and no run closes it. It shows on the Report of the
wave that raised it. Resolve it once the client app is made. A run that only updates, or finds everything already
there, raises none.

After [signing in again](#execute/sign-in-again) the step is tried once more. It can't create anything twice: it
finds what the first try made **Already in the target**.

## Report {#report}

The [latest results](#report/latest) come in this order: **Queues**, **Exchanges**, **Dead-letter queues**,
**Bindings**. The tab has no table of its own. Bindings have no **Target …** line.

In the [Consolidated report (current state)](#report/consolidated) an exchange's bindings are its parts, and a
dead-letter queue step shows on its queue's row. The client-app follow-up step is under **Other plan steps**.

The client-app follow-up is named by its business group and environment, with **Follow-ups** under it.

### Follow-ups and what to do

| Follow-up | What to do |
|---|---|
| **Manual**: "…MQ client apps aren't migrated…" | Create a client app in the target environment's Anypoint MQ (Client Apps). Give its client id and secret to the apps that use those queues and exchanges, then **Resolve** |
| **Manual**: "…differs, and MQ can't change it after create…" | Delete and recreate it in the target (its messages are lost), or acknowledge the difference in Discover. Then **↻ Re-plan**: the next run closes it. With nothing left to run, **Resolve** it |
| **Manual**: "Routing rules differ…" | Change the rule in the target's MQ, then **↻ Re-plan**. Or acknowledge the exchange's difference in Discover: its bindings then leave the plan, so **Resolve** this follow-up by hand |
| **Blocked** | As in [Blocked steps](#plan). Fix it, **↻ Re-plan**, run again |
| **Failed** | Fix the cause in **Details** (see [Failures](#execute)), **↻ Re-plan**, run again |
| **Failed**: "Not run: step #*n* failed…" | Fix step #*n*'s failure (its own **Failed** follow-up), **↻ Re-plan**, run again |

In the [Resolve dialog](#report/resolve), the client-app follow-up shows "This follow-up isn't about one object, so
there is no Discover comparison." The other follow-ups on this tab show "No Discover comparison for this object yet.
Run Discover to compare it with the target." Check the row on the Discover stage instead.

### After this tab

1. For each client-app follow-up, create the client app in the target environment, and give its client id and
   secret to the apps that use the queues and exchanges.
2. Resolve each follow-up once its work is done.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **⚠** "…source region *r* couldn't be read (last snapshot kept): …" (or "target region…") | That region kept its last snapshot, and its rows their last comparison. Check your access to Anypoint MQ there, then sync again |
| "…could not read Anypoint MQ in any region — …" | No region of that environment could be read. Check your access to Anypoint MQ there, then sync again |
| "Environment not found in the source. Refresh the structure (↻) and try again." | The environment is new or gone. Refresh the structure, then sync |
| "That business group has no environments in the wave scope" | The business group picked in the filter has no environment in the wave. Pick **All business groups**, or change the [scope](#overview/waves) |
| "Object not in the catalog. Sync its environment first." or "Object has no environment in the catalog. Sync its environment again." (after **↻ Recheck**) | Sync the row's environment |
| A row stays **Not migrated** though it's in the target | Its name differs (case counts), or it's in another region of a target environment with more than one. See [how rows are matched](#discover) |
| The drawer says "…pick the region in Plan." and the step is blocked "…Picking the region in the Plan isn't built yet." | The plan can't pick a region. Add the source's region to Anypoint MQ in the target environment, sync, **↻ Re-plan** |
| Steps blocked: "No Anypoint MQ regions saved for the target environment yet. …" | Sync, then **↻ Re-plan**. If it stays, the target environment has no Anypoint MQ region: set up Anypoint MQ there, sync, **↻ Re-plan** |
| A queue or exchange is **Manual** on `fifo` or `encrypted` | It can't be changed after create. Recreate it in the target, or acknowledge the difference |
| A ticked exchange's bindings aren't in the plan | The exchange is acknowledged or blocked: its bindings aren't planned then |
| Binding steps blocked: "Waits for *exchange*" | The exchange is manual or blocked. Fix it first |
| "Anypoint MQ Execute is running. Re-plan when it finishes." | A run is going on this tab. Wait for it to end |
| A step **failed** | See [Failures](#execute) |
| A step is **skipped** "Not run: step #*n* failed" | A queue, exchange or dead-letter queue it needs failed in this run. Fix step #*n*, **↻ Re-plan**, run again |
| No client-app follow-up after a run | The run created nothing (every step updated, skipped or failed). Or it was already raised for that environment in this wave: tick **Show resolved**. Or the run didn't finish: a run that ends **aborted**, or **Failed** before the end, writes no follow-ups |
| A binding's follow-up stays open after you acknowledged its exchange | The exchange's bindings left the plan, so no run closes it. **Resolve** it by hand |
| A resolved client-app follow-up didn't come back | It's raised once per environment in the wave; later runs leave it as it is |
| "No Discover comparison for this object yet. …" when you resolve | Check the row on the Discover stage instead |

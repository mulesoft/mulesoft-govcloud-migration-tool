# Execute

## What this stage is for {#about}

Execute runs the tab's saved plan against the **target** org: it creates (or updates) each object, one step after
another in plan order, and shows each step's result as it finishes. This stage writes to the target. Every other stage
only reads.

- The run goes on in the background. You can switch stages, tabs or pages while it runs, and come back to see where
  it is: the screen follows the run while you're on it.
- When the run ends, the tab reads the objects it changed again, so Discover shows the new state. Access Management
  does this after each type; Network Configurations doesn't do it.
- Anything left for a person to do is written as a **follow-up** (see [Follow-ups from a run](#follow-ups-raised)).
- Every run is in the session log, with one line per step and a line when it finishes (see
  [Session logs](#overview/session-logs)).

What each step does in the target, what it skips and which follow-ups it raises differ per tab. Each tab's chapter
has an **Execute** section for that, e.g. [Access Management: Execute](#access-management/execute).

| Button | What it does |
|---|---|
| **Back** | Back to Plan |
| **Continue to Report** | Opens the Report stage. Disabled while a run is going |

## Running the plan {#run}

1. Build the plan on the Plan stage (see [Build plan](#plan/build)) and check it.
2. On Execute, select **Run plan (*n* steps)**. *n* counts the plan's create and update steps: the only ones that
   write to the target. On Network Configurations it counts every step.
3. Read the confirmation. It says what the run will write and, on some tabs, what can't be changed afterwards.
   Select **OK** to start.

The button reads **Starting…** and then **Running…** until the run ends. If the run can't start, the reason shows in
red next to the button (e.g. "Execute is already running").

**Run plan** is greyed out when it can't run. Hover over it to see why:

| Tooltip | Cause and fix |
|---|---|
| **Build the plan first** | No plan yet for this tab in this wave. Build one on the Plan stage |
| **Running** | A run is going. Wait for it, or stop it |
| **The plan is out of date. Re-plan first.** | The selection, scope or sync results changed after the plan was built, e.g. a run changed the target. Select **↻ Re-plan** on the Plan stage (see [Out of date](#plan/out-of-date)) |
| **Nothing to create or update** | Every step is skip, blocked or manual. Fix what blocks them (see [Actions](#plan/actions)), or there's nothing left to do |

When no run is going, the line next to the button shows the plan's state:

| You see | Meaning |
|---|---|
| "Plan #*n* hasn't run yet." | The plan is ready to run |
| "No plan yet. Build one on the Plan stage." | No plan for this tab in this wave |
| "Out of date. Re-plan to run again." | The plan hasn't run, but it's out of date |
| "The last run changed the target, so this plan is out of date. Re-plan to run again." | The plan has run (see [Running again](#rerun)) |

**One run at a time.** A tab runs one plan at a time, in any wave. Starting another run of that tab while one is going
is refused: "Execute is already running".

> [!WARNING]
> The tool only sees runs in this app. A run started from another computer isn't blocked, even on the same source
> org. Agree with the other wave owners who runs which tab on a source org.

> [!IMPORTANT]
> You can't sign out of either org while a run is going: the tool says "Execute is running — stop it, or let it
> finish, before signing out". See [Signing out](#connect/sign-out).

## Following a run {#results}

Once a plan has run, a status line shows the latest run:

**Run #*n* · started *time ago* by *user* · *status***

| Status text | What it means |
|---|---|
| "Running…" | The run is going |
| "Finished: every step done" | No step failed. Some may have been skipped |
| "Finished with failures" | Some steps failed; the others succeeded or were skipped |
| "Failed" | Every step that was tried failed, or the run itself hit an error. On Network Configurations: a step failed and none created anything |
| "Stopped on request before it finished. What ran stays in the target; re-plan and run again for the rest." | Someone selected **Stop after the current step**, or nobody signed in again in time (see [Stop after the current step](#stop)) |
| "Stopped before it finished (app closed?). Re-plan and run again for what is left." | The tool closed or crashed during the run (see [If the tool quits mid-run](#aborted)) |

The session log shows the same run as **succeeded**, **partial**, **failed**, **stopped** or **aborted**.

Next to it:

| Item | What it shows or does |
|---|---|
| ***n* done** | Steps that ended **created**, **updated** or **invited** |
| ***n* failed** | Steps that ended **failed**. Steps skipped because a step they need failed aren't counted here, though the run counts them as failures |
| ***n* running** | While the run is going: the steps in progress (more than one on Access Management, which runs a whole type at once) |
| **Show skipped** | Also lists the steps that don't write to the target (skip, blocked, manual). Off: only create and update steps are listed. Network Configurations always lists every step |

The counters and **Show skipped** appear once the plan has a run. Before that, only create and update steps are
listed (Network Configurations: all steps).

### The run table

Steps are grouped in one card per type, as on the Plan stage, with the number of steps listed in the title.

| Column | What it shows |
|---|---|
| **#** | The step number from the plan |
| **Name** | The object's name, or its source ID |
| **Plan** | The plan action, as stored: **create**, **update**, **skip**, **blocked** or **manual** |
| **Result** | What the run did with the step (below), or **—** if it hasn't reached it |
| **Details** | The step's message. Before the step runs: the plan's reason. When the step has the object's ID in the target: **Target *id*** under it (not on API Manager) |

| Result | Meaning |
|---|---|
| **running** | In progress |
| **created** | Created in the target |
| **updated** | It was in the target and the run topped it up (e.g. added missing roles) |
| **invited** | Access Management users: the invite was sent; they join when they accept |
| **skipped** | Not written: already in the target, not a create or update step, stopped, or a step it needs failed. **Details** says which |
| **failed** | The step failed. **Details** has the error |

Common messages:

| Details | Meaning |
|---|---|
| "*action*: *reason*" (e.g. "skip: Already in the target") | A step that doesn't write, recorded with its plan reason |
| "Not run: step #*n* failed" | A step it depends on failed, so it wasn't tried. It shows as **skipped** |
| "Not run: Execute was stopped by *who*" | The run was stopped before it reached this step |
| "Already in the target" | Found in the target when the step looked just before writing, so nothing was written |

Some tabs word these differently:

| Tab | Difference |
|---|---|
| Access Management | Already there: "Already in the target: *detail*" |
| Exchange | Already there: "already in *business group*" |
| Network Configurations | Skip steps show only their reason; blocked steps "Blocked: *reason*"; manual steps "Follow-up recorded: *reason*". "Not run: step #*n* failed" doesn't occur |

A message that starts with **Follow-up recorded:** shows in a **Follow-up** box: the step was written down for a
person to do, not run.

## A step's result {#step-result}

Select a step's row, once it has a result, to open its result on the right (**Esc** closes it). The row's message is
a summary; the result names what it counts.

| Part | What it shows |
|---|---|
| Title | The step number and name, the type and the run |
| Result and **Plan** | The result, as in the table, the plan action, and the step's message |
| **Where** | The object in the source and in the target, by name: "Root org › Business group / Environment". **Target id** and the plan's reason under it |
| **Done** sections | What the step wrote, by name: roles per business group and environment, members by email, scopes |
| **To do by hand** sections | What it couldn't do, why, and what to do about it. These are the step's Manual follow-up |
| **For your information** sections | Nothing to do now, for example people who get a role group when they accept their invite |

Steps from runs before this result was kept show "No details recorded for this step". Run them again for details.
So far only Access Management records them; see [A step's result](#access-management/execute-step-details) for what
each type lists. The session log has the same lines under each step.

## Stop after the current step {#stop}

While a run is going, **Stop after the current step** ends it cleanly. Confirm, and the button reads **Stopping after
the current step…** until it ends.

| | What happens |
|---|---|
| The step in progress | Finishes. A call already sent to the target can't be pulled back halfway |
| Steps not started | Not run. They show as **skipped**: "Not run: Execute was stopped by *who*" |
| Steps already done | Kept. Nothing is rolled back |
| Afterwards | What ran is synced again and its follow-ups are written (see [Follow-ups](#report/follow-ups) for what happens to the others) |
| The run | Ends as stopped. If the stop came during the last step, nothing is left to skip, so the run ends as it would have anyway. To finish the rest, re-plan and run again |

How soon it stops depends on the tab:

| Tab | Stops after |
|---|---|
| Access Management | The **type** in progress (e.g. all of its role groups): it creates a type in one batch |
| Exchange, API Manager, Anypoint MQ, Network Configurations | The **step** in progress |

## If the tool quits mid-run {#aborted}

If the tool closes or crashes during a run, the run can't go on. The next time the tool starts, it marks the run as
stopped before it finished ("Stopped before it finished (app closed?)…"). A run that nobody is running any more is
detected the same way when you open its Execute stage.

What ran before the quit stays in the target, but the run didn't get to read it again. To finish:

1. On Discover, sync the tab, so the tool sees what the run created.
2. **Re-plan**, then run again. What's already in the target is skipped, by the plan or by the step itself.

## Running again {#rerun}

After a run the plan has been used, so the line next to **Run plan** reads "The last run changed the target, so this
plan is out of date. Re-plan to run again." To run again (to retry failures, or finish a stopped run):

1. Fix what made steps fail: **Details** and the follow-ups say what.
2. On the Plan stage, select **↻ Re-plan**. The new plan is built from the last sync, which the run refreshed, so
   what's already there becomes a skip step. On Network Configurations the plan doesn't look at the target: the step
   finds the object at run time and skips it.
3. Run it.

A second run doesn't create anything twice: every step looks at the target before it writes, and skips what is
already there.

Re-plan is refused while a run is going (see [Build plan](#plan/build)).

## Follow-ups from a run {#follow-ups-raised}

At the end of a run (on Network Configurations, after each step), the tab writes a follow-up for each object that
still needs a person. Report shows its kind as:

| Kind (in Report) | Raised when | What to do (as written) |
|---|---|---|
| **Manual** | The plan step was manual, so the run didn't do it; or the step ran but left part of the work to do by hand | The plan's reason, or the part left over |
| **Blocked** | The plan step was blocked | The plan's reason |
| **Failed** | The step failed | "*error*. Fix it, then re-plan and run again." |
| **Failed** | The step wasn't run because a step it needs failed | "Not run: step #*n* failed. Fix that step, then re-plan and run again." |

On Network Configurations the texts are "*name*: *error*" and "*name*: *reason*" instead.

Each tab adds its own, e.g. API Manager's kinds (**New client credentials**, **Client provider** …, see [its chapter](#api-manager/report-codes)), or the MQ client app for each target environment. Its
chapter's **Execute** section lists them.

How follow-ups close by themselves, reopen and are resolved: see [Follow-ups](#report/follow-ups) and
[The Resolve dialog](#report/resolve). The open ones are also on the [Overview](#overview/follow-ups).

## Signing in again during a run {#sign-in-again}

The tool renews each session by itself with its refresh token. When a session can't be renewed (no refresh token, see
[Before you continue](#connect/check), or Anypoint rejected it) and expires during a run, the run **pauses** at the
step that failed, and a dialog opens over whatever page you're on: **Sign in to the *source* (or *target*) org
again**.

- The dialog says which run is paused and which org ID to sign in to. Sign in as a user of **the same org**, on the
  same control plane and with the same Connected App. A different org is refused, and the old session is kept.
- Nothing is lost. After you sign in, the dialog shows "Signed in — resuming the run…", the run tries the step it was
  on **once more** (Access Management: the whole type), and carries on. A retry can't create anything twice: the step
  looks at the target first.
- The run waits **45 minutes**. The dialog shows the time it gives up ("If nobody signs in by *time*, the run stops;
  the rest can be run again from Plan."). Then the step stays failed and the rest of the run is stopped: those steps
  show "Not run: Execute was stopped by the 45-minute sign-in wait". The run keeps its hold on the source org while
  it waits.
- Not on Network Configurations: there, a step whose session expired just fails (see
  [its chapter](#network-configurations/execute)).

The dialog uses the method that card signed in with (see [Ways to sign in](#connect/methods)):

| Button or field | When you see it | What it does |
|---|---|---|
| **Sign in with browser** | Browser sign-in | Opens Anypoint's sign-in page in your browser. The dialog says "Waiting for browser sign-in… finish signing in in the browser tab that opened." |
| **Sign in from the SSO portal** | Browser sign-in from a portal | Opens the portal. The dialog says "In the portal tab, open the Anypoint app and sign in. Once Anypoint has opened, select **Finish sign-in**." |
| **Finish sign-in** | Waiting for the portal | Completes the sign-in with the browser's Anypoint session |
| **Open sign-in page again**, **Open portal again** | Waiting for the browser or portal | Reopens the page, e.g. after you closed the tab |
| **Cancel sign-in** | Waiting for the browser or portal | Stops waiting for that sign-in ("Sign-in was cancelled" shows in red). The run stays paused: sign in again or stop it |
| **Username**, **Password**, **Client secret** and **Sign in** | Password sign-in | **Username** is filled in from your last sign-in; enter your password again. **Client secret** shows when the tool didn't keep it ("not saved, entered each session"). The button reads **Signing in…** while it works |
| **Stop run** | Always; greyed out once signed in or stopping | Stops the run, as **Stop after the current step**: the step stays failed and the rest isn't run. The dialog shows "Stopping the run…" |

If a sign-in fails, the reason shows in red in the dialog.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **Run plan** is greyed out | Hover over it for the reason, and see the table in [Running the plan](#run) |
| "Execute is already running" | This tab already has a run going, perhaps in another wave. Wait for it to end |
| **Stopping after the current step…** for a long time | The step in progress has to finish first; on Access Management, the whole type |
| "Finished with failures" or "Failed" | Read **Details** on the failed steps. For more, open the session log and change **All levels** to **Errors** (see [Reading a session's log](#overview/log-viewer)). Fix the cause, then [run again](#rerun) |
| A step is **skipped** with "Not run: step #*n* failed" | Step #*n* failed. Fix that one; this step runs in the next plan |
| "Stopped before it finished (app closed?)…" | The tool closed during the run. Sync, re-plan and run again (see [If the tool quits mid-run](#aborted)) |
| "Execute is running — stop it, or let it finish, before signing out" | You can't sign out during a run. Stop it, or wait |
| A step is still **failed** after you signed in again | The retry failed too. Read its **Details**, fix it, then re-plan and run again |
| "*source*: that sign-in is for org "*name*" (*id*), but the run needs org *id* — sign in as a user of that org" | You signed in to a different org in the sign-in-again dialog. Sign in as a user of the org ID it shows |

---
layout: default
title: "Operating model"
nav_order: 4
description: "Waves, the four stages, module order, follow-ups and working in parallel."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 5. Operating model: how a migration is run

A migration with the tool is a series of **waves**. Inside a wave, the operator works through the modules in order, and each module goes through the same four **stages**. What the tool can't finish becomes a **follow-up** for a person. This section explains each of these ideas and how they fit together (Diagrams 3, 4 and 5).

### 5.1 Org pair, waves and scope

**The org pair.** Every session starts by signing in to two orgs: the source on the left, the target on the right. The tool checks they are two different orgs by their **org ID** (two orgs can share a name). Everything the tool saves (waves, plans, runs, follow-ups, acknowledgements) belongs to that source and target pair.

**The snapshot.** The tool keeps its own copy of both orgs' business groups and environments, so lists open at once. It shows how old the copy is, turns amber after 24 hours, and can be refreshed at any time.

**Waves.** A migration takes days, so it is split into **waves**: named, saved pieces of work such as *Retail: Sandbox and Design*. An operator can leave a wave and come back to it over as many sessions as needed.

| **Part of a wave** | **What it means** |
| --- | --- |
| **Name and notes** | Unique for the org pair. Notes say who it is for or what's left |
| **Owner** | The source user who created it. It can't be changed |
| **Scope** | The business groups and environments it covers. Quick picks: **All Sandbox / Design**, **All Production**, a whole business group, or a business group with all its children |
| **Status** | **Open** while it is worked on. **Done** or **Archived** makes it read-only. A wave with open follow-ups can't be marked done or archived |

**What the scope does.** It filters every list, plan and run in the wave. Objects that live in a business group or environment (environments, Exchange assets, API instances, queues, networks) show only when their business group or environment is in scope. **Org-level** objects (teams, users, connected apps, trusted domains, API Manager client apps) belong to the whole org, so they always show. Changing a wave's scope marks its plans *Out of date*, so they are built again before they run.

**A pattern that works.**

- **Lower environments first.** The business groups you own, **All Sandbox / Design**. Run the modules in order.
- **Then Production**, in a wave of its own with the same business groups and **All Production**, so nothing done on lower environments can touch Production.

### 5.2 The four stages

Every module tab has the same four stages down its left side.

| **Stage** | **What it is for** | **Touches Anypoint** | **Result** |
| --- | --- | --- | --- |
| **Discover** | See what is in the source, what is already in the target, and choose what to migrate | Reads both orgs | A status per object, and the wave's selection |
| **Plan** | Turn the selection into an ordered list of steps, with a reason for each | Reads (Exchange and API Manager read both orgs again) | A saved plan: what will be created, updated, skipped, done by hand or is blocked |
| **Execute** | Run the plan against the target | **Writes to the target** | A run, with a result per step, and follow-ups |
| **Report** | Check what was done and what is left | Reads the tool's own records | Latest result per object, follow-ups, run history, exports |


<figure class="diagram" markdown="1">
<figcaption>Diagram 3. The four stages, with their loops</figcaption>

```mermaid
flowchart LR
    start(["Wave opened<br/>org pair signed in"]):::people

    subgraph D["1 · Discover"]
        d1["Sync: read both orgs"]:::tool
        d2["Compare and give<br/>each object a status"]:::tool
        d3["Select objects;<br/>acknowledge expected differences"]:::tool
        d1 --> d2 --> d3
    end

    subgraph P["2 · Plan"]
        p1["Build ordered steps:<br/>create · update · skip ·<br/>manual · blocked"]:::tool
        p2["Review blocked and<br/>manual steps"]:::tool
        p1 --> p2
    end

    subgraph E["3 · Execute"]
        e1["Confirm and run"]:::tool
        e2["Each step: check target,<br/>write, record"]:::target
        e3["Re-read what changed;<br/>raise follow-ups"]:::tool
        e1 --> e2 --> e3
    end

    subgraph R["4 · Report"]
        r1["Latest results,<br/>run history,<br/>consolidated report"]:::tool
        r2["Work the follow-ups;<br/>export CSV / JSON"]:::people
        r1 --> r2
    end

    start --> D --> P --> E --> R

    P -.->|"Out of date: selection, scope<br/>or synced data changed → Re-plan"| P
    R -.->|"Fix the cause → sync,<br/>re-plan, run again"| D
    E -.->|"Blocked steps freed by an<br/>earlier module → re-plan"| P
    R -->|"No open follow-ups"| done(["Mark the wave done"]):::people

    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef people fill:#FFF4D1,stroke:#BF8700,color:#4D3600
```

</figure>


**Discover: what is there, and what is left**

A **sync** reads the module's objects from both orgs into the tool and compares each source object with its **counterpart** in the target (how counterparts are found is in §6.5). With auto-sync on, opening a business group or environment refreshes it when the tool's copy is more than ten minutes old.

Each object then has one status:

| **Status** | **Meaning** |
| --- | --- |
| **Not migrated** | No counterpart in the target yet |
| **Differs** | A counterpart exists, but some compared fields don't match, or it still has open follow-ups |
| **Migrated** | The counterpart exists and matches. **Migrated (acknowledged)**: its differences were accepted. **Invited**: a user's invite was sent |
| **Failed** | The last attempt to migrate it failed |
| **Skipped / manual** | The tool doesn't migrate it; it is done by hand |

By default the tables show **Not migrated** and **Differs**: what is left to do. The operator opens any row to see its source and target side by side, field by field.

**Acknowledging a difference.** Some differences are expected: Gov Cloud Plus is a different platform, so a business group's entitlements may differ by design. The operator can **acknowledge** them, with a reason. The object then counts as migrated, and the acknowledgement records who accepted what and why. It holds only while later syncs find the **same** set of differing fields: if a new field starts to differ, the object goes back to *Differs* for a fresh look. An acknowledgement belongs to the org pair, so it shows in every wave between the two orgs.

**Selecting.** The operator ticks what to migrate. Ticks are saved to the wave at once and survive closing the tool. There is no need to tick dependencies (an asset's dependencies, a queue's dead-letter queue): the plan adds them.

**Plan: what will happen, before it happens**

The plan turns the selection into **steps**, one per object to create or update, in the order they must run. One selected object can need several steps: an API instance brings its tiers, policies and contracts; an exchange brings its bindings and bound queues.

Every step has one **action**, and a **Why** that explains it:

| **Action** | **What Execute does with it** |
| --- | --- |
| **Create** | Creates the object in the target (on Exchange: publishes the version) |
| **Update** | The object is in the target; the run brings it in line (e.g. adds missing roles) |
| **Skip** | Nothing: already there, the difference was acknowledged, or another step covers it |
| **Manual** | Doesn't run it: the tool can't do it. It becomes a follow-up |
| **Blocked** | Doesn't run it: something must happen first (e.g. its business group isn't in the target yet). Fix that, then re-plan |

The operator reviews each **Blocked** and **Manual** step, fixes what can be fixed, and selects **↻ Re-plan**: building a plan never writes anything, so it can be repeated as often as needed.

**Out of date.** The plan remembers what it was built from. If the selection, the scope or the synced objects change afterwards (including when a run changes the target), the plan shows *Out of date* and can't run until it is built again. This makes sure what runs is always what was last reviewed.

**Execute: running the plan**

The operator selects **Run plan**, reads a confirmation that says what will be written and what can't be changed afterwards, and starts the run.

- Steps run **one after another, in plan order**. A step whose prerequisite failed in this run isn't tried.
- Each step **checks the target just before writing**. If the object is already there, nothing is written.
- The run goes on in the background: the operator can move around the tool and come back.
- The operator can **stop after the current step**. Nothing already done is undone.
- When the run ends, the module reads again what it changed, so Discover shows the new state, and writes a follow-up for each object that still needs a person.

Only one run of a module can go on at a time in the app, and nobody can sign out while one is running.

**Report: what was done, and what is left**

| **Part** | **What it gives** |
| --- | --- |
| **Summary** | How many objects are done, failed and skipped, how many follow-ups are open, and how many runs there were |
| **Latest result per object** | The newest real result for every object the wave's runs touched. A later skip doesn't hide an earlier *created* |
| **Follow-ups** | What is left for people, with **Resolve** |
| **Runs** | Every run, with who started it, how it ended and each step's result |
| **Consolidated report** | Every object in the wave's scope, selected or not, with its current state, its plan step and its last result: the view to reconcile source with target |
| **Module tables** | New client ids (Access Management connected apps, API Manager client apps), to hand over |
| **Exports** | JSON and CSV files of all of the above (§9.4) |

### 5.3 Module order and dependencies


<figure class="diagram" markdown="1">
<figcaption>Diagram 4. Module order and dependencies</figcaption>

```mermaid
flowchart LR
    am["1 · Access Management<br/>business groups, environments,<br/>teams, role groups, users,<br/>connected apps, trusted domains"]:::tool
    ex["2 · Exchange<br/>asset versions"]:::tool
    apim["3 · API Manager<br/>API instances, policies,<br/>contracts, groups, client apps"]:::tool
    mq["Anypoint MQ<br/>queues, exchanges"]:::tool
    net["Network Configurations<br/>VPC → Private Space"]:::tool

    am -->|"needed by"| ex
    ex -->|"needed by"| apim
    am -->|"needed by"| apim
    am -->|"needed by"| mq
    am -->|"needed by"| net

    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef hold fill:#F2F2F2,stroke:#8C8C8C,color:#555555,stroke-dasharray: 5 5
```

</figure>


The modules depend on each other, so they run in a fixed order (Diagram 4):

- **Access Management first.** Every other module places its objects in the business groups and environments it creates. Until a business group or environment is in the target, their steps are **blocked**.
- **Exchange before API Manager.** An API instance needs its Exchange asset version in the target, and a custom policy needs its policy template.
- **Anypoint MQ and Network Configurations** need only Access Management, and can run in any order after it.

After each module, the next one is synced and re-planned so that steps which were blocked can now run. Running a module out of order isn't harmful: its steps are simply blocked, with a reason naming the module to run first.

### 5.4 Follow-ups: the handoff to people

A **follow-up** is a work item the tool couldn't do: an identity provider setting, a secret to hand over, a proxy to deploy, a VPN device to reconfigure. It is how the tool makes sure nothing is quietly left undone.

**Where they come from.** Execute raises them at the end of a run, one per object and reason:

| **Kind** | **Raised when** |
| --- | --- |
| **Manual** | The tool can't do the step, or did it only in part |
| **Blocked** | The step couldn't run until something else is fixed |
| **Failed** | The step failed, or didn't run because a step it needed failed |
| **Module kinds** | API Manager has its own, e.g. **New client credentials**, **Proxy to deploy or check**, **Settings not copied**, **Mule 3 API** |

Each says **what to do**, in plain words, e.g. *Create a client app in the target environment's Anypoint MQ, then give the apps that use these queues its client id and secret*.

**Where they are seen.** On the **Overview** (every open follow-up of the wave, across modules), on the object's row in **Discover** (an object with open follow-ups shows as *Differs*), and on each module's **Report**.

**How they close.**

| **Closed by** | **When** |
| --- | --- |
| **A person** | Selects **Resolve** and types what they did. The reason is required and kept |
| **A later run** | The run does the object's step with nothing left over |
| **A sync** | It finds the object migrated with no differences (Failed and Blocked follow-ups; Manual ones stay open) |
| **An acknowledgement** | The object's differences are accepted on Discover |

A later run that hits the same problem **reopens** a resolved follow-up, and every change is kept in its history (raised, updated, reopened, resolved: when, by whom, in which run). Because a wave can't be marked done while any follow-up is open, follow-ups double as the wave's **completion checklist**.


<figure class="diagram" markdown="1">
<figcaption>Diagram 9. Follow-up lifecycle</figcaption>

```mermaid
stateDiagram-v2
    direction LR
    state "Open" as Open
    state "Resolved" as Resolved

    [*] --> Open: raised by a run (manual, blocked, failed, partial work) or a sync
    Open --> Open: updated by a later run (new details, history kept)
    Open --> Resolved: a person resolves it, with a reason
    Open --> Resolved: a later run does the work
    Open --> Resolved: a sync finds it done
    Open --> Resolved: the object's differences are acknowledged
    Resolved --> Open: reopened when a later run hits the same problem
    Resolved --> [*]: wave marked done (no follow-ups open)

    note right of Open
        Kinds: Manual, Blocked, Failed,
        and API Manager's own kinds
        (D1, D2, D4, D5, D7, D11, other).
        Every change is kept in its history.
    end note
```

</figure>


### 5.5 Several operators working in parallel

A migration can be shared. People who own different business groups can each run their own waves, on their own machines, against the same org pair.

- **Inside one app**, a module runs one plan at a time, in any wave. A second run of the same module is refused.
- **Across machines**, the tool can't see runs started elsewhere, even against the same source org. Operators agree who runs which module, on which source org, and when.
- **Waves don't overlap by design.** Splitting by business group and by environment type (lower versus Production) keeps operators out of each other's way.
- **Re-running is safe.** A later run, by anyone, finds what an earlier run created and skips it. Two runs at the *same moment* on the same objects aren't guarded against, which is why the agreement above matters.
{% endraw %}

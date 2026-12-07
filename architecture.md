---
layout: default
title: "Architecture"
nav_order: 5
description: "Functional architecture: components, sign-in, data flow, matching and state models."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 6. Functional architecture

This section describes the tool's building blocks and how they work together, at a functional level. It names no technologies: what matters for an architecture review is where the tool runs, what it talks to, what it keeps, and how its parts divide the work.

### 6.1 System context


<figure class="diagram" markdown="1">
<figcaption>Diagram 1. System context</figcaption>

```mermaid
flowchart LR
    operator(["Migration operator"]):::people
    receivers(["People who receive follow-ups<br/>(API, network, identity, app teams)"]):::people

    subgraph machine["Operator's machine"]
        tool["GovCloud Migration Tool"]:::tool
        store[("Local data file<br/>waves, plans, runs,<br/>follow-ups, logs<br/>no secrets")]:::tool
        browser["Operator's browser<br/>(SSO and MFA)"]:::people
    end

    subgraph src["Source: Gov Cloud"]
        srcCA["Connected App"]:::source
        srcOrg["Source org<br/>business groups, environments,<br/>each module's objects"]:::source
    end

    subgraph tgt["Target: Gov Cloud Plus"]
        tgtCA["Connected App"]:::target
        tgtOrg["Target org<br/>business groups, environments,<br/>each module's objects"]:::target
    end

    operator -->|"sign-in, selections,<br/>decisions, resolve notes"| tool
    tool <-->|"saves and loads"| store
    tool -->|"opens sign-in page"| browser
    browser -->|"returns to the tool on<br/>the loopback address"| tool
    tool -->|"signs in through"| srcCA
    tool -->|"signs in through"| tgtCA
    srcCA --> srcOrg
    tgtCA --> tgtOrg
    srcOrg -->|"read only"| tool
    tool <-->|"read to compare and check;<br/>written only by Execute"| tgtOrg
    tool -->|"exports, follow-up lists,<br/>new client ids, network blueprint"| receivers

    classDef source fill:#DCEBFF,stroke:#1F6FEB,color:#0B2A55
    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef people fill:#FFF4D1,stroke:#BF8700,color:#4D3600
```

</figure>


The tool runs entirely on the operator's machine .

| **Party** | **Role** | **What passes between it and the tool** |
| --- | --- | --- |
| **Migration operator** | Runs the tool | Sign-in details, selections, decisions, resolve notes |
| **Source org: Gov Cloud** | Read | Its business groups, environments and each module's objects. Nothing is written to it |
| **Target org: Gov Cloud Plus** | Read and written | Read to compare and to check before each write; written only by Execute |
| **Connected App in each org** | The door the tool signs in through | Client id and secret, entered each session |
| **Operator's browser and the org's SSO** | Browser sign-in, with SSO and MFA as in Anypoint | The sign-in page; Anypoint returns to the tool on the machine's own loopback address |
| **Local data file** | The tool's memory between sessions | Waves, plans, runs, follow-ups, logs. No secrets |
| **People who receive follow-ups** | Finish what the tool can't | Exported reports, follow-up lists, new client ids, the network blueprint |

There is no server of the tool's own, no shared database, and no third party: calls go straight from the machine to the two Anypoint control planes.

### 6.2 Logical components

The tool is made of shared services that every module uses, plus one **module adapter** per platform area that knows that area's objects.


<figure class="diagram" markdown="1">
<figcaption>Diagram 2. Logical components</figcaption>

```mermaid
flowchart TB
    subgraph L1["Presentation"]
        ui["Workspace screens<br/>Discover · Plan · Execute · Report"]:::tool
        guide["In-app guide"]:::tool
    end

    subgraph L2["Shared services"]
        auth["Sign-in and<br/>session manager"]:::tool
        wave["Workspace and<br/>wave manager"]:::tool
        disc["Discovery and<br/>comparison"]:::tool
        plan["Planner"]:::tool
        exec["Executor"]:::tool
        fu["Follow-up tracker"]:::tool
        rep["Reporting and export"]:::tool
        log["Activity log<br/>(masked)"]:::tool
    end

    subgraph L3["Module adapters"]
        am["Access Management"]:::tool
        ex["Exchange"]:::tool
        apim["API Manager"]:::tool
        mq["Anypoint MQ"]:::tool
        net["Network Configurations"]:::tool
    end

    subgraph L4["Local store"]
        db[("Single local data file")]:::tool
    end

    subgraph L5["External orgs"]
        src["Source: Gov Cloud"]:::source
        tgt["Target: Gov Cloud Plus"]:::target
    end

    ui --> wave
    ui --> disc
    ui --> plan
    ui --> exec
    ui --> rep
    guide -.-> ui

    disc --> plan --> exec
    exec --> fu
    disc --> fu
    fu --> rep
    exec --> rep

    disc --> L3
    plan --> L3
    exec --> L3

    L2 --> db
    auth --> src
    auth --> tgt
    L3 -->|"read"| src
    L3 -->|"read and write"| tgt
    log -.-> db

    classDef source fill:#DCEBFF,stroke:#1F6FEB,color:#0B2A55
    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef hold fill:#F2F2F2,stroke:#8C8C8C,color:#555555,stroke-dasharray: 5 5
```

</figure>


| **Component** | **What it does** |
| --- | --- |
| **Sign-in and session manager** | Signs in to the two orgs with the method each card uses; renews each session every hour; revokes tokens on sign-out or quit; pauses a run and asks for a new sign-in when a session can't be renewed |
| **Workspace and wave manager** | Holds the org pair, the snapshot of business groups and environments, the waves and their scope; remembers, on this machine, the last wave used for each org pair and the tab and stage in each wave |
| **Discovery and comparison** | Reads each module's objects from both orgs, pairs each source object with its counterpart, compares the chosen fields, and gives each object its status. Handles acknowledgements and rechecks |
| **Planner** | Turns a wave's selection into ordered steps: adds dependencies, picks each step's action and reason, blocks what can't run yet, and records what the plan was built from so it can tell when it is out of date |
| **Executor** | Runs a plan step by step against the target: check, write, record. Holds one run per module at a time, stops cleanly on request, re-reads what it changed afterwards |
| **Follow-up tracker** | Raises, updates, closes and reopens follow-ups from runs, syncs and acknowledgements; keeps their history; keeps a wave from closing while any are open |
| **Reporting and export** | Builds the latest results, the run history and the consolidated report; writes JSON and CSV exports |
| **Activity log** | Records every session, stage and call to Anypoint, masking secrets before anything is stored |
| **Local store** | Keeps all of the above on the machine between sessions |
| **In-app guide** | A guide beside every page, opening at the section for the field or stage in view |
| **Module adapters** | Access Management, Exchange, API Manager, Anypoint MQ, Network Configurations. Each one supplies how its objects are read, matched and compared, which steps they need and in what order, and what each step does in the target |

Because the services are shared, every module behaves the same way for the operator: the same stages, statuses, actions, follow-ups and reports.

### 6.3 Connecting to the two orgs

The tool signs in to each org through a **Connected App** that an org admin creates once. Everyone who runs the tool against that org uses the same app.


<figure class="diagram" markdown="1">
<figcaption>Diagram 6. Signing in, and signing in again during a run</figcaption>

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operator
    participant Tool as Migration Tool
    participant Br as Browser (SSO, MFA)
    participant CA as Connected App (org)
    participant Org as Anypoint org

    Note over Op,Org: Once per card: source (Gov Cloud) and target (Gov Cloud Plus)
    Op->>Tool: Control plane, client id and secret
    alt Browser sign-in
        Tool->>Br: Open the org's sign-in page
        Br->>CA: User signs in (SSO, MFA)
        CA-->>Tool: Code, returned to 127.0.0.1 loopback
        Tool->>CA: Exchange code for tokens
    else Advanced (password) sign-in
        Tool->>CA: Username and password
    end
    CA-->>Tool: Access token (+ refresh token)
    Tool->>Org: Read org ID and user
    Tool-->>Op: Card shows org ID: operator checks it

    loop Every hour
        Tool->>CA: Renew session with refresh token
        CA-->>Tool: New access token
    end

    rect rgb(255, 244, 209)
        Note over Tool,Org: During a run, the session can't be renewed
        Tool->>Tool: Pause the run (up to 45 minutes)
        Tool-->>Op: Ask to sign in again
        Op->>Tool: Signs in again
        Tool->>Org: Check it is the same org
        alt Same org
            Tool->>Org: Retry the step once, then carry on
        else Different org, or no sign-in in time
            Tool->>Tool: Refuse, or stop the run
        end
    end

    Op->>Tool: Sign out, or quit
    Tool->>CA: Revoke tokens
    Note over Tool: No secrets or tokens kept on disk
```

</figure>


Diagram shows the sign-in sequence.

| **Method** | **When it is used** | **Connected App needed** |
| --- | --- | --- |
| **Sign in with browser (default)** | The control plane offers browser sign-in. SSO and MFA work as they do in Anypoint | An app that acts on behalf of a user, with the **Authorization Code** and **Refresh Token** grants |
| **Sign in from the SSO portal** | The org signs in only from a portal tile (e.g. Okta, Entra) | The same browser app |
| **Advanced: username and password** | The control plane doesn't offer browser sign-in | A separate app with the **Password** and **Refresh Token** grants |

How a session works:

- **The browser does the sign-in.** The tool opens Anypoint's sign-in page in the operator's own browser, and Anypoint sends the result back to the tool on the machine's loopback address (127.0.0.1), never to an outside address.
- **Each session renews itself every hour** with a refresh token. This needs the Refresh Token grant and the **Background Access** scope on the Connected App; without them the operator signs in again every hour.
- **The tool acts as the user.** The app's **Full Access** scope doesn't add rights: the tool can only do what the signed-in user may do in that org.
- **The right org is enforced.** The two cards must be on different org IDs, and a new sign-in during a paused run is refused if it is for a different org.

### 6.4 Data flow through the stages

| **Stage** | **Reads** | **Writes** |
| --- | --- | --- |
| **Discover** | Both orgs, for the wave's scope | The tool's copy of the objects, their pairing, their compared fields and their status |
| **Plan** | The tool's copy. Exchange also reads each version's dependencies from both orgs; API Manager reads policies, tiers and contracts | A saved plan for the module and wave, with what it was built from |
| **Execute** | The plan; the source for each object's details; the target just before each write | **The target org**. Then each step's result, a fresh read of what changed, and follow-ups, all in the tool |
| **Report** | The tool's own records | Export files, when asked |

The target is written in **one place only**: Execute. Everything else reads, and keeps its results in the tool.

### 6.5 How objects are matched in the target

To know whether something is "already there", the tool pairs each source object with a **counterpart** in the target. Pairing is by name or id, never by guesswork, and it is layered:

- **Business groups** are the backbone. The root org is paired with the target's root; every other business group with the target business group of the same name.
- **Environments** are paired by name inside the paired business group.
- **Each module's objects** are paired inside the paired business group or environment, by their own key:

| **Module** | **Paired by** |
| --- | --- |
| **Access Management** | Name (business groups, environments, teams, role groups, connected apps); email (users); the domain (trusted domains) |
| **Exchange** | Asset id |
| **API Manager** | Exchange asset id, version and label (API instances); policy and label (automated policies); group name and label (API groups); name (client apps) |
| **Anypoint MQ** | Name, case included, in the same region |
| **Network Configurations** | Not paired: the target isn't read. At run time a Private Space or VPN of the same name is found and left alone |

**What this means in practice.** Names are the contract between the two orgs. An object renamed in the target, a user with another email, or an asset with another id looks *Not migrated*, and a run would create a second one. Agree on names before migrating, and avoid renaming in the target during the migration.

### 6.6 State models

Four things have a state: an object in Discover, a plan step, a run, and a follow-up (Diagrams 8 and 9).


<figure class="diagram" markdown="1">
<figcaption>Diagram 8. Object status in Discover</figcaption>

```mermaid
stateDiagram-v2
    direction LR
    state "Not migrated" as NotMigrated
    state "Differs" as Differs
    state "Migrated" as Migrated
    state "Migrated (acknowledged)" as Acked
    state "Invited" as Invited
    state "Failed" as Failed
    state "Skipped / manual" as Manual

    [*] --> NotMigrated: sync finds no counterpart
    [*] --> Migrated: counterpart matches
    [*] --> Differs: counterpart has differing fields

    NotMigrated --> Migrated: run creates it
    NotMigrated --> Invited: run invites the user
    NotMigrated --> Failed: last attempt failed
    NotMigrated --> Manual: tool can't do it

    Invited --> Migrated: user accepts
    Invited --> NotMigrated: invite expired or cancelled

    Differs --> Migrated: run updates it
    Differs --> Acked: operator acknowledges, with a reason
    Acked --> Differs: set of differing fields changes

    Failed --> Migrated: cause fixed, run again
    Migrated --> Differs: someone changes source or target
```

</figure>


**Object (Discover).** *Not migrated → Migrated* when a run creates it; *Differs* when compared fields don't match; *Migrated (acknowledged)* when the differences are accepted, until the set of differing fields changes; *Failed* when the last attempt failed.

**Plan step.** One action, fixed when the plan is built: create, update, skip, manual or blocked.

**Step result (in a run).**

| **Result** | **Meaning** |
| --- | --- |
| **created / updated** | Written to the target |
| **invited** | A user's invite was sent (Access Management) |
| **skipped** | Not written: already there, not a create or update step, stopped, or a step it needs failed |
| **failed** | The step failed; the details hold the error |

**Run.**

| **Run status** | **Meaning** |
| --- | --- |
| **succeeded** | No step failed |
| **partial** | Some steps failed, others were done |
| **failed** | Steps failed and none was done, or the run couldn't go on |
| **stopped** | Someone stopped it, or nobody signed in again in time |
| **aborted** | The tool closed while it ran |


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


**Follow-up.** *Open → Resolved* (by a person, a later run, a sync or an acknowledgement), and *Resolved → Open* again if a later run hits the same problem.

### 6.7 What the tool keeps locally

| **Kept on the machine** | **Never kept** |
| --- | --- |
| Per sign-in card: the control plane, client id, sign-in method and SSO portal link | Passwords |
| The snapshot of both orgs' business groups and environments | Client secrets: the tool's own, the source apps', and the new ones the target makes |
| Each module's synced objects, pairing and comparison | Access and refresh tokens |
| Waves, scopes and selections | VPN pre-shared keys, keys and certificate bodies (dropped when the source is read) |
| Plans, runs and step results |  |
| Follow-ups and their history; acknowledgements and their reasons |  |
| Session logs (masked) |  |
| The last wave, tab and stage used, and the auto-sync setting |  |

All of this is in a single local data file. It holds org names, object names, user names and emails, so the machine and the file should be treated as sensitive work data.


## 6.8 More diagrams

<figure class="diagram" markdown="1">
<figcaption>Diagram 10. Conceptual data model</figcaption>

```mermaid
erDiagram
    ORG_PAIR ||--o{ WAVE : "has"
    ORG_PAIR ||--o{ SESSION : "signed in through"
    ORG_PAIR ||--o{ CATALOG_OBJECT : "synced objects"
    ORG_PAIR ||--o{ ACKNOWLEDGEMENT : "holds"
    WAVE ||--o{ SCOPE_ITEM : "covers"
    WAVE ||--o{ SELECTION : "ticks"
    SELECTION }o--|| CATALOG_OBJECT : "selects"
    ACKNOWLEDGEMENT }o--|| CATALOG_OBJECT : "accepts differences of"
    WAVE ||--o{ PLAN : "per module"
    PLAN ||--o{ STEP : "ordered"
    STEP }o--o{ STEP : "runs after"
    STEP }o--|| CATALOG_OBJECT : "acts on"
    PLAN ||--o{ RUN : "executed as"
    RUN ||--o{ STEP_RESULT : "records"
    STEP_RESULT }o--|| STEP : "result of"
    WAVE ||--o{ FOLLOW_UP : "tracks"
    FOLLOW_UP }o--|| CATALOG_OBJECT : "about"
    FOLLOW_UP ||--o{ FOLLOW_UP_EVENT : "history"
    RUN ||--o{ FOLLOW_UP_EVENT : "raises or closes"
    SESSION ||--o{ LOG_ENTRY : "masked log"

    ORG_PAIR {
        string source_org "Gov Cloud"
        string target_org "Gov Cloud Plus"
        string snapshot "business groups and environments"
    }
    WAVE {
        string name
        string owner
        string notes
        string status "open, done, archived"
    }
    SCOPE_ITEM {
        string business_group
        string environment
    }
    CATALOG_OBJECT {
        string module
        string type
        string name
        string status "Discover status"
        string counterpart "target match"
    }
    ACKNOWLEDGEMENT {
        string differing_fields
        string reason
    }
    PLAN {
        string module
        string built_from "for the out-of-date check"
    }
    STEP {
        string action "create, update, skip, manual, blocked"
        string reason
    }
    RUN {
        string status "succeeded, partial, failed, stopped, aborted"
    }
    STEP_RESULT {
        string result "created, updated, invited, skipped, failed"
        string details
    }
    FOLLOW_UP {
        string kind
        string state "open, resolved"
    }
    FOLLOW_UP_EVENT {
        string event "raised, updated, resolved, reopened"
        string by "person, run, sync, acknowledgement"
    }
    SESSION {
        string control_plane
        string client_id
        string method "browser or password"
    }
    LOG_ENTRY {
        string stage
        string call "masked"
    }
```

</figure>

<figure class="diagram" markdown="1">
<figcaption>Diagram 11. What becomes what in the target</figcaption>

```mermaid
flowchart LR
    subgraph S["Source: Gov Cloud"]
        s1["Business groups, environments,<br/>teams, role groups, users,<br/>connected apps, trusted domains"]:::source
        s2["Exchange asset versions<br/>files, dependencies, tags"]:::source
        s3["API instances, SLA tiers,<br/>policies, contracts,<br/>automated policies, API groups,<br/>client apps"]:::source
        s4["MQ queues and<br/>dead-letter queues,<br/>exchanges and bindings"]:::source
        s5["CloudHub 1.0 VPC<br/>network, firewall, DNS, VPNs"]:::source
    end

    subgraph T["Target: Gov Cloud Plus"]
        t1["Same structure created;<br/>users invited"]:::target
        t2["Same versions published"]:::target
        t3["API instances configured;<br/>client apps with new credentials"]:::target
        t4["Same queues and exchanges,<br/>per region"]:::target
        t5["CloudHub 2.0 Private Space<br/>network, firewall, DNS, VPNs"]:::target
    end

    subgraph M["Left to people"]
        m1["Identity provider, root org settings,<br/>new secrets, invite acceptance"]:::hold
        m2["Files over 500 MB,<br/>refused tags or status"]:::hold
        m3["Proxy deployment, Mule 3,<br/>TLS contexts, secret policy values"]:::hold
        m4["Messages, MQ client apps"]:::hold
        m5["VPN remote devices, routes, peering,<br/>load balancer cutover, allowlists,<br/>TLS certificates, Transit Gateways"]:::hold
    end

    s1 -->|"Access Management"| t1
    s2 -->|"Exchange"| t2
    s3 -->|"API Manager"| t3
    s4 -->|"Anypoint MQ"| t4
    s5 ==>|"Network Configurations<br/>changes kind"| t5

    t1 -.-> m1
    t2 -.-> m2
    t3 -.-> m3
    t4 -.-> m4
    t5 -.-> m5

    classDef source fill:#DCEBFF,stroke:#1F6FEB,color:#0B2A55
    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef hold fill:#F2F2F2,stroke:#8C8C8C,color:#555555,stroke-dasharray: 5 5
```

</figure>

<figure class="diagram" markdown="1">
<figcaption>Diagram 13. How a plan picks each step's action</figcaption>

```mermaid
flowchart TB
    start(["Object ticked in Discover"]):::tool
    q1{"Status in Discover?"}
    q2{"Is what it needs<br/>(business group, environment,<br/>dependency) in the target<br/>or in this plan?"}
    q3{"Can the tool change<br/>the differing fields?"}
    q4{"Can the tool<br/>create this kind<br/>of object?"}

    create(["CREATE<br/>Not in the target"]):::go
    update(["UPDATE<br/>Execute adds what is missing"]):::go
    skip(["SKIP<br/>Already in the target, invited,<br/>or differences acknowledged"]):::skip
    manual(["MANUAL<br/>Becomes a follow-up"]):::manual
    blocked(["BLOCKED<br/>Fix what it needs, then re-plan"]):::blocked

    start --> q1
    q1 -->|"Migrated · Invited ·<br/>Migrated (acknowledged)"| skip
    q1 -->|"Not migrated"| q4
    q1 -->|"Differs"| q3
    q4 -->|"No"| manual
    q4 -->|"Yes"| q2
    q2 -->|"Yes"| create
    q2 -->|"No"| blocked
    q3 -->|"Yes"| update
    q3 -->|"No"| manual

    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef go fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef skip fill:#F2F2F2,stroke:#8C8C8C,color:#555555
    classDef manual fill:#FFF4D1,stroke:#BF8700,color:#4D3600
    classDef blocked fill:#FFE3E3,stroke:#CF222E,color:#5C0B10
```

</figure>
{% endraw %}

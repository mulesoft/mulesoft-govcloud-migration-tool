# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.

---

## Diagram 1. System context

**Purpose.** Who and what the tool talks to. The tool runs on the operator's machine; there is no server of its own.

**Note for Gemini.** Draw the operator's machine as one large purple boundary holding the tool and its local data
file. Source org on the left (blue), target org on the right (green), people at the top and bottom (amber). Make the
"read only" arrow to the source visibly one-way.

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 2. Logical components

**Purpose.** The shared services every module uses, the module adapters, the local store, and the two orgs.

**Note for Gemini.** Layered architecture, top to bottom: presentation, shared services, module adapters, local
store, external orgs. Draw each layer as a horizontal band.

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.

## Diagram 3. The four stages, with their loops

**Purpose.** How one module moves through Discover, Plan, Execute and Report, and the loops back when something
changes or is left over.

**Note for Gemini.** Four large stage boxes in a row, left to right. Draw the loop arrows underneath as curved
arrows back to earlier stages, labelled. Show "Out of date" as a small amber warning badge on the Plan stage.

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

---


# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.

## Diagram 4. Module order and dependencies

**Purpose.** Which module must run before which. Access Management first; Exchange before API Manager; Anypoint MQ
and Network Configurations need only Access Management.

**Note for Gemini.** Dependency graph with Access Management as the foundation on the left. Label the arrows "needed by".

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.

## Diagram 5. Rollout playbook

**Purpose.** The recommended phases of a migration programme, from preparation to close-out (§12).

**Note for Gemini.** A horizontal timeline of six chevrons. Under each chevron, list its activities as short
bullets. Don't add dates or durations. The loop from Validate back to the lower-environment wave is a thin dashed
arrow.

```mermaid
flowchart LR
    p0["Phase 0 · Prepare<br/>───────────<br/>Connected Apps in both orgs<br/>Operator permissions<br/>Target identity provider<br/>Wave plan and owners<br/>Naming freeze<br/>Network readiness"]:::people
    p1["Phase 1 · Lower-environment wave<br/>───────────<br/>Access Management<br/>→ Exchange<br/>→ API Manager<br/>→ Anypoint MQ<br/>→ Network Configurations"]:::tool
    p2["Phase 2 · Validate<br/>───────────<br/>Users accept invites<br/>New client credentials handed over<br/>Proxies deployed<br/>App teams test"]:::people
    p3["Phase 3 · Production wave<br/>───────────<br/>Same module order<br/>Architect review of each plan"]:::tool
    p4["Phase 4 · Cutover<br/>───────────<br/>VPN keys and tunnels<br/>Allowlists before DNS<br/>Load balancer DNS<br/>Consumers switch credentials<br/>MQ messages with app cutover"]:::target
    p5["Phase 5 · Close-out<br/>───────────<br/>Resolve every follow-up<br/>Export reports as evidence<br/>Mark waves done, archive<br/>Retire Connected Apps"]:::people

    p0 --> p1 --> p2 --> p3 --> p4 --> p5
    p2 -.->|"lessons learned"| p1

    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef people fill:#FFF4D1,stroke:#BF8700,color:#4D3600
```

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.

## Diagram 6. Signing in, and signing in again during a run

**Purpose.** How the tool signs in through each org's Connected App, keeps the session alive, recovers when a session
can't be renewed mid-run, and revokes tokens at the end.

**Note for Gemini.** Sequence diagram with five lifelines. Shade the "pause" block amber. Show that the same flow runs
once for the source card and once for the target card (a small "× 2" badge on the first block is enough).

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

---
# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 7. One Execute step

**Purpose.** What happens for each step of a run, and after the run: check the target, write, record, then re-read
and raise follow-ups. This is why a re-run never creates a duplicate.

**Note for Gemini.** Sequence diagram. Highlight the "check target first" message; it is the key safety point.
Colour the target lifeline green and the local store purple.

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operator
    participant Ex as Executor
    participant Tgt as Target org (Gov Cloud Plus)
    participant Src as Source org (Gov Cloud)
    participant St as Local store
    participant Fu as Follow-up tracker

    Op->>Ex: Confirm and run the plan
    Ex->>St: Record run started

    loop Each step, in plan order
        alt Step is skip, manual or blocked
            Ex->>St: Record skipped (manual and blocked raise follow-ups)
        else A step it needs failed, or a stop was asked
            Ex->>St: Record skipped
        else Create or update
            Ex->>Tgt: Check the target first
            alt Already there
                Ex->>St: Record skipped: already in the target
            else Not there, or differs
                opt Needs source content (e.g. files)
                    Ex->>Src: Read
                end
                Ex->>Tgt: Write
                alt Accepted
                    Ex->>St: Record created / updated / invited
                else Refused
                    Ex->>St: Record failed, with the error
                end
            end
        end
    end

    Ex->>Tgt: Re-read what changed
    Ex->>St: Update object statuses
    Ex->>Fu: Raise follow-ups for failed, manual, blocked and partial work
    Fu->>Fu: Close follow-ups the run fixed
    Ex->>St: Record run status (succeeded · partial · failed · stopped)
    Ex-->>Op: Results shown on Report
```

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 8. Object status in Discover

**Purpose.** The status each object can have on Discover, and what moves it from one to another.

**Note for Gemini.** State diagram. Colour Not migrated grey, Differs amber, Migrated and Migrated (acknowledged)
green, Invited light green, Failed red, Skipped / manual grey dashed.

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 9. Follow-up lifecycle

**Purpose.** How a follow-up opens, changes, closes and reopens, and who or what can close it.

**Note for Gemini.** State diagram with two main states (Open, Resolved). List the four ways to close as labelled
arrows. Add a side panel listing the follow-up kinds: Manual, Blocked, Failed, and API Manager's own kinds.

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 10. Conceptual data model

**Purpose.** What the tool keeps and how the pieces relate. **Conceptual only**: it explains the ideas, not how the
data file is laid out.

**Note for Gemini.** Entity-relationship diagram. Group entities into three bands: workspace (org pair, wave, scope,
selection, session), catalogue (catalog object, acknowledgement), and work (plan, step, run, step result, follow-up,
follow-up event, log entry). Add a footer: "Conceptual model. No secrets or tokens are stored."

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 11. What becomes what in the target

**Purpose.** For each module, what the tool reads in Gov Cloud and what it creates in Gov Cloud Plus, and what is left
to people.

**Note for Gemini.** Two columns, source (blue) left and target (green) right, one row per module. The Network
Configurations row should stand out: it is the only one where the object changes kind (VPC → Private Space). Put the
"left to people" items in a grey dashed column on the far right.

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

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.



## Diagram 12. Trust boundaries and data handling

**Purpose.** Where data lives, what crosses each boundary, and what is never kept. Supports §7.

**Note for Gemini.** Three trust zones as large rounded rectangles: the operator's machine (purple), Gov Cloud (blue),
Gov Cloud Plus (green). Draw every crossing as an HTTPS padlock arrow. Put a red "never stored" list inside the
machine zone. Outputs to people leave the machine through an amber "exports" gate.

```mermaid
flowchart LR
    subgraph Z1["Trust zone: operator's machine"]
        direction TB
        tool["Migration Tool"]:::tool
        mem["In memory only, for the session:<br/>client secrets, passwords,<br/>access and refresh tokens"]:::tool
        file[("Local data file<br/>object names, users, emails,<br/>plans, runs, follow-ups,<br/>masked logs")]:::tool
        never["Never stored<br/>passwords · client secrets ·<br/>tokens · VPN keys ·<br/>certificate bodies"]:::never
        exp["Exports (CSV, JSON, blueprint)<br/>CSV formula-injection guard"]:::people
        tool --- mem
        tool --> file
        tool --> exp
    end

    subgraph Z2["Trust zone: Gov Cloud (source)"]
        src["Source control plane"]:::source
    end

    subgraph Z3["Trust zone: Gov Cloud Plus (target)"]
        tgt["Target control plane"]:::target
    end

    src -->|"HTTPS · read only<br/>keys dropped when read"| tool
    tool <-->|"HTTPS · read and write<br/>as the signed-in user"| tgt
    src -->|"Exchange files: HTTPS-only links,<br/>sha1/md5 checked, 500 MB limit"| tool
    exp -->|"shared internally"| people(["Teams finishing follow-ups"]):::people
    tool -->|"sign-out or quit:<br/>revoke tokens"| src
    tool -->|"sign-out or quit:<br/>revoke tokens"| tgt

    classDef source fill:#DCEBFF,stroke:#1F6FEB,color:#0B2A55
    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef people fill:#FFF4D1,stroke:#BF8700,color:#4D3600
    classDef never fill:#FFE3E3,stroke:#CF222E,color:#5C0B10
```

---

# GovCloud Migration Tool: diagram scripts

Mermaid scripts for the diagrams referenced in [LEADERSHIP_OVERVIEW.md](LEADERSHIP_OVERVIEW.md). Each one renders
as it is in any Mermaid viewer, and comes with a note for turning it into a finished architecture diagram.

## Style guide (for every diagram)

| Element | Colour | Use for |
|---|---|---|
| **Source: Gov Cloud** | Blue (`#1F6FEB` border, `#DCEBFF` fill) | The source org and everything read from it |
| **Target: Gov Cloud Plus** | Green (`#1A7F37` border, `#DFF5E3` fill) | The target org and everything written to it |
| **The tool** | Purple (`#6E40C9` border, `#EEE6FF` fill) | The tool's components and local data |
| **People** | Amber (`#BF8700` border, `#FFF4D1` fill) | Operators, admins, teams receiving follow-ups |
| **Manual** | Grey, dashed | Manual work outside the tool |

General notes for Gemini:

- Keep the labels as written: they match the terms in the leadership document and the in-app guide.
- Clean, flat style; rounded boxes; no 3D or vendor icons; no product logos.
- Arrows read left to right or top to bottom; label every arrow that has a label in the script.
- Don't add components, durations, numbers or technologies that aren't in the script.


## Diagram 13. How a plan picks each step's action

**Purpose.** The decision a plan makes for each selected object: create, update, skip, manual or blocked.

**Note for Gemini.** Decision flowchart, top to bottom. Diamonds for questions; the five outcomes as coloured pills
at the bottom: create and update green, skip grey, manual amber, blocked red. Add a small footnote: "Network
Configurations never reads the target: its action comes from each item's automation level (Automatic, Validate,
Manual)."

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

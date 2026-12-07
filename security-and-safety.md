---
layout: default
title: "Security and safety"
nav_order: 6
description: "Identity, secrets, data handling, guardrails and recovery."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 7. Security and data handling

The tool handles two orgs' worth of configuration and the operator's credentials. Its approach: act only as the signed-in user, keep secrets out of storage entirely, and talk only to the two control planes.


<figure class="diagram" markdown="1">
<figcaption>Diagram 12. Trust boundaries and data handling</figcaption>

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
    exp -->|"shared with authorised people"| people(["Teams finishing follow-ups"]):::people
    tool -->|"sign-out or quit:<br/>revoke tokens"| src
    tool -->|"sign-out or quit:<br/>revoke tokens"| tgt

    classDef source fill:#DCEBFF,stroke:#1F6FEB,color:#0B2A55
    classDef target fill:#DFF5E3,stroke:#1A7F37,color:#0B3D1A
    classDef tool fill:#EEE6FF,stroke:#6E40C9,color:#2B1660
    classDef people fill:#FFF4D1,stroke:#BF8700,color:#4D3600
    classDef never fill:#FFE3E3,stroke:#CF222E,color:#5C0B10
```

</figure>


### 7.1 Identity and access

| **Control** | **What it means** |
| --- | --- |
| **The tool has no rights of its own** | It acts as the signed-in user, with that user's Anypoint permissions. Read access is enough in the source; the target needs create rights. A missing permission shows as an error (HTTP 403), never a workaround |
| **One Connected App per org, owned by its admin** | The org admin decides who may use it and can revoke it at any time |
| **SSO and MFA are kept** | Browser sign-in goes through the org's normal sign-in, SSO portal and MFA included |
| **The right orgs, checked by ID** | The two cards must be on different org IDs. A new sign-in during a paused run must be for the same org, or it is refused and the old session kept |
| **Sessions end cleanly** | Signing out or quitting revokes the tokens at Anypoint. Signing out is refused while a run is going, so a run can't be cut off by accident |

### 7.2 Credentials and secrets

| **Item** | **How it is handled** |
| --- | --- |
| **Password (Advanced sign-in)** | Used once to sign in, then dropped |
| **Connected App client secret** | Kept in memory only, until sign-out or quit, because Anypoint needs it to renew the session. Entered again each session |
| **Access and refresh tokens** | Kept in memory only; revoked at Anypoint on sign-out or quit |
| **Source secrets** | Connected app and client app secrets are dropped as soon as they are read. Network keys, pre-shared keys and certificate bodies are dropped when the source is read |
| **New secrets made by the target** | Not kept. The tool shows the new **client id**; the owner gets the secret from the target |

Nothing in this list is ever written to disk.

### 7.3 Data at rest and in logs

- **Local only.** The tool's data file and logs stay on the operator's machine. Nothing goes anywhere except the two Anypoint control planes.
- **Masked before stored.** Passwords, client secrets and tokens are masked before anything is logged, so logs and exports never contain them.
- **Still sensitive data.** Logs and exports do hold org names, object names, user names and emails. Share them only with people allowed to see those.
- **Safe spreadsheets.** In CSV exports, a cell that starts like a formula (=, +, -, @) is prefixed so a spreadsheet shows it as text instead of running it.

### 7.4 Integrity of what is copied

| **Check** | **Where** |
| --- | --- |
| Every downloaded file is checked against the checksum (sha1 or md5) Exchange gives for it before it is published | **Exchange** |
| Download links that aren't HTTPS are refused | **Exchange** |
| Files over 500 MB aren't downloaded; they are left for a person to publish | **Exchange** |
| Source business group ids inside files and policy settings are replaced with the target's | **Exchange, API Manager** |
| Policy settings that point at the source control plane are flagged for a person to check | **API Manager** |
| Queue, exchange and binding names are checked before they are sent | **Anypoint MQ** |

## 8. Safety, reliability and recovery

A migration writes to a live platform, so the tool is built to make mistakes hard to make and interruptions cheap to recover from (Diagram 7).


<figure class="diagram" markdown="1">
<figcaption>Diagram 7. One Execute step</figcaption>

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

</figure>


### 8.1 Guardrails before a run

| **Guardrail** | **What it prevents** |
| --- | --- |
| **Read-only until Execute** | Discover and Plan never write. Teams can explore and plan freely |
| **Every step explained** | The plan's **Why** says why each step will create, update, skip, wait or need a person |
| **Out-of-date check** | A plan whose selection, scope or synced data changed can't run. It must be built again, so what runs is what was reviewed |
| **Blocked, not guessed** | A step whose prerequisite is missing (a business group, an environment, an Exchange asset, a region) is blocked with the fix named, never run against the wrong place |
| **Nothing-to-do check** | A plan with no create or update step can't be run |
| **Out-of-scope ticks left out** | Objects ticked but no longer in the wave's scope, or gone from the source, are never planned |
| **Confirmation before writing** | The run's confirmation says what will be written, and what can't be changed afterwards (an Exchange version can't be overwritten; MQ FIFO and encryption, and a Private Space's name and network, can't be changed) |
| **Stale data flagged** | The snapshot and each module's last sync turn amber after 24 hours |

### 8.2 Guardrails during a run

| **Guardrail** | **What it does** |
| --- | --- |
| **Check before write** | Each step looks at the target just before writing and skips what is already there |
| **Dependencies respected** | A step whose prerequisite failed in this run isn't tried, so nothing is created in a half-built place |
| **One run per module** | A second run of the same module is refused while one is going, in any wave |
| **No sign-out mid-run** | The session can't be ended while a run is going |
| **Stop after the current step** | Ends the run cleanly: the step in progress finishes, the rest isn't run, nothing is undone. Access Management stops after the type in progress; Network Configurations runs to the end |
| **Patience with the platform** | When Exchange answers a publish with a gateway error, the tool checks the target six times, ten seconds apart, before calling it failed: the publication may still finish |

### 8.3 Interruptions and recovery

| **Interruption** | **What happens** | **To finish** |
| --- | --- | --- |
| **A session expires mid-run and can't be renewed** | The run **pauses** at that step and asks for a new sign-in to the same org, for up to **45 minutes**. After sign-in it retries the step once and carries on. If nobody signs in in time, the rest of the run is stopped | Nothing, if someone signs in. Otherwise re-plan and run again |
| **The tool closes or crashes** | The run can't go on. At next start it is marked *stopped before it finished*. What ran stays in the target | Sync, re-plan, run again: what is there is skipped |
| **A step fails** | The run goes on with the steps that don't need it. The failure and its cause are recorded and raised as a follow-up | Fix the cause, re-plan, run again |
| **The operator stops the run** | The current step finishes; the rest is marked *not run* | Re-plan and run again |

The common thread: **every run can be repeated safely**. A new plan built after a run skips what is already in the target, and every step checks again before it writes. Network Configurations is the exception to the pause: a step whose session expired there simply fails, and a rerun finishes it.

### 8.4 What is not rolled back

- **Completed steps stay.** A stopped, failed or aborted run keeps everything it created.
- **Nothing is deleted by the tool.** Removing something created by mistake is done by hand in the target.
- **Some things are permanent once created**: a published Exchange version (it can only be deleted), an MQ queue's or exchange's FIFO and encryption setting, and a Private Space's name, network and region.

This is why the playbook (§12) puts a review of the plan before every run, and lower environments before Production.
{% endraw %}

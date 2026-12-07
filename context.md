---
layout: default
title: "Context and design"
nav_order: 2
description: "Why the move is hard, what the tool is, and its design principles."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 2. Context and the problem

### 2.1 The move

Gov Cloud Plus is a different platform from Gov Cloud, not just a new address. Some things carry over as they are; others change shape on the way:

| **In Gov Cloud** | **In Gov Cloud Plus** |
| --- | --- |
| Business groups, environments, teams, users, connected apps | Recreated with the same names. Users are **invited** and join when they accept |
| Business group entitlements and subscription settings | Often differ **by design**. They are compared, and differences are accepted explicitly |
| CloudHub API instances | Recreated as CloudHub 2.0 instances |
| CloudHub 1.0 VPCs | Recreated as CloudHub 2.0 **Private Spaces** |
| Client apps and connected apps | Recreated with **new** client ids and secrets |
| VPN tunnels | Recreated with **new** tunnel keys; the remote device must be reconfigured |

### 2.2 Why doing it by hand doesn't scale

| **Challenge** | **Why it is hard** |
| --- | --- |
| **Volume** | An org can hold thousands of objects: the tool reads up to 5,000 API Manager objects per environment, and a single Exchange plan can publish up to 2,000 asset versions |
| **Dependencies** | Objects must arrive in order: a business group before its environments, an Exchange asset before the API instance that uses it, a dead-letter queue before its queue, a Private Space before its VPNs. Exchange versions depend on other versions, sometimes in other business groups |
| **Things that can't be copied** | Client secrets, VPN keys, certificates and queue messages can't be read out of the source. Someone has to recreate or hand them over |
| **Things that can't be changed later** | A published Exchange version, an MQ queue's FIFO and encryption settings, and a Private Space's name and network are fixed once created. A mistake there is costly |
| **Many owners** | Business group owners, the network team, identity provider admins and API consumers all have a part |
| **It takes days** | The work spans many sessions and people, so its state must survive restarts, and an interrupted run must be able to resume |

### 2.3 How the tool answers each

| **Challenge** | **How the tool answers it** |
| --- | --- |
| **Volume** | Reads whole modules per business group or environment; bulk selection; one run executes a whole plan |
| **Dependencies** | The plan orders steps itself, adds required dependencies the operator didn't select, and **blocks** a step whose prerequisite is missing, saying what to fix |
| **Things that can't be copied** | Recorded as follow-ups, with the exact instruction and, where relevant, the new ids to hand over |
| **Things that can't be changed later** | Shown before running: the plan says why each step runs, and the run's confirmation names what can't be undone |
| **Many owners** | Waves split the work by owner and environment. Follow-ups say what each team must do |
| **It takes days** | Waves, selections, plans, runs, follow-ups and logs are saved on the machine. Runs resume after an expired sign-in and are cleanly marked if the app closes mid-run |

## 3. What the tool is

### 3.1 In one paragraph

A **desktop application** on the migration operator's machine. The operator signs in to the source and the target orgs through each org's Connected App, and the tool then acts **as that user, with that user's own Anypoint permissions**: read access is enough in the source; the target needs create rights. Calls go straight from the machine to the two Anypoint control planes; there is no server in between. The tool keeps its working state (the orgs' structure, waves, selections, plans, runs, follow-ups and logs) in a local data file on that machine. A built-in guide beside every page explains each screen.

### 3.2 What it is not

| **It is not** | **So** |
| --- | --- |
| **A hosted service** | Nothing runs, and nothing is stored, outside the operator's machine and the two Anypoint orgs |
| **A background sync** | It is used for a migration and its reconciliation. It reads Anypoint when someone syncs, and writes only when someone runs a plan |
| **A way to raise access** | It can do only what the signed-in user can do in each org. Missing permissions show as errors, not workarounds |
| **A writer to the source** | The source is only read. All writes go to the target |

### 3.3 Design principles

| **Principle** | **In practice** |
| --- | --- |
| **Read, plan, then write** | Every module goes Discover → Plan → Execute → Report. Only Execute writes |
| **The plan is the contract** | Each step has an action (create, update, skip, manual, blocked) and a reason. An out-of-date plan can't run |
| **Check before every write** | Each step looks at the target just before writing, so retries and re-runs are safe |
| **Additive, never destructive** | Creates and tops up. Never deletes, never overwrites a published Exchange version, never changes the target's root org settings |
| **People finish what tools can't** | Manual, blocked and failed work becomes a follow-up with an instruction. Follow-ups close by themselves when a later run or sync shows the work is done |
| **Explicit acceptance of differences** | A difference that is expected (e.g. entitlements) is **acknowledged** with a reason. The acknowledgement is shared with every wave between the same two orgs |
| **Keep as little sensitive data as possible** | No secrets at rest; logs masked; sign-in tokens revoked when the user signs out or quits |
| **Durable and resumable** | Work is saved continuously; runs pause for a new sign-in rather than fail; a run cut off by a crash is marked so it can be finished |
| **Explain every outcome** | Plan reasons, step details, follow-up history, session logs and exports show why each object is in its state |

### 3.4 Who is involved

| **Role** | **Uses the tool?** | **Part they play** |
| --- | --- | --- |
| **Migration operator** | Yes | Creates waves, syncs, selects, plans, runs, resolves follow-ups |
| **Org admin (each org)** | Once | Creates the Connected App the tool signs in through |
| **Business group owners** | Optionally, as operators | Run waves for their own business groups |
| **Identity provider admin** | No | Sets up SSO in the target before users are invited |
| **Network team** | No | Finishes network follow-ups: VPN devices, routes, allowlists, DNS cutover |
| **API and app consumers** | No | Receive new client ids and secrets; request access again where needed |
{% endraw %}

---
layout: default
title: "GovCloud Plus Migration Tool"
description: "Developer guide and demos for the GovCloud Plus Migration Tool."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
The GovCloud Plus Migration Tool is a desktop application that moves the contents of a MuleSoft Anypoint Platform org from **Gov Cloud** (the source) to **Gov Cloud Plus** (the target). This site is the developer and operator guide: what the tool does, how a migration is run, how it is built, and what it leaves to people.

The source code, build steps and issue tracker are in the [GitHub repository](https://github.com/mulesoft/mulesoft-govcloud-migration-tool). To build and run the app, see the [README](https://github.com/mulesoft/mulesoft-govcloud-migration-tool#readme). The tool is provided as is under the Apache 2.0 license and is not a supported MuleSoft product. Try it against non-production orgs first, and review each plan before you run it.

**How to use this guide.** Section numbers (for example §4.7) are the same on every page. Start with the summary below, then:

| If you are... | Read |
|---|---|
| Deciding whether to use it | This page, [Security and safety](security-and-safety), [Audit and limits](audit-and-limits) |
| Planning a migration | [Operating model](operating-model), [Rollout playbook](rollout) |
| Running a migration | [What each module migrates](modules), [Operating model](operating-model), [Demo videos](demos) (work in progress) |
| Reviewing the design | [Context and design](context), [Architecture](architecture), [Security and safety](security-and-safety) |

## Summary


The GovCloud Migration Tool moves the contents of a MuleSoft Anypoint Platform org from **Gov Cloud** (the source) to **Gov Cloud Plus** (the target). It is a desktop application that a migration operator runs on their own machine, signed in to both orgs at once. For each part of the platform it:

- **reads** both orgs and shows, object by object, what is already in the target and what is not;
- **plans** the work as an ordered list of steps, with a reason for each, before anything is written;
- **executes** that plan against the target, one step at a time, checking the target before every write;
- **reports** what was done, and lists everything it could not do as a **follow-up** for a named person to finish.

### At a glance

| | |
| --- | --- |
| **Platform areas covered** | Five modules: Access Management, Exchange, API Manager, Anypoint MQ, Network Configurations (CloudHub 1.0 VPCs to CloudHub 2.0 Private Spaces) |
| **How work is divided** | **Waves**: named, saved slices of the migration (a set of business groups and environments), e.g. *all Sandbox and Design environments first, then Production* |
| **How each module runs** | The same four stages everywhere: **Discover → Plan → Execute → Report** |
| **What it writes** | Only the target org, only in Execute, only what the plan lists. It creates and tops up; it never deletes |
| **What it never keeps** | Passwords, client secrets and tokens. They're held in memory only and masked in every log |
| **What it leaves to people** | Recorded as follow-ups, tracked until someone resolves them. A wave can't be closed while any are open |

### What the tool guarantees

| **Guarantee** | **What it means for the programme** |
| --- | --- |
| **Nothing changes until Execute** | Discover and Plan only read. Teams can explore, plan and review with no risk to the target |
| **The plan is what runs** | Execute runs only the current plan. If the selection, the scope or the orgs changed after it was built, the plan is marked *Out of date* and won't run until it is built again |
| **Additive only** | A run creates objects and adds missing roles, members, scopes or settings. It never deletes anything in the target |
| **Safe to run again** | Every step checks the target just before it writes and skips what is already there. A retry, a second run or a resumed run never creates anything twice |
| **No secrets at rest** | Credentials stay in memory and are revoked when the user signs out or quits. Secrets are dropped as soon as they are read and never written to disk or to the logs |
| **Nothing dropped silently** | Anything the tool can't do (identity provider set-up, new client secrets, proxy deployment, network cutover…) becomes a follow-up with *what to do*, and stays open until someone resolves it |
| **Full audit trail** | Every sign-in, sync, plan, run, step and Anypoint call is logged on the machine, with who did it and when. Everything can be exported |

### What to know before committing

- **It is a guided migration, not a one-click copy.** The tool does the bulk, repeatable work and the bookkeeping. Some steps always need a person: setting up identity providers, handing over new client credentials, deploying proxies, reconfiguring VPN devices, DNS cutover. Plan time and owners for them (see §11 and §12).
- **Order matters.** Access Management goes first: every other module places its objects in the business groups and environments it creates. Exchange goes before API Manager.
- **There is no automatic rollback.** What a run created stays in the target. Safety comes from planning and reviewing before running, from running lower environments before Production, and from never deleting.
- **Teams in parallel coordinate by agreement.** The tool prevents two runs of the same module inside one app, but can't see runs started on another machine. Owners of different business groups can work side by side if they agree who runs which module against a source org.
{% endraw %}

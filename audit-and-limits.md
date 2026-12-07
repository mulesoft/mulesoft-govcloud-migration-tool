---
layout: default
title: "Audit and limits"
nav_order: 7
description: "Logs, reports, exports, and what the tool does not do today."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 9. Audit, reporting and evidence

Everything the tool does is recorded, so progress can be shown at any time and completion can be evidenced at the end.

### 9.1 Session logs and API call log

A **session** is everything from one sign-in to the next: the sign-in, the pages opened, and every sync, plan and run. Each session's log is kept on the machine across restarts.

| **Record** | **What it holds** |
| --- | --- |
| **Session list** | Each session with the stages it ran (e.g. *Exchange Execute ×2*), its status (active, succeeded, partial, failed, stopped, aborted) and its count of entries and errors. Searchable by any text in the log |
| **Session log** | Every entry in time order. Calls to Anypoint show method, path, HTTP status, duration and retries. Filters by stage, level, step, object, HTTP status or text |
| **API Call Log** | The live log of the current session's calls to Anypoint, with search and download |

To find why a step failed, the operator filters the log to errors: the failed step's line names its step number, type, name and ID.

### 9.2 Run history and latest results

Each module's Report keeps every run of the wave: its number, the plan it ran, who started it, when, how it ended, and the result and message of every step. **Latest result per object** condenses this to one row per object, and the **consolidated report** sets every object in scope against its current state and last result.

### 9.3 Decisions and follow-up history

| **Decision** | **What is recorded** |
| --- | --- |
| **Acknowledging a difference** | Who, when and the reason, on the object. Visible in every wave of the org pair |
| **Resolving a follow-up by hand** | Who, when and the reason (required), with the follow-up and in the session log |
| **Every follow-up change** | Raised, updated, reopened, resolved: when, by whom, in which run, with the *what to do* text at the time |
| **Plans** | Their number, who built them and when |

### 9.4 Exports

| **Export** | **From** | **What it is for** |
| --- | --- | --- |
| **Report JSON** | Each module's Report | Everything on the page: runs with their steps, latest results, follow-ups (resolved ones too), and the consolidated report |
| **Consolidated CSV** | Each module's Report | One row per object in scope, with its status, differences, acknowledgement, target counterpart, plan action, last run result and open follow-ups. The main reconciliation file |
| **Steps CSV** | Each module's Report | Every step of every run |
| **Follow-ups CSV** | Each module's Report | Every follow-up, open and resolved, with who resolved it and why |
| **Session log JSONL / CSV** | Overview | One session's full log |
| **Network blueprint (Markdown and JSON)** | Network Configurations, Plan | The network team's picture of the move: CIDR plan, VPN and Transit Gateway, static IPs, ingress TLS, DNS cutover |
| **Mule app build-file report (Markdown and JSON)** | Network Configurations, Plan | Every change made when rewriting app build files for CloudHub 2.0 |

Report files are named by module, wave and date (e.g. api_manager-wave-3-steps-2026-11-18.csv). **Evidence for sign-off**: for each module, the consolidated CSV and the follow-ups CSV, plus the wave marked **done**, which the tool allows only once every follow-up is resolved.

## 10. Limits and known gaps

What the tool does not do today, and the limits it works within. Each one has a workaround, given in the guide and summarised here.

### 10.1 Coverage

| **Limit** | **Workaround** |
| --- | --- |
| **API Manager doesn't read Design environments**, nor agent, broker, MCP or LLM instances | Recreate them by hand |
| **Mule 3 API instances** aren't migrated | Migrate by hand, or plan a Mule 4 upgrade |
| **Proxies aren't deployed**; Flex Gateway instances are configuration only | Deploy and register from API Manager in the target |
| **Exchange**: only its supported asset types; nothing shared from other orgs or provided by MuleSoft | Those must already be available in the target |
| **Secrets, messages, identity providers, Transit Gateways, TLS certificates** aren't migrated | See §4.7 |

### 10.2 Scale

| **Limit** | **Workaround** |
| --- | --- |
| An Exchange plan holds up to **2,000 versions**, dependencies included | Select fewer assets per plan; run again for the rest |
| Exchange doesn't download files over **500 MB** | Publish those versions by hand |
| API Manager lists stop at **5,000 items** per environment (client apps: per org) | Objects past that aren't shown; handle them by hand |
| **Select all** and **Clear all** act on up to **5,000 rows** | Narrow the filters and repeat |
| Network Configurations reads static IPs for the **first 100 apps** of an environment | Check the rest by hand |

### 10.3 Behaviour

| **Limit** | **What it means** |
| --- | --- |
| **Matching is by name or id** | An object renamed in the target looks *Not migrated*, and a run would create another one (§6.5) |
| **No rollback, no delete** | Mistakes are cleaned up by hand in the target (§8.4) |
| **Network Configurations doesn't read the target** | Its rows always show *Not migrated*; progress is followed on Report. It has no stop and no sign-in pause, and nothing is re-read after a run |
| **No region choice in Plan** | Anypoint MQ: if the target environment has several regions but not the source's, the step is blocked until that region is added. Network Configurations: a Private Space takes the source VPC's region |
| **The root org's settings are never changed** | Set them by hand in the target |
| **Some follow-ups come back on every run** | API Manager's own kinds and Network Configurations' manual and blocked steps are raised again by each run that reaches them. Untick rows that are done before re-planning |

### 10.4 Operation

| **Limit** | **What it means** |
| --- | --- |
| **Runs on other machines aren't seen** | Operators agree who runs which module, on which source org (§5.5) |
| **Browser sign-in only on control planes that offer it** | Elsewhere, the Advanced sign-in with a separate password Connected App, which needs a user with an Anypoint password |
| **Without a refresh token, sessions last an hour** | Add the Refresh Token grant and Background Access scope to the Connected App |
| **The tool's data lives on one machine** | Waves, plans and logs are on the machine where the tool ran. Exports are the way to share them |
{% endraw %}

---
layout: default
title: "Rollout playbook"
nav_order: 8
description: "Roles, a phased rollout, and risks with mitigations."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 11. Roles and responsibilities

| **Role** | **Before the migration** | **During** | **After** |
| --- | --- | --- | --- |
| **Programme lead** | Agrees the wave plan, the owners per business group and environment, and the cutover windows | Tracks progress through the Overview and the exports | Signs off each wave once it is marked done |
| **Org admins (source and target)** | Create a Connected App in each org; give operators read access in the source and create rights in the target | Grant missing permissions when a sync or run reports HTTP 403 | Retire the Connected Apps when the migration is over |
| **Migration operators** | Learn the tool; confirm the org IDs | Sync, select, plan, review, run, report; acknowledge expected differences; resolve follow-ups | Export the reports; mark waves done |
| **Architects** | Review naming between the orgs, region choices, Private Space design (name, network, business group) and module order | Review plans before Production runs, especially steps that can't be changed later | Review the consolidated reports |
| **Identity provider admin** | Sets up SSO in the target before users are invited | Maps identity provider groups the tool can't set |  |
| **Users** |  | Accept their invites to the target |  |
| **API team** |  | Deploy proxies, register Flex Gateways, apply policies with secret values, set TLS contexts, migrate Mule 3 instances | Confirm APIs work in the target |
| **API consumers and app owners** |  | Receive new client ids and secrets; request access again where a contract wasn't migrated | Switch their apps to the new credentials |
| **Network team** | Fixes VPC blockers in the source (legacy VPNs, peering, MuleSoft DNS domains); decides the target network design using the blueprint | Configure VPN remote devices with the new keys; recreate routes; redesign peering and Direct Connect; add TLS certificates; create Transit Gateways | Allowlist changes with partners and clients; DNS cutover; confirm tunnels and traffic |

## 12. Recommended rollout playbook

The phases below follow the guide's recommendations (Diagram 5). Durations depend on the size of the org and are left to the programme plan.


<figure class="diagram" markdown="1">
<figcaption>Diagram 5. Rollout playbook</figcaption>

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

</figure>


### Phase 0: Prepare

- **Connected Apps** in both orgs, of the kind the operators' sign-in method needs, with Refresh Token and Background Access so sessions renew by themselves.
- **Permissions**: read in the source, create in the target, for every operator.
- **Identity provider** set up in the target, so invited SSO users can sign in.
- **Wave plan**: which business groups, lower environments first, Production last; who owns each wave; who runs which module on which source org.
- **Naming**: agree that names in the target match the source, and freeze renames during the migration.
- **Network readiness**: fix VPC blockers in the source; decide each Private Space's business group and region; check that each target environment has the Anypoint MQ regions its queues need.

### Phase 1: Lower-environment wave

Run the modules in order: **Access Management → Exchange → API Manager → Anypoint MQ → Network Configurations**. For each module, every time:

- **Sync** just before planning.
- **Select** what to migrate.
- **Build the plan** and review every **Blocked** and **Manual** step; acknowledge expected differences; **Re-plan**.
- **Run**, and watch the results.
- On **Report**, check the latest results and work the follow-ups.
- Sync and re-plan the next module, so steps that were blocked can run.

### Phase 2: Validate

- Invited users accept their invites; role groups then show as migrated.
- Hand over new client ids and secrets (Access Management connected apps, API Manager client apps).
- The API team deploys proxies and finishes the API follow-ups; app teams test in the lower environments.
- Review what was learned, and adjust the Production wave before it starts.

### Phase 3: Production wave

A new wave with the same business groups and **All Production**, run in the same module order. An architect reviews each plan before it runs, especially steps that can't be changed later.

### Phase 4: Cutover

Coordinated with the network team and app owners:

- VPN remote devices configured with the new tunnel keys; both tunnels confirmed up.
- Partners and clients allowlist the new Private Space addresses **before** cutover.
- Load balancer DNS cutover; load balancer follow-ups are resolved only when clients have confirmed.
- Consumers switch to the new client credentials.
- In-flight MQ messages handled as part of the application cutover.

### Phase 5: Close-out

- Resolve every follow-up, with a reason.
- Export the consolidated and follow-ups CSVs per module, as evidence.
- Mark each wave **done** (the tool allows it only with no open follow-ups), then archive it.
- Retire the Connected Apps used for the migration.

## 13. Risks and mitigations

| **Risk** | **Impact** | **How the tool mitigates it** | **What the programme should do** |
| --- | --- | --- | --- |
| **Working against the wrong org** | Objects created in the wrong place | Shows each card's org ID; refuses two cards on the same org; refuses a different org when signing in again mid-run | Check org IDs, not names, at every sign-in |
| **Creating something that can't be changed (Private Space name, network or region; Exchange version; MQ FIFO or encryption)** | Recreation by hand, possibly with downtime or lost messages | Plan reasons and the run's confirmation name what is permanent | Architect review of plans before Production runs; lower environments first |
| **A Private Space in a commercial region** | The space can't be moved later | The plan warns when the source VPC's region isn't a GovCloud one | Decide and confirm the region in Phase 0, before any Network run |
| **Two operators running the same module at once from different machines** | Duplicate work or confusing results | One run per module inside an app; each step checks before writing | Agree who runs which module on which source org |
| **SSO users can't sign in to the target** | Users blocked after accepting invites | Follow-ups name the identity provider work | Set up the identity provider before Access Management runs |
| **API consumers break on new credentials** | Outages for consuming apps | Lists every new client id next to the old one; a follow-up per client app | Communication plan and cutover window for consumers |
| **Network cutover outage** | Traffic lost to partners or clients | Blueprint export; load balancer follow-ups say "do not close until clients have confirmed" | Network-led cutover plan; allowlists updated before DNS changes |
| **Exposure of credentials** | Security incident | No secrets at rest; logs masked; tokens revoked on sign-out | Share exports only with people allowed to see names and emails |
| **Sessions expiring during long runs** | Interrupted runs | Hourly renewal; a 45-minute pause to sign in again; safe retry | Configure Refresh Token and Background Access on the Connected Apps |
| **An interrupted run (crash, stop, failure)** | Partly migrated objects | Runs marked clearly; re-plan and re-run skip what is there | Make "sync, re-plan, run again" the standard recovery |
| **Planning from stale data** | Wrong answers in the plan | Out-of-date check; amber after 24 hours | Sync just before planning |
| **Work left undone unnoticed** | A migration that looks finished but isn't | Follow-ups with history; a wave can't be marked done while any are open | Track open follow-ups as the completion measure |
| **Accepting differences that matter** | Configuration gaps in the target | Acknowledgements need review, record a reason, and lapse when the differences change | Agree who may acknowledge, especially for business group entitlements |
| **Renames between the orgs** | Duplicates created in the target | Matching is predictable: by name or id only | Freeze renames during the migration |
| **Mule 3 APIs and other uncovered areas** | Work outside the tool | Follow-ups list each Mule 3 instance | Plan the upgrades or manual work as separate tasks |
{% endraw %}

---
layout: default
title: "What each module migrates"
nav_order: 3
description: "Coverage by module: Access Management, Exchange, API Manager, Anypoint MQ and Network Configurations."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 4. Migration coverage by module

The tool is split into **modules**, one tab each, matching the parts of Anypoint Platform. Every module works the same way (§5), but each one moves different things and leaves different things to people. This section says, for each module, what it moves, how it recognises what is already in the target, what it does for you, and what it hands back.

Three words are used throughout:

| **Word** | **Meaning** |
| --- | --- |
| **Automated** | The tool creates or updates it in the target during a run |
| **In part** | The tool creates it, but something about it needs a person afterwards (a secret, a setting, a confirmation) |
| **Handed to people** | The tool can't do it. It records a follow-up saying what to do |

### 4.1 Coverage summary

| **Module** | **What it moves** | **Run it after** | **Main things handed to people** |
| --- | --- | --- | --- |
| **Access Management** | The org's structure and who can use it: business groups, environments, teams, role groups, users, connected apps, trusted domains | Nothing: always first | Identity provider (SSO) set-up, root org settings, new connected app secrets, users accepting their invites |
| **Exchange** | Asset versions, with their files, dependencies, tags and deprecated status | Access Management | Versions over 500 MB per file, tags or status the target refused |
| **API Manager** | API instances with their SLA tiers, policies and contracts; automated policies; API groups; client apps | Access Management, then Exchange | Proxy deployment, Mule 3 instances, TLS contexts, policies with secret values, new client credentials for consumers |
| **Anypoint MQ** | Queues (with dead-letter queues), exchanges and their bindings, per region | Access Management | Messages, MQ client apps, FIFO or encryption changes |
| **Network Configurations** | CloudHub 1.0 VPCs as CloudHub 2.0 Private Spaces, with their network, firewall, DNS and VPNs | Access Management | VPN remote devices, routes, peering, load balancer cutover, allowlists, TLS certificates, Transit Gateways |

### 4.2 Access Management

**What it moves.** The skeleton every other module builds on: business groups, environments, teams, role groups, users, connected apps and trusted domains. It runs them in that order, so each object finds what it needs already in the target: a business group before its children, an environment after its business group, users after the teams and role groups they belong to.

**How it recognises what is already there.**

| **Object** | **Recognised in the target by** |
| --- | --- |
| **Business group** | Its name, anywhere in the tree. The root org is always paired with the target's root |
| **Environment, role group** | Its name, inside the paired business group |
| **Team, connected app** | Its name |
| **User** | Their email. A user with an open invite in the target counts as **Invited** |
| **Trusted domain** | The domain |

So an object renamed in the target, or a user with a different email there, looks not migrated.

**What it does.**

| **Category** | **What** |
| --- | --- |
| **Automated** | Creates business groups under their paired parent, with the source's entitlements; environments by name and type; teams with their roles; role groups with their roles and members; connected apps with their grant types, redirect URIs, scopes and permission scopes; trusted domains |
| **Topped up** | On objects already in the target: missing roles on teams, missing roles and members on role groups, missing permission scopes on connected apps. Nothing is removed |
| **In part** | **Users are invited, not created.** The invite carries the teams and role groups already in the target, and the user joins when they accept. **Connected apps get a new secret** from the target, which the tool never keeps: it lists each new client id so owners can be given a new secret |
| **Compared, not changed** | Business group entitlements and settings (89 fields, e.g. session timeout), environment type, user details. A difference becomes a manual step: fix it in the target, or **acknowledge** it as expected |
| **Handed to people** | Identity provider set-up, the root org's own settings, memberships that come from identity provider groups, the manage:client_application scope |

**Things to know.**

- **Business groups often differ by design.** Gov Cloud Plus entitlements aren't the same as Gov Cloud's, so business groups commonly show as *Differs*. The operator reviews the differences and acknowledges what is expected, with a reason. If the target refuses the source's entitlements, the group is still created, with its parent's capacity.
- **Set up the identity provider first.** SSO users can only sign in to the target after accepting their invite if the target's identity provider is ready.
- **Built-in role groups need no work.** Anypoint creates them with each business group and environment. They are listed only so the operator can confirm they arrived.

### 4.3 Exchange

**What it moves.** Asset **versions**. For each asset selected, every version that is in the source but not in the target is published into the business group of the same name in the target, oldest first. Each version carries:

- its files, with the source org's business group ids changed to the target's;
- its name, description, main file, API version and dependencies;
- its tags, and its deprecated status if it is deprecated in the source.

**How it recognises what is already there.** The same asset id, in the paired business group. An asset is *Migrated* when every source version is in the target, and *Differs* when some versions are missing.

**Dependencies are handled for you.** If a version depends on other versions, the plan adds them, even from business groups outside the wave, and publishes them first. A dependency shared from another org or provided by MuleSoft isn't copied: it must already be available in the target, or the version that needs it is blocked.

**What it does.**

| **Category** | **What** |
| --- | --- |
| **Automated** | Publishes each missing version and its dependencies, in dependency order, then sets its tags and deprecated status. Every downloaded file is checked against the checksum Exchange gives for it before it is published |
| **In part** | A version published without its tags or deprecated status (the target refused them) gets a follow-up to set them by hand |
| **Handed to people** | Files over 500 MB (published by hand), assets of types the tool doesn't read, and anything about an asset beyond what is listed above |
| **Not on this module** | **API groups**: API Manager creates them, and that creates their Exchange asset |

**Things to know.**

- **A published version can't be overwritten.** Exchange doesn't allow it, so the tool never updates a version: what is in the target is skipped. To publish a version again, it must first be deleted in the target by hand.
- **Unwanted old versions can be accepted as missing.** Acknowledging an asset's missing versions tells the tool the target can do without them, and the asset is skipped from then on.
- **One plan holds up to 2,000 versions**, dependencies included. Larger sets are split across several plans and runs.

### 4.4 API Manager

**What it moves.** Per environment: each **API instance** with its SLA tiers, policies and contracts; the **automated policies**; and the **API groups** with their SLA tiers and contracts. At org level, the **client apps** that contracts are made for. Design environments aren't read.

**How it recognises what is already there.**

| **Object** | **Recognised in the target by** |
| --- | --- |
| **API instance** | Its Exchange asset id, version and instance label, in the paired environment |
| **Automated policy** | The policy's asset id and label |
| **API group instance** | The group name and label |
| **Client app** | Its name |

Settings aren't compared here: an object is either in the target or not. Its policies, tiers and contracts are read fresh from both orgs each time the plan is built, so the plan reflects what is there at that moment.

**What changes on the way.**

| **In the source** | **In the target** |
| --- | --- |
| A CloudHub API instance | A CloudHub 2.0 instance |
| A proxy on any HTTP port | Port 8081 on CloudHub 2.0 and Runtime Fabric (a follow-up says to check the proxy URI) |
| A policy on an older template version | The latest version of that policy template in the target |
| A policy setting holding a source business group id | The target's business group id |
| A disabled policy | Applied, then disabled |
| A contract's state (approved, revoked…) | Requested in the target, then set to the same state |

**What it does.**

| **Category** | **What** |
| --- | --- |
| **Automated** | Creates automated policies, API instances, SLA tiers, policies (in the source's order), API groups (and publishes them to Exchange), group SLA tiers, client apps and contracts, in that order |
| **In part** | **Client apps get new credentials.** The tool shows each app's source and target client id so consumers can be given the new id and a new secret. **Proxies** are configured but not deployed. **Flex Gateway** instances are created as configuration only |
| **Handed to people** | Deploying proxies; registering Flex Gateways; Mule 3 instances (migrate by hand or upgrade); endpoint TLS contexts; policies with secret or masked values the source doesn't return; TLS settings inside policies; rejected contracts; client app owners; client apps from a non-Anypoint client provider |
| **Not read** | Design environments; agent, broker, MCP and LLM instances |

**Things to know.**

- **Run Exchange first.** An API instance is blocked until its Exchange asset version is in the target, and a custom policy until its policy template is.
- **A pending contract can come out approved** if the target's tier approves requests by itself. A follow-up flags it so someone can revoke it if it must wait.
- **This module raises its own kinds of follow-up** (e.g. *New client credentials*, *Proxy to deploy or check*, *Settings not copied*), so the API team gets a precise handover list.

### 4.5 Anypoint MQ

**What it moves.** Each environment's **queues** (dead-letter queues included), **exchanges**, and the **bindings** from an exchange to its queues, in the matching region of the paired target environment. Design environments are included. A queue with fallback on gets fallback turned on in the target too.

**How it recognises what is already there.** The same name (case counts) in the same region of the paired environment. If the target environment has only one region, objects go to that one.

**What it does.**

| **Category** | **What** |
| --- | --- |
| **Automated** | Creates queues with their settings (time to live, lock time, delivery delay, maximum deliveries, dead-letter queue, encryption, FIFO), exchanges, and bindings with their routing rules. Brings in a queue's dead-letter queue and an exchange's bound queues without them being selected |
| **Updated** | On a queue already in the target: its settings are sent again to match the source |
| **Handed to people** | **MQ client apps**: one follow-up per target environment to create a client app and give its id and secret to the apps that use the queues. A queue or exchange whose **FIFO or encryption** differs: these can't be changed after creation, so it is recreated by hand (losing its messages) or the difference acknowledged. Bindings whose routing rule differs |
| **Not migrated** | **Messages**: only the queues and exchanges are created; messages stay in the source. Fallback copies, which MQ makes itself |

**Things to know.**

- **Regions must line up.** If a target environment has several regions but not the source's one, the step is blocked: the region must be added to MQ in the target first. A target region that doesn't offer FIFO blocks FIFO queues and exchanges.
- **Selecting exchanges is enough.** An exchange brings its bound queues and bindings with it; a queue brings its dead-letter queue.

### 4.6 Network Configurations

**What it moves.** A CloudHub 1.0 network to CloudHub 2.0. Each **VPC** is recreated as a **Private Space** in the target, and when the tool creates the space it also gives it:

- the VPC's region, CIDR block and reserved corporate ranges;
- the VPC's firewall rules, as inbound rules;
- the VPC's internal DNS;
- the environments allowed to deploy to it (all, sandbox or production: an option chosen in Plan);
- the business groups the VPC is shared with, when those are selected;
- the load balancer's allowlist, as inbound HTTPS rules, when the load balancer is selected.

Then it creates each selected **VPN** on the new space, with new tunnel keys generated by the target.

**How it differs from the other modules.** Only the source is read; nothing is compared with the target. Every row shows *Not migrated* before and after a run, and progress is followed on Report instead. Much of a network move is a decision or an action for the network team, so this module is as much a **checklist** as an automation: each object is marked with how much the tool can do.

| **Automation** | **Meaning** | **Objects** |
| --- | --- | --- |
| **Automatic** | Created with the Private Space, or set on it | VPCs, CIDR blocks, environment associations, firewall rules, DNS |
| **Validate** | Recreated, then someone confirms it works | VPNs, load balancers and their proxy rules, static routes |
| **Manual** | A network-team decision; nothing can be copied | Peering and Direct Connect, TLS contexts, static IPs, proxy rules that rewrite the path |

**What it does.**

| **Category** | **What** |
| --- | --- |
| **Automated** | Creates Private Spaces with their network, firewall rules, DNS, environment access and shares; creates VPNs on them |
| **In part** | **VPNs** get new tunnel keys, so the remote device must be reconfigured and both tunnels confirmed up |
| **Handed to people** | Static routes, peering and Direct Connect (redesigned as Transit Gateway or VPN), load balancers and their DNS cutover, partners and clients that allowlist old addresses, egress rules, TLS certificates, Transit Gateways |

**Two extra outputs for the teams around the migration.**

- **Network blueprint.** A Markdown file (with a JSON copy) for the network team: CIDR plan, VPN and Transit Gateway, static IPs, ingress TLS and DNS cutover, covering every network object of the wave.
- **Mule app build files for CloudHub 2.0.** The tool can rewrite Mule apps' Maven pom.xml files from CloudHub to CloudHub 2.0 deployment, pointing them at a Private Space. The originals are left untouched, and a report lists every change.

**Things to know.**

- **A Private Space's name and network can't be changed after creation.** The plan and the run's confirmation say so. Review them before running.
- **The space takes the source VPC's region.** There is no region choice in Plan. When the source region is a commercial AWS region, the plan warns that the space needs the GovCloud Plus region, and that it can't be changed later. Review this before running.
- **Some VPCs can't be moved until the source is fixed**: no CIDR block or region, a MuleSoft internal DNS domain, legacy VPNs in the org, or peering or Direct Connect still configured. The plan blocks them and says why.
- **A space that already exists is left alone.** If the target business group already has a Private Space of that name, the tool doesn't touch it.

### 4.7 Not migrated by any module

| **Not migrated** | **What to do instead** |
| --- | --- |
| **Identity providers (SSO)** | Set up in the target before users are invited |
| **Any secret: client secrets, passwords, VPN pre-shared keys, certificate contents** | New ones are made in the target; the tool lists who needs them |
| **Anypoint MQ messages** | They stay in the source. Plan for them in the application cutover |
| **Proxy deployments, Flex Gateway registration** | Done from API Manager in the target |
| **Transit Gateways, load balancer TLS contexts** | Created by hand in the target |
| **The root org's own settings** | Set by hand in the target's Access Management |
| **Exchange assets shared from other orgs, or provided by MuleSoft** | Must already be available in the target |
{% endraw %}

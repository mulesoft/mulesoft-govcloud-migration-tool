# GovCloud Migration Tool: Leadership and Architecture Overview

| | |
|---|---|
| **Audience** | Leadership, programme owners, enterprise and solution architects |
| **Purpose** | What the tool does, how a migration with it is run, how it is built at a functional level, and what it leaves to people |
| **Source of truth** | The tool's in-app user guide (`docs/guide/`). Where this document and the guide disagree, the guide wins |
| **Scope** | What the tool does today. Limits are listed; no roadmap is implied |
| **Status** | Draft for review |

**How to read it.** Executives: §1, §10, §12 and §13. Architects: §3 to §9. Diagrams are listed in Appendix A, with
their scripts in [DIAGRAMS_MERMAID.md](DIAGRAMS_MERMAID.md).

---

## 1. Executive summary

The GovCloud Migration Tool moves the contents of a MuleSoft Anypoint Platform org from **Gov Cloud** (the source)
to **Gov Cloud Plus** (the target). It is a desktop application that a migration operator runs on their own machine,
signed in to both orgs at once. For each part of the platform it:

1. **reads** both orgs and shows, object by object, what is already in the target and what is not;
2. **plans** the work as an ordered list of steps, with a reason for each, before anything is written;
3. **executes** that plan against the target, one step at a time, checking the target before every write;
4. **reports** what was done, and lists everything it could not do as a **follow-up** for a named person to finish.

### At a glance

| | |
|---|---|
| **Platform areas covered** | Five modules: Access Management, Exchange, API Manager, Anypoint MQ, Network Configurations (CloudHub 1.0 VPCs to CloudHub 2.0 Private Spaces) |
| **How work is divided** | **Waves**: named, saved slices of the migration (a set of business groups and environments), e.g. *all Sandbox and Design environments first, then Production* |
| **How each module runs** | The same four stages everywhere: **Discover → Plan → Execute → Report** |
| **What it writes** | Only the target org, only in Execute, only what the plan lists. It creates and tops up; it never deletes |
| **What it never keeps** | Passwords, client secrets and tokens. They're held in memory only and masked in every log |
| **What it leaves to people** | Recorded as follow-ups, tracked until someone resolves them. A wave can't be closed while any are open |

### What the tool guarantees

| Guarantee | What it means for the programme |
|---|---|
| **Nothing changes until Execute** | Discover and Plan only read. Teams can explore, plan and review with no risk to the target |
| **The plan is what runs** | Execute runs only the current plan. If the selection, the scope or the orgs changed after it was built, the plan is marked *Out of date* and won't run until it is built again |
| **Additive only** | A run creates objects and adds missing roles, members, scopes or settings. It never deletes anything in the target |
| **Safe to run again** | Every step checks the target just before it writes and skips what is already there. A retry, a second run or a resumed run never creates anything twice |
| **No secrets at rest** | Credentials stay in memory and are revoked when the user signs out or quits. Secrets are dropped as soon as they are read and never written to disk or to the logs |
| **Nothing dropped silently** | Anything the tool can't do (identity provider set-up, new client secrets, proxy deployment, network cutover…) becomes a follow-up with *what to do*, and stays open until someone resolves it |
| **Full audit trail** | Every sign-in, sync, plan, run, step and Anypoint call is logged on the machine, with who did it and when. Everything can be exported |

### What leadership should know before committing

- **It is a guided migration, not a one-click copy.** The tool does the bulk, repeatable work and the bookkeeping.
  Some steps always need a person: setting up identity providers, handing over new client credentials, deploying
  proxies, reconfiguring VPN devices, DNS cutover. Plan time and owners for them (see §11 and §12).
- **Order matters.** Access Management goes first: every other module places its objects in the business groups and
  environments it creates. Exchange goes before API Manager.
- **There is no automatic rollback.** What a run created stays in the target. Safety comes from planning and
  reviewing before running, from running lower environments before Production, and from never deleting.
- **Teams in parallel coordinate by agreement.** The tool prevents two runs of the same module inside one app, but
  can't see runs started on another machine. Owners of different business groups can work side by side if they agree
  who runs which module against a source org.

---

## 2. Context and the problem

### 2.1 The move

Gov Cloud Plus is a different platform from Gov Cloud, not just a new address. Some things carry over as they are;
others change shape on the way:

| In Gov Cloud | In Gov Cloud Plus |
|---|---|
| Business groups, environments, teams, users, connected apps | Recreated with the same names. Users are **invited** and join when they accept |
| Business group entitlements and subscription settings | Often differ **by design**. They are compared, and differences are accepted explicitly |
| CloudHub API instances | Recreated as CloudHub 2.0 instances |
| CloudHub 1.0 VPCs | Recreated as CloudHub 2.0 **Private Spaces** |
| Client apps and connected apps | Recreated with **new** client ids and secrets |
| VPN tunnels | Recreated with **new** tunnel keys; the remote device must be reconfigured |

### 2.2 Why doing it by hand doesn't scale

| Challenge | Why it is hard |
|---|---|
| **Volume** | An org can hold thousands of objects: the tool reads up to 5,000 API Manager objects per environment, and a single Exchange plan can publish up to 2,000 asset versions |
| **Dependencies** | Objects must arrive in order: a business group before its environments, an Exchange asset before the API instance that uses it, a dead-letter queue before its queue, a Private Space before its VPNs. Exchange versions depend on other versions, sometimes in other business groups |
| **Things that can't be copied** | Client secrets, VPN keys, certificates and queue messages can't be read out of the source. Someone has to recreate or hand them over |
| **Things that can't be changed later** | A published Exchange version, an MQ queue's FIFO and encryption settings, and a Private Space's name and network are fixed once created. A mistake there is costly |
| **Many owners** | Business group owners, the network team, identity provider admins and API consumers all have a part |
| **It takes days** | The work spans many sessions and people, so its state must survive restarts, and an interrupted run must be able to resume |

### 2.3 How the tool answers each

| Challenge | How the tool answers it |
|---|---|
| Volume | Reads whole modules per business group or environment; bulk selection; one run executes a whole plan |
| Dependencies | The plan orders steps itself, adds required dependencies the operator didn't select, and **blocks** a step whose prerequisite is missing, saying what to fix |
| Things that can't be copied | Recorded as follow-ups, with the exact instruction and, where relevant, the new ids to hand over |
| Things that can't be changed later | Shown before running: the plan says why each step runs, and the run's confirmation names what can't be undone |
| Many owners | Waves split the work by owner and environment. Follow-ups say what each team must do |
| It takes days | Waves, selections, plans, runs, follow-ups and logs are saved on the machine. Runs resume after an expired sign-in and are cleanly marked if the app closes mid-run |

---

## 3. What the tool is

### 3.1 In one paragraph

A **desktop application** on the migration operator's machine. The operator signs in to the source and the target
orgs through each org's Connected App, and the tool then acts **as that user, with that user's own Anypoint
permissions**: read access is enough in the source; the target needs create rights. Calls go straight from the
machine to the two Anypoint control planes; there is no server in between. The tool keeps its working state
(the orgs' structure, waves, selections, plans, runs, follow-ups and logs) in a local data file on that machine. A
built-in guide beside every page explains each screen.

### 3.2 What it is not

| It is not | So |
|---|---|
| A hosted service | Nothing runs, and nothing is stored, outside the operator's machine and the two Anypoint orgs |
| A background sync | It is used for a migration and its reconciliation. It reads Anypoint when someone syncs, and writes only when someone runs a plan |
| A way to raise access | It can do only what the signed-in user can do in each org. Missing permissions show as errors, not workarounds |
| A writer to the source | The source is only read. All writes go to the target |

### 3.3 Design principles

| Principle | In practice |
|---|---|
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

| Role | Uses the tool? | Part they play |
|---|---|---|
| **Migration operator** | Yes | Creates waves, syncs, selects, plans, runs, resolves follow-ups |
| **Org admin** (each org) | Once | Creates the Connected App the tool signs in through |
| **Business group owners** | Optionally, as operators | Run waves for their own business groups |
| **Identity provider admin** | No | Sets up SSO in the target before users are invited |
| **Network team** | No | Finishes network follow-ups: VPN devices, routes, allowlists, DNS cutover |
| **API and app consumers** | No | Receive new client ids and secrets; request access again where needed |

---

## 4. Migration coverage by module

The tool is split into **modules**, one tab each, matching the parts of Anypoint Platform. Every module works the
same way (§5), but each one moves different things and leaves different things to people. This section says, for
each module, what it moves, how it recognises what is already in the target, what it does for you, and what it hands
back.

Three words are used throughout:

| Word | Meaning |
|---|---|
| **Automated** | The tool creates or updates it in the target during a run |
| **In part** | The tool creates it, but something about it needs a person afterwards (a secret, a setting, a confirmation) |
| **Handed to people** | The tool can't do it. It records a follow-up saying what to do |

### 4.1 Coverage summary

| Module | What it moves | Run it after | Main things handed to people |
|---|---|---|---|
| **Access Management** | The org's structure and who can use it: business groups, environments, teams, role groups, users, connected apps, trusted domains | Nothing: always first | Identity provider (SSO) set-up, root org settings, new connected app secrets, users accepting their invites |
| **Exchange** | Asset versions, with their files, dependencies, tags and deprecated status | Access Management | Versions over 500 MB per file, tags or status the target refused |
| **API Manager** | API instances with their SLA tiers, policies and contracts; automated policies; API groups; client apps | Access Management, then Exchange | Proxy deployment, Mule 3 instances, TLS contexts, policies with secret values, new client credentials for consumers |
| **Anypoint MQ** | Queues (with dead-letter queues), exchanges and their bindings, per region | Access Management | Messages, MQ client apps, FIFO or encryption changes |
| **Network Configurations** | CloudHub 1.0 VPCs as CloudHub 2.0 Private Spaces, with their network, firewall, DNS and VPNs | Access Management | VPN remote devices, routes, peering, load balancer cutover, allowlists, TLS certificates, Transit Gateways |

### 4.2 Access Management

**What it moves.** The skeleton every other module builds on: business groups, environments, teams, role groups,
users, connected apps and trusted domains. It runs them in that order, so each object finds what it needs already in
the target: a business group before its children, an environment after its business group, users after the teams
and role groups they belong to.

**How it recognises what is already there.**

| Object | Recognised in the target by |
|---|---|
| Business group | Its name, anywhere in the tree. The root org is always paired with the target's root |
| Environment, role group | Its name, inside the paired business group |
| Team, connected app | Its name |
| User | Their email. A user with an open invite in the target counts as **Invited** |
| Trusted domain | The domain |

So an object renamed in the target, or a user with a different email there, looks not migrated.

**What it does.**

| | What |
|---|---|
| **Automated** | Creates business groups under their paired parent, with the source's entitlements; environments by name and type; teams with their roles; role groups with their roles and members; connected apps with their grant types, redirect URIs, scopes and permission scopes; trusted domains |
| **Topped up** | On objects already in the target: missing roles on teams, missing roles and members on role groups, missing permission scopes on connected apps. Nothing is removed |
| **In part** | **Users are invited, not created.** The invite carries the teams and role groups already in the target, and the user joins when they accept. **Connected apps get a new secret** from the target, which the tool never keeps: it lists each new client id so owners can be given a new secret |
| **Compared, not changed** | Business group entitlements and settings (89 fields, e.g. session timeout), environment type, user details. A difference becomes a manual step: fix it in the target, or **acknowledge** it as expected |
| **Handed to people** | Identity provider set-up, the root org's own settings, memberships that come from identity provider groups, the `manage:client_application` scope |

**Things to know.**

- **Business groups often differ by design.** Gov Cloud Plus entitlements aren't the same as Gov Cloud's, so business
  groups commonly show as *Differs*. The operator reviews the differences and acknowledges what is expected, with a
  reason. If the target refuses the source's entitlements, the group is still created, with its parent's capacity.
- **Set up the identity provider first.** SSO users can only sign in to the target after accepting their invite if
  the target's identity provider is ready.
- **Built-in role groups need no work.** Anypoint creates them with each business group and environment. They are
  listed only so the operator can confirm they arrived.

### 4.3 Exchange

**What it moves.** Asset **versions**. For each asset selected, every version that is in the source but not in the
target is published into the business group of the same name in the target, oldest first. Each version carries:

- its files, with the source org's business group ids changed to the target's;
- its name, description, main file, API version and dependencies;
- its tags, and its deprecated status if it is deprecated in the source.

**How it recognises what is already there.** The same asset id, in the paired business group. An asset is
*Migrated* when every source version is in the target, and *Differs* when some versions are missing.

**Dependencies are handled for you.** If a version depends on other versions, the plan adds them, even from business groups outside the wave, and publishes them first. A dependency shared from
another org or provided by MuleSoft isn't copied: it must already be available in the target, or the version that
needs it is blocked.

**What it does.**

| | What |
|---|---|
| **Automated** | Publishes each missing version and its dependencies, in dependency order, then sets its tags and deprecated status. Every downloaded file is checked against the checksum Exchange gives for it before it is published |
| **In part** | A version published without its tags or deprecated status (the target refused them) gets a follow-up to set them by hand |
| **Handed to people** | Files over 500 MB (published by hand), assets of types the tool doesn't read, and anything about an asset beyond what is listed above |
| **Not on this module** | **API groups**: API Manager creates them, and that creates their Exchange asset |

**Things to know.**

- **A published version can't be overwritten.** Exchange doesn't allow it, so the tool never updates a version: what
  is in the target is skipped. To publish a version again, it must first be deleted in the target by hand.
- **Unwanted old versions can be accepted as missing.** Acknowledging an asset's missing versions tells the tool the
  target can do without them, and the asset is skipped from then on.
- **One plan holds up to 2,000 versions**, dependencies included. Larger sets are split across several plans and runs.

### 4.4 API Manager

**What it moves.** Per environment: each **API instance** with its SLA tiers, policies and contracts; the
**automated policies**; and the **API groups** with their SLA tiers and contracts. At org level, the **client apps**
that contracts are made for. Design environments aren't read.

**How it recognises what is already there.**

| Object | Recognised in the target by |
|---|---|
| API instance | Its Exchange asset id, version and instance label, in the paired environment |
| Automated policy | The policy's asset id and label |
| API group instance | The group name and label |
| Client app | Its name |

Settings aren't compared here: an object is either in the target or not. Its policies, tiers and contracts are read
fresh from both orgs each time the plan is built, so the plan reflects what is there at that moment.

**What changes on the way.**

| In the source | In the target |
|---|---|
| A CloudHub API instance | A CloudHub 2.0 instance |
| A proxy on any HTTP port | Port 8081 on CloudHub 2.0 and Runtime Fabric (a follow-up says to check the proxy URI) |
| A policy on an older template version | The latest version of that policy template in the target |
| A policy setting holding a source business group id | The target's business group id |
| A disabled policy | Applied, then disabled |
| A contract's state (approved, revoked…) | Requested in the target, then set to the same state |

**What it does.**

| | What |
|---|---|
| **Automated** | Creates automated policies, API instances, SLA tiers, policies (in the source's order), API groups (and publishes them to Exchange), group SLA tiers, client apps and contracts, in that order |
| **In part** | **Client apps get new credentials.** The tool shows each app's source and target client id so consumers can be given the new id and a new secret. **Proxies** are configured but not deployed. **Flex Gateway** instances are created as configuration only |
| **Handed to people** | Deploying proxies; registering Flex Gateways; Mule 3 instances (migrate by hand or upgrade); endpoint TLS contexts; policies with secret or masked values the source doesn't return; TLS settings inside policies; rejected contracts; client app owners; client apps from a non-Anypoint client provider |
| **Not read** | Design environments; agent, broker, MCP and LLM instances |

**Things to know.**

- **Run Exchange first.** An API instance is blocked until its Exchange asset version is in the target, and a custom
  policy until its policy template is.
- **A pending contract can come out approved** if the target's tier approves requests by itself. A follow-up flags
  it so someone can revoke it if it must wait.
- **This module raises its own kinds of follow-up** (e.g. *New client credentials*, *Proxy to deploy or check*,
  *Settings not copied*), so the API team gets a precise handover list.

### 4.5 Anypoint MQ

**What it moves.** Each environment's **queues** (dead-letter queues included), **exchanges**, and the **bindings**
from an exchange to its queues, in the matching region of the paired target environment. Design environments are
included. A queue with fallback on gets fallback turned on in the target too.

**How it recognises what is already there.** The same name (case counts) in the same region of the paired
environment. If the target environment has only one region, objects go to that one.

**What it does.**

| | What |
|---|---|
| **Automated** | Creates queues with their settings (time to live, lock time, delivery delay, maximum deliveries, dead-letter queue, encryption, FIFO), exchanges, and bindings with their routing rules. Brings in a queue's dead-letter queue and an exchange's bound queues without them being selected |
| **Updated** | On a queue already in the target: its settings are sent again to match the source |
| **Handed to people** | **MQ client apps**: one follow-up per target environment to create a client app and give its id and secret to the apps that use the queues. A queue or exchange whose **FIFO or encryption** differs: these can't be changed after creation, so it is recreated by hand (losing its messages) or the difference acknowledged. Bindings whose routing rule differs |
| **Not migrated** | **Messages**: only the queues and exchanges are created; messages stay in the source. Fallback copies, which MQ makes itself |

**Things to know.**

- **Regions must line up.** If a target environment has several regions but not the source's one, the step is
  blocked: the region must be added to MQ in the target first. A target region that doesn't offer FIFO blocks FIFO
  queues and exchanges.
- **Selecting exchanges is enough.** An exchange brings its bound queues and bindings with it; a queue brings its
  dead-letter queue.

### 4.6 Network Configurations

**What it moves.** A CloudHub 1.0 network to CloudHub 2.0. Each **VPC** is recreated as a **Private Space** in the
target, and when the tool creates the space it also gives it:

- the VPC's region, CIDR block and reserved corporate ranges;
- the VPC's firewall rules, as inbound rules;
- the VPC's internal DNS;
- the environments allowed to deploy to it (all, sandbox or production: an option chosen in Plan);
- the business groups the VPC is shared with, when those are selected;
- the load balancer's allowlist, as inbound HTTPS rules, when the load balancer is selected.

Then it creates each selected **VPN** on the new space, with new tunnel keys generated by the target.

**How it differs from the other modules.** Only the source is read; nothing is compared with the target. Every row
shows *Not migrated* before and after a run, and progress is followed on Report instead. Much of a network move is a
decision or an action for the network team, so this module is as much a **checklist** as an automation: each object
is marked with how much the tool can do.

| Automation | Meaning | Objects |
|---|---|---|
| **Automatic** | Created with the Private Space, or set on it | VPCs, CIDR blocks, environment associations, firewall rules, DNS |
| **Validate** | Recreated, then someone confirms it works | VPNs, load balancers and their proxy rules, static routes |
| **Manual** | A network-team decision; nothing can be copied | Peering and Direct Connect, TLS contexts, static IPs, proxy rules that rewrite the path |

**What it does.**

| | What |
|---|---|
| **Automated** | Creates Private Spaces with their network, firewall rules, DNS, environment access and shares; creates VPNs on them |
| **In part** | **VPNs** get new tunnel keys, so the remote device must be reconfigured and both tunnels confirmed up |
| **Handed to people** | Static routes, peering and Direct Connect (redesigned as Transit Gateway or VPN), load balancers and their DNS cutover, partners and clients that allowlist old addresses, egress rules, TLS certificates, Transit Gateways |

**Two extra outputs for the teams around the migration.**

- **Network blueprint.** A Markdown file (with a JSON copy) for the network team: CIDR plan, VPN and Transit Gateway,
  static IPs, ingress TLS and DNS cutover, covering every network object of the wave.
- **Mule app build files for CloudHub 2.0.** The tool can rewrite Mule apps' Maven `pom.xml` files from CloudHub to
  CloudHub 2.0 deployment, pointing them at a Private Space. The originals are left untouched, and a report lists
  every change.

**Things to know.**

- **A Private Space's name and network can't be changed after creation.** The plan and the run's confirmation say
  so. Review them before running.
- **The space takes the source VPC's region.** There is no region choice in Plan. When the source region is a
  commercial AWS region, the plan warns that the space needs the GovCloud Plus region, and that it can't be changed
  later. Review this before running.
- **Some VPCs can't be moved until the source is fixed**: no CIDR block or region, a MuleSoft internal DNS domain,
  legacy VPNs in the org, or peering or Direct Connect still configured. The plan blocks them and says why.
- **A space that already exists is left alone.** If the target business group already has a Private Space of that
  name, the tool doesn't touch it.

### 4.7 Not migrated by any module

| Not migrated | What to do instead |
|---|---|
| Identity providers (SSO) | Set up in the target before users are invited |
| Any secret: client secrets, passwords, VPN pre-shared keys, certificate contents | New ones are made in the target; the tool lists who needs them |
| Anypoint MQ messages | They stay in the source. Plan for them in the application cutover |
| Proxy deployments, Flex Gateway registration | Done from API Manager in the target |
| Transit Gateways, load balancer TLS contexts | Created by hand in the target |
| The root org's own settings | Set by hand in the target's Access Management |
| Exchange assets shared from other orgs, or provided by MuleSoft | Must already be available in the target |

---

## 5. Operating model: how a migration is run

A migration with the tool is a series of **waves**. Inside a wave, the operator works through the modules in order,
and each module goes through the same four **stages**. What the tool can't finish becomes a **follow-up** for a
person. This section explains each of these ideas and how they fit together (Diagrams 3, 4 and 5).

### 5.1 Org pair, waves and scope

**The org pair.** Every session starts by signing in to two orgs: the source on the left, the target on the right.
The tool checks they are two different orgs by their **org ID** (two orgs can share a name). Everything the tool
saves (waves, plans, runs, follow-ups, acknowledgements) belongs to that source and target pair.

**The snapshot.** The tool keeps its own copy of both orgs' business groups and environments, so lists open at once.
It shows how old the copy is, turns amber after 24 hours, and can be refreshed at any time.

**Waves.** A migration takes days, so it is split into **waves**: named, saved pieces of work such as *Retail: Sandbox
and Design*. An operator can leave a wave and come back to it over as many sessions as needed.

| Part of a wave | What it means |
|---|---|
| **Name and notes** | Unique for the org pair. Notes say who it is for or what's left |
| **Owner** | The source user who created it. It can't be changed |
| **Scope** | The business groups and environments it covers. Quick picks: **All Sandbox / Design**, **All Production**, a whole business group, or a business group with all its children |
| **Status** | **Open** while it is worked on. **Done** or **Archived** makes it read-only. A wave with open follow-ups can't be marked done or archived |

**What the scope does.** It filters every list, plan and run in the wave. Objects that live in a business group or
environment (environments, Exchange assets, API instances, queues, networks) show only when their business group or
environment is in scope. **Org-level** objects (teams, users, connected apps, trusted domains, API Manager client apps)
belong to the whole org, so they always show. Changing a wave's scope marks its plans *Out of date*, so they are built
again before they run.

**A pattern that works.**

1. **Lower environments first.** The business groups you own, **All Sandbox / Design**. Run the modules in order.
2. **Then Production**, in a wave of its own with the same business groups and **All Production**, so nothing done on
   lower environments can touch Production.

### 5.2 The four stages

Every module tab has the same four stages down its left side.

| Stage | What it is for | Touches Anypoint | Result |
|---|---|---|---|
| **Discover** | See what is in the source, what is already in the target, and choose what to migrate | Reads both orgs | A status per object, and the wave's selection |
| **Plan** | Turn the selection into an ordered list of steps, with a reason for each | Reads (Exchange and API Manager read both orgs again) | A saved plan: what will be created, updated, skipped, done by hand or is blocked |
| **Execute** | Run the plan against the target | **Writes to the target** | A run, with a result per step, and follow-ups |
| **Report** | Check what was done and what is left | Reads the tool's own records | Latest result per object, follow-ups, run history, exports |

#### Discover: what is there, and what is left

A **sync** reads the module's objects from both orgs into the tool and compares each source object with its
**counterpart** in the target (how counterparts are found is in §6.5). With auto-sync on, opening a business group or
environment refreshes it when the tool's copy is more than ten minutes old.

Each object then has one status:

| Status | Meaning |
|---|---|
| **Not migrated** | No counterpart in the target yet |
| **Differs** | A counterpart exists, but some compared fields don't match, or it still has open follow-ups |
| **Migrated** | The counterpart exists and matches. **Migrated (acknowledged)**: its differences were accepted. **Invited**: a user's invite was sent |
| **Failed** | The last attempt to migrate it failed |
| **Skipped / manual** | The tool doesn't migrate it; it is done by hand |

By default the tables show **Not migrated** and **Differs**: what is left to do. The operator opens any row to see
its source and target side by side, field by field.

**Acknowledging a difference.** Some differences are expected: Gov Cloud Plus is a different platform, so a business
group's entitlements may differ by design. The operator can **acknowledge** them, with a reason. The object then
counts as migrated, and the acknowledgement records who accepted what and why. It holds only while later syncs find
the **same** set of differing fields: if a new field starts to differ, the object goes back to *Differs* for a fresh
look. An acknowledgement belongs to the org pair, so it shows in every wave between the two orgs.

**Selecting.** The operator ticks what to migrate. Ticks are saved to the wave at once and survive closing the tool.
There is no need to tick dependencies (an asset's dependencies, a queue's dead-letter queue): the plan adds them.

#### Plan: what will happen, before it happens

The plan turns the selection into **steps**, one per object to create or update, in the order they must run. One
selected object can need several steps: an API instance brings its tiers, policies and contracts; an exchange brings
its bindings and bound queues.

Every step has one **action**, and a **Why** that explains it:

| Action | What Execute does with it |
|---|---|
| **Create** | Creates the object in the target (on Exchange: publishes the version) |
| **Update** | The object is in the target; the run brings it in line (e.g. adds missing roles) |
| **Skip** | Nothing: already there, the difference was acknowledged, or another step covers it |
| **Manual** | Doesn't run it: the tool can't do it. It becomes a follow-up |
| **Blocked** | Doesn't run it: something must happen first (e.g. its business group isn't in the target yet). Fix that, then re-plan |

The operator reviews each **Blocked** and **Manual** step, fixes what can be fixed, and selects **↻ Re-plan**:
building a plan never writes anything, so it can be repeated as often as needed.

**Out of date.** The plan remembers what it was built from. If the selection, the scope or the synced objects change
afterwards (including when a run changes the target), the plan shows *Out of date* and can't run until it is built
again. This makes sure what runs is always what was last reviewed.

#### Execute: running the plan

The operator selects **Run plan**, reads a confirmation that says what will be written and what can't be changed
afterwards, and starts the run.

- Steps run **one after another, in plan order**. A step whose prerequisite failed in this run isn't tried.
- Each step **checks the target just before writing**. If the object is already there, nothing is written.
- The run goes on in the background: the operator can move around the tool and come back.
- The operator can **stop after the current step**. Nothing already done is undone.
- When the run ends, the module reads again what it changed, so Discover shows the new state, and writes a follow-up
  for each object that still needs a person.

Only one run of a module can go on at a time in the app, and nobody can sign out while one is running.

#### Report: what was done, and what is left

| Part | What it gives |
|---|---|
| **Summary** | How many objects are done, failed and skipped, how many follow-ups are open, and how many runs there were |
| **Latest result per object** | The newest real result for every object the wave's runs touched. A later skip doesn't hide an earlier *created* |
| **Follow-ups** | What is left for people, with **Resolve** |
| **Runs** | Every run, with who started it, how it ended and each step's result |
| **Consolidated report** | Every object in the wave's scope, selected or not, with its current state, its plan step and its last result: the view to reconcile source with target |
| **Module tables** | New client ids (Access Management connected apps, API Manager client apps), to hand over |
| **Exports** | JSON and CSV files of all of the above (§9.4) |

### 5.3 Module order and dependencies

The modules depend on each other, so they run in a fixed order (Diagram 4):

1. **Access Management first.** Every other module places its objects in the business groups and environments it
   creates. Until a business group or environment is in the target, their steps are **blocked**.
2. **Exchange before API Manager.** An API instance needs its Exchange asset version in the target, and a custom
   policy needs its policy template.
3. **Anypoint MQ and Network Configurations** need only Access Management, and can run in any order after it.

After each module, the next one is synced and re-planned so that steps which were blocked can now run. Running a
module out of order isn't harmful: its steps are simply blocked, with a reason naming the module to run first.

### 5.4 Follow-ups: the handoff to people

A **follow-up** is a work item the tool couldn't do: an identity provider setting, a secret to hand over, a proxy to
deploy, a VPN device to reconfigure. It is how the tool makes sure nothing is quietly left undone.

**Where they come from.** Execute raises them at the end of a run, one per object and reason:

| Kind | Raised when |
|---|---|
| **Manual** | The tool can't do the step, or did it only in part |
| **Blocked** | The step couldn't run until something else is fixed |
| **Failed** | The step failed, or didn't run because a step it needed failed |
| Module kinds | API Manager has its own, e.g. **New client credentials**, **Proxy to deploy or check**, **Settings not copied**, **Mule 3 API** |

Each says **what to do**, in plain words, e.g. *Create a client app in the target environment's Anypoint MQ, then give
the apps that use these queues its client id and secret*.

**Where they are seen.** On the **Overview** (every open follow-up of the wave, across modules), on the object's row
in **Discover** (an object with open follow-ups shows as *Differs*), and on each module's **Report**.

**How they close.**

| Closed by | When |
|---|---|
| **A person** | Selects **Resolve** and types what they did. The reason is required and kept |
| **A later run** | The run does the object's step with nothing left over |
| **A sync** | It finds the object migrated with no differences (Failed and Blocked follow-ups; Manual ones stay open) |
| **An acknowledgement** | The object's differences are accepted on Discover |

A later run that hits the same problem **reopens** a resolved follow-up, and every change is kept in its history
(raised, updated, reopened, resolved: when, by whom, in which run). Because a wave can't be marked done while any
follow-up is open, follow-ups double as the wave's **completion checklist**.

### 5.5 Several operators working in parallel

A migration can be shared. People who own different business groups can each run their own waves, on their own
machines, against the same org pair.

- **Inside one app**, a module runs one plan at a time, in any wave. A second run of the same module is refused.
- **Across machines**, the tool can't see runs started elsewhere, even against the same source org. Operators agree
  who runs which module, on which source org, and when.
- **Waves don't overlap by design.** Splitting by business group and by environment type (lower versus Production)
  keeps operators out of each other's way.
- **Re-running is safe.** A later run, by anyone, finds what an earlier run created and skips it. Two runs at the
  *same moment* on the same objects aren't guarded against, which is why the agreement above matters.

---

## 6. Functional architecture

This section describes the tool's building blocks and how they work together, at a functional level. It names no
technologies: what matters for an architecture review is where the tool runs, what it talks to, what it keeps, and
how its parts divide the work.

### 6.1 System context

The tool runs entirely on the operator's machine (Diagram 1).

| Party | Role | What passes between it and the tool |
|---|---|---|
| **Migration operator** | Runs the tool | Sign-in details, selections, decisions, resolve notes |
| **Source org: Gov Cloud** | Read | Its business groups, environments and each module's objects. Nothing is written to it |
| **Target org: Gov Cloud Plus** | Read and written | Read to compare and to check before each write; written only by Execute |
| **Connected App in each org** | The door the tool signs in through | Client id and secret, entered each session |
| **Operator's browser and the org's SSO** | Browser sign-in, with SSO and MFA as in Anypoint | The sign-in page; Anypoint returns to the tool on the machine's own loopback address |
| **Local data file** | The tool's memory between sessions | Waves, plans, runs, follow-ups, logs. No secrets |
| **People who receive follow-ups** | Finish what the tool can't | Exported reports, follow-up lists, new client ids, the network blueprint |

There is no server of the tool's own, no shared database, and no third party: calls go straight from the machine to
the two Anypoint control planes.

### 6.2 Logical components

The tool is made of shared services that every module uses, plus one **module adapter** per platform area that knows
that area's objects (Diagram 2).

| Component | What it does |
|---|---|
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

Because the services are shared, every module behaves the same way for the operator: the same stages, statuses,
actions, follow-ups and reports.

### 6.3 Connecting to the two orgs

The tool signs in to each org through a **Connected App** that an org admin creates once. Everyone who runs the tool
against that org uses the same app. Diagram 6 shows the sign-in sequence.

| Method | When it is used | Connected App needed |
|---|---|---|
| **Sign in with browser** (default) | The control plane offers browser sign-in. SSO and MFA work as they do in Anypoint | An app that acts on behalf of a user, with the **Authorization Code** and **Refresh Token** grants |
| **Sign in from the SSO portal** | The org signs in only from a portal tile (e.g. Okta, Entra) | The same browser app |
| **Advanced: username and password** | The control plane doesn't offer browser sign-in | A separate app with the **Password** and **Refresh Token** grants |

How a session works:

- **The browser does the sign-in.** The tool opens Anypoint's sign-in page in the operator's own browser, and
  Anypoint sends the result back to the tool on the machine's loopback address (`127.0.0.1`), never to an outside
  address.
- **Each session renews itself every hour** with a refresh token. This needs the Refresh Token grant and the
  **Background Access** scope on the Connected App; without them the operator signs in again every hour.
- **The tool acts as the user.** The app's **Full Access** scope doesn't add rights: the tool can only do what the
  signed-in user may do in that org.
- **The right org is enforced.** The two cards must be on different org IDs, and a new sign-in during a paused run is
  refused if it is for a different org.

### 6.4 Data flow through the stages

| Stage | Reads | Writes |
|---|---|---|
| **Discover** | Both orgs, for the wave's scope | The tool's copy of the objects, their pairing, their compared fields and their status |
| **Plan** | The tool's copy. Exchange also reads each version's dependencies from both orgs; API Manager reads policies, tiers and contracts | A saved plan for the module and wave, with what it was built from |
| **Execute** | The plan; the source for each object's details; the target just before each write | **The target org**. Then each step's result, a fresh read of what changed, and follow-ups, all in the tool |
| **Report** | The tool's own records | Export files, when asked |

The target is written in **one place only**: Execute. Everything else reads, and keeps its results in the tool.

### 6.5 How objects are matched in the target

To know whether something is "already there", the tool pairs each source object with a **counterpart** in the
target. Pairing is by name or id, never by guesswork, and it is layered:

1. **Business groups** are the backbone. The root org is paired with the target's root; every other business group
   with the target business group of the same name.
2. **Environments** are paired by name inside the paired business group.
3. **Each module's objects** are paired inside the paired business group or environment, by their own key:

| Module | Paired by |
|---|---|
| Access Management | Name (business groups, environments, teams, role groups, connected apps); email (users); the domain (trusted domains) |
| Exchange | Asset id |
| API Manager | Exchange asset id, version and label (API instances); policy and label (automated policies); group name and label (API groups); name (client apps) |
| Anypoint MQ | Name, case included, in the same region |
| Network Configurations | Not paired: the target isn't read. At run time a Private Space or VPN of the same name is found and left alone |

**What this means in practice.** Names are the contract between the two orgs. An object renamed in the target, a
user with another email, or an asset with another id looks *Not migrated*, and a run would create a second one.
Agree on names before migrating, and avoid renaming in the target during the migration.

### 6.6 State models

Four things have a state: an object in Discover, a plan step, a run, and a follow-up (Diagrams 8 and 9).

**Object (Discover).** *Not migrated → Migrated* when a run creates it; *Differs* when compared fields don't match;
*Migrated (acknowledged)* when the differences are accepted, until the set of differing fields changes; *Failed* when
the last attempt failed.

**Plan step.** One action, fixed when the plan is built: create, update, skip, manual or blocked.

**Step result (in a run).**

| Result | Meaning |
|---|---|
| **created** / **updated** | Written to the target |
| **invited** | A user's invite was sent (Access Management) |
| **skipped** | Not written: already there, not a create or update step, stopped, or a step it needs failed |
| **failed** | The step failed; the details hold the error |

**Run.**

| Run status | Meaning |
|---|---|
| **succeeded** | No step failed |
| **partial** | Some steps failed, others were done |
| **failed** | Steps failed and none was done, or the run couldn't go on |
| **stopped** | Someone stopped it, or nobody signed in again in time |
| **aborted** | The tool closed while it ran |

**Follow-up.** *Open → Resolved* (by a person, a later run, a sync or an acknowledgement), and *Resolved → Open*
again if a later run hits the same problem.

### 6.7 What the tool keeps locally

| Kept on the machine | Never kept |
|---|---|
| Per sign-in card: the control plane, client id, sign-in method and SSO portal link | Passwords |
| The snapshot of both orgs' business groups and environments | Client secrets: the tool's own, the source apps', and the new ones the target makes |
| Each module's synced objects, pairing and comparison | Access and refresh tokens |
| Waves, scopes and selections | VPN pre-shared keys, keys and certificate bodies (dropped when the source is read) |
| Plans, runs and step results | |
| Follow-ups and their history; acknowledgements and their reasons | |
| Session logs (masked) | |
| The last wave, tab and stage used, and the auto-sync setting | |

All of this is in a single local data file. It holds org names, object names, user names and emails, so the
machine and the file should be treated like any other internal work data.

---

## 7. Security and data handling

The tool handles two orgs' worth of configuration and the operator's credentials. Its approach: act only as the
signed-in user, keep secrets out of storage entirely, and talk only to the two control planes (Diagram 12).

### 7.1 Identity and access

| Control | What it means |
|---|---|
| **The tool has no rights of its own** | It acts as the signed-in user, with that user's Anypoint permissions. Read access is enough in the source; the target needs create rights. A missing permission shows as an error (HTTP 403), never a workaround |
| **One Connected App per org, owned by its admin** | The org admin decides who may use it and can revoke it at any time |
| **SSO and MFA are kept** | Browser sign-in goes through the org's normal sign-in, SSO portal and MFA included |
| **The right orgs, checked by ID** | The two cards must be on different org IDs. A new sign-in during a paused run must be for the same org, or it is refused and the old session kept |
| **Sessions end cleanly** | Signing out or quitting revokes the tokens at Anypoint. Signing out is refused while a run is going, so a run can't be cut off by accident |

### 7.2 Credentials and secrets

| Item | How it is handled |
|---|---|
| **Password** (Advanced sign-in) | Used once to sign in, then dropped |
| **Connected App client secret** | Kept in memory only, until sign-out or quit, because Anypoint needs it to renew the session. Entered again each session |
| **Access and refresh tokens** | Kept in memory only; revoked at Anypoint on sign-out or quit |
| **Source secrets** | Connected app and client app secrets are dropped as soon as they are read. Network keys, pre-shared keys and certificate bodies are dropped when the source is read |
| **New secrets made by the target** | Not kept. The tool shows the new **client id**; the owner gets the secret from the target |

Nothing in this list is ever written to disk.

### 7.3 Data at rest and in logs

- **Local only.** The tool's data file and logs stay on the operator's machine. Nothing goes anywhere except the two
  Anypoint control planes.
- **Masked before stored.** Passwords, client secrets and tokens are masked before anything is logged, so logs and
  exports never contain them.
- **Still internal data.** Logs and exports do hold org names, object names, user names and emails. Share them only
  with people allowed to see those.
- **Safe spreadsheets.** In CSV exports, a cell that starts like a formula (`=`, `+`, `-`, `@`) is prefixed so a
  spreadsheet shows it as text instead of running it.

### 7.4 Integrity of what is copied

| Check | Where |
|---|---|
| Every downloaded file is checked against the checksum (sha1 or md5) Exchange gives for it before it is published | Exchange |
| Download links that aren't HTTPS are refused | Exchange |
| Files over 500 MB aren't downloaded; they are left for a person to publish | Exchange |
| Source business group ids inside files and policy settings are replaced with the target's | Exchange, API Manager |
| Policy settings that point at the source control plane are flagged for a person to check | API Manager |
| Queue, exchange and binding names are checked before they are sent | Anypoint MQ |

---

## 8. Safety, reliability and recovery

A migration writes to a live platform, so the tool is built to make mistakes hard to make and interruptions cheap
to recover from (Diagram 7).

### 8.1 Guardrails before a run

| Guardrail | What it prevents |
|---|---|
| **Read-only until Execute** | Discover and Plan never write. Teams can explore and plan freely |
| **Every step explained** | The plan's **Why** says why each step will create, update, skip, wait or need a person |
| **Out-of-date check** | A plan whose selection, scope or synced data changed can't run. It must be built again, so what runs is what was reviewed |
| **Blocked, not guessed** | A step whose prerequisite is missing (a business group, an environment, an Exchange asset, a region) is blocked with the fix named, never run against the wrong place |
| **Nothing-to-do check** | A plan with no create or update step can't be run |
| **Out-of-scope ticks left out** | Objects ticked but no longer in the wave's scope, or gone from the source, are never planned |
| **Confirmation before writing** | The run's confirmation says what will be written, and what can't be changed afterwards (an Exchange version can't be overwritten; MQ FIFO and encryption, and a Private Space's name and network, can't be changed) |
| **Stale data flagged** | The snapshot and each module's last sync turn amber after 24 hours |

### 8.2 Guardrails during a run

| Guardrail | What it does |
|---|---|
| **Check before write** | Each step looks at the target just before writing and skips what is already there |
| **Dependencies respected** | A step whose prerequisite failed in this run isn't tried, so nothing is created in a half-built place |
| **One run per module** | A second run of the same module is refused while one is going, in any wave |
| **No sign-out mid-run** | The session can't be ended while a run is going |
| **Stop after the current step** | Ends the run cleanly: the step in progress finishes, the rest isn't run, nothing is undone. Access Management stops after the type in progress; Network Configurations runs to the end |
| **Patience with the platform** | When Exchange answers a publish with a gateway error, the tool checks the target six times, ten seconds apart, before calling it failed: the publication may still finish |

### 8.3 Interruptions and recovery

| Interruption | What happens | To finish |
|---|---|---|
| **A session expires mid-run** and can't be renewed | The run **pauses** at that step and asks for a new sign-in to the same org, for up to **45 minutes**. After sign-in it retries the step once and carries on. If nobody signs in in time, the rest of the run is stopped | Nothing, if someone signs in. Otherwise re-plan and run again |
| **The tool closes or crashes** | The run can't go on. At next start it is marked *stopped before it finished*. What ran stays in the target | Sync, re-plan, run again: what is there is skipped |
| **A step fails** | The run goes on with the steps that don't need it. The failure and its cause are recorded and raised as a follow-up | Fix the cause, re-plan, run again |
| **The operator stops the run** | The current step finishes; the rest is marked *not run* | Re-plan and run again |

The common thread: **every run can be repeated safely**. A new plan built after a run skips what is already in the
target, and every step checks again before it writes. Network Configurations is the exception to the pause: a step
whose session expired there simply fails, and a rerun finishes it.

### 8.4 What is not rolled back

- **Completed steps stay.** A stopped, failed or aborted run keeps everything it created.
- **Nothing is deleted by the tool.** Removing something created by mistake is done by hand in the target.
- **Some things are permanent once created**: a published Exchange version (it can only be deleted), an MQ queue's or
  exchange's FIFO and encryption setting, and a Private Space's name, network and region.

This is why the playbook (§12) puts a review of the plan before every run, and lower environments before Production.

---

## 9. Audit, reporting and evidence

Everything the tool does is recorded, so progress can be shown at any time and completion can be evidenced at the
end.

### 9.1 Session logs and API call log

A **session** is everything from one sign-in to the next: the sign-in, the pages opened, and every sync, plan and
run. Each session's log is kept on the machine across restarts.

| Record | What it holds |
|---|---|
| **Session list** | Each session with the stages it ran (e.g. *Exchange Execute ×2*), its status (active, succeeded, partial, failed, stopped, aborted) and its count of entries and errors. Searchable by any text in the log |
| **Session log** | Every entry in time order. Calls to Anypoint show method, path, HTTP status, duration and retries. Filters by stage, level, step, object, HTTP status or text |
| **API Call Log** | The live log of the current session's calls to Anypoint, with search and download |

To find why a step failed, the operator filters the log to errors: the failed step's line names its step number,
type, name and ID.

### 9.2 Run history and latest results

Each module's Report keeps every run of the wave: its number, the plan it ran, who started it, when, how it ended,
and the result and message of every step. **Latest result per object** condenses this to one row per object, and the
**consolidated report** sets every object in scope against its current state and last result.

### 9.3 Decisions and follow-up history

| Decision | What is recorded |
|---|---|
| **Acknowledging a difference** | Who, when and the reason, on the object. Visible in every wave of the org pair |
| **Resolving a follow-up by hand** | Who, when and the reason (required), with the follow-up and in the session log |
| **Every follow-up change** | Raised, updated, reopened, resolved: when, by whom, in which run, with the *what to do* text at the time |
| **Plans** | Their number, who built them and when |

### 9.4 Exports

| Export | From | What it is for |
|---|---|---|
| **Report JSON** | Each module's Report | Everything on the page: runs with their steps, latest results, follow-ups (resolved ones too), and the consolidated report |
| **Consolidated CSV** | Each module's Report | One row per object in scope, with its status, differences, acknowledgement, target counterpart, plan action, last run result and open follow-ups. The main reconciliation file |
| **Steps CSV** | Each module's Report | Every step of every run |
| **Follow-ups CSV** | Each module's Report | Every follow-up, open and resolved, with who resolved it and why |
| **Session log JSONL / CSV** | Overview | One session's full log |
| **Network blueprint** (Markdown and JSON) | Network Configurations, Plan | The network team's picture of the move: CIDR plan, VPN and Transit Gateway, static IPs, ingress TLS, DNS cutover |
| **Mule app build-file report** (Markdown and JSON) | Network Configurations, Plan | Every change made when rewriting app build files for CloudHub 2.0 |

Report files are named by module, wave and date (e.g. `api_manager-wave-3-steps-2026-11-18.csv`). **Evidence for
sign-off**: for each module, the consolidated CSV and the follow-ups CSV, plus the wave marked **done**, which the
tool allows only once every follow-up is resolved.

---

## 10. Limits and known gaps

What the tool does not do today, and the limits it works within. Each one has a workaround, given in the guide and
summarised here.

### 10.1 Coverage

| Limit | Workaround |
|---|---|
| **API Manager doesn't read Design environments**, nor agent, broker, MCP or LLM instances | Recreate them by hand |
| **Mule 3 API instances** aren't migrated | Migrate by hand, or plan a Mule 4 upgrade |
| **Proxies aren't deployed**; Flex Gateway instances are configuration only | Deploy and register from API Manager in the target |
| **Exchange**: only its supported asset types; nothing shared from other orgs or provided by MuleSoft | Those must already be available in the target |
| **Secrets, messages, identity providers, Transit Gateways, TLS certificates** aren't migrated | See §4.7 |

### 10.2 Scale

| Limit | Workaround |
|---|---|
| An Exchange plan holds up to **2,000 versions**, dependencies included | Select fewer assets per plan; run again for the rest |
| Exchange doesn't download files over **500 MB** | Publish those versions by hand |
| API Manager lists stop at **5,000 items** per environment (client apps: per org) | Objects past that aren't shown; handle them by hand |
| **Select all** and **Clear all** act on up to **5,000 rows** | Narrow the filters and repeat |
| Network Configurations reads static IPs for the **first 100 apps** of an environment | Check the rest by hand |

### 10.3 Behaviour

| Limit | What it means |
|---|---|
| **Matching is by name or id** | An object renamed in the target looks *Not migrated*, and a run would create another one (§6.5) |
| **No rollback, no delete** | Mistakes are cleaned up by hand in the target (§8.4) |
| **Network Configurations doesn't read the target** | Its rows always show *Not migrated*; progress is followed on Report. It has no stop and no sign-in pause, and nothing is re-read after a run |
| **No region choice in Plan** | Anypoint MQ: if the target environment has several regions but not the source's, the step is blocked until that region is added. Network Configurations: a Private Space takes the source VPC's region |
| **The root org's settings are never changed** | Set them by hand in the target |
| **Some follow-ups come back on every run** | API Manager's own kinds and Network Configurations' manual and blocked steps are raised again by each run that reaches them. Untick rows that are done before re-planning |

### 10.4 Operation

| Limit | What it means |
|---|---|
| **Runs on other machines aren't seen** | Operators agree who runs which module, on which source org (§5.5) |
| **Browser sign-in only on control planes that offer it** | Elsewhere, the Advanced sign-in with a separate password Connected App, which needs a user with an Anypoint password |
| **Without a refresh token, sessions last an hour** | Add the Refresh Token grant and Background Access scope to the Connected App |
| **The tool's data lives on one machine** | Waves, plans and logs are on the machine where the tool ran. Exports are the way to share them |

---

## 11. Roles and responsibilities

| Role | Before the migration | During | After |
|---|---|---|---|
| **Programme lead** | Agrees the wave plan, the owners per business group and environment, and the cutover windows | Tracks progress through the Overview and the exports | Signs off each wave once it is marked done |
| **Org admins** (source and target) | Create a Connected App in each org; give operators read access in the source and create rights in the target | Grant missing permissions when a sync or run reports HTTP 403 | Retire the Connected Apps when the migration is over |
| **Migration operators** | Learn the tool; confirm the org IDs | Sync, select, plan, review, run, report; acknowledge expected differences; resolve follow-ups | Export the reports; mark waves done |
| **Architects** | Review naming between the orgs, region choices, Private Space design (name, network, business group) and module order | Review plans before Production runs, especially steps that can't be changed later | Review the consolidated reports |
| **Identity provider admin** | Sets up SSO in the target before users are invited | Maps identity provider groups the tool can't set | |
| **Users** | | Accept their invites to the target | |
| **API team** | | Deploy proxies, register Flex Gateways, apply policies with secret values, set TLS contexts, migrate Mule 3 instances | Confirm APIs work in the target |
| **API consumers and app owners** | | Receive new client ids and secrets; request access again where a contract wasn't migrated | Switch their apps to the new credentials |
| **Network team** | Fixes VPC blockers in the source (legacy VPNs, peering, MuleSoft DNS domains); decides the target network design using the blueprint | Configure VPN remote devices with the new keys; recreate routes; redesign peering and Direct Connect; add TLS certificates; create Transit Gateways | Allowlist changes with partners and clients; DNS cutover; confirm tunnels and traffic |

---

## 12. Recommended rollout playbook

The phases below follow the guide's recommendations (Diagram 5). Durations depend on the size of the org and are
left to the programme plan.

### Phase 0: Prepare

1. **Connected Apps** in both orgs, of the kind the operators' sign-in method needs, with Refresh Token and
   Background Access so sessions renew by themselves.
2. **Permissions**: read in the source, create in the target, for every operator.
3. **Identity provider** set up in the target, so invited SSO users can sign in.
4. **Wave plan**: which business groups, lower environments first, Production last; who owns each wave; who runs
   which module on which source org.
5. **Naming**: agree that names in the target match the source, and freeze renames during the migration.
6. **Network readiness**: fix VPC blockers in the source; decide each Private Space's business group and region;
   check that each target environment has the Anypoint MQ regions its queues need.

### Phase 1: Lower-environment wave

Run the modules in order: **Access Management → Exchange → API Manager → Anypoint MQ → Network Configurations**.
For each module, every time:

1. **Sync** just before planning.
2. **Select** what to migrate.
3. **Build the plan** and review every **Blocked** and **Manual** step; acknowledge expected differences; **Re-plan**.
4. **Run**, and watch the results.
5. On **Report**, check the latest results and work the follow-ups.
6. Sync and re-plan the next module, so steps that were blocked can run.

### Phase 2: Validate

- Invited users accept their invites; role groups then show as migrated.
- Hand over new client ids and secrets (Access Management connected apps, API Manager client apps).
- The API team deploys proxies and finishes the API follow-ups; app teams test in the lower environments.
- Review what was learned, and adjust the Production wave before it starts.

### Phase 3: Production wave

A new wave with the same business groups and **All Production**, run in the same module order. An architect reviews
each plan before it runs, especially steps that can't be changed later.

### Phase 4: Cutover

Coordinated with the network team and app owners:

- VPN remote devices configured with the new tunnel keys; both tunnels confirmed up.
- Partners and clients allowlist the new Private Space addresses **before** cutover.
- Load balancer DNS cutover; load balancer follow-ups are resolved only when clients have confirmed.
- Consumers switch to the new client credentials.
- In-flight MQ messages handled as part of the application cutover.

### Phase 5: Close-out

1. Resolve every follow-up, with a reason.
2. Export the consolidated and follow-ups CSVs per module, as evidence.
3. Mark each wave **done** (the tool allows it only with no open follow-ups), then archive it.
4. Retire the Connected Apps used for the migration.

---

## 13. Risks and mitigations

| Risk | Impact | How the tool mitigates it | What the programme should do |
|---|---|---|---|
| **Working against the wrong org** | Objects created in the wrong place | Shows each card's org ID; refuses two cards on the same org; refuses a different org when signing in again mid-run | Check org IDs, not names, at every sign-in |
| **Creating something that can't be changed** (Private Space name, network or region; Exchange version; MQ FIFO or encryption) | Recreation by hand, possibly with downtime or lost messages | Plan reasons and the run's confirmation name what is permanent | Architect review of plans before Production runs; lower environments first |
| **A Private Space in a commercial region** | The space can't be moved later | The plan warns when the source VPC's region isn't a GovCloud one | Decide and confirm the region in Phase 0, before any Network run |
| **Two operators running the same module at once from different machines** | Duplicate work or confusing results | One run per module inside an app; each step checks before writing | Agree who runs which module on which source org |
| **SSO users can't sign in to the target** | Users blocked after accepting invites | Follow-ups name the identity provider work | Set up the identity provider before Access Management runs |
| **API consumers break on new credentials** | Outages for consuming apps | Lists every new client id next to the old one; a follow-up per client app | Communication plan and cutover window for consumers |
| **Network cutover outage** | Traffic lost to partners or clients | Blueprint export; load balancer follow-ups say "do not close until clients have confirmed" | Network-led cutover plan; allowlists updated before DNS changes |
| **Exposure of credentials** | Security incident | No secrets at rest; logs masked; tokens revoked on sign-out | Share exports only internally: they hold names and emails |
| **Sessions expiring during long runs** | Interrupted runs | Hourly renewal; a 45-minute pause to sign in again; safe retry | Configure Refresh Token and Background Access on the Connected Apps |
| **An interrupted run** (crash, stop, failure) | Partly migrated objects | Runs marked clearly; re-plan and re-run skip what is there | Make "sync, re-plan, run again" the standard recovery |
| **Planning from stale data** | Wrong answers in the plan | Out-of-date check; amber after 24 hours | Sync just before planning |
| **Work left undone unnoticed** | A migration that looks finished but isn't | Follow-ups with history; a wave can't be marked done while any are open | Track open follow-ups as the completion measure |
| **Accepting differences that matter** | Configuration gaps in the target | Acknowledgements need review, record a reason, and lapse when the differences change | Agree who may acknowledge, especially for business group entitlements |
| **Renames between the orgs** | Duplicates created in the target | Matching is predictable: by name or id only | Freeze renames during the migration |
| **Mule 3 APIs and other uncovered areas** | Work outside the tool | Follow-ups list each Mule 3 instance | Plan the upgrades or manual work as separate tasks |

---

## 14. Glossary

| Term | Meaning |
|---|---|
| **Acknowledge** | Accept a difference between source and target as expected, with a reason, so the object counts as migrated |
| **Blocked** | A plan step that can't run until something else is fixed, e.g. its business group isn't in the target yet |
| **Connected App** | The app in each org that the tool signs in through, created by the org admin |
| **Consolidated report** | Every object in the wave's scope with its current state, plan step and last result |
| **Control plane** | An Anypoint Platform address that an org lives on |
| **Counterpart** | The object in the target paired with a source object |
| **Differs** | The object exists in the target, but compared fields differ, or it has open follow-ups |
| **Follow-up** | A work item for a person: something the tool couldn't do, tracked until resolved |
| **Manual** | A plan step the tool can't do; it becomes a follow-up |
| **Module** | A tab of the tool for one platform area, e.g. Exchange |
| **Org-level** | An object that belongs to the whole org, shown whatever the wave's scope |
| **Org pair** | The source and target orgs a session is signed in to |
| **Out of date** | A plan whose selection, scope or synced data changed after it was built; it must be re-planned |
| **Plan, step** | The plan is the ordered list of steps Execute will run; a step is one object to create or update |
| **Private Space** | The CloudHub 2.0 network a CloudHub 1.0 VPC is recreated as |
| **Run** | One Execute pass over the plan |
| **Scope** | The business groups and environments a wave covers |
| **Snapshot** | The tool's saved copy of both orgs' business groups and environments |
| **Sync** | Reading a module's objects from both orgs into the tool and comparing them |
| **Wave** | A named, saved unit of work: business groups and environments migrated together |

---

## Appendix A. Diagrams

The Mermaid scripts are in [DIAGRAMS_MERMAID.md](DIAGRAMS_MERMAID.md), each with a short note for turning it into a
finished diagram.

| # | Diagram | Type | Supports |
|---|---|---|---|
| 1 | System context | Flowchart | §3, §6.1 |
| 2 | Logical components | Flowchart | §6.2 |
| 3 | The four stages, with their loops | Flowchart | §5.2 |
| 4 | Module order and dependencies | Flowchart | §5.3 |
| 5 | Rollout playbook | Flowchart | §12 |
| 6 | Signing in, and signing in again during a run | Sequence | §6.3, §8.3 |
| 7 | One Execute step | Sequence | §5.2, §8.2 |
| 8 | Object status in Discover | State | §5.2, §6.6 |
| 9 | Follow-up lifecycle | State | §5.4, §6.6 |
| 10 | Conceptual data model | Entity-relationship | §6.7 |
| 11 | What becomes what in the target | Flowchart | §2.1, §4 |
| 12 | Trust boundaries and data handling | Flowchart | §7 |
| 13 | How a plan picks each step's action | Flowchart | §5.2 |

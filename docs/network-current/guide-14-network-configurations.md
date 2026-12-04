# Network Configurations

## What this tab migrates {#about}

Network Configurations moves a CloudHub 1.0 network to CloudHub 2.0. Each VPC is recreated as a **Private Space** in
the target. When the tool creates the space, it also gives it:

- the VPC's region, CIDR block and reserved corporate ranges (from its static routes);
- the VPC's firewall rules, as inbound rules;
- the VPC's internal DNS;
- the environments you choose in the [plan options](#plan-options);
- the business groups the VPC is shared with, when those rows are ticked;
- the load balancer's allowlist, as inbound HTTPS rules, when the load balancer is ticked.

Then it creates, on the new space, each ticked VPN that has a remote address and an ASN in the source. Everything else becomes a checklist item: Execute records it as a
follow-up for the network team. That covers static routes, peering and Direct Connect, load balancers and their proxy
rules, static IPs and load balancer addresses, and the remote side of every VPN.

**Transit Gateways** and **Load balancer TLS contexts** aren't migrated: create them by hand in the target.

Points to know:

- **Only the source is read.** Nothing is compared with the target, so every row shows **Not migrated**, before a run
  and after it. What a run did is on [Report](#report).
- **Run Access Management first.** A step waits until its business group is in the target, unless you pick a target
  business group for the space in the [plan options](#plan-options).
- **A run doesn't delete anything.** It creates Private Spaces and VPNs, and changes only the spaces it has just
  created. A Private Space that already has the same name in the target business group is left as it is.

## Discover {#discover}

The categories, in table order. Each table's title starts with **CloudHub 1.0 ·**:

{{categories:network-configurations}}

Every row belongs to one source business group; nothing is org-level. A sync reads the source only, one business
group at a time (see [Sync](#discover/sync)). There is nothing to compare, so the drawer has no
**Differs**, no **Acknowledge** and no **↻ Recheck**. Its compared fields say "Nothing to compare until the object exists
in the target.", and **Target** says "No counterpart in the target yet".

### What one row is

| Category | One row | Name shown |
|---|---|---|
| **VPCs → Private Spaces** | A VPC | The VPC's name |
| **VPC CIDR blocks** | The VPC's CIDR block | The CIDR, e.g. `10.0.0.0/24` |
| **VPC environment associations** | An environment the VPC serves, or a business group it's shared with | "*vpc* ↔ *environment*", "*vpc* ↔ shared with business group *id*" |
| **VPC firewall rules** | An inbound rule | "*protocol* *from*–*to* from *cidr*", e.g. "tcp 8081–8082 from 0.0.0.0/0" |
| **VPC DNS configurations** | The VPC's internal DNS servers and special domains | "*vpc* DNS" |
| **VPC static routes** | A route through a connection. The **Local** and **Internet Gateway** routes every VPC has aren't listed | "*cidr* → *next hop*" |
| **VPNs** | A VPN connection of the VPC | Its name |
| **Transit Gateways** | Not read: one placeholder row (below) | |
| **Peering and Direct Connect** | A VPC peering or Direct Connect link | "VPC peering *name*", "Direct Connect *name*" |
| **Load balancers** | A dedicated load balancer, and each of its proxy rules as a row of its own | The load balancer's name; a rule as "*input path* → *app*" |
| **Load balancer TLS contexts** | A certificate on a load balancer, by name and expiry only | The certificate's name |
| **Static IPs and load balancer addresses** | An app's static IPs, or a load balancer's public addresses | "*app* (*environment*)", "*load balancer* (load balancer)" |

Fields that hold keys, pre-shared keys or certificate bodies are dropped when the source is read, so they never show.

### What can't be selected

**Transit Gateways** and **Load balancer TLS contexts** have no boxes, no **Select all *n*** and no **Clear all *n***:
they aren't migrated. Create them by hand in the target.

The **Transit Gateways** table is the one empty table that still shows, open, because the tool never reads Transit
Gateways. It has a single placeholder row: **Automation** "Manual", **Notes** "This requires a connection to the AWS
instance and will need to be created manually."

See [Narrowing to a VPC](#discover-vpc) for what ticking a VPC does to the other tables.

### Columns

The **VPCs → Private Spaces** table shows the VPC as read from the source:

| Column | What it shows |
|---|---|
| **VPC** | The VPC's name |
| **Business group** | Its source business group |
| **Region**, **CIDR block** | The VPC's AWS region and CIDR block |
| **Environments** | The IDs of the environments the VPC lists as associated. The **VPC environment associations** table names them |
| **Firewall rules** | How many inbound rules it has |
| **DNS servers** | Its internal DNS servers |
| **Status** | The VPC's own state in the source, not a migration status |
| **Automation**, **Notes**, **Updated** | As below |

The other tables show **Name**, **Business group**, **Automation**, **Notes**, **Status** (always **Not migrated**)
and **Updated**. See [the asset table](#discover/asset-table).

**Automation** says how much the tool can do:

| Automation | Meaning | Categories |
|---|---|---|
| **Automatic** | Created with the Private Space, or set on it | VPCs, CIDR blocks, environment associations, firewall rules, DNS |
| **Validate** | Recreated, then someone confirms it works | VPNs, load balancers and their proxy rules, static routes |
| **Manual** | A network-team decision; nothing can be copied | Peering and Direct Connect, TLS contexts, static IPs, proxy rules that rewrite the path |

**Notes** says what to know about the row:

| Category | Note |
|---|---|
| VPC | "Recreated as a Private Space in the target (the VPC upgrade tool works inside one org only)", then each "Check: …" and "Blocked: …" (below) |
| DNS | "Name resolution must be checked after the move" |
| Static route | "Needs its VPN or Transit Gateway connection in the target first" |
| Shared business group | "Share the Private Space with this business group in the target" |
| Peering, Direct Connect | "VPC peering can't be moved; redesign with Transit Gateway or VPN" (or "Direct Connect can't be moved; …") |
| VPN | "Recreated in the target, then the operator confirms the tunnel or attachment is up" |
| Load balancer | "Becomes an ingress endpoint; the cutover (DNS update, DLB failover) is manual" |
| Proxy rule that rewrites the path | "This proxy rule may not map directly to CloudHub 2.0 ingress" |
| TLS context | "Certificate content is not read; it must be manually added in the target organization" |
| Static IPs | "Partners that allowlist these addresses must add the Private Space egress addresses before cutover"; for a load balancer, "Clients that allowlist these addresses must add the Private Space ingress addresses before cutover" |

A VPC's **Blocked:** notes stop its Private Space being created (see [Plan](#plan)):

- "The VPC has no CIDR block, so the network cannot be set"
- "The VPC has no region"
- "Internal DNS domain *domain* is a MuleSoft domain, which a Private Space does not allow"
- "*n* legacy VPN(s) in the organization; the VPC upgrade requires none (recreate as current VPNs first)"
- "VPC peering or Direct Connect is configured; move it to Transit Gateway or VPN first"

The drawer's **Summary** lists the fields as read from the source. `vpc` is the ID of the VPC a row belongs to.

## Narrowing to a VPC {#discover-vpc}

Under the filters: "Select a VPC to narrow the other sections to that VPC and its business group. Clear the VPC
selection to see everything again." While one or more VPCs are ticked, the other tables list only those VPCs' rows
(the VPCs table still lists every VPC), and **Select all *n*** and **Clear all *n*** act on those rows only.

> [!IMPORTANT]
> Narrowing hides rows, but doesn't untick them. Rows of another VPC that you ticked before stay selected, and the plan
> includes them. Clear the VPC selection to see every ticked row before you plan.

## Plan {#plan}

The plan has one step per ticked object, in table order (VPCs first), by name within each table. Its sections are the
Discover tables. Transit Gateways and TLS contexts never appear. The plan is built from the last sync only, plus the
target's business groups for the [plan options](#plan-options).

### What each step does

| Row | Action | Reason shown |
|---|---|---|
| A VPC | **Create** | "Create Private Space "*name*" in the target: region *region*, CIDR *cidr*; *n* firewall rule(s). The name and network can't be changed after creation." The reserved corporate CIDRs and the internal DNS servers are listed too, when the VPC has them. Then "Check first: …" with its warnings (below). If a ticked load balancer of this VPC has an allowlist: "The load balancer allowlist (*list*) is added as inbound HTTPS rules on the space." |
| A CIDR block | **Skip** | "Set with the Private Space: the network (region and CIDR *cidr*) is applied when the space is created." This is the action whether or not its VPC is ticked or blocked |
| A firewall rule or DNS, when its VPC is being created | **Skip** | "Set with the Private Space: added to its firewall rules when the space is created." / "Set with the Private Space: applied to its internal DNS settings when the space is created." |
| An environment association, when its VPC is being created | **Skip** | "Set with the Private Space: the environments option (*all*, *sandbox* or *production*) decides which environments can deploy to it, replacing this per-environment association." |
| A shared business group, when its VPC is being created and the group is in the target | **Skip** | "Set with the Private Space: it is shared with the target business group *id* (the counterpart of *id*) when the space is created." |
| A VPN with a remote address and ASN, when its VPC is being created | **Create** | "Create VPN "*name*" on the new Private Space: remote *address*, local ASN *asn*, routes *routes* (or none). The target generates new tunnel keys, so the remote device must be reconfigured; the space's network may need up to 30 minutes to be ready first." |
| A load balancer, when its VPC is being created | **Manual** | "After the Private Space is created this is not marked migrated: … every client that allowlists the old load balancer address must first allowlist the new CloudHub 2.0 ingress IPs (known once the space is ready). Then do the DNS cutover. Do not close this until clients have confirmed." |
| Anything else | **Manual** | See *Manual steps* below |

Firewall rules, DNS and the CIDR block are applied with the space whether or not their rows are ticked: they come
with the VPC. Business group shares are applied only when their row is ticked, and so is the load balancer allowlist.

The VPC's "Check first:" warnings:

| Warning | What it means |
|---|---|
| "Region *region* is a commercial AWS region; choose the GovCloud Plus region for the space (it can't be changed later)" | Shown when the source region isn't a GovCloud one. The plan has no region option: the space is created with the source VPC's region |
| "This is the default VPC; the upgrade requires the default setting disabled, and a Private Space is not the default" | The source VPC is the org's default VPC |
| "The VPC upgrade requires at least 25% free space and 100 free IPs per subnet; this cannot be checked from the API" | Shown on every VPC that has a CIDR block |
| "The VPC is shared with *n* business group(s); share the Private Space with them in the target" | The VPC is shared |

### Blocked steps

| Reason | On | Fix |
|---|---|---|
| "The business group isn't in the target yet. Migrate it in Access Management first, or pick a target business group for the space." | Any row whose business group has no counterpart in the target | Run [Access Management](#access-management/plan), sync, **↻ Re-plan**. For a VPC you can instead pick a business group in the [plan options](#plan-options); the other rows always use the business group's counterpart |
| "Choose which environments can deploy to the Private Spaces (All, Sandbox or Production) in the Plan options, then re-plan." | Every VPC, until the option is set | Set **Environments that can deploy to the spaces**, then **↻ Re-plan** |
| "Can't be created as a Private Space: *the VPC's blockers*." | A VPC with a **Blocked:** note (see [Discover](#discover)) | Fix what the note says in the source, sync, **↻ Re-plan** |
| "Waits for Private Space step #*n* ("*name*"): *that step's reason* Once the space exists the tool will *…*." | A firewall rule, DNS, per-environment association or VPN (with remote address and ASN) whose VPC step is blocked | Unblock step #*n*, then **↻ Re-plan** |

In the [step details](#plan/step-drawer), **Runs after** always says "Nothing: this step doesn't wait for another.",
and **Blocked by** never shows, even on a step that "Waits for Private Space step #*n*". The **Why** text names the
step it waits for.

### Manual steps

| Reason | On |
|---|---|
| "Ingress: add "*rule*" to the Private Space's firewall rules. … Then check the space's egress rules: CloudHub 1.0 has none to copy." A rule open to 0.0.0.0/0 adds "It is open to the internet (0.0.0.0/0): confirm that is intended." | A firewall rule whose VPC isn't ticked |
| "DNS: set servers *servers* and special domains *domains* in the Private Space's network settings, then test name resolution; …" | DNS whose VPC isn't ticked |
| "Route *route*: recreate it once the VPN or Transit Gateway it goes through exists in the target; reserve *cidr* so the space's CIDR doesn't overlap." | Every static route |
| "VPN: create a VPN to *address* (local ASN *asn*, remote networks *networks*) on the new space. The target generates new tunnel keys, so the remote side must be reconfigured; then confirm both tunnels are up (source: *status*)." | A VPN whose VPC isn't ticked, or that has no remote address or ASN |
| "Addresses *addresses* (*kind*): ask every party that allowlists them to add the new Private Space … addresses before cutover, …" | Static IPs and load balancer addresses |
| "Share the new Private Space with business group *id*: it isn't in the target yet. Migrate it in Access Management, then re-plan." | A shared business group with no counterpart in the target, when its VPC is being created |
| "Create in the target to match the source (the tool does not create it yet).", then the row's notes | Other **Automatic** rows: an environment association or business group share whose VPC isn't ticked, or a share whose VPC step is blocked |
| "Recreate in the target, then confirm it works (tunnel up, session established, handshake).", then the row's notes | Other **Validate** rows: load balancers whose VPC isn't being created, proxy rules |
| "Manual: needs a network-team decision; nothing can be copied.", then the row's notes | Peering and Direct Connect, proxy rules that rewrite the path |

The step details list the step's fields under their own names, such as `vpc`. The target business group isn't among
them. The plan options show the one you picked for a VPC, or the default; with neither, the space goes to the
counterpart of the VPC's business group.

The plan goes [Out of date](#plan/out-of-date) whenever a step would change, including after a change to the plan
options: **↻ Re-plan** after each change. [Continue to Execute](#plan/continue) opens whenever the plan has a step
and isn't out of date, even when no step is **Create**.

## Plan options {#plan-options}

The **Private Space business group** card sits above the plan. Its title also shows the default business group, or
"each VPC's mapped business group" when no default is picked. It shows as soon as the tab is on the Plan stage, before
any plan is built. It is open while no environments choice or no default business group is saved, or after an error, and
folded otherwise. As it says: "A Private Space belongs to one
business group, and its name and network can't be changed afterwards. Pick where each is created."

The choices are saved with the wave.

| Item | What it does |
|---|---|
| **Environments that can deploy to the spaces** | Required: **All Environments**, **All Sandbox Environments** or **All Production Environments**. Until one is chosen, every VPC step is **Blocked**. As the note says: "Required. Applied to every Private Space created (all business groups); it replaces the space’s existing association. Re-plan after a change." Once chosen it can be changed, but not cleared. Until then it reads "— choose (required) —". |
| **Default for every VPC** | The target business group every VPC's space is created in. "— the VPC’s mapped business group —" uses each VPC's own business group's counterpart in the target |
| **VPC** / **Create the space in** | One VPC's business group, which beats the default. "— default (*name*) —" uses the default; with no default it reads "— default (its mapped business group) —". Lists only the VPCs in the current plan |
| **Export network blueprint** | Saves a blueprint for the network team as a Markdown file you choose, with a `.json` file beside it: "CIDR plan, VPN / Transit Gateway, static IPs, ingress TLS and DNS cutover for the target". It covers every network object of the wave's business groups, ticked or not, and assumes the target region us-gov-east-1. Then: "Saved *path* (and .json)" |
| **Private Space name for the apps**, **Transform Maven poms…** | Rewrites Mule app poms for CloudHub 2.0: "cloudHubDeployment → cloudhub2Deployment; writes <pom>.cloudhub2.xml and a report, credentials masked". The name you type becomes the deployment target in every pom. Leave it empty and each pom gets `<private-space-name>` to replace by hand. Pick the pom.xml files, then where to save the report (Markdown, with a `.json` beside it). Each changed pom is written next to the original, which isn't changed, as soon as you pick the files, so cancelling the report dialog still leaves them written. Then: "*n* change(s) in *n* pom(s); report *path*". *n* pom(s) counts every pom you picked |
| "Reading the target's business groups…" | The business group lists are loading |

Which business group a space is created in: the VPC's own choice, else the default, else the counterpart of the VPC's
business group. Only VPC steps use the options; every other row uses the counterpart of its business group.

**To create a VPC's space in another business group:**

1. Tick the VPC in Discover, and select **Build plan** (or **↻ Re-plan**). The VPC now shows in the card's table.
2. Under **Create the space in**, pick the business group.
3. Select **↻ Re-plan**. The VPC step now uses it.

## Execute {#execute}

The stage says: "Creates each VPC's Private Space in the target, and records every other step as a follow-up for the
network team." **Run plan (*n* steps)** counts every step. Its confirm:

"Create *n* Private Space(s) in the target and record the other *m* step(s) as follow-ups? A Private Space can't be
renamed, and its network can't be changed after creation."

*n* is every **Create** step, VPNs included. *m* is every other step, **Skip** steps included, though they raise no
follow-up. Every step is listed, whether or not **Show skipped** is ticked.

Steps run one at a time, in plan order, so each VPC's space comes before its VPNs:

| Step | What it does in the target | Ends |
|---|---|---|
| VPC | Looks for a Private Space of the same name (in any case) in the target business group. If there is none, it creates the space and sets its network (region, CIDR, reserved CIDRs). Then it: adds the allowlist as inbound HTTPS (443) rules, removing the default open HTTP/HTTPS rules when the allowlist is restrictive; adds the VPC's firewall rules as inbound rules (skipping any already there, and any without a CIDR or whole-number ports); sets the internal DNS; and sets which environments can deploy to the space (the chosen environments for all business groups, plus each shared business group), replacing what was there | **created**, with **Target** *id*. If the space is already there: **skipped** "Already in the target", with its id. Nothing on that space is changed and no follow-up is raised |
| VPN | Runs only if this run's VPC step created or found the space. Looks for a connection of the same name (in any case) on the space; if there is none, or the list can't be read, it creates it with two tunnels whose keys the target generates | **created**, or **skipped** "Already in the target". With no space: **skipped** "The Private Space was not created, so there is nowhere to add the VPN" |
| Skip | Nothing | **skipped**, with the plan's reason. The object's open follow-ups close |
| Manual | Nothing | **skipped** "Follow-up recorded: *reason*". The part after the colon shows in a box titled **Follow-up** |
| Blocked | Nothing | **skipped** "Blocked: *reason*" |

The run ends "Finished: every step done" when no step failed, even if every step was a follow-up. It ends "Failed" when
a step failed and nothing was created, and "Finished with failures" otherwise. The **done** pill counts only created
steps, so such a run shows **0 done**. Nothing is synced afterwards, so Discover
still shows **Not migrated**. See [Following a run](#execute/results).

After the run: "The last run changed the target, so this plan is out of date. Re-plan to run again." The new plan is
the same as before, because sync doesn't read the target (see [Running again](#execute/rerun)). Each VPC step then
finds its space by name and skips it, "Already in the target". It sets nothing on the space, and the object's open
follow-ups close. VPN steps run again on the space.

### Follow-ups

Follow-ups are written after each step (see [Follow-ups from a run](#execute/follow-ups-raised)).

| Kind | What to do (as written) | When |
|---|---|---|
| **Manual** | "*name*: handle on the new Private Space: *list* (not set by this tool); the network can take up to 30 minutes to be ready" | A new space where part of the set-up wasn't applied (list below) |
| **Manual** | "*vpn*: the target generated new tunnel keys; configure the remote device (*address*) with them and confirm both tunnels are up" | Every run that reaches a VPN step, whether it created the VPN or found it |
| **Manual** | "*vpn*: create the VPN on the Private Space once it exists" | A VPN step with no space in this run |
| **Manual** | "*name*: *reason*" | Every **Manual** step |
| **Blocked** | "*name*: *reason*" | Every **Blocked** step |
| **Failed** | "*name*: *error*" | The VPC step failed |
| **Failed** | "*vpn*: *error* (the space's network can take up to 30 minutes to be ready; run again then)" | The VPN step failed |

The parts of a new space that can be left over:

| Item in the list | What happened |
|---|---|
| "its archival date *date* (deploy an app to it before then)" | The target set an archival date on the new, empty space |
| "its environment association "*environments*" (*error*)" | The environments couldn't be set, or "the target did not list … afterwards" |
| "other environment associations still on the space (…); the target did not replace them" | The space kept associations besides the chosen ones |
| "load balancer allowlist entries that are not valid CIDRs (…)" | Those entries weren't added |
| "the default open HTTP/HTTPS inbound rules were removed because the load balancer allowlist is restrictive: add port 80 rules if the load balancer served HTTP" | Only HTTPS (443) is open now |
| "the load balancer allowlist (*error*)" | The allowlist couldn't be added |
| "internal DNS (*error*)" | The DNS couldn't be set |
| "its *n* firewall rule(s) (*error*)" | The firewall rules couldn't be added |
| "firewall rules (none added: already present, invalid, or the current list could not be read)" | No rule was added |

The VPC step's errors:

| Error | What it means |
|---|---|
| "The target did not return an id for the new Private Space *name*" | The create call's answer had no id. Check the target before running again |
| "Private Space *name* (*id*) was created, but setting its network failed: …. Set the network in the target (Runtime Manager → Private Spaces) or delete the space and run again." | The space exists without its network. **Target** shows its id |

## Report {#report}

The tab has no tables of its own. The [latest results](#report/latest) are grouped by the Discover tables, and a
space or VPN that was created or found, or a space whose network couldn't be set, shows **Target** *id*. Manual and blocked steps end **skipped**, so with **Show skipped** off the
list often says only "Every object was skipped.": tick **Show skipped** to see them. A manual step's work shows in a box
titled **Follow-up**.

The [Consolidated report (current state)](#report/consolidated) lists every Discover object with its step. A run
doesn't sync Discover when it ends, so run **↻ Sync from Anypoint** first for the target's current state.

### Follow-ups and what to do

| Follow-up | What to do |
|---|---|
| "…handle on the new Private Space: …" | Finish each item on the space in the target, then **Resolve**. A later run closes it by itself, whether or not you did the work |
| "…the target generated new tunnel keys; configure the remote device…" | Give the remote device the new keys, confirm both tunnels are up, then **Resolve** |
| "…create the VPN on the Private Space once it exists" | Fix the VPC step, **↻ Re-plan**, run again; or create the VPN by hand |
| **Blocked** | Fix what the reason says (see [Blocked steps](#plan)), **↻ Re-plan**, run again |
| A load balancer's "After the Private Space is created this is not marked migrated: …" | Have every client allowlist the new ingress addresses, do the DNS cutover, and resolve it only when clients have confirmed |
| Static IPs: "Addresses … ask every party that allowlists them…" | Send the new addresses to each party once the space is ready |
| Other **Manual** steps | Do what the reason says in the target, then **Resolve** |
| **Failed**: "…was created, but setting its network failed…" | Set the network in the target, or delete the space and run again. A rerun alone skips the space and closes this follow-up without setting its network |
| Other **Failed** | Fix the cause, **↻ Re-plan**, run again |

Each run raises the follow-up of every **Manual** and **Blocked** step again, and the VPN tunnel-key one, so a
follow-up you resolved reopens when you run the plan again. Untick the rows that are done before you re-plan.

### After this tab

No other tab depends on this one. Work through the follow-ups with the network team: the VPN remote devices, the
partners and clients that allowlist addresses, the DNS cutover, and the Transit Gateways and TLS contexts to create by
hand. **Export network blueprint** in the [plan options](#plan-options) gives them the whole picture.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **⚠** "*part* could not be read (*path* → HTTP *n*; …)" | That part of the source couldn't be read, so its table may be short. Check your access to it, then sync again |
| **⚠** "Static IPs for environment *X* were not discovered: the source account isn't allowed to list its applications (HTTP *n*). …" | Give the signed-in user or connected app the "Read Applications" permission on that environment, then sync again |
| **⚠** "Applications of environment *X* could not be read (…). Check the connection and sync again." | As it says |
| **⚠** "Environment *X* has *n* applications; static IPs were read for the first 100" | Only the first 100 apps were read. Check the rest by hand |
| **⚠** "Application *app* has static IPs enabled but no address was found in its response …" | Its row has no addresses. Look them up in the source |
| **⚠** "Load balancer *X* yielded no public address (hosts found: …)" | It has no row under **Static IPs and load balancer addresses**. Note its addresses by hand |
| **Transit Gateways** shows one row, **Manual** | A placeholder: Transit Gateways aren't read or migrated. Create them by hand in the target |
| Rows are missing from a table | One or more VPCs are ticked, so the other tables show only their rows. Clear the VPC selection (see [Narrowing to a VPC](#discover-vpc)) |
| Every VPC is **Blocked**: "Choose which environments can deploy to the Private Spaces…" | Set **Environments that can deploy to the spaces**, then **↻ Re-plan** |
| **Blocked**: "The business group isn't in the target yet…" | Run Access Management, sync, **↻ Re-plan**. For a VPC, or pick its business group in the [plan options](#plan-options) |
| **Blocked**: "Can't be created as a Private Space: …" | Fix the blocker it names in the source, sync, **↻ Re-plan** |
| A step "Waits for Private Space step #*n*", and **Runs after** says "Nothing…" | The **Why** text names the step. Unblock that step, then **↻ Re-plan** |
| A VPC isn't in the **Create the space in** table | The table lists only VPCs in the current plan. Tick the VPC, **↻ Re-plan**, then pick |
| "VPC not in the catalog. Sync its business group first." | Sync the VPC's business group, then pick again |
| "That VPC is not in the wave scope" / "That business group is not in the target" | The VPC or business group changed since the card loaded. **↻ Re-plan**, then pick again |
| "No network objects discovered for this wave. Sync the business groups first." | Sync before you export the blueprint |
| **Stop after the current step** does nothing | This tab has no stop: the run goes on to the end |
| "Execute is already running" | A run is going in this window. Wait for it to end |
| A space **skipped** "Already in the target", without its rules, DNS or environments | A space with that name is already in the target business group, and the tool left it as it is. Its follow-ups close |
| "…was created, but setting its network failed…" | Set the network in the target (Runtime Manager → Private Spaces), or delete the space and run again |
| A VPN **failed** "…(the space's network can take up to 30 minutes to be ready; run again then)" | The new space wasn't ready. Wait, **↻ Re-plan**, run again |
| A VPN **skipped** "The Private Space was not created, so there is nowhere to add the VPN" | Its VPC step failed in this run. Fix it, **↻ Re-plan**, run again |
| Discover still shows **Not migrated** after a run | Nothing is compared with the target. See [Report](#report) |
| A follow-up you resolved is open again | Every run raises the follow-ups of its **Manual** and **Blocked** steps and the VPN tunnel keys again. Untick rows that are done, or resolve it again after the run |
| Report says "Every object was skipped." | Manual and blocked steps end **skipped**. Tick **Show skipped** |
| "firewall rules (none added: already present, invalid, or the current list could not be read)" | Check the space's inbound rules in the target |

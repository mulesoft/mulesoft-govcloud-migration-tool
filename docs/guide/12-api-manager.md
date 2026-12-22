# API Manager

## What this tab migrates {#about}

API Manager copies, per environment, each **API instance** with its SLA tiers, policies and contracts, the
**automated policies**, and the **API groups** with their SLA tiers and contracts. At org level it copies the
**client apps** that contracts are made for. A new API group is also published to Exchange, so this tab is where
Exchange's API Groups come from.

Run it after two other tabs:

1. [Access Management](#access-management/plan): a step is blocked until its business group and environment are in
   the target, under the same names.
2. [Exchange](#exchange/plan): an API instance is blocked until its Exchange asset version is in the target, and a
   policy until its policy template is (custom policies come from Exchange).

What it doesn't migrate:

| Not migrated | Why, and what to do |
|---|---|
| Proxy deployments | A proxy instance's settings are copied, but the proxy app isn't deployed. Deploy it from API Manager in the target. Execute's confirmation says so: "Proxies are not deployed." |
| Mule 3 API instances | Their step is **Manual**. Migrate them by hand, or plan a Mule 4 upgrade |
| Endpoint TLS contexts | The instance is created without them. Set them on the target instance |
| Policies with secret or masked values | The source doesn't return the values, so the policy's step is **Manual**. Apply it by hand |
| Rejected contracts | Their step is **Manual**: the consumer requests access again if needed |
| Omni Gateway deployments | An API proxy you move to Omni Gateway is linked to the gateway you pick, but not deployed (see [Mule Gateway or Omni Gateway](#plan)). Deploy it from API Manager in the target |
| Flex Gateway registration | A Flex Gateway instance is created as configuration only. Register a gateway in the target environment and deploy the API to it |
| Client secrets | Never read or kept. The target gives each new client app a new secret (see [Client app client ids](#report-client-ids)) |
| Objects in Design environments | Design environments aren't read on this tab |
| Agent, broker, MCP and LLM instances | Only standard API instances are read |

A run creates objects; it also disables a policy that is disabled in the source, approves or revokes a contract
to match the source, and links an Omni Gateway API already in the target to the gateway you picked. It doesn't
delete anything in the target.

## Discover {#discover}

The categories, in table order:

{{categories:api-manager}}

**API instances**, **Automated policies** and **API group instances** are per environment: each environment of the
wave's scope, except Design environments, is read from the source and from its paired target environment. **Client
apps** are org-level: they're read from both root orgs, and only on a sync of the whole tab, not with **↻ Sync this
business group** (see [Sync](#discover/sync)).

Policies, SLA tiers and contracts aren't in Discover: they're read when you build the plan.

Each list stops at 5,000 items: per environment for the first three types, per root org for client apps. Anything
past that isn't shown and can't be selected.

### What one row is, and how it finds its counterpart

| Type | One row | Matched in the target by |
|---|---|---|
| API instances | An API instance of an environment: its Exchange asset's name, version and (label) | Asset id, version and instance label, in any case, in the paired environment. An instance this tool created, or matched when it built a plan, stays matched to it, even if relabelled in the target since |
| Automated policies | An automated policy of an environment: *policy* (*label*) | Policy asset id and label, in any case |
| API group instances | An API group instance of an environment: *group* *version* (*label*) | Group name and label, in any case |
| Client apps | A client app of the root org | Name, in any case |

A row is **Migrated** when its counterpart exists and **Not migrated** when it doesn't: settings aren't compared, so
there is no **Differs** and nothing to acknowledge on this tab. An instance on another asset version or label in
the target stays **Not migrated**.

### The tables

| Type | Columns |
|---|---|
| API instances | **API**, **Business group / env**, **Technology**, **Status**, **Target**, **Updated** |
| Automated policies | **Policy**, **Business group / env**, **Version**, **Status**, **Target**, **Updated** |
| API group instances | **API group**, **Business group / env**, **APIs** (how many instances the group has), **Status**, **Target**, **Updated** |
| Client apps | **Name**, **Grant types**, **Status**, **Target**, **Updated** |

**Technology** shows the value as stored, e.g. `mule4`, `mule3` or `flexGateway`.

**Migrated** rows can be selected too. Tick a migrated API instance to copy what it's missing in the
target: its step is a skip, but its policies, SLA tiers and contracts are planned one by one. A contract also needs
its client app: tick the app too, unless it's already in the target.

### The details drawer

Besides the [common parts](#discover/details-drawer), the drawer shows one line instead of compared fields:

| Line | When |
|---|---|
| "Found in the target. Policies, tiers and contracts are read when you build the plan." | The counterpart exists |
| "Not in the target yet. Policies, tiers and contracts are read when you build the plan." | The paired environment has no counterpart |
| "The environment isn't in the target yet. Migrate it in Access Management first. Policies, …" | The business group is in the target, the environment isn't |
| "The business group isn't in the target yet. Migrate it in Access Management first. Policies, …" | The business group isn't in the target |

**Summary** lists the fields kept for the row, under their names as stored: `asset`, `version`, `label` and
`technology` for an instance; `version` and `label` for an automated policy; `version` and `apis` for a group
instance; `grant_types` for a client app. Empty fields are left out; `grant_types` shows as a list, e.g.
`["client_credentials"]`. [**↻ Recheck**](#discover/recheck) reads the row's whole environment again
(for a client app, every client app).

## Plan {#plan}

Building the plan reads both orgs again: each selected object in the source, with its policies, SLA tiers and
contracts, and what's already in the target. So **Building…** takes a while (see [Build plan](#plan/build)).

### Mule Gateway or Omni Gateway

Above the steps, **Gateway for API proxies** chooses where the wave's API proxies go in the target: **Mule Gateway**,
as in the source (the default), or **Omni Gateway**. Only proxies can move. An API whose Mule app is the API (not a proxy) stays on
Mule Gateway, whatever you pick; its step's drawer says "Stays on Mule Gateway: the Mule app is the API, not a proxy."

With Omni Gateway, the target API sends requests to the source proxy's implementation URL, listens on port 8081, and
takes the path of the source proxy (else the API's asset id) as its base path.

**Omni Gateway per environment** shows once the plan has an Omni Gateway API. It lists, for each target environment,
the Omni Gateways there (name, status, version and where it runs), read live:

| Pick | What happens |
|---|---|
| A gateway | The APIs going to that environment are linked to it, at their base path, and left undeployed: you deploy them from API Manager when the gateway is ready |
| **None — config only** | The APIs are copied as configuration only, linked to no gateway |

"No Omni Gateway in this environment yet: the APIs are copied config only." means the environment has none to pick.

To choose for one API only, open its API instance step: **Gateway for this proxy** (**Wave default**, **Mule Gateway**
or **Omni Gateway**) and, for Omni Gateway, **Base path on Omni Gateway**. Click **Save gateway**. Every choice is saved
with the wave: **↻ Re-plan** after a change.

Policies go by the gateway too. A Mule Gateway API gets the newest version of each policy that runs on Mule Gateway;
an Omni Gateway API, the newest that runs on Omni Gateway and on the picked gateway's version. IP allowlist and
blocklist policies take their Omni Gateway names. A policy with no Omni Gateway version, a Mule custom policy for
instance, is a **Manual** step with a **Policy to redo on Omni Gateway** follow-up. An automated policy gets the newest
version that runs on every gateway it applies to.

The sections, in run order:

{{planSections:api-manager}}

Inside a section the steps are sorted by name, then by where they go. A step's name is "*what* — *where*", where
*where* is "*business group* / *environment*" (an API group lists each of its environments; client apps say "Root
organization"). The [step details](#plan/step-drawer) show **Where** and **Target business group**; on a follow-up,
**Object**, **Follow-up**, **Detail** and **What to do**.

### What each step does

| Section | One step, as named | Create reason | Skip reason |
|---|---|---|---|
| Automated policies | *policy* (*label*): the policy, in the newest version of its template in the target that runs on its gateways | "*old* → *new* (newest for its gateways)" when the version changes, else "Not in the target"; "not for Omni Gateway" when no version runs there | "Already in the target" |
| API instances | *assetId* *version* · *label*: the instance and its endpoint. A CloudHub instance (`CH`, or none given) becomes CloudHub 2.0 (`CH2`). On Omni Gateway, the instance with its base path and upstream | "Not in the target"; on Omni Gateway "Omni Gateway *gateway*, not deployed, base path *path* → *URL*", or "Omni Gateway (config only, no gateway picked), …" | "Already in the target (API *id*)" |
| SLA tiers | *tier* tier on *instance*, matched by name | "Not in the target" | "Already in the target" |
| Policies | *policy* (*label*) on *instance*, in the source's order, in the newest template version for its gateway | The version change and/or "disabled", e.g. "1.2.0 → 1.4.1 (latest for Mule Gateway), disabled" or "1.2.0 → 1.5.1 (newest for Omni Gateway), needs Omni Gateway 1.10.0 or later" | "Already in the target" |
| API groups | API group *name*: the group with its versions and instances, then published to Exchange | "Not in the target"; for a group already in the target with an instance not yet in Exchange: "In the target, not published to Exchange: publish it" | "Already in the target" |
| API group SLA tiers | *tier* tier on group *name*, matched by name | "Not in the target" | "Already in the target" |
| Client apps | Client app *name*, in the target's root org | "Not in the target" | "Already in the target" |
| Contracts | *app* → *instance* (*tier*), or *app* → group *name* (*tier*) | The source state as stored, e.g. `APPROVED`, `PENDING` | "Already in the target" (the target instance has a contract for that app); "Client app "*X*" not ticked and not in the target" |
| Follow-ups | One step per [follow-up kind](#report-codes) the plan already found: always **Manual** | | |

One step is an update: an Omni Gateway API already in the target and linked to no gateway gets "Already in the target (API
*id*): link it to Omni Gateway *gateway*, not deployed".

A Follow-ups step's reason is "*kind*: *detail*. *todo*", e.g. "Settings not copied: Endpoint TLS contexts
not copied. Set the TLS contexts on the target instance" or "other: Disabled in the source. Disable it in the target
by hand".

### Blocked steps

| Reason | Fix |
|---|---|
| "Business group "*X*" has no target business group of the same name" | Migrate the business group on Access Management, sync, **↻ Re-plan**. The root is always paired with the target's root; the others are matched by name, in any case |
| "Environment "*E*" is missing in target business group "*B*"" | Migrate the environment on Access Management |
| "Exchange asset *id*:*version* is not in the target — run Exchange first" | Migrate that asset version on Exchange, then **↻ Re-plan** |
| "Policy *assetId* not available in the target — run Exchange first for custom policies" | Migrate the custom policy on Exchange. For a built-in policy, check the target has it |
| "Not found in the source any more" (automated policies, API groups) | The object was deleted from the source after the sync. Sync again. The step is named "Automated policy *id*" or "API group instance *id*" |
| "Member API(s) not ticked and not in the target: …" (API groups) | Tick the group's member instances too. A member that's already in the target (**Migrated** in Discover) doesn't need ticking |
| "Member API(s) ticked but not created by this plan: *name* (Blocked)" (API groups) | Fix that member's own step first (its reason says why), then **↻ Re-plan** |
| An error message (an API instance or automated policy that couldn't be read, e.g. deleted from the source after the sync). The step is named "API *id*" or "Automated policy *id*" | Sync again. Check you're still signed in ([Sign in: if something goes wrong](#connect/problems)), then **↻ Re-plan** |

Blocked on Omni Gateway:

| Reason | Fix |
|---|---|
| "Omni Gateway needs an upstream: the source proxy has no http(s) implementation URL" | Keep the API on Mule Gateway, or set an http(s) implementation URL on the source proxy and sync |
| "Omni Gateway "*X*" is not in the target environment any more: pick another on the Plan" | Pick another gateway (or **None — config only**) in **Omni Gateway per environment**, **↻ Re-plan** |
| "Base path *path* is already used on Omni Gateway *X* (API *id*): change this step's base path" | Set another **Base path on Omni Gateway** on the step, **Save gateway**, **↻ Re-plan** |
| "Needs Omni Gateway *version* or later; *X* runs *version*: upgrade the gateway or pick another" (policies) | Upgrade the gateway in the target, or pick a newer one, then **↻ Re-plan** |
| "The Omni Gateways of the target environment couldn't be read: …", "The base paths in use on Omni Gateway *X* couldn't be read: …", "The Omni Gateway implementations of *policy* *version* couldn't be read: …" | Check you're still signed in to the target, then **↻ Re-plan** |

A blocked API instance or API group has no tier, policy or contract steps: they appear once it's unblocked.

### Manual steps

| Reason | What to do |
|---|---|
| "Mule 3 — not migrated" | Migrate it by hand, or plan a Mule 4 upgrade. A Mule 3 instance is manual whether or not its environment is in the target, and it also gets a **Mule 3 API** follow-up |
| "Secret value(s) the source doesn't return: …" | Apply the policy by hand with those values |
| "Has masked (secret) config values" | Apply the policy by hand |
| "Required value(s) not readable from the source: …" | Apply the policy by hand |
| "Rejected in the source" (contracts) | Nothing: the contract isn't migrated. The consumer requests access again if needed |
| "No SLA tier in the source; the API has tiers, so the target needs one" (contracts) | The contract was made before the API had tiers, and the target refuses a contract with no tier there. Request access for the app with the right tier by hand (and approve it if it was approved) |
| "No Omni Gateway version of *policy*" | Apply an Omni Gateway policy that does the same by hand, or leave it out. For a Mule custom policy, rewrite it as an Omni Gateway (PDK) policy |

### Policy settings the plan changes or flags

Each one gets a **Settings not copied** follow-up (see [Follow-up kinds](#report-codes)):

| Setting | What happens |
|---|---|
| A setting whose name contains "tls" | Not copied: "TLS setting "*k*" not copied" |
| A setting the latest template version doesn't have (when the template allows no others) | Not copied: ""*k*" is not in the latest template version" |
| A value that holds a source business group id | Replaced with the target one: ""*k*" had a source business group id — replaced with the target one" |
| A value that points at the source control plane | Copied unchanged: ""*k*" points at the source control plane (*host*) — copied unchanged" |

The plan goes [Out of date](#plan/out-of-date) when a sync changes a selected object's status or its match in the
target. What was read while building (policies, tiers, contracts) isn't checked again: **↻ Re-plan** after changing
them in either org. **↻ Re-plan** is refused while this tab's Execute is running.

## Execute {#execute}

The confirmation reads: "Create *n* API Manager object(s) in the target org? The plan is read again from both orgs
first; dependencies go first. Proxies are not deployed."

### What each step does in the target

Only create steps, and the update that links an Omni Gateway API to its gateway, run, one at a time, in plan order. The others are recorded **skipped** with "*action*: *reason*",
e.g. "skip: Already in the target" or "manual: Settings not copied: Endpoint TLS contexts not copied. Set the TLS contexts on the
target instance". Each create step looks at the target just before it writes; if the object is there already it
ends **skipped** ("Already in the target", for an instance "Already in the target (API *id*)"), so a second run never
creates twice.

| Section | What it does | **Details** when created |
|---|---|---|
| Automated policies | Creates the policy in the target environment, with the source's settings | "Automated policy *id* (*version*)" |
| API instances | Creates the instance on the same Exchange asset version, with the source's endpoint, without TLS contexts. A proxy's port changes to 8081 on CloudHub 2.0 and Runtime Fabric. On Omni Gateway: the instance with its base path and upstream, linked to the picked gateway and not deployed; or an existing one linked to it | "API *id*"; on Omni Gateway "API *id* — linked to Omni Gateway *X* (not deployed)" or "API *id* — Omni Gateway, config only (not deployed)"; linked: **updated** "API *id* linked to Omni Gateway *X* (not deployed)" |
| SLA tiers | Creates the tier with its limits on the target instance | "Tier *id*" |
| Policies | Applies the policy, then disables it if it's disabled in the source. A label already used in the target org is dropped | "Policy *id* (*version*)", or "Policy *id* (*version*, disabled)" |
| API groups | Creates the group with its versions and member instances, then publishes each instance not yet in Exchange. On an existing group, only publishes. If the group turns up just before the create, the step ends **skipped** and still publishes | "API group *id*" or "API group *id*, published to Exchange"; on an existing group: "API group *id*: *n* instance(s) published to Exchange" (**skipped** when none was published) |
| API group SLA tiers | Creates the tier with its default limits, then its per-API limits | "Group tier *id*" |
| Client apps | Creates the app in the target's root org with its name, description, redirect URIs, grant types and URL. The target makes a new client id and secret | "Client app *id*" |
| Contracts | Requests access for the client app to the target instance or group, on the matching tier, then approves or revokes it to match the source | "Contract *id* — *STATE*" |

Results are **created**, **skipped** or **failed**, and **updated** for an Omni Gateway API linked to its gateway (**skipped**
"Already linked to Omni Gateway *X*" if it already was). The target id is only in **Details**, not on
a **Target** line. A contract already there for the app ends **skipped**, but its state is still set to match the
source. A pending source contract can come out approved, when the target tier approves it by itself; a follow-up
says so.

Failures particular to this tab:

| Details | What it means |
|---|---|
| "Not attempted — *steps* did not complete" | A step it needs didn't give a target id in this run, e.g. it became manual in the fresh plan |
| "target: API Manager did not return the new API id" (or "…new group id"), "target: Exchange did not return the new application id" | The target answered without an id. Check the target, sync, re-plan |
| "Target instance of group *name* in *where* not found" | A group tier's group instance wasn't found in the target |
| "Client app or target instance id missing" | A contract's client app or instance has no target id |
| "target: *object* — policy create kept failing with HTTP 409" | The target kept refusing the policy as a duplicate. Check the instance's policies in the target, **↻ Re-plan** |

### Follow-ups

Besides the [usual ones](#execute/follow-ups-raised), each **Follow-ups** step becomes a follow-up of its kind, with
**What to do** "*object* — *where*: *detail*. *todo*". Steps that ran can raise more: **New client credentials** for a new client app,
**Settings not copied** when an API group couldn't be published, and **Other** for a dropped policy label, a policy that couldn't be
disabled, a contract state that couldn't be set, a pending contract that came out approved, a group instance not
found after create, or per-API limits of a group tier that weren't set. They're all in
[Follow-up kinds](#report-codes).

A [stop](#execute/stop) lets the step in progress finish. When the run ends, the environments of its create steps
(except API groups) are synced again, failed ones included, and the client apps if a client-app step was among them.

## Report {#report}

The [latest results](#report/latest) are grouped by plan section. **Follow-ups** steps are always **skipped**
("manual: …"), so they show only with **Show skipped** ticked. A created or skipped step shows its target id under
**Details** ("Target *id*"): the target API, policy, SLA tier, contract or client app.

For every object Discover found, with its current state, open the
[Consolidated report (current state)](#report/consolidated) card, or use **Export consolidated CSV**.
After the latest results comes [Client app client ids](#report-client-ids), once the wave has a run and while there is an
open **New client credentials** follow-up.

On the **Follow-ups** card, the **Kind** column shows this tab's own kinds, **New client credentials**, **Client provider**,
**Proxy to deploy or check**, **Omni Gateway to deploy**, **Policy to redo on Omni Gateway**, **Settings not copied**,
**Client app owners**, **Mule 3 API** and **Other** (see
[Follow-up kinds](#report-codes)), as well as **Manual**, **Blocked** and **Failed**. One of this tab's own follow-ups shows its
**Follow-ups** step's name ("*object* — *where*"), or just the object for one a run raised, with **Follow-ups** under
it.

### How these follow-ups close and reopen

[The usual rules](#report/follow-ups) apply to **Manual**, **Blocked** and **Failed**. Code follow-ups differ:

- **One per text.** One of this tab's own follow-ups is one object, kind and detail. If the detail changes (a new client id, say), a
  new follow-up opens and the old one stays open.
- **Resolved stays resolved.** For an object already in the target, **Client provider**, **Proxy to deploy or check**, **Settings not copied** and **Client app owners** are raised once per wave. **New client credentials**
  and the policy ones are raised by every run that still finds them. Open follow-ups stay on the Report until you
  resolve them.
- **Closed only by you.** When the problem is gone (fixed in the source, or the object unticked), nothing closes the
  follow-up: resolve it.

In the [Resolve dialog](#report/resolve), one of this tab's own follow-ups shows "This follow-up isn't about one object, so there is
no Discover comparison." A **Manual**, **Blocked** or **Failed** one shows "No Discover comparison for this object
yet. Run Discover to compare it with the target.", even after a sync: check the object on Discover instead.

### After this tab

No other tab needs API Manager first. Hand over what the target needs from people:

1. Give each client app's consumers their new client id and a new secret (see
   [Client app client ids](#report-client-ids)).
2. Deploy each proxy (**Proxy to deploy or check**), deploy each Omni Gateway API (**Omni Gateway to deploy**) and
   register each Flex Gateway (**Other**).
3. Apply the manual policies and set the settings not copied (**Settings not copied**, **Policy to redo on Omni
   Gateway**).
4. Add the client apps' owners (**Client app owners**).
5. Check contracts that were pending in the source and came out approved.
6. Resolve each follow-up once its work is done.

## Follow-up kinds on this tab {#report-codes}

API Manager raises its own follow-up kinds besides **Manual**, **Blocked** and **Failed**. The follow-ups CSV has the
kind in `reason`, as a name, e.g. `new_client_credentials` or `omni_policy`. **What to do** reads
"*object* — *where*: *detail*. *todo*", e.g. "API orders-api 1.0.0 · v1 — Sales / Production: Endpoint TLS contexts
not copied. Set the TLS contexts on the target instance".

| Kind | Raised for | Detail. What to do |
|---|---|---|
| **New client credentials** | Each selected client app, when it's created, or already in the target (every run) | "client_id *source id* → *target id*. Give the consumer the new client_id / secret" |
| **Client provider** | A client app whose source client provider isn't Anypoint | "Source client provider: *X*. Created on the default (Anypoint) provider — move it if needed" |
| **Proxy to deploy or check** | Each selected proxy instance | "Proxy config copied, proxy not deployed. Deploy the proxy from API Manager" |
| **Proxy to deploy or check** | A new proxy instance on CloudHub 2.0 or Runtime Fabric whose HTTP proxy port isn't 8081 | "Proxy port *port* → 8081 (CloudHub 2.0 / Runtime Fabric take 8081 for HTTP). Check the proxy URI on the target instance" |
| **Omni Gateway to deploy** | Each API proxy moved to Omni Gateway | "Linked to Omni Gateway *X*, not deployed. Deploy it from API Manager when the gateway is ready"; with no gateway picked: "Omni Gateway config copied, not deployed to a gateway. Deploy it to an Omni Gateway in this environment from API Manager" |
| **Policy to redo on Omni Gateway** | A policy of an Omni Gateway API with no Omni Gateway version | "*policy* has no Omni Gateway version. Apply an Omni Gateway policy that does the same by hand, or leave it out"; a Mule custom policy: "Mule custom policy, with no Omni Gateway implementation. Rewrite it as an Omni Gateway (PDK) policy and apply it by hand" |
| **Policy to redo on Omni Gateway** | An automated policy with no version for Omni Gateway, in an environment where the wave moves APIs to it | "No version of *policy* runs on Omni Gateway: it won't apply to the Omni Gateway APIs. Apply an Omni Gateway policy that does the same to those APIs by hand" |
| **Settings not copied** | Each selected instance with endpoint TLS contexts | "Endpoint TLS contexts not copied. Set the TLS contexts on the target instance" |
| **Settings not copied** | A policy with secret, masked or unreadable required values | "Secret value(s) the source doesn't return: …", "Masked value(s): …" or "Required value(s) not readable from the source: …", then "Apply this policy by hand" (automated policies: "Create this automated policy by hand") |
| **Settings not copied** | A policy setting not copied, or changed (see [Policy settings the plan changes or flags](#plan), in Plan) | "TLS setting "*k*" not copied. Set "*k*" on the target policy by hand"; ""*k*" is not in the latest template version. Check if the new version needs an equivalent setting"; ""*k*" had a source business group id — replaced with the target one. Check "*k*" on the target policy"; ""*k*" points at the source control plane (*host*) — copied unchanged. Check "*k*" on the target policy" |
| **Settings not copied** | An API group that couldn't be published to Exchange | "Exchange publish failed: …. Publish the group to Exchange by hand" |
| **Client app owners** | A client app with owners in the source | "Source owner(s): …. Add these owners in the target" |
| **Mule 3 API** | A Mule 3 instance | "Mule 3 instance (*deployment type*, or runtime unknown). Migrate by hand or plan a Mule 4 upgrade" |
| **Other** | An automated policy disabled in the source (it's created enabled) | "Disabled in the source. Disable it in the target by hand" |
| **Other** | A policy that couldn't be disabled after it was applied | "Could not disable it: …. Disable it in the target by hand" |
| **Other** | A policy whose label is already used in the target org (applied without it) | "Label "*X*" is already used in the target org. Set a label by hand if needed" |
| **Other** | A new Flex Gateway instance | "Flex Gateway instance created config only. Register a Flex Gateway in the target environment and deploy the API to it" |
| **Other** | An API group in the target without the instance for this environment | "Group exists in the target without this environment instance. Add the instance to the group by hand" |
| **Other** | A new API group whose instance wasn't found afterwards | "Target group instance not found after create. Check the group in API Manager" |
| **Other** | Per-API limits of a group tier that couldn't be copied | "Per-API limit for API *id* not copied. Set it by hand", or "Per-API limits not set: …. Set them by hand" |
| **Other** | A contract rejected in the source | "Rejected in the source. Not migrated — request access again if needed" |
| **Other** | A contract with no SLA tier, on an API that has tiers | "No SLA tier in the source, but the API has tiers, so the target needs one. Request access for *app* with the right tier by hand" (and "and approve it" when it was approved) |
| **Other** | A contract whose state couldn't be set | "Could not set state *STATE*: …. Set it to *STATE* by hand" |
| **Other** | A contract pending in the source that the target approved | "Pending in the source, auto-approved in the target. Revoke it by hand if it must wait" |
| **Other** | Contracts the plan couldn't read (object "Contracts", where "—") | "Could not plan some contracts: …. Run Plan again" |

A Mule 3 instance has both a **Manual** and a **Mule 3 API**
follow-up; resolve both once it's done.

## Client app client ids {#report-client-ids}

The **Client app client ids** card lists one row per open **New client credentials** follow-up. It shows only while there
is one, once the wave has a run.

| Column | What it shows |
|---|---|
| **Client app** | "Client app *name*" |
| **Source client id** | The app's client id in the source |
| **Target client id** | Its client id in the target |

An id that couldn't be read shows `?`.

As the card says: "Client secrets are never stored. Give each app's consumers the new client id, and a new secret
from the target. Resolve its New client credentials follow-up below once it's handed over."

- A row leaves the card when you resolve its **New client credentials** follow-up. The next run that plans the app raises it again, so the
  row comes back until the app is no longer selected.
- If an app's ids read differently in a later run (e.g. `?` the first time), it gets a second **New client credentials** follow-up, and so
  a second row. Resolve the one that's out of date.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| "That business group has no API Manager environments in the wave scope" | The business group picked in the filter has only Design environments in the wave, or none (the root is listed for its client apps). Sync without a business group |
| "That business group is not in the wave scope" | See [Discover: if something goes wrong](#discover/problems) |
| Client apps don't change after **↻ Sync this business group** | Client apps are read only on a sync of the whole tab |
| An instance stays **Not migrated** though it's in the target | The target instance has another asset version or label, or sits in an environment or business group with another name. See [how rows are matched](#discover) |
| Objects of a Design environment are missing | This tab doesn't read Design environments |
| Many steps **Blocked** with "…run Exchange first" | Migrate the Exchange assets and custom policies first, sync, **↻ Re-plan** |
| Steps **Blocked** on a business group or environment | Run Access Management first, sync, **↻ Re-plan** |
| An API group **Blocked** with "Member API(s) not ticked and not in the target: …" | Tick its member instances. If it says "ticked but not created by this plan", fix those members' own steps first, then **↻ Re-plan** |
| A contract is a skip: "Client app "*X*" not ticked and not in the target" | Tick the client app in Discover, **↻ Re-plan** |
| Every create step **failed**: "The plan changed since it was built. Re-plan first." | The source or target changed after the plan was built. **↻ Re-plan**, then run |
| The run **Failed** with no step results | The plan couldn't be read again at the start, often because a session expired. Check both sign-ins, then run again |
| A step **failed**: "Blocked — …" | It became blocked after the plan was built, or its source object was deleted. Fix the reason (or sync), **↻ Re-plan** |
| "Not attempted — … did not complete" | A step it needs didn't complete in this run. Fix that one, **↻ Re-plan** |
| A pending contract is approved in the target | Its target tier approved it by itself. Revoke it by hand if it must wait |
| **Omni Gateway per environment** doesn't show | No API proxy of the plan goes to Omni Gateway. Pick **Omni Gateway** in **Gateway for API proxies** or on a step, **↻ Re-plan** |
| "Couldn't read the Omni Gateways: …" under an environment | The target's gateways couldn't be read. Check the target sign-in, **↻ Re-plan** |
| A policy of an Omni Gateway API is **Manual** | It has no Omni Gateway version. See its **Policy to redo on Omni Gateway** follow-up |
| One of this tab's own follow-ups you resolved is open again | Every run whose plan still finds it raises it again. See [How these follow-ups close and reopen](#report) |
| One of this tab's own follow-ups stays open though the problem is gone | Only you close it: resolve it |
| A client app is missing from **Client app client ids** | Its **New client credentials** follow-up is resolved. The next run brings it back |
| "No Discover comparison for this object yet. …" in the Resolve dialog | Check the object on the Discover stage instead |

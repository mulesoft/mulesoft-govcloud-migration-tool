# Access Management

## What this tab migrates {#about}

Access Management copies the org's structure and who can use it: business groups, environments, teams, role groups,
users, connected apps and trusted domains. It runs them in that order, so each object finds what it needs already in
the target.

Do this tab first. Exchange, API Manager, Anypoint MQ and Network Configurations put their objects into the business
groups and environments this tab creates, and block a step until its business group or environment is in the target.

What it doesn't migrate:

| Not migrated | Why, and what to do |
|---|---|
| Identity providers (SSO set-up) | Set them up in the target by hand, before you invite SSO users |
| The root org's own settings, e.g. session timeout and audit-log retention | The root business group is always paired with the target's root, never created or changed. Its differences show on Discover; set them in the target if you need them |
| Client secrets | The tool never keeps one: it drops the source app's secret when it reads the app, and the new secret the target makes when it creates one. Get each new app's secret from the target (see [New connected app client ids](#report-client-ids)) |

A run creates objects and adds roles, members and scopes to existing ones. It doesn't delete anything in the target.

## Discover {#discover}

The categories, in table order:

{{categories:access-management}}

**Business groups**, **Environments** and **Role groups** follow the wave's scope. **Teams**, **Users**, **Connected
apps** and **Trusted domains** are org-level: each sync reads all of them, whatever the scope. A sync always reads the
whole tab (see [Sync](#discover/sync)).

### What one row is, and how it finds its counterpart

| Type | One row | Matched in the target by |
|---|---|---|
| Business groups | A business group | The root with the root; the others by name, in any case, anywhere in the tree |
| Environments | An environment of a business group | Name, inside the paired business group |
| Teams | A team | Name |
| Role groups | A role group of one business group | Name, inside the paired business group |
| Users | A user, shown by username | Email. A user with an open invite in the target (in any business group, sent by this tool or any other way) shows **Invited** until they accept. An invite that expired or was cancelled doesn't count: the user shows **Not migrated** and a run invites them again |
| Connected apps | A connected app | Name |
| Trusted domains | A domain | The domain |

So a business group renamed in the target, or a user with another email there, stays **Not migrated**.

### Selecting

Every object you want to migrate can be selected. 

**Note** Users don't need to migrate built-in role groups, these role-groups gets automatically created when the migration tool creates their respective Business Group and Environments. They are added in the Discover phase just to confirm all role groups are migrated successfully.

What each type compares, and what Execute can change, is in [Compared fields on this tab](#discover-compared). In the
drawer, the **ⓘ** next to **What Execute can change, per type** opens it.

## Users not in the target (CSV) {#discover-users-csv}

Many customers don't want the tool to send invites. They create the users in their own identity provider instead.
When a user signs in to the target with SSO for the first time, the user exists there. The next sync then finds them by
email and shows them as **Migrated**.

**Download users not in target (CSV)**, under the **Users** table, gives you the list to start from. It holds every
user that shows **Not migrated**, whether or not it is ticked and whatever the filters show. Users with an open invite
show **Invited** and aren't in the list.

| Column | What it holds |
|---|---|
| `email` | The email to create the user with. The target matches users by email, so it must be the same |
| `username`, `first_name`, `last_name` | As in the source |
| `identity_provider` | The identity providers the user signs in with in the source, separated by `; ` |
| `idp_user_name` | The user's username in that identity provider, as Anypoint has it |
| `federated` | `yes` when the user signs in through an identity provider, `no` when they use an Anypoint password |
| `teams` | The user's teams. "(maintainer)" marks a team they maintain. "(via IdP group)" marks a membership that comes from an identity provider group mapping, so map that group in the target rather than adding the user by hand |
| `role_groups` | The user's role groups, as "business group / role group" |

Points to know:

- **The file reflects the last sync.** The teams and role groups are read during the **Users** sync. After the tool is
  updated, run a sync once before downloading, or those columns are empty.
- **A user stays Not migrated until their first sign-in.** Creating the user in the identity provider isn't enough: the
  user only appears in the target after signing in once. So the Not migrated count is also the number of people who
  haven't signed in yet.

## Compared fields on this tab {#discover-compared}

The drawer's [compared fields](#discover/compared-fields) are the object's fields as read from Anypoint. Some types
compare lists too (roles, members, scopes): their row says "*n* missing in target: …", "*n* only in target: …", or
"*n* with no target business group/environment (…)" when an entry's business group or environment isn't in the
target yet.

| Type | Compared | What Execute can change |
|---|---|---|
| Business groups | Its entitlements, subscription and security settings (89 fields), e.g. `sessionTimeout` and `auditRetentionPeriodDays` | Nothing: a **Differs** row is a manual step |
| Environments | `type`, `isProduction` | Nothing: manual |
| Teams | `teamType`, and its `roles` | Adds the missing roles |
| Role groups | `description`, its `roles` (custom groups only) and its `members`, by email | Adds the missing roles and members |
| Users | `firstName`, `lastName`, `enabled`, `mfaVerificationExcluded`, `ipAllowlistExcluded`. The identity provider isn't compared: the same email in the target is the same user | Nothing: manual |
| Connected apps | `enabled`, `audience`, `grantTypes`, `scopes`, `redirectUris`, `pkceEnforcement`, and its `permissionScopes` (except `manage:client_application`). The Design Center scopes (`create:`, `edit:` and `view:design_center`, `edit:flow_designer`) are left out of both: GovCloud Plus doesn't have them | Its permission scopes |
| Trusted domains | `trusted` | |

Points to know:

- **Business groups often differ by design**: Gov Cloud Plus entitlements aren't the commercial ones. Check them and
  [acknowledge](#discover/acknowledge) what you accept.
- **A team or connected app that differs on a field** (not its roles or scopes) gets an update step that runs, but
  Execute changes only roles and scopes, so the row stays **Differs**. Fix the field in the target if it matters,
  then acknowledge. Acknowledging also makes the row a skip step, so later runs stop topping it up.
- **A role group with members still to accept their invites** stays **Differs** on `members` until they accept.

## Plan {#plan}

The plan has one step per ticked object, in run order: business groups (parents before children), environments,
teams, role groups, users, connected apps, trusted domains. It is built from the last sync. Its only option is a new
business group's [create request](#plan-bg-create).

| Status in Discover | Action | Reason shown |
|---|---|---|
| **Not migrated** | Create | "Not in the target"; for a user, "Invite: the user joins the target when they accept" |
| **Migrated** | Skip | "Already in the target" |
| **Invited** | Skip | "Invited; waiting for the user to accept" |
| **Migrated (acknowledged)** | Skip | "In the target; differences acknowledged" |
| **Differs**, a team | Update | "In the target; Execute adds the missing roles" |
| **Differs**, a role group | Update | "In the target; Execute adds the missing roles and members" |
| **Differs**, a connected app | Update | "In the target; Execute adds the missing permission scopes" |
| **Differs**, any other type | Manual | "In the target with *n* differing field(s) the tool can't change. Acknowledge them in Discover, or fix the target." |
| A built-in role group the target lacks | Manual | "Built-in role group missing from the target business group; it can't be created" |

In the [step drawer](#plan/step-drawer), **Runs after** shows the step it waits for: a new business group waits for
its parent, and an environment or role group for its business group, when that group is created in the same plan.

The plan goes [Out of date](#plan/out-of-date) when a sync or run changes what any of its steps would do.

### Blocked steps

A step is blocked when the business group it needs isn't in the target and isn't being created in the plan: a new
business group's parent, or an environment's or role group's business group. A blocked business group blocks its
children in turn, down the tree.

| Reason | Fix |
|---|---|
| "Business group *X* isn't in the target. Select it in Discover too." | Tick business group *X* in Discover, then **↻ Re-plan** |
| "Business group *X* is blocked too" | *X* is blocked in turn, by a business group higher up. Tick the missing one, then **↻ Re-plan** |

Teams, users, connected apps and trusted domains are never blocked.

## A business group's create request {#plan-bg-create}

Open a business group's **Create** step on the Plan stage: under its details, **Create request** shows what the run
sends to create it. Use it when the target can't give the group what it has in the source, for example when the
create fails with a 400 because the target parent has fewer load balancers or network connections.

| Field | What it is |
|---|---|
| **Name** | The source group's name. Not editable: the tool finds the group in the target by name |
| **Parent in the target** | The group it goes under. A parent created in the same plan shows "Not in the target yet" |
| **Owner** | The user signed in to the target |
| Each entitlement | Production, Sandbox and Design vCores; static IPs; VPCs; load balancers; VPNs; network connections; managed Flex Gateways (small and large); and whether the group can create business groups and environments. These are the only entitlements a create can send |

| Column | What it shows |
|---|---|
| **Source** | The source group's own value |
| **Send** | What the run sends. Starts at the source value; **changed** marks one you edited. 0 or "no" isn't sent |
| **Parent free** | What the target parent has left to give: its own amount minus what its business groups already have. **—** when the parent isn't in the target yet or couldn't be read |

A **Send** value above **Parent free** is highlighted, with a warning under the table: the create will fail unless you
lower it, or raise the parent's in the target first.

**Save create request** keeps only the values that differ from the source, with the wave. **Use the source values**
clears them. You don't need to re-plan: Execute reads the saved values when the run starts. A step's
[result](#execute-step-details) lists the entitlements sent, and marks the changed ones "changed in the plan". When the
target refuses them for capacity, it points back here.

> [!TIP]
> Tick the teams and role groups together with the users. A user's invite carries only the teams and role groups
> already in the target when it is sent; in one plan, teams and role groups run first, so the invite carries them.

## Execute {#execute}

Each type runs as one batch, in plan order. When a type's batch ends, that type is synced again, so the next type
sees what was just created.

| Type | What a step does in the target |
|---|---|
| Business groups | Creates the group under its paired parent, owned by the user signed in to the target, with the source's entitlements. If the target refuses them, the group is created anyway: "created without entitlements — target identity cannot set them; inherited parent capacity". The environments Anypoint makes for a new group are read in, so an environment step with the same name skips |
| Environments | Creates the environment by name and type |
| Teams | Creates a new team under its paired parent team, as an internal team, then adds its roles. An existing team gets its missing roles: "*n* role(s) added", or "no roles missing" |
| Role groups | Creates the group, then adds roles and members: "*n* role(s) added", "*n* member(s) added". Members not yet in the target org: "*n* member(s) not in target org yet — assigned via the Users invite". A built-in group gets members only |
| Users | Sends an invite with the teams and role groups found in the target: "invite sent to … with *n* team(s) and *n* role group(s), pending acceptance". The result is **invited**. Memberships that come from identity provider groups, and the root team, aren't added |
| Connected apps | Creates the app with its grant types, redirect URIs, scopes, keys and audience, and its client, policy and terms-of-service URIs when the source has them. An app with no grant types gets `client_credentials`; one with no audience gets `internal`. Then it sets the app's permission scopes. The target gives the app a new secret, which the tool doesn't keep. An existing app has its permission scopes sent again |
| Trusted domains | Adds the domain. The target records it as added by hand, whatever its **Source** in the source org |

An update step ends **updated**, also when there was nothing left to add; its **Details** then read "no roles missing"
(teams), "already exists in target" (connected apps), or nothing (role groups). It ends **skipped** with "Already in
the target: in sync (last reconcile)" when its last sync no longer found a difference.

A create step whose object is already there skips. Its **Details** say why:

| Details | When |
|---|---|
| "Already in the target: already exists in target" | An environment (e.g. one Anypoint made with a new business group), or another object found by name |
| "Already in the target: already a member of target org" | A user who is already a member |
| "Already in the target: invite already pending in the target" | A user with an open invite in the target, sent by this tool or any other way |
| "Already in the target: in sync or invited (last reconcile)" | A user already invited, or in sync at the last sync |

Select a step's row for [its result](#execute-step-details): the names behind the counts, and what's left to do by
hand.

Access Management runs a type as one batch: a [stop](#execute/stop) waits for the whole type to finish, and after
[signing in again](#execute/sign-in-again) the whole type's batch is tried once more.

### Failures

| Details | What it means |
|---|---|
| "No result: the object is gone from the source, or the business group it goes under wasn't created" | The source object was deleted. On an environment: its business group failed or wasn't in the target when the batch ran, or its environments couldn't be read in the target |
| "not created: its parent business group "*X*" isn't in the target" | A business group whose parent failed or wasn't migrated. Fix the parent first |
| "could not resolve parent team in target" | The team's parent team isn't in the target |
| "…403… Functionality not enabled" on a user | The target org doesn't allow email invites. Add the user through the target's identity provider instead (they're created at their first SSO sign-in); [Users not in the target (CSV)](#discover-users-csv) lists who is missing |
| "…Invalid scope…" on a connected app | The target refused one of the app's scopes. The step's result lists the scopes it asked for. The Design Center scopes GovCloud Plus doesn't have are already left out (the result lists them under **Scopes left out: not in GovCloud Plus**); report any other scope named here |
| "source user has no email to invite" | The user has no email in the source, so there is nothing to invite |
| "business group not in target (sync Business Groups first)" | A role group's business group isn't in the target |
| "team created; roles not applied: …", or "roles not applied: …" on an existing team | The team exists in the target without the roles. The message says why |
| "role group created; …" or "exists; …", then "roles not applied: …" or "members not applied: …" | The role group exists, but the target refused its roles or members |
| "scopes not applied (…), set manually in the target: *scopes*. Report this error to the tool's developers so it can be fixed" | The app was created (or already existed), but the target refused its permission scopes. The step stays **created** (or **updated**) and raises a **Manual** follow-up |

### Follow-ups

Besides the [usual ones](#execute/follow-ups-raised) (manual, blocked, failed), a step that ran but left part of the
work raises a **Manual** follow-up: one whose [result](#execute-step-details) has a **To do by hand** section, or whose
details say something must be "set manually", or that something must be synced "first", or was "not found". Its
**What to do** is the to-do sections, by name: for example "Roles not added: business group or environment not in the
target (2): Root › Sales / Production: Runtime Manager Admin.". [Report](#report) lists what to do for each.

## A step's result {#execute-step-details}

Select a row on Execute or Report to open its result. **Where** shows the object in the source and in the target by
name ("Root org › Business group / Environment"). Then come sections:

- **Done**: what the step wrote, by name.
- **To do by hand**: what it couldn't do, why, and what to do. These are the step's **Manual** follow-up.
- **For your information**: nothing to do now, for example people who get a role group with their invite.

| Type | What the result names |
|---|---|
| Business groups | Its path in the source and the target; the entitlements sent, or the ones left out. A child of a failed group says which parent is missing |
| Environments | The business group it goes under, and its type |
| Teams | **Roles added**, per business group and environment; **Roles not added** because their business group or environment isn't in the target |
| Role groups | **Roles added** and **Roles not added**; **Members added** and **Members not in the target org yet** (by email); **Identity provider group mappings to add by hand** |
| Users | The invite: its teams (maintainer marked) and role groups; **Teams not in the target**, **Role groups not in the target**; **Team memberships from identity provider groups** |
| Connected apps | **Scopes assigned** per business group and environment; scopes not assigned because their place isn't in the target; scopes the API can't assign; scopes the target refused; Design Center scopes left out because GovCloud Plus doesn't have them |

**Identity provider group mappings.** In Anypoint, a role group (or team) can be tied to a group in your identity
provider (Okta, Azure AD, a SAML provider): everyone in that group gets the role group when they sign in with SSO,
without being added by hand. The source's role group lists those groups under **External groups**. The tool doesn't
copy them, because the target's identity provider is set up separately. The result lists each one as
`"group name" from provider name`, and says whether the target has a provider with that name. The follow-up names the
target org, the business group to switch to and the role group, for example "In the target org ms-sparq-test-org-11,
switch to business group ms-sparq-test-org-11 › Child Group, open Access Management › Role groups › Organization
Administrators › External groups". Add the same group names for that provider there, and the SSO users get it at their
next sign-in. If the target has no provider with that name yet, set it up first under Access Management › Identity
providers in the target org.

## Report {#report}

The [latest results](#report/latest) are grouped in run order. **invited** counts as done. Users have no target id.
After the latest results comes [New connected app client ids](#report-client-ids).

For every object Discover found, with its current state, open the
[Consolidated report (current state)](#report/consolidated) card, or use **Export consolidated CSV**. Each step is its
own object, so no row has parts.

When you **Resolve** a follow-up on this tab, the [Resolve dialog](#report/resolve) shows the object's Discover
comparison.

### Follow-ups and what to do

| Follow-up | What to do |
|---|---|
| **Blocked**: "Business group *X* isn't in the target…" | Tick the business group in Discover, **↻ Re-plan**, run again |
| **Manual**: "…differing field(s) the tool can't change…" | Acknowledge the differences in Discover, or fix the target |
| The same, on the root business group (e.g. `sessionTimeout`, `auditRetentionPeriodDays`) | The tool never changes the target's root org. Set the settings you need by hand in the target's Access Management, then acknowledge the rest |
| **Manual**: built-in role group missing | Create the group in the target by hand, or resolve the follow-up if you don't need it |
| "*n* role(s) skipped — target business group/environment not found: …" (or scopes) | Migrate those business groups or environments, sync, **↻ Re-plan**, run again |
| "teams not in target (sync Teams first): …", "role groups not in target (sync Role Groups first): …" | Once the user accepts, add them to those teams or role groups in the target by hand |
| "not assignable via API, set manually: manage:client_application" | Give the app that scope in the target |
| "scopes not applied (…), set manually in the target: …" | Give the app the listed scopes in the target by hand. Then send the error in brackets to the tool's developers: it's a bug they need to fix |
| "*n* IdP group mapping(s) — set manually" | Open the step's [result](#execute-step-details): it lists each group and its identity provider. Add them to the role group's external groups in the target |
| "*n* member(s) not in target org yet — assigned via the Users invite" | Nothing, if the Users step invites them: the invite carries the role group. The step's result lists who. If they join through SSO instead, sync Discover, **↻ Re-plan** and run Role Groups again |
| **Failed** | Fix the cause in **Details**, **↻ Re-plan**, run again |

> [!TIP]
> **Manual** follow-ups stay open until you **Resolve** them, or [acknowledge](#discover/acknowledge) the object's
> differences on Discover: a later run that finds nothing to do on the object doesn't close them. A run that does the
> step itself, with nothing left by hand, still closes them. See [How follow-ups open, close and reopen](#report/follow-ups).

### After this tab

1. Sync Discover on Exchange, API Manager, Anypoint MQ and Network Configurations, and **↻ Re-plan** them: steps
   blocked on a business group or environment can now run (see [Exchange](#exchange/plan),
   [API Manager](#api-manager/plan), [Anypoint MQ](#anypoint-mq/plan),
   [Network Configurations](#network-configurations/plan)).
2. Tell the invited users to accept their invites. Until they do they aren't members of the target, and role groups
   that list them stay **Differs**.

> [!TIP]
> Set up the target's identity provider before you invite SSO users, so they can sign in when they accept.

## New connected app client ids {#report-client-ids}

The **New connected app client ids** card lists each connected app the wave's runs created, with its new client id.
It shows only when there is such an app.

| Column | What it shows |
|---|---|
| **Run** | The run that created the app |
| **Name** | The app |
| **Target client id** | Its client id in the target |

As the card says: "Client secrets are never stored. Give each app's owner the new id, and a new secret from the
target."

An app stays on the card after later runs update or skip it, and when its scopes failed after it was created.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| **⚠** "Environments of business group … not readable (HTTP *n*) — left out" | The sync went on without that business group's environments. Fix your access to it, then sync again |
| A business group stays **Differs**, and its step is manual | Its entitlements or settings differ from the target's, which Execute can't change. Check them, then acknowledge |
| **⚠** "Target invites not readable (…): only invites sent by this tool count as Invited" | The sync couldn't read the target's invite list, so a user invited outside the tool shows **Not migrated**. Fix your access to the target's invites, then sync again |
| The root team shows **Not migrated** | The two orgs have different names. Leave it unticked |
| A row stays **Not migrated** though it's in the target | It has another name (or the user another email) in the target, sits under another business group, or the user's invite expired or was cancelled. See [how rows are matched](#discover) |
| A team or connected app is still **Differs** after an update | A field other than roles or scopes differs. Fix it in the target if it matters, then acknowledge |
| A role group is still **Differs** after the run | Some members haven't accepted their invites yet |
| Business groups, environments or role groups are **Blocked** | The business group they need isn't in the target. Tick it, **↻ Re-plan** (see [Blocked steps](#plan)) |
| "No result: the object is gone from the source, or the business group it goes under wasn't created" | The business group wasn't in the target when the batch ran (e.g. it failed), or its environments couldn't be read there. Fix it, sync, re-plan and run again |
| "could not resolve parent team in target" | Migrate the parent team first, or create it in the target |
| "source user has no email to invite" | Give the user an email in the source, sync, re-plan, or invite them by hand |
| "business group not in target (sync Business Groups first)" | Migrate the role group's business group, sync, re-plan |
| A connected app has a **Manual** follow-up "…scopes not applied (…)…" | The target refused its scopes. Add them by hand in the target, report the error to the tool's developers, then resolve the follow-up |
| A role group has a **Manual** follow-up "Members not in the target org yet…" | Those people aren't users in the target org. Get them in (the Users invite, or SSO sign-in when the target doesn't allow invites), sync, re-plan and run Role Groups again. The run that adds them closes the follow-up |
| A connected app is missing from **New connected app client ids** | It failed after it was created, or a later run updated it. See [New connected app client ids](#report-client-ids) |
| An invited user hasn't joined | The user hasn't accepted the invite. Ask them to; the target's identity provider must be ready for SSO users |

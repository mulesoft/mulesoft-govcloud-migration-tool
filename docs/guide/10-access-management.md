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
| Identity providers (SSO set-up) | Set them up in the target by hand, before you invite SSO users. Then check on Discover which target provider each source provider is linked to (see [Identity providers](#discover-identity-providers)) |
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
| Teams | A team | The path of team names from the top, so two teams with one name under different parents stay apart. The source's root team sits under the target's root team, as Execute creates it. A team the path doesn't find is matched by name, when only one team has that name on each side |
| Role groups | A role group of one business group | Name, inside the paired business group |
| Users | A user, shown by username | Email and identity provider: see [Matching users](#discover-user-match). A user with no match but an open invite in the target (in any business group, sent by this tool or any other way) shows **Invited** until they accept. An invite that expired or was cancelled doesn't count: the user shows **Not migrated** and a run invites them again |
| Connected apps | A connected app | Name |
| Trusted domains | A domain | The domain |

So a business group renamed in the target, or a user with another email there, stays **Not migrated**.

### Selecting

Every object you want to migrate can be selected. 

**Note** Users don't need to migrate built-in role groups, these role-groups gets automatically created when the migration tool creates their respective Business Group and Environments. They are added in the Discover phase just to confirm all role groups are migrated successfully.

What each type compares, and what Execute can change, is in [Compared fields on this tab](#discover-compared). In the
drawer, the **ⓘ** next to **What Execute can change, per type** opens it.

## Identity providers {#discover-identity-providers}

The tool doesn't copy identity providers: you set them up in the target yourself. What it needs to know is which
target provider stands for which source provider, so a user who signs in with SSO in the source is looked for under
the right provider in the target. The **Identity providers** card, above **Users**, holds those links.

One row per identity provider of the source:

| Column | What it shows |
|---|---|
| Source identity provider | The provider's name, and its type (SAML 2.0, OpenID Connect) |
| Users | How many source users sign in with it |
| Target identity provider | The target provider it is linked to. Pick another from the list, or **Not in target** when the target won't have one |
| Linked | **Same name**: linked for you. **By you**: set on this card, with who set it and when. **Not linked**: no target provider has the same name, and nobody has picked one |

- **Same name links itself.** A source and a target provider with the same name are linked without you doing anything.
  Case and spaces don't count: "Okta SAML" and "okta saml" are the same name. If two target providers have that name,
  nothing is linked and you pick one.
- **Different names: link them by hand.** Customers often name the GovCloud provider differently (for example
  "Okta" in the source and "Okta GovCloud" in the target). Pick the target provider in the list; the tool then treats
  them as the same provider.
- **Use same name** on a row you changed puts it back to the automatic link.
- **One target provider can stand for several source providers**, when you fold two identity providers into one. A
  source provider links to one target provider at most.
- **A link changes nothing in the target.** It is kept with this source and target org pair, so every wave uses it.
- **The lists come from the last sync.** A provider you have just set up in the target shows after the next sync. If a
  provider you picked is gone from the target, the row says so: pick another.

Role groups use the same links: where a source role group gets its members from SSO groups, the follow-up names the
target provider each group belongs to, or says the provider isn't linked yet. Users use them to find their match: see
[Matching users](#discover-user-match).

## Matching users {#discover-user-match}

One person can have several users with the same email, one per identity provider (and even the same username). So
the email alone doesn't say which target user a source user is. The **Users** sync matches like this:

- **A user who signs in with SSO** matches the target user with the same email on the linked target identity provider
  (see [Identity providers](#discover-identity-providers)). Any of the user's providers counts.
- **A user with an Anypoint password** matches the target user with the same email, whatever it signs in with. A target
  user with a password is preferred.
- **Several fit:** the one with the same username wins, then the one with the same username at the identity provider.
- **One target user is the match for one source user.** If two source users land on the same target user, the one
  with the same username keeps it; otherwise none does.

The **Users** table shows each side: **Source identity provider**, **Target user** and **Target identity provider**
("Anypoint password" for a local user). When the match can't be settled, the row shows **Differs** with one of these:

| Status | What it means | What to do |
|---|---|---|
| **Ambiguous** | Several target users with this email fit | Choose the right one in the drawer |
| **Conflict** | Its target user is also the match for another source user | Choose in the drawer which target user each one is |
| **Different identity provider** | The target has a user with this email, but signing in with another identity provider | If it's the same person, choose it in the drawer (or link the providers on the card). Otherwise choose **None of these** |
| **Identity provider not linked** | None of the user's identity providers is linked to a target one (not linked yet, or set to **Not in target**). The tool doesn't invite them on its own | Link it on the [Identity providers](#discover-identity-providers) card, then sync. Or choose **None of these** in the drawer to invite them anyway |

**Choosing the target user.** Open the user's row: the drawer's **Target user** panel lists every target user with
the same email, with what each signs in with. Pick one, or **None of these: invite a new user**, then **Save and sync
Users**. On an **Identity provider not linked** row with no such target user, only **None of these** is offered. The tool saves the choice and syncs **Users** again, so the row shows the result.

- **Your choice wins** on every sync, until you **Clear my choice** or that target user is gone.
- **A target user can be chosen for one source user only.** One already chosen for someone else is greyed out, with
  their name.
- **None of these** means a new user: the Plan invites them, even though a user with that email is already in the
  target.
- **Nothing changes in the target.** The choice is kept with this source and target org pair, so every wave uses it.

## A matched user's access {#discover-user-access}

Once a source user has a target user, the **Users** sync compares what they can do: their teams, role groups and
roles. Each one the target user hasn't got counts as one difference, so the row shows **Differs (*n*)**. The drawer's
compared fields list each of them:

| Access | Paired with the target by | Counts as a difference when |
|---|---|---|
| Team | The team's match (see the Teams row above) | The target user isn't in that team, or is only a member where the source user is a maintainer |
| Role group | The role group's match: same name, in the paired business group | The target user isn't in that role group |
| Role given directly | The same role, in the paired business group and environment | The target user hasn't got the role, however they got it there |

- **A role given directly** is one the user doesn't get through a team (or a team above it) or a role group. Roles
  from teams and role groups aren't compared one by one: adding the user to the team or role group gives them.
- **Can't add yet** shows when the team, role group, business group or environment isn't in the target yet, or the
  team or role group hasn't been synced. Migrate it (or sync **Teams** and **Role groups**), then sync **Users**.
- **Not counted, listed in the drawer:** memberships from an SSO group mapping (the identity provider gives them: map
  the group in the target's identity provider), and teams and role groups only the target user has. The root team is
  every user's, so it is left out.
- **Nothing new is read for it.** The **Users** sync already reads each user's teams, role groups and roles. The roles
  of teams and role groups come from the **Teams** and **Role groups** syncs, which run first in a full sync.
- **Sync again after a change.** A team or role group's roles changed in the source since its last sync can make a
  role look given directly. Sync the tab again.
- **Execute adds them.** Tick the user: the plan's **Update** step adds the user to the missing teams and role groups
  and gives the missing direct roles (see [Execute](#execute)). It only adds; access only the target user has stays.

## Users not in the target (CSV) {#discover-users-csv}

Many customers don't want the tool to send invites. They create the users in their own identity provider instead.
When a user signs in to the target with SSO for the first time, the user exists there. The next sync then finds them by
email and identity provider and shows them as **Migrated**.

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
| Role groups | `description` and its `roles` (custom groups only). Its members are compared on each user's row | Adds the missing roles |
| Users | `firstName`, `lastName`, `enabled`, `mfaVerificationExcluded`, `ipAllowlistExcluded`, and each team, role group and direct role the target user hasn't got (see [A matched user's access](#discover-user-access)). The identity provider is part of the [match](#discover-user-match), so it isn't compared again | Adds the missing teams, role groups and direct roles. Not the five fields |
| Connected apps | `enabled`, `audience`, `grantTypes`, `scopes`, `redirectUris`, `pkceEnforcement`, and its `permissionScopes` (except `manage:client_application`). The Design Center scopes (`create:`, `edit:` and `view:design_center`, `edit:flow_designer`) are left out of both: GovCloud Plus doesn't have them | Its permission scopes |
| Trusted domains | `trusted` | |

Points to know:

- **Business groups often differ by design**: Gov Cloud Plus entitlements aren't the commercial ones. Check them and
  [acknowledge](#discover/acknowledge) what you accept.
- **A team that differs on a field** (not its roles) gets an update step that runs, but Execute changes only roles,
  so the row stays **Differs**. Fix the field in the target if it matters, then acknowledge. Acknowledging also makes
  the row a skip step, so later runs stop topping it up.
- **A connected app that differs** gets its missing scopes, grant types, redirect URIs, audience and enabled setting
  from the source. It can still show **Differs** when the target has scopes the source doesn't (Execute never removes
  them) or its PKCE setting differs (Execute doesn't change it). Fix that in the target if it matters, or acknowledge.
- **A user that differs only on one of the five fields** is a manual step: the tool doesn't change a user's name or
  settings. Fix it in the target, or acknowledge it.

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
| **Differs**, a role group | Update | "In the target; Execute adds the missing roles" |
| **Differs**, a connected app | Update | "In the target; Execute adds the missing scopes and updates its grant types and other fields" |
| **Differs**, a user missing access | Update | "In the target; Execute adds *n* missing team(s), role group(s) and role(s) the target user hasn't got", plus "*n* other differing field(s) stay: acknowledge them in Discover." when one of the five fields differs too |
| **Differs**, a user, only on its fields | Manual | "In the target with *n* differing field(s) the tool can't change. Acknowledge them in Discover, or fix the target." |
| **Differs**, any other type | Manual | "In the target with *n* differing field(s) the tool can't change. Acknowledge them in Discover, or fix the target." |
| **Ambiguous** or **Conflict**, a user | Manual | "Several target users have this email. Choose the right one in Discover, then re-plan." / "Its target user is also the match for another source user. Choose in Discover, then re-plan." |
| **Different identity provider**, a user | Manual | "The target has a user with this email on another identity provider. Choose it in Discover if it is the same person, or "None of these" to invite a new one." |
| **Identity provider not linked**, a user | Blocked | "Its identity provider isn't linked to a target one. Link it on Discover's Identity providers card and sync Users again." |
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

A user is blocked when none of its identity providers is linked to a target one: link it on the
[Identity providers](#discover-identity-providers) card, sync, then **↻ Re-plan**. Teams, connected apps and trusted
domains are never blocked.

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
> Tick the teams and role groups together with the users. A user's invite, or the access added to a user already in
> the target, covers only the teams and role groups already in the target; in one plan, teams and role groups run
> first, so the user step finds them.

## Execute {#execute}

Each type runs as one batch, in plan order. When a type's batch ends, that type is synced again, so the next type
sees what was just created.

| Type | What a step does in the target |
|---|---|
| Business groups | Creates the group under its paired parent, owned by the user signed in to the target, with the source's entitlements. If the target refuses them, the group is created anyway: "created without entitlements — target identity cannot set them; inherited parent capacity". The environments Anypoint makes for a new group are read in, so an environment step with the same name skips |
| Environments | Creates the environment by name and type |
| Teams | Creates a new team under its paired parent team, as an internal team, then adds its roles. An existing team gets its missing roles: "*n* role(s) added", or "no roles missing" |
| Role groups | Creates the group, then adds its roles: "*n* role(s) added". A built-in group is left as Anypoint made it. Members are added by the **Users** step |
| Users, not in the target | Sends an invite with the teams and role groups found in the target: "invite sent to … with *n* team(s) and *n* role group(s), pending acceptance". The result is **invited**. Memberships that come from identity provider groups, and the root team, aren't added. One invite per email in a run: a second source user with that email is skipped, "an invite to … was just sent for source user …". Once they accept, the next sync compares their access and a new run adds what is missing, such as direct roles |
| Users, matched to a target user | Adds what the target user hasn't got, read again at the start of the run: the teams (as maintainer where the source user is one), the role groups and the direct roles: "added *n* team(s), *n* role group(s), *n* role(s)". It never removes anything. A second run adds nothing. What can't be added yet, and team memberships from identity provider groups, are left to do by hand |
| Connected apps | Creates the app with its grant types, redirect URIs, scopes, keys and audience, and its client, policy and terms-of-service URIs when the source has them. An app with no grant types gets `client_credentials`; one with no audience gets `internal`. Then it sets the app's permission scopes. The target gives the app a new secret, which the tool doesn't keep. An app already in the target is updated instead: it gets the scopes it's missing, and the source's grant types, redirect URIs, audience and enabled setting (the result says "*n* scope(s) added" and what changed, for example "grant types: jwt-bearer → authorization_code"). Scopes only the target has are kept, never removed, and its secret and keys stay as they are. Then its permission scopes are sent again |
| Trusted domains | Adds the domain. The target records it as added by hand, whatever its **Source** in the source org |

An update step ends **updated**, also when there was nothing left to add; its **Details** then read "no roles missing"
(teams), "already exists in target" (connected apps), or nothing (role groups). It ends **skipped** with "Already in
the target: in sync (last reconcile)" when its last sync no longer found a difference.

A create step whose object is already there skips. Its **Details** say why:

| Details | When |
|---|---|
| "Already in the target: already exists in target" | An environment (e.g. one Anypoint made with a new business group), or another object found by name |
| "Already in the target: already a member of target org" | A user with the same email in the target that the sync didn't match (for example on another identity provider) |
| "Already in the target: in sync: the target user has all of it" | A matched user with nothing missing |
| "nothing added: …" | A matched user whose missing access can't be added yet, or comes from identity provider groups |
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
| "role group created; …" or "exists; …", then "roles not applied: …" | The role group exists, but the target refused its roles |
| "*n* not added (the target refused them)" on a user | The target refused some of the teams, role groups or roles. The result's **Error** section names each one and the reason |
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
| Role groups | **Roles added** and **Roles not added**; **Identity provider group mappings to add by hand** |
| Users | The invite: its teams (maintainer marked) and role groups; **Teams not in the target**, **Role groups not in the target**; **Team memberships from identity provider groups**. For a matched user: **Teams added**, **Role groups added**, **Roles added** (per business group and environment); **Can't add yet**, each with its reason; **Team memberships from identity provider groups**, naming the SSO group to add the user to when the source team maps one |
| Connected apps | For an app already in the target: **Scopes added for acting on behalf of a user**, **Updated** (each field that changed, from → to), **Scopes only in the target: kept**, or **Not updated** when the target refused. **Scopes assigned** per business group and environment; scopes not assigned because their place isn't in the target; scopes the API can't assign; scopes the target refused; Design Center scopes left out because GovCloud Plus doesn't have them |

**Identity provider group mappings.** In Anypoint, a role group (or team) can be tied to a group in your identity
provider (Okta, Azure AD, a SAML provider): everyone in that group gets the role group when they sign in with SSO,
without being added by hand. The source's role group lists those groups under **External groups**. The tool doesn't
copy them, because the target's identity provider is set up separately. The result lists each one as
`"group name" from provider name`, and says whether the target has a provider with that name. The follow-up names the
target org, the business group to switch to and the role group, for example "In the target org Example Org,
switch to business group Example Org › Child Group, open Access Management › Role groups › Organization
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
| "teams not in target (sync Teams first): …", "role groups not in target (sync Role Groups first): …" | Migrate those teams or role groups. Once the user accepts, sync **Users**, **↻ Re-plan** and run again: the user step adds them |
| **Can't add yet** on a user | Migrate what each line names (the team, role group, business group or environment), sync **Users**, **↻ Re-plan**, run again |
| **Team memberships from identity provider groups** on a user | Add the same group mapping to the team in the target, and make sure the user is in that group in your identity provider. They get the team at their next SSO sign-in |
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
| A row stays **Not migrated** though it's in the target | It has another name (or the user another email, or another identity provider: see [Matching users](#discover-user-match)) in the target, sits under another business group, or the user's invite expired or was cancelled. See [how rows are matched](#discover) |
| A team or connected app is still **Differs** after an update | For a team, a field other than roles differs. For a connected app, the target has scopes the source doesn't, or the PKCE setting differs. Fix it in the target if it matters, then acknowledge |
| A role group is still **Differs** after the run | Some members haven't accepted their invites yet |
| Business groups, environments or role groups are **Blocked** | The business group they need isn't in the target. Tick it, **↻ Re-plan** (see [Blocked steps](#plan)) |
| "No result: the object is gone from the source, or the business group it goes under wasn't created" | The business group wasn't in the target when the batch ran (e.g. it failed), or its environments couldn't be read there. Fix it, sync, re-plan and run again |
| "could not resolve parent team in target" | Migrate the parent team first, or create it in the target |
| "source user has no email to invite" | Give the user an email in the source, sync, re-plan, or invite them by hand |
| "business group not in target (sync Business Groups first)" | Migrate the role group's business group, sync, re-plan |
| A connected app has a **Manual** follow-up "not updated (…), set manually in the target: …" | The target refused the update of an app already there. The follow-up lists the scopes to add and the fields to change. Make them by hand in the target (Connected Apps › the app), report the error to the tool's developers, then resolve the follow-up |
| A connected app has a **Manual** follow-up "…scopes not applied (…)…" | The target refused its scopes. Add them by hand in the target, report the error to the tool's developers, then resolve the follow-up |
| A role group has a **Manual** follow-up "Members not in the target org yet…" | Those people aren't users in the target org. Get them in (the Users invite, or SSO sign-in when the target doesn't allow invites), sync, re-plan and run Role Groups again. The run that adds them closes the follow-up |
| A connected app is missing from **New connected app client ids** | It failed after it was created, or a later run updated it. See [New connected app client ids](#report-client-ids) |
| An invited user hasn't joined | The user hasn't accepted the invite. Ask them to; the target's identity provider must be ready for SSO users |

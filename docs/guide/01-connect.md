# Sign in

## What this page is for {#about}

You sign in to two orgs every session: the **source** (Gov Cloud) on the left card and the **target** (Gov Cloud
Plus) on the right card. When both cards are signed in, to two different orgs, **Continue to Discover** opens the
workspace.

Credentials go only to the Anypoint control plane you enter, straight from this machine. Nothing you type here is
written to disk.

- **Password**: never entered here. You sign in on Anypoint's own page in your browser.
- **Client secret**: kept in memory until you sign out or quit. Anypoint needs it, with the refresh token, to renew
  your session every hour, and again if you sign in during a paused run.
- **Tokens**: kept in memory, and revoked at Anypoint when you sign out or quit.

> [!TIP]
> Keep this guide open while you work: it stays beside the page, so you can read a step and do it. Drag its left
> edge to make it wider. The **ⓘ** next to a field opens the guide at that field's section.

## Ways to sign in {#methods}

| Method | Use it when | You enter |
|---|---|---|
| **Sign in with browser** (default) | You sign in on Anypoint's own page. SSO and MFA work as they do in Anypoint | Client ID, client secret |
| **Sign in from the SSO portal** | Your org signs in only from a portal tile, e.g. an Okta or Entra app | Client ID, client secret, SSO portal link |

Both use the same Connected App. Browser sign-in is the only way to sign in: there is no username and password
sign-in. It's offered on every control plane the tool accepts. Each card can use a different method. To create the
app, see [The Connected Apps you need](#connected-apps).

## The Connected Apps you need {#connected-apps}

The tool signs in through a Connected App in each org, so you need **one app per org**, made by an org admin.
Everyone who runs the tool against that org uses the same client ID and secret.

| Setting | Value |
|---|---|
| Name | Anything clear, e.g. *GovCloud migration tool* |
| Type | **App acts on behalf of a user** |
| Grant types | **Authorization Code** and **Refresh Token** |
| Redirect URIs (callback) | Both, exactly as written: `http://127.0.0.1:53682/callback` and `http://127.0.0.1:53683/callback`, plus one for every extra port you add under **Callback ports** |
| Scopes | **Full Access** and **Background Access** |

### Create a Connected App (org admin, once per org)

1. Sign in to the org in Anypoint as an org admin.
2. Go to **Access Management → Connected Apps** and select **Create app**.
3. Enter a name and choose the type from the table.
4. Tick the grant types: **Authorization Code** and **Refresh Token**.
5. Add both redirect (callback) URIs.
6. Select **Add scopes**, pick **Full Access** and **Background Access**, and save the scopes.
7. Save the app, then copy its client ID and client secret from the Connected Apps list.
8. Do the same in the other org: the source and the target each need their own app.

### Get these right

- **Redirect URIs must match exactly**: `127.0.0.1` (not `localhost`), the port, and `/callback`. Register both: the
  tool uses 53683 when 53682 is busy. If your PC can't use these two ports, add others under **Callback ports** and
  register those too.
- **Refresh Token grant and Background Access scope go together.** The tool asks Anypoint for a refresh token (scope
  `offline_access`, which the form calls Background Access). Without both, the session ends after an hour and you
  sign in again.
- **Full Access doesn't give you more rights.** The tool acts as you, with your Anypoint permissions: read access in
  the source, create rights in the target.
- Share the client secret the way your team shares other credentials. The tool never saves it.

## Fields on a card {#fields}

| Field | What to enter |
|---|---|
| **Anypoint control plane** | The org's Anypoint address. Pick one from the list or type it. Browser sign-in is offered only on the control planes in the list |
| **Connected App client ID** | The client ID of this org's Connected App |
| **Connected App client secret** | Its secret. Never saved: you enter it every session |
| **SSO portal link** (optional) | The link of the Anypoint tile in your SSO portal. Leave it empty to sign in on Anypoint's own page. It must be an `https://` link |
| **Callback ports** (optional) | The ports the tool may listen on for the sign-in, tried in the order you list them. Leave it empty for 53682 and 53683. Each port you list needs its own redirect URI on this org's Connected App: the card lists the exact addresses to register. Use ports from 1024 to 65535, at most 5. Each card has its own, since each org has its own app |

## What each button does {#buttons}

| Button | When you see it | What it does |
|---|---|---|
| **Sign in with browser** | No SSO portal link filled in | Opens Anypoint's sign-in page in your normal browser. Sign in there (with SSO and MFA if your org uses them), then come back. Anypoint asks you to sign in even if the browser already is, so you can pick the right account |
| **Sign in from the SSO portal** | SSO portal link filled in | Opens the portal in your browser. Open the Anypoint app there and wait for Anypoint to load |
| **Finish sign-in** | Waiting for the SSO portal | Completes the sign-in with the browser's current Anypoint session. If the browser is signed in to another Anypoint org, sign out of Anypoint there first |
| **Open sign-in page again** | Waiting for the browser | Reopens the sign-in page, e.g. after you closed the tab or a redirect got lost |
| **Open portal again** | Waiting for the SSO portal | Reopens the portal link |
| **Cancel** | Waiting for the browser or portal | Stops waiting. The wait also ends by itself after 10 minutes (the countdown on the card) |
| **Sign out** | On a signed-in card | Ends that org's session (see [Signing out](#sign-out)) |
| **Continue to Discover** | Always; enabled once both cards are signed in to different orgs | Opens the workspace |

The sign-in button stays disabled while the control plane doesn't offer it, while the other card is waiting
for its browser sign-in (one at a time: finish or cancel that one first), or while the SSO portal link isn't an
`https://` link.

## Before you continue {#check}

- Each signed-in card shows your name, the org name, the **org ID** and how you signed in (browser, or the SSO portal). **Check the org IDs, not
  just the names**: two orgs can have the same name.
- If both cards are on the same org ID, the page says so and **Continue to Discover** stays disabled. Sign out of one
  card and sign in as a user of the other org.
- **No silent refresh** on a card means Anypoint issued no refresh token: the Connected App lacks the Refresh Token
  grant or the Background Access scope. You can carry on, but you'll sign in again every hour. Ask the org admin to
  add them, then sign out and back in.

## Signing out {#sign-out}

- **Sign out** on a card ends that org's session and revokes its tokens at Anypoint. The card goes back to its
  sign-in form, so you can sign in to another org.
- **From the workspace**, select **Connections** to come back to this page, then sign out of either card.
- **Not while Execute is running.** The tool refuses with "Execute is running — stop it, or let it finish, before
  signing out".
- **Quitting the tool** revokes the tokens too.
- Signing in to a card again starts a new **login session** in the session logs.

The tool remembers, per card, the control plane, client ID, SSO portal link and callback ports. It never stores the client
secret or a token.

**If a session expires during a run**, the run pauses and asks you to sign in again: see
[Signing in again during a run](#execute/sign-in-again).

## Signing out after no activity {#idle-sign-out}

If nothing is done in the tool for a while, it signs out of both orgs by itself, so an unattended machine doesn't stay
signed in.

- **How long:** pick it in **Sign out after no activity for**, below the cards: 15 or 30 minutes, 1, 2 or 4 hours.
  It's 1 hour unless you change it. The tool remembers your choice on this machine.
- **What counts as activity:** a click, a key press, moving the mouse or scrolling, anywhere in the tool's window.
  Working in another app, or in the browser, doesn't count.
- **The warning:** 5 minutes before, a dialog counts down. Select **Stay signed in** to carry on. Moving the mouse
  alone doesn't close it.
- **Never during a run.** While Execute is running, or paused waiting for you to sign in again, the tool stays signed
  in. The time starts again when the run ends.
- **After it signs out:** the tokens are revoked at Anypoint, as with **Sign out**, and you're back on this page
  with a note saying why. Waves, plans, runs and reports are kept: sign in to both orgs again to carry on.
- **A laptop that slept** past the time signs out as soon as it wakes.

## If something goes wrong {#problems}

| What you see | Cause and fix |
|---|---|
| An Anypoint error (often a 401) in the browser right after sign-in, and the tool keeps waiting | The browser app's redirect URIs aren't exact. Register both, then try again |
| "the client ID or client secret was rejected — check the Connected App" | Wrong secret, or the other org's app. Each org has its own |
| An Anypoint error in the browser before you can sign in | The client ID isn't an app with the Authorization Code grant. Check the Connected App's grant types |
| "cancelled or denied — access_denied" | Consent was denied in the browser, or you aren't allowed to use the app |
| The tool keeps waiting after an SSO sign-in that ended on the Anypoint home page | Some SSO sign-ins lose the request. Select **Open sign-in page again**: the browser is signed in now, so it finishes at once |
| "couldn't listen on 127.0.0.1 port …" (a port is *in use by another program* or *reserved by Windows*) | Windows often reserves ports for Hyper-V, WSL2 or Docker. Either close the program using the port, or type a free port under **Callback ports** and register `http://127.0.0.1:<port>/callback` on the Connected App. The message shows the command that lists reserved ports and who uses a port on your system |
| "callback ports — … isn't a usable port" | A port must be a number from 1024 to 65535, listed once, at most 5 |
| "… is not an approved Anypoint Platform host" | The tool doesn't sign in to that control plane. Check the URL, or ask whoever builds the tool to add the host |
| HTTP 403 later, on Sync or Execute | Your user lacks a permission in that org. Ask its admin |
| "The local database couldn't be opened" | The tool's data file (`migration.db`) was made by a newer version of the tool, or is damaged. The app log names the file and the reason. Use the newer version, or quit and move the file aside to start from empty |

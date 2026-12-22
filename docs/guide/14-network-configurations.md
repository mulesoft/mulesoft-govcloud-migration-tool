# Network Configurations

## What this tab does {#about}

Network Configurations shows the CloudHub 1.0 network your source org has, so the network team can set up the same
connectivity in GovCloud Plus (CloudHub 2.0). Each VPC becomes a **Private Space** there, but the setup needs work
outside Anypoint as well: VPN devices, Transit Gateway attachments in AWS, DNS records, partner allowlists. So this tab
writes nothing to the target. It has three stages: **Discover**, **Set up** and **Report**.

Points to know:

- **Discover reads only the source.** Nothing is compared there, so Discover shows no migration status.
- **Nothing is created in the target.** The network team creates the Private Space and its settings in the target;
  **Set up** guides them step by step and its **Check** reads the result back.
- **Everything is shown by name**: VPCs, business groups and environments, never their IDs.
- **Export network inventory** on Discover saves the whole picture for the network team (see [Discover](#discover)).

## Discover {#discover}

Discover lists the four top objects of the source network, one table each:

{{categories:network-configurations}}

Every row belongs to one source business group; nothing is org-level. A sync reads the source only, one business
group at a time (see [Sync](#discover/sync)). A VPC shared with other business groups is listed under each of them.

| Table | Columns |
|---|---|
| **VPCs** | **VPC**, **Business group**, **Region**, **CIDR block**, **Environments** (names), **Shared with** (business group names), **Firewall rules** (how many), **DNS servers**, **VPNs** and **Load balancers** (how many) |
| **VPNs** | **VPN**, **VPC**, **Business group**, **Remote IP**, **Routing** (Static when the VPN lists remote networks, BGP when it doesn't), **Remote networks**, **Tunnels** (for example "0 of 2 up") |
| **Transit Gateways** | **Transit Gateway**, **VPC**, **Business group**, **Status** |
| **Load balancers** | **Load balancer**, **VPC**, **Business group**, **Domain**, **Certificates**, **Mapping rules** and **Allowlist** (how many), **State** |

The **Transit Gateways** table always shows, even when it's empty, because the tool doesn't read Transit Gateways. Its
placeholder row says "None found" and "This requires a connection to the AWS instance and will need to be created
manually."

### Pick one object

Each row has a round button. Pick the one VPC, VPN, Transit Gateway or load balancer you want to set up next; picking
another replaces it. "Selected: *name*" shows next to **Continue to Set up**, which stays off until you pick one.
**Clear all selections** clears the pick.

### The drawer

Click a row to open its drawer. It shows the object's fields with plain labels, then what belongs to it, by name:

- **VPC**: its environments, the business groups it's shared with, firewall rules, DNS servers and domains, static
  routes, VPNs, Transit Gateways, load balancers, static IPs, and any peering or Direct Connect link.
- **Load balancer**: its certificates (CN, SANs, whether mutual TLS is on, which is the default), its mapping rules
  as "*input path* → *app*", its allowlist and its public addresses.
- **VPN**: its remote networks and the status of each tunnel.

Fields that hold keys, pre-shared keys or certificate bodies are dropped when the source is read, so they never show.

**Export network inventory**, next to **↻ Sync from Anypoint**, saves a Markdown file you choose, with a `.json` file
beside it: the CIDR plan, VPNs and Transit Gateways, static IPs, load balancer TLS and DNS. It covers every network
object of the wave's business groups. Then: "Saved to *path*". **Continue to Set up** opens [Set up](#setup).

## Narrowing to a VPC {#discover-vpc}

The **All VPCs** filter, next to the business group filter, lists every VPC by name. Choose one to see only its VPNs,
Transit Gateways and load balancers. The **VPCs** table still lists every VPC.

## Set up {#setup}

Set up walks through the object you picked on Discover, one step at a time. The header names it, its business group
and the target business group with the same name, where it is set up. If the target has no business group with that
name yet: "Migrate business group *name* in Access Management first", and the steps stay closed.

Each step has:

- **In the source**: what the object has, by name.
- **Do in the target**: what to do there, by hand. The tool creates nothing.
- **Target values**: what you used in the target, such as the space name. They're saved with the step.
- **Check**: reads only that object in the target and compares it with the values. "✓ It matches." marks the step
  **✓ Done**. Otherwise you see what differs, as *Field*, *Expected* and *In the target*.
- **Comment**: to move on from a step that doesn't match yet, say why and press **Save comment and move on**. The
  step shows **Moved on**. Clearing the comment opens it again.

The next step opens once the one before is done or moved on from. Steps are saved per wave. **Continue to Report**
opens Report.

Only VPCs have steps so far; VPNs, Transit Gateways and load balancers get theirs in a later version.

A VPC has seven steps, each in its own section below. Steps 2 to 7 are done in the space named in step 1, so they
have nothing to type in. If that space isn't in the target business group, their **Check** says so and asks you to do
step 1 first. Step 5, Internal DNS, is a placeholder.

## VPC step 1: Private Space {#setup-private-space}

The VPC becomes a Private Space in the target business group. In the source: the VPC's name, region and CIDR block.

1. Sign in to the target and switch to the business group shown.
2. Open **Runtime Manager**, select **Private Spaces** and create a private space with the name in **Space name**.
3. Set its network: region **us-gov-east-1** (the only one) and the CIDR block in **CIDR block**. The network can't be
   changed later.
4. Save, then press **Check**.

The fields start with the VPC's name and CIDR block. A /22 is suggested. The block mustn't overlap the networks the
space will connect to (over VPN or Transit Gateway), nor 0.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16,
172.17.0.0/16, 198.19.0.0/16 or 224.0.0.0/4, which a Private Space can't use. A warning under the field says so.

The tool sets up one Private Space per VPC. MuleSoft's docs recommend separate spaces for production and non-production
environments.

**Check** finds the space by name in the target business group, then compares its name, region, CIDR block and status:

| What you see | What it means |
|---|---|
| "✓ It matches." | Name, region and CIDR block match and the space is ready. The step is done |
| "It matches, but the space is still being set up. …" | Provisioning takes a while. Check again in a few minutes |
| "The space *name* exists, but its network isn't set yet: …" | Set its region and CIDR block |
| "No private space named *name* in business group *X*. It has: …" | Create it, or fix **Space name** to match the one you created |
| "The space doesn't match. See the differences." | The table shows which field differs. A network can't be changed, so fix the values or move on with a comment |

## VPC step 2: Environments and business groups {#setup-environments}

In the source: the environments that use the VPC, whether each is production or sandbox, and the business groups it's
shared with.

1. In **Runtime Manager** → **Private Spaces**, open the space and select **Environments**.
2. Add each environment listed, from its business group. Pick the environment itself, or all production or all sandbox
   environments.
3. Add each business group it's shared with.
4. Save, then press **Check**.

**Check** reads the space's environments and looks for each one listed. "This business group and its children" covers
any business group.

| What you see | What it means |
|---|---|
| "✓ It matches." | Every environment and business group is added. The step is done |
| "The VPC has no environments or shared business groups to add." | Nothing to do. The step is done |
| "Not everything is associated. The space has: …" | The table shows what's missing. "isn't in the target" means that business group hasn't been migrated yet |

## VPC step 3: Domain and TLS {#setup-tls}

In the source: the certificates on the VPC's load balancers, by common name, with their SANs.

1. In the space, select **Domains & TLS**.
2. Add a TLS context for each certificate listed, with the same common name or a SAN that covers it.
3. Save, then press **Check**.

The tool never reads certificates or keys. Upload them from where you keep them. **Check** reads only the name, common
name, SANs and expiry date of each TLS context.

| What you see | What it means |
|---|---|
| "✓ It matches." | Each certificate has a TLS context. The step is done |
| "The VPC's load balancers have no certificates: nothing to add." | Nothing to do. The step is done |
| "The space is still being set up: its TLS contexts can't be read yet. …" | Check again in a few minutes |
| "Some certificates have no TLS context. The space has: …" | Add the missing ones |

## VPC step 4: Connections {#setup-connections}

In the source: the VPC's VPNs and Transit Gateways, by name.

1. In the space, select **Network**.
2. Add a VPN connection for each VPN listed, with the same name.
3. Attach each Transit Gateway listed. This needs the AWS account that owns it.
4. Press **Check**.

**Check** looks for a VPN connection and a Transit Gateway with each name. Each VPN's routes and tunnels are checked in
that VPN's own Set up.

| What you see | What it means |
|---|---|
| "✓ It matches. …" | Every VPN and Transit Gateway is there. The step is done |
| "This VPC has no VPNs or Transit Gateways." | Nothing to do. The step is done |
| "The space's Transit Gateways can't be read until its network is set up. …" | The VPNs are fine. Check again later |
| "Some connections are missing." | The table shows which |

## VPC step 5: Internal DNS {#setup-dns}

A placeholder, greyed out. A Private Space has no Internal DNS option, so there's nothing to do or check here yet. The
step lists the VPC's DNS servers and domains for reference, and step 6 opens without it.

## VPC step 6: Firewall rules {#setup-firewall}

In the source: the VPC's inbound firewall rules, each with its CIDR block, protocol and ports.

1. In the space, select **Firewall Rules**.
2. Add an inbound rule for each rule listed, with the same CIDR block, protocol and ports. Keep the default rules.
3. Save, then press **Check**.

A Private Space has no UDP rules: such a rule shows as a difference, so move on from it with a comment. A rule open to
anywhere (0.0.0.0/0) is marked so you can confirm it's still wanted.

| What you see | What it means |
|---|---|
| "✓ It matches." | Every rule is there. The step is done |
| "The VPC has no firewall rules: nothing to add." | Nothing to do. The step is done |
| "Some rules are missing. The space has: …" | The table shows which rules are missing |

## VPC step 7: Reserved ranges {#setup-reserved}

In the source: the ranges the VPC routes through a VPN or Transit Gateway. The space must never use an address in them.

1. In the space, select **Network** and go to **Reserved CIDRs**.
2. Add each range listed.
3. Save, then press **Check**.

| What you see | What it means |
|---|---|
| "✓ It matches." | Every range is reserved. The step is done |
| "The VPC routes nothing through a VPN or Transit Gateway: nothing to reserve." | Nothing to do. The step is done |
| "Some ranges aren't reserved. The space has: …" | The table shows which |

## Report {#report}

This tab writes nothing to the target, so its Report has no runs of its own: "Network Configurations writes nothing to
the target: the network team sets it up, following the guide. Its follow-ups are listed here." Runs made by an earlier
version of the tool are still listed, with the follow-ups they raised.

**Set up progress** lists each object worked on in the wave, the one picked now first, with every step:

- **Status**: **Done** (its Check matched), **Moved on** (with the comment that says why) or **To do**. Step 5 of a VPC,
  Internal DNS, shows **Placeholder**.
- **Last check**: what the last **Check** said, and when.
- **Comment**: the comment, who saved it and when.

The counts next to each object leave placeholders out. An object that isn't in the last sync of the source any more
keeps its saved steps, with a warning. **Export Set up CSV** saves one row per step. **↻ Refresh** reads it again.

The [Consolidated report (current state)](#report/consolidated) lists every Discover object. Run **↻ Sync from
Anypoint** first for the source's current state.

### After this tab

No other tab depends on this one. Work through the network with the network team: the VPN remote devices, the Transit
Gateway attachments, the partners and clients that allowlist addresses, the load balancer certificates and the DNS
cutover. **Export network inventory** on [Discover](#discover) gives them the whole picture.

## If something goes wrong {#problems}

A sync's warnings show under **↻ Sync from Anypoint**, grouped by business group, one bullet each.

| What you see | Cause and fix |
|---|---|
| **⚠** "*part* could not be read (*path* → HTTP *n*; …)" | That part of the source couldn't be read, so its table may be short. Check your access to it, then sync again |
| **⚠** "Static IPs were not discovered for environment(s) *X, Y*: the source account isn't allowed to list their applications. …" | Give the signed-in user or connected app the "Read Applications" permission on those environments, then sync again |
| **⚠** "Applications of environment *X* could not be read (…). Check the connection and sync again." | As it says |
| **⚠** "Environment *X* has *n* applications; static IPs were read for the first 100" | Only the first 100 apps were read. Check the rest by hand |
| **⚠** "Application *app* has static IPs enabled but no address was found in its response …" | Its row has no addresses. Look them up in the source |
| **⚠** "Load balancer *X* yielded no public address (hosts found: …)" | Its drawer lists no addresses. Note them by hand |
| **Transit Gateways** shows one row, "None found" | A placeholder: Transit Gateways aren't read yet. Note them by hand from the source |
| Rows are missing from a table | A VPC is chosen in the VPC filter, so the other tables show only its rows. Choose **All VPCs** (see [Narrowing to a VPC](#discover-vpc)) |
| "No network objects discovered for this wave. Sync the business groups first." | Sync before you export the inventory |
| The tab has no Plan or Execute | The tool doesn't create the network: the network team sets it up in the target, following [Set up](#setup) |
| **Continue to Set up** is greyed out | Pick one object first (see [Pick one object](#discover)) |
| Set up: "Migrate business group *name* in Access Management first" | The target has no business group with that name. Migrate it on the Access Management tab, then open Set up again |

# MuleSoft CloudHub 1.0 → 2.0 migration docs: kept as a reference for the tool

Started 2026-11-26. The tool's Network (and later Runtime) behaviour should follow these pages. Each page is
summarised below, with the rules the tool must respect and whether the tool follows them today. Source of truth is
the live page; re-read it when something looks off. Network-only map: `network-current/NETWORK_REFERENCE.md`;
plan: `NETWORK_PLAN_V2.md`.

Note: the docs are for commercial CloudHub 2.0; GovCloud Plus overrides some of it (reference §0).

## Progress

| Page | Status |
|---|---|
| ch2-migration-overview | Summarised |
| ch2-migration-plan | Summarised |
| ch2-migration-infrastructure | Summarised |
| ch2-migration-infrastructure-new-space | Summarised |
| ch2-migration-infrastructure-vpc-upgrade (S1) | Summarised |
| ch2-migration-infrastructure-considerations (S4) | Summarised |
| ch2-migration-apps | Summarised |
| ch2-migration-validate | Summarised |
| ch2-migration-finalize | Summarised |
| ch2-migration-comparison | **404** (also 404 on 2026-11-26; use ch2-migration-infrastructure-considerations instead) |
| ch2-migration-troubleshoot | Summarised |

## Overview (https://docs.mulesoft.com/cloudhub-2/ch2-migration-overview)

Landing page, five steps: **1 Plan** (audit apps, assess entitlements, timelines, strategy) → **2 Prepare
infrastructure** (create a private space or upgrade an eligible VPC; connectivity) → **3 Migrate applications** (code,
deploy, properties) → **4 Validate and switch traffic** (gradual shift, DNS cutover) → **5 Finalize and decommission**
(retire CH1 resources, release entitlements).

Two infrastructure paths:
- **New private space**: when the VPC isn't eligible for upgrade, or CloudHub 2.0 needs a **different CIDR block**.
- **VPC upgrade**: when the VPC is eligible and the existing CIDR and infrastructure config are kept.

Warning (verbatim): "Private spaces created by the VPC upgrade tool don't support inbound Private Link." Inbound
Private Link needs a new space.

Impact areas to review: infrastructure and networking (spaces, connectivity, firewall rules, static IPs, load
balancing, domains, TLS); traffic routing (DLB mapping rules, ingress endpoints and paths, certificates, access-control
rules, traffic switching); app deployment (runtime compatibility, deployment config, properties, worker-to-replica
sizing, clustering, alerts); app behaviour (persistent VM queues, logging, internal app communication, injected HTTP
headers, connection timeouts).

Links: Plan (`ch2-migration-plan`, section *Determine Your Migration Path*), Infrastructure
(`ch2-migration-infrastructure`), Apps (`ch2-migration-apps`), Validate (`ch2-migration-validate`), Finalize
(`ch2-migration-finalize`), Comparison (`ch2-migration-comparison`), Troubleshoot (`ch2-migration-troubleshoot`).

**What it means for the tool:** the tool takes the **new private space** path (it creates spaces; it doesn't run the
MuleSoft VPC upgrade tool), which is why the CIDR is new (N2/N3) and why Private Link inbound is not blocked by the
upgrade restriction. The tool covers step 2 (network) and parts of 3; steps 1, 4, 5 are the user's, so the plan's
follow-ups should say so.

## Plan the migration (https://docs.mulesoft.com/cloudhub-2/ch2-migration-plan)

**Audit (the user's, not the tool's):** runtime must be a supported LTS or Edge version (Mule 4.3.0 blocked, 3.x
unsupported; error "Runtime Version not supported for this target"); replica sizes 0.1, 0.2, 0.5, 1, 1.5, 2, 2.5, 3, 3.5,
4 vCores (no 8 or 16: split); HTTP listeners on port **8081** (`${http.port}`); ingress URI max **4 KB**; Mule Maven
Plugin 4.1.1+ (avoid 4.0.0 and 3.8.3); Mule 4.9 needs Java 17; **300 properties per app, 1,024 characters per key or
value**; secure property values can't be read back, so they're re-entered; persistent VM queues aren't supported (use
Anypoint MQ); CloudHub Connector notifications aren't supported; schedulers need clustering on or every replica runs
them; API assets in Exchange with unique spec and implementation names.

**VPC data the user needs before creating a space:** CIDR, VPN info, SSL certificates, DNS servers, ingress firewall
rules, DLB configs (mapping rules, TLS certificates, allowlists), private connections (VPN, Direct Connect, VPC
peering, TGW), internal DNS entries, TLS certificates and contexts. **A manually created space needs a different CIDR
block from CloudHub**; an upgraded VPC keeps its CIDR.

**Migration path, upgrade tool requires:** at least **25% free** IP space and **100+ IPs per subnet**; no legacy VPNs;
no Direct Connect or VPC peering (move to TGW or VPN first); none of the four SHA1 ciphers (ECDHE-ECDSA-AES128-SHA1,
ECDHE-ECDSA-AES256-SHA1, ECDHE-RSA-AES128-SHA1, ECDHE-RSA-AES256-SHA1); outbound egress isn't restricted in CH1, and
removing the default allow rule can fail the migrated space; **upgraded spaces support HTTP and HTTPS only, "if you
need TCP, create a new private space"**; the default VPC isn't supported (disable the default first). Failing any:
create a new space manually.

**Traffic-switching prerequisites (step 4):** restart the DLB before switching; the user needs **CloudHub Network
Administrator**; keep the CH1 app STARTED until the app link exists; with a DLB, enable Last-Mile Security and
upstream TLS 1.2+; don't route through the default `*.cloudhub.io` endpoint for a new app; `publicUrl` in `pom.xml`
must match the endpoint set in the UI; POST needs `content-length`; rate-limit and spike-control counters can reset or
double; prepare a static-IP / downstream allowlist checklist.

**Entitlements:** plan for **double entitlements** during migration (VPCs/spaces, VPNs/TGW, apps, DLBs); decommission
CH1 VPCs and DLBs **within six months** after the upgrade to avoid trouble creating or editing VPCs, spaces or network
connections. Timelines (guidance): small 5–10 apps 2–3 weeks, medium 10–50 apps 4–8 weeks, large 50+ apps 8–16 weeks.
Phased by environment (non-prod first), criticality, dependencies, or VPC.

Links: `ch2-limits`, `ps-gather-setup-info#setup-info-private-space`, `ch2-manage-schedules`,
`ch2-migration-infrastructure-vpc-upgrade#understand-eligibility`, KA 005237269 (timelines), KA 005228668 (REST API
migration steps), KA 001115029 (Network Tools application for connectivity tests from a CH1 VPC).

**What it means for the tool (network):**
- The tool follows the **new private space** path. The upgrade-tool list is therefore *advice*, not a block:
  legacy VPN, peering / Direct Connect, the SHA1 ciphers and the "25% free space" warning only matter to the upgrade
  path. Today the tool blocks the space step on legacy VPN, peering and Direct Connect and warns on 25% (Q21): this
  page supports **dropping those blocks and the 25% warning**, keeping the connectivity as follow-ups (move to TGW or
  VPN) because the tool recreates the space, doesn't upgrade it. **To decide with the user.**
- "A manually created space needs a different CIDR block": confirms N2/N3.
- "Default VPC isn't supported (upgrade)": the tool's default-space design (N12) is the answer for a new space.
- A new space supports TCP, an upgraded one only HTTP/HTTPS: relevant to row 7's protocol choice and the `udp` flag.
- "Egress isn't restricted in CH1": supports N8 and the user's egress rules (row 7e).
- Double entitlements and the six-month decommission window: shown in Plan next to the allowance (N12).

## Prepare infrastructure (https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure)

Short page. Two paths: **new private space** (own CIDR, connections, firewall rules; when the VPC is ineligible or CH2
needs a different CIDR) or **upgrade a VPC** (clones CIDR, firewall rules, VPN or TGW connections, DLB certificates).
Both: read the considerations page (DLB → ingress, CH1↔CH2 communication, static IPs, business continuity).

Links: `ch2-migration-infrastructure-new-space`, `ch2-migration-infrastructure-vpc-upgrade`,
`ch2-migration-infrastructure-considerations`, `ch2-migration-troubleshoot#troubleshoot-vpc-upgrade` and
`#troubleshoot-infrastructure`, `ps-create-configure`, `ps-gather-setup-info`, `ps-config-fw-rules`,
`ps-config-domains`.

**What it means for the tool:** the tool is "create a new private space" plus the settings the manual path lists:
CIDR, connections, firewall rules, domains and TLS. The next pages to read are the new-space, firewall and domains
pages (below).

## New private space, manual (https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-new-space)

Use when the VPC can't be upgraded, or CH1 and CH2 need their own CIDR on the same network. **The space is
independent of the VPC, nothing is copied: every setting is recreated.** This is the path the tool follows.

| CH1 VPC element | What the page says to do in the space | Tool today / plan |
|---|---|---|
| CIDR | Pick a CIDR that doesn't overlap the VPC **or any network reachable through it**; size for apps plus growth | N2/N3: new CIDR, overlap check vs all spaces and VPCs. "Networks reachable through it" (VPN/TGW remote ranges) is **not checked**: add to N3 (see Gaps) |
| VPN / TGW | Create new connections. Same on-prem via TGW: add routes for **both** CIDRs to the TGW route tables | VPN: created from the source (N5?); TGW: follow-up (route-table note to add) |
| Internal DNS | Configure internal DNS servers if apps resolve private domains. **Every DNS server must return identical records for the same query** | Row 8 / N12 DNS; the "identical records" rule is advice for the user |
| Firewall rules | Recreate inbound and outbound rules. Add the space's outbound IPs to backend allowlists; **keep the CloudHub IPs until decommissioning** | Row 7 (send every rule); allowlist follow-up |
| TLS contexts, vanity domains | Configure those the migrated apps use | Rows 16, 20-22 (open) |
| DLB | Export its certificates and domain config before migrating | N9 / follow-up |

Do **not** change DNS records during space setup; only during app migration (DNS keeps pointing at the CH1 load
balancer until then). Readiness checks: network and VPN/TGW active; route tables allow space ↔ on-prem ↔ VPC; firewall
rules allow ingress and egress; internal DNS and TLS contexts resolve; backends accept both CH1 and CH2 source IPs.
Then deploy a test app and check connectivity before production apps.

Links: `ps-assign-permissions`, `ps-gather-setup-info#setup-info-private-space`, `ps-gather-setup-info#cidr-block`,
`ps-setup`, `ps-create-configure`.

## VPC upgrade tool (S1) (https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-vpc-upgrade)

Not the tool's path, kept to know what the commercial upgrade does and how our space differs.
- **Carried over:** same CIDR; TGW and VPN connections; default certificates; DLB custom domains as TLS certificates
  (best effort); firewall rules (validated); environment associations (kept in sync).
- **Not supported:** inbound Private Link; the four SHA1 ciphers (ECDHE-ECDSA-AES128/256-SHA1, ECDHE-RSA-AES128/256-SHA1);
  default VPC; legacy VPN, Direct Connect, VPC peering.
- **Eligibility:** 25% free space and 100+ IPs per subnet; none of the above.
- **Environment association:** a CH2 environment can tie to **multiple** private spaces; in CH1 an environment ties
  to **one VPC per region**. Bulk association on an upgraded space associates all environments in the region and
  disassociates them from other VPCs. (Relevant to N12: our "Only sandbox / Only production" spaces rely on this.)
- **Run:** Runtime Manager > Upgrade > Upgrade Now > Next > name the space, optional reserved CIDRs > Create. 15-30
  min; running apps keep running; the VPC is locked as soon as it starts. Cancel Upgrade before provisioning ends;
  after that roll back by deleting the space.
- **Post-upgrade validation:** space listed; egress rules applied; firewall rules copied (outbound allows needed
  destinations and restricts others); TGW/VPN stable; DNS works; DLB certificates transferred (add TLS contexts by hand on
  Domains & TLS if missing).
- Links: `ps-gather-setup-info#cidr-block`, `ps-config-app-level-egress`, `ps-config-fw-rules`.

## Infrastructure considerations (S4) (https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-considerations)

**1. DLB to ingress.**
- URL mapping (input/output path): per app, in the app's **Ingress** tab (distributed, not at the load balancer).
- mTLS (DLB client-certificate validation): private-space **TLS context + truststore**; turn on **Forward SSL Session**
  for client-cert details in headers. (Supports mapping DLB two-way SSL → truststore, rows 20-22.)
- Cipher suites: only **custom** TLS contexts can change them, not the default CH2 context.
- `*.cloudhub.io` vanity domain: carries over on an upgraded space, but using it during migration can cause outages;
  route through a custom vanity domain.
- **DLB allowlist: each CIDR becomes an inbound firewall rule on the space** (the tool's `planIngressAllowlist`, row 18).
- **DLB denylist: no equivalent** (firewall rules are allow-only): allowlist trusted CIDRs, or block upstream (WAF /
  Flex Gateway policy). Tool: the denylist can't be migrated: flag it Manual.

**2. CH1 ↔ CH2 communication.**
- CH2 → CH1 via the DLB: same target URL works over the public IP. **Internal-IP (app-to-app in a VPC) calls may
  break: "The upgrade removes VPC firewall rules for ports other than 80, 443, and 30500-32500"** (8081/8082 named).
  This is about the **CH1 VPC after an upgrade**, not about our new space: so it does **not** support dropping or
  changing rules for a new space (row 7a stays "send all"). Validate with Network Tools.
- The DLB blocks CH2 traffic by default (separate CIDR pool). **Add to the DLB allowlist: 100.64.0.0/16,
  100.66.0.0/16, 100.67.0.0/16, 100.68.0.0/16** (Runtime Manager > CloudHub > Load Balancers > DLB > Whitelists), and
  confirm DLB Upstream TLS is 1.2+ (TLS 1.1 unsupported, KA 005315578).
- CH1 → CH2: a migrated app's DLB vanity domain keeps working after the switch. A **new** app in the space can't be
  reached via that vanity domain from CH1; workaround: deploy to CH1 first, then migrate. Setup: ingress firewall
  rule in the space allowing the **CH1 VPC CIDR**; a valid TLS context for HTTPS.

**3. Transit Gateway.** Manual path: the space has a different CIDR and **inherits no TGW connections**: attach it to
your TGW; both CIDRs in the TGW route tables. Validate with Network Tools (Socket for TCP, Traceroute for the path).

**4/5. Topology and validation.** Network Tools app (Socket TCP, cURL HTTP/S, DNS) deployed into the VPC or space.

**6. Static IPs.** CH1 outbound static IPs are per app (limit: 2x production vCores); CH2: outbound NAT IPs **per
space, shared by all apps**; inbound static IPs per space. Systems that identify the app by source IP lose that:
use mTLS client certs or API keys. Checklist: inventory IP-allowlisting systems; record CH1 static IPs; find the
space's NAT IPs (Runtime Manager > Private Spaces > space > Network); add them to backend allowlists; keep both until
decommissioning.

**7. Business continuity.** After an upgrade the VPC is locked for infra changes. Space AZ count follows the VPC on
upgrade (a manual space can choose). Entitlements for **both** platforms until CH1 is decommissioned. Keep deploying
in the VPC during migration. **Apply firewall changes in both the VPC and the space to avoid drift.**

Links: `ch2-migration-comparison#routing-capabilities-comparison` (404), `ps-gather-setup-info#infra-cidr-pool`,
`ps-create-configure-tgw`, KA 005315578.

**Tool vs S4:** see "Tool vs these pages" below.

## Migrate applications (https://docs.mulesoft.com/cloudhub-2/ch2-migration-apps)

Considerations only (no numbered procedure). Sub-pages `ch2-migration-apps-new-space` (manual space) and
`ch2-migration-apps-tool` (upgraded VPC): **not fetched; the new-space page is the tool's path: fetch it when apps
are in scope.**
- Mule Maven Plugin: `publicUrl` in `pom.xml` must match the endpoints in Runtime Manager or the ingress config is lost.
- Don't use the default CloudHub domain for a new CH2 app (outages).
- While a migration is active, a **new** app that needs a vanity domain must be deployed to CH1 first, configure the
  domain there, then migrate it. Direct deploy to CH2 reusing the vanity domain causes DLB/ingress conflicts, uneven
  routing and DNS propagation issues.
- Traffic source: the **SLB** switches traffic if ingress includes `<app>.<region>.cloudhub.io`; if only a vanity
  domain or an `anypointdns.net` endpoint is configured, the **DLB** switches it.
- POST needs `content-length` (even 0), else clients fail at the switch.
- Links: `ch2-deploy-private-space`, `ch2-deploy`, `ch2-configure-horizontal-autoscaling`, `deploy-to-cloudhub-2`,
  `ch2-integrate-log-system`.

## Validate and switch traffic (https://docs.mulesoft.com/cloudhub-2/ch2-migration-validate)

Overview only; details are on `ch2-migration-validate-switch` and `ch2-migration-validate-cutover` (**not fetched**).
Two phases: switch traffic gradually, watching rollback conditions; then validate, update DNS, fail over the DLB,
decommission the CH1 app. Support-case checklist: org ID, env, control plane (`usa-e1`, `deu-c1.n`), CH1 app name,
CH2 deployment ID, space name and ID, timestamps, `x-request-id`, replica status, DLB name and failover status,
traffic-switch %. Links: `ch2-config-endpoints-paths`, `permissions-by-product`.
User's work, not the tool's (Plan follow-up only).

## Finalize and decommission (https://docs.mulesoft.com/cloudhub-2/ch2-migration-finalize)

Finish within **six months**. Keep CH1 **1-2 weeks** for observation. Order (rollback possible until step 2 is done):
1 stop migrated CH1 apps (within 30 days of the full move; stopping starts a 30-day delete window); 2 stop the DLB and
verify (restart the DLB to roll back; after the DLB is deleted there is no rollback); 3 delete the DLB (export logs and
properties first; deleted app names can't be reused); 4 dissociate environments from the VPC; 5 delete VPN/TGW
connections; 6 complete: upgrade path = **Mark Upgrade Complete** (irreversible); **new-space path (the tool's) = delete
the CH1 VPCs by hand**, checking all DLBs are deleted and no environments remain; several VPCs: non-prod first, confirm each
and check entitlement usage, **prod last**. Entitlements count old and new separately until decommission. CI/CD
afterwards: point at CH2 endpoints, new space names/IDs, `mvn clean deploy -DmuleDeploy`; pom `groupId` = org or BG
ID; no `-SNAPSHOT`.
User's work; Plan follow-up only. The "prod VPCs last" rule matches the tool's non-prod-first order (N12).

## Troubleshoot (https://docs.mulesoft.com/cloudhub-2/ch2-migration-troubleshoot)

Facts the network side can use (full list in the page):
- **502 on switch:** DLB upstream TLS must be 1.2+; stale ClusterIP after redeploy; path-rewrite trailing slash; listener bound to `127.0.0.1` not `0.0.0.0`;
  duplicate vanity domain + path in one space.
- **Switch % can't be updated:** CloudHub Network Administrator; both apps running; CH2 listener on 8081; Last-Mile
  Security only if the app has a TLS context; DLB cert visible under Domains & TLS (full chain, CA path certificate).
- **CH2 → CH1:** the four DLB allowlist CIDRs (above). **CH2 → CH2:** ingress rule for the local private network.
  **On-prem refused:** space firewall, VPN/TGW routes, **egress rule for the on-prem CIDR**.
- **DNS:** CNAME must point at the **space endpoint** `<space-id>.<region>.cloudhub.io` (public) or
  `internal-<space-id>.<region>.cloudhub.io` (internal), not the app URL.
- **TLS handshake:** no certs in the space TLS context, or the four SHA1 ciphers: reissue.
- **Static IPs:** CH2 NAT IPs differ from CH1 (KI-62898): add them to allowlists before 100%.
- **VPN "Unavailable":** duplicate or overlapping static routes.
- **Ping/ICMP not supported; UDP tests may be blocked:** use Socket.
- **Read Response Timeout** up to 3,600 s in the space's Advanced settings; client request > 300 s gives 504.
- **CIDR conflict:** overlaps an on-prem or cloud network.
- **Rolling updates and monthly patches** cause brief 502/503.
- DLB mTLS and URL-rewrite rules aren't migrated automatically: recreate (truststore; per-app path-rewrite).
- Support articles: KA 005315578, 005305510, 005321445, 005237268, 005321536, 005389730, 005115579, 001115029,
  005237269, 005228668.

## Private space pages (the tool's target behaviour)

| Page | Status |
|---|---|
| ps-create-configure | Summarised |
| ps-gather-setup-info | Summarised |
| ps-config-fw-rules | Summarised |
| ps-config-domains | **404** (live page not found at this path 2026-11-26; look in llms.txt) |

### Creating private spaces (https://docs.mulesoft.com/cloudhub-2/ps-create-configure)
- Create the space: **name only, can't be changed**. Then **Create Private Network** on the Network tab: region, CIDR,
  optional corporate CIDRs (comma list; the platform avoids them). **The network config can't change after creation:
  delete and recreate.** Up to **30 minutes**; a connection can be created while it runs; if it fails, delete the
  network and create it again.
- Internal DNS (optional): server IPs and domains, comma-separated. **MuleSoft and public domains can't be internal DNS.**
- Connection: VPN or transit gateway.
- Canada (Central): number of subnets depends on the control plane; older GovCloud spaces don't get 3 subnets automatically.
- The page says nothing about environments, associations, firewall or TLS (those come from the create form the user
  pasted and the pages below).

### Setup information (https://docs.mulesoft.com/cloudhub-2/ps-gather-setup-info)
- **Entitlements:** CH1 and CH2 share quotas (private cloud = VPCs + spaces; network connections = VPNs + TGW
  attachments; vCores). **Failed deployments and failed space creations still count.**
- **Name:** 1-36 characters, alphanumeric and hyphens.
- **CIDR:** /16-/24 (/22 recommended), immutable, private ranges, no overlap with other spaces or corporate CIDRs.
  Forbidden: 100.64.0.0/10, 198.19.0.0/16, 224.0.0.0/4, 169.254.0.0/16, 127.0.0.0/8, 172.17.0.0/16, 0.0.0.0/8.
  Sizing: /24 <100 vCores, <100 apps; /23 <300, <200; /22 <600, <500; /21 <1200, <1000; /20 <3000, <2000.
  MuleSoft infrastructure pool (can be reserved, can't be used as the CIDR): 100.64.0.0/16, 100.66.0.0/16,
  100.67.0.0/16, 100.68.0.0/16.
- **Internal DNS:** server IPs reachable from the space; several servers queried in any order, all must return the same
  records; the first answer is final, even NXDOMAIN. **Unsupported domains (and subdomains):** cloudhub.io,
  mulesoft.com, anypointdns.net, amazon.com, amazonaws.com, compute.internal, io, com, net, internal, local,
  domain.com. Workaround: a CNAME on your DNS. Domain up to 253 characters; capacity ~1940 entries at 10 IPs each.
- **VPN:** 95 route-table entries per space; remote IP single static public; dynamic needs BGP, local and remote ASN
  (2-byte 64512-65534 default 64512; 4-byte 4200000000-4294967294; remote default 65001); local ASN is one per space
  and is required on the first VPN even for static; static needs prefixes; inside IP CIDRs /30 in 169.254.0.0/16, unique,
  not 169.254.0.0/30, .1.0/30, .2.0/30, .3.0/30, .4.0/30, .5.0/30, 169.254.169.252/30; PSK 8-64 chars, not starting
  with 0, alphanumeric plus . and _; automatic tunnel initiation on by default (changing restarts all VPNs in the
  connection); device vendor/platform/software.
- **Transit gateway attachment:** TGW in the user's AWS account (up to 10 VPC attachments each); a TGW entitlement
  (each attachment uses one VPN licence); CloudHub 2.0 Network Administrator or Viewer permission; name up to 255
  chars; **region must match the space**; 95 route entries; MuleSoft AWS account ID (varies by control plane); AWS
  resource share ID and owner.
- TLS: not on this page.

### Firewall rules (https://docs.mulesoft.com/cloudhub-2/ps-config-fw-rules)
- Traffic into a space is blocked unless a rule permits it.
- **A new space gets: inbound HTTPS 443 and HTTP 80 from any host; outbound TCP all ports and HTTPS 443 to any host.**
  Anypoint MQ, API Manager and ObjectStore v2 need outbound **443**.
- Inbound protocol: HTTP or HTTPS (TCP also possible); source "Anywhere (0.0.0.0/0)" or "Local private network" (only if
  the space has a private network). Ports **not configurable** for HTTP/HTTPS: 80 and 443 reserved; **other ports
  below 1024 are disallowed**; **inbound TCP is only 30500-32500, only for private connections**, and needs a rule.
- Outbound protocol: All, TCP, UDP, HTTP, HTTPS; destination "Anywhere" or "Local private network"; port ranges configurable.
- **No IPv6 rules. Duplicate rules are rejected** ("delete the duplicates").
- No maximum number of rules and no evaluation order are stated.
- **Row 7 impact:** the commercial page says HTTP/HTTPS inbound ports are fixed (80/443) and inbound TCP only
  30500-32500. The create form the user pasted shows ports 0-65535 and source "Custom IP". **GovCloud Plus differs from
  the commercial page here; the HAR at the editor step decides.** Until then, keep "send every rule" and treat a
  rejection as Failed with the API message.

## Tool vs these pages (checked 2026-11-26; every gap is a plan item, N13 in `NETWORK_PLAN_V2.md`)

| Rule from the pages | Tool today | Plan |
|---|---|---|
| New-space path: legacy VPN, peering, Direct Connect, 25% free space are **upgrade-tool** limits only | Blocks the space step on legacy VPN, peering and Direct Connect, citing the upgrade page (`networkConfig.ts:447-457`) | N13a: to decide, drop the Blocked and keep a follow-up |
| Space name 1-36, alphanumeric and hyphens | Not checked in Plan (to confirm in code) | N13b |
| CIDR /16-/24, forbidden ranges, MuleSoft pool 100.64/66/67/68.0.0/16 not usable | Reference §7 lists them; N1 covers "platform" ranges | N13c: confirm the exact list is in N1 |
| New CIDR must not overlap "any network reachable through" the VPC (VPN/TGW remote ranges) | Not in N1 | N13c: add VPN static routes and TGW routes as CIDR-registry sources |
| Internal DNS can't use cloudhub.io, mulesoft.com, anypointdns.net, amazon.com, amazonaws.com, compute.internal, io, com, net, internal, local, domain.com | Not checked | N13d |
| VPN: ASN ranges, 95 routes, tunnel keys / inside CIDRs | Keys and CIDRs left empty so the target generates them (`privateSpaces.ts:184`) | N13e: add the 95-route and ASN checks |
| Duplicate firewall rules are rejected | Already skipped (`privateSpaces.ts:51-65`) | none; test against a real new space (NT33) |
| No IPv6 firewall rules | Not checked | N13f |
| DLB allowlist → inbound rules | Done (`planIngressAllowlist`) | row 18 |
| DLB denylist has no equivalent | Not flagged (N9) | N13g (row 19) |
| DLB mapping rules → per-app ingress path / rewrite | Follow-up only | N13g (row 17) |
| DLB two-way SSL → truststore + Forward SSL Session; ciphers only in custom TLS contexts | Open (rows 20-22) | N13g |
| CH1 DLB must allow 100.64/66/67/68.0.0/16 for CH2 → CH1 calls; CH1 → CH2 needs a space ingress rule for the CH1 VPC CIDR | Not mentioned | N13h (follow-up text only; the tool never writes to the source) |
| Static IPs: space NAT IPs are shared and differ from CH1; keep both until decommission | Follow-up exists for static IPs (rows 23-24 to review) | N13h |
| TGW: attach the space to the existing TGW, region must match, both CIDRs in the route tables | Follow-up (N5 reads TGW) | N13h |
| Failed space creations count against the entitlement; CH1 and CH2 share quotas | Allowance check planned (N12) | N13i |
| Space creation up to 30 min; if the network fails, delete it and create again | Not checked (to confirm in code) | N13j |
| Name and network config are immutable: change = delete and recreate | Plan edits happen before create only | consistent; say so in the Plan UI (N13j) |
| Env association: a CH2 env can have several spaces | N12 relies on it | none |
| Steps 1, 4, 5 (plan, validate/switch, decommission): user's work | Not in the tool | N13k: "After the migration" checklist in the follow-ups |

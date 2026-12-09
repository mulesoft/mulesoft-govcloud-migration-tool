# Network follow-ups: what the tool creates, what it hands to the user (plan, 2026-11-30)

Every item of the CH1 → GovCloud Plus map (`network-current/NETWORK_REFERENCE.md` §1, rows 1–28, plus the CH2-only
objects), with: what the tool does, whether it raises a follow-up, which source details the follow-up must read, and
the steps the user gets. Ends with how far this is from the tool today.

Planning doc. The **Plan ref** column links to `NETWORK_PLAN_V2.md`; those codes never appear in anything the user sees.
Nothing below is built.

## 0. Sources and what was verified

Three passes, 2026-11-30: the tool's code (Discover, Plan, Execute, blueprint, Runtime tab), the local MuleSoft docs
mirror (`../../site/`, CH1 and Gov Cloud pages), the same mirror for CH2 (`site/cloudhub-2/ps-*`, `ch2-*`), plus the
live GovCloud Plus pages.

**GovCloud Plus (live, docs.mulesoft.com/govcloud-plus/, checked 2026-11-30):** Private Spaces only, no shared
spaces; CloudHub 1.0 "Not planned"; "Disables outbound internet access by default"; "Doesn't provision external load
balancers. Routes all inbound and outbound external traffic through transit networking (IPSec VPN, AWS Transit Gateway,
or AWS PrivateLink)". Control plane `gprod1.platform.mulesoft.com`. **No region is named anywhere** (GovCloud Plus page,
access page, control-planes page). The local mirror has no GovCloud Plus page at all, so every other target fact below
is commercial CH2 behaviour.

**Corrections to our notes (from the docs):**

| # | Our notes said | Docs say | Source |
|---|---|---|---|
| C1 | TGW endpoint on CH1 unknown (`/tgw`, `/transitGateways` 404) | `GET /cloudhub/api/organizations/{orgId}/tgws` lists TGW attachments | `site/cloudhub/cloudhub-api-reference.md` |
| C2 | Mapping rules belong to the DLB (code reads `lb.mappings`) | "Mapping rules are attributes of the load balancer's SSL endpoint" | `site/cloudhub/lb-mapping-rules.md:24` |
| C3 | DLB denylist must be handled | CH1 DLB has **no denylist** (allowlist only) | `site/cloudhub/lb-allowlists.md` + search of all pages |
| C4 | DLBs may use TLS 1.0/1.1 | DLB protocols are TLS 1.2 / 1.3 only; the risk is the cipher set (`OldDefault` has SHA1 suites; 4 SHA1 ciphers block MuleSoft's upgrade) | `site/anypoint-cli/latest/cloudhub-dlb.md`, `site/cloudhub/vpc-upgrade.md` |
| C5 | TGW region: to verify | "Inter-region peering is not supported … cannot attach transit gateway attachment from region A to a private space belonging to region B" | `site/cloudhub-2/ps-create-configure-tgw.md` |
| C6 | A wildcard TLS context may give every app `<app>.<domain>` automatically | No: it enables a per-app **Subdomain** field (default: the app name); each app still needs its endpoint set | `site/cloudhub-2/ch2-config-endpoints-paths.md` |
| C7 | Space environments: only All / Sandbox / Production | There is also **manual selection** of environments | `site/cloudhub-2/ps-config-env.md` |
| C8 | Keystore is PEM | PEM **or JKS**; truststore PEM only | `site/cloudhub-2/ps-config-domains.md` |
| C9 | Local ASN also 4200000000–4294967294 | Only 64512–65534 documented | `site/cloudhub-2/ps-gather-setup-info.md` |
| C10 | CH2 firewall: no rule limit | 300 inbound, 300 outbound; new space gets inbound 80/443 from anywhere and outbound TCP all + 443 (commercial) | `site/cloudhub-2/ch2-limits.md`, `ps-config-fw-rules.md` |
| C11 | App outbound IPs become the space's NAT IPs | True over the internet; **over VPN or TGW the source address is the space CIDR**. With GovCloud Plus egress off, most backends will see the space CIDR | `site/cloudhub-2/ch2-networking-guide.md` |
| C12 | Gov DLB name `lb-name.lb-gprod-rt.anypointdns.net` | Also `internal-lb-name.lb-gprod-rt.anypointdns.net` inside the VPC | `site/gov-cloud/gov-cloud-load-balancer.md` |
| C13 | — | A VPN between a CH1 VPC and a CH2 space is not possible; CH1 ↔ CH2 is through a TGW attachment on each side | `site/cloudhub-2/ch2-networking-guide.md`, `ch2-comparison.md` |

**Code facts that change the plan** (from the code pass): the TLS context create path exists but can never run
(`tls_and_certificates` is unplanned); top-level `lb.mappings` is read (C2 says it is per SSL endpoint), and
`blueprint.ts:290` turns `sslEndpoints[].mappings` into "domains", so a JSON array becomes fake domains; the Runtime
deploy sends `lastMileSecurity: false` and the default public URL while the pom transform writes `true`; "Check first"
warnings never become follow-ups; manual follow-ups reopen every run; raw ids, `all/sandbox/production`, API paths and
"Private Space step #n" reach user text.

## 1. The table: every item, tool action, follow-up

**Tool action**: *Auto* the tool creates or sets it; *Auto + follow-up* it creates, then the user finishes;
*Follow-up* the tool creates nothing, the user does it from the follow-up; *None*.
**Today → change**: *Same*, *Reworded*, *Changed* (behaviour), *New* (nothing today), *Dropped*.

### Private Space and its settings

| # | Source item | Tool action | Follow-up? | Source details the follow-up reads | Today → change | Plan ref |
|---|---|---|---|---|---|---|
| 1 | VPC | Auto: one Private Space (two when it serves prod and non-prod); mapped to the source VPC, reused by later waves | Only for what didn't apply | Space name, what failed to apply | Changed: map store, split, reuse, plain wording | Row 1, N12 |
| 2 | Default VPC | Auto: an *Only sandbox* and an *Only production* default space | No | — | Changed: today a warning only | N12 |
| 3 | CIDR block | Auto: new same-size range, never the source's, overlap-checked | **Yes: "New address range for *space*"** | Old range, new range, VPN remote networks, TGW routes, DNS servers on the old range | Changed: today source CIDR copied | N1–N3, N14 |
| 4 | Region | Auto: target region from a Plan option | No | — | Changed: today source region sent. **Region list unknown** | N3 |
| 5 | Environment associations | Auto: the space's environment choice; prod and non-prod never share | No (Blocked when no matching environment) | — | Changed. Consider manual selection = the VPC's own list (C7) | Row 5 |
| 6 | Business group sharing | Auto | No (Blocked when the BG isn't in the target) | — | Reworded: names, not ids | Row 6 |
| 7 | Inbound firewall rules | Auto: sent as they are; `udp` and IPv6 rules not sent | **Yes, only for rules not sent** | Rule protocol, CIDR, ports | Changed: udp/IPv6 Manual | Row 7 |
| 8 | Internal DNS | Auto: blocked when a special domain equals the source's or is a domain MuleSoft forbids | **Yes: "Check name resolution in *space*"** | DNS servers, special domains, which VPN/TGW reaches the servers | Changed: today the note is never shown | Row 8, N13d |
| 9 | Static routes | Auto: reserved ranges on the space; VPN routes go with the VPN | **Yes, for routes through a TGW, peering or Direct Connect** | Route range, next hop | Changed: today every route is a follow-up | Row 9 |

### Connectivity

| # | Source item | Tool action | Follow-up? | Source details the follow-up reads | Today → change | Plan ref |
|---|---|---|---|---|---|---|
| 10 | IPsec VPN | Auto + follow-up: created on the new space (name, remote IP, local ASN, routes); Manual when IP or ASN is missing | **Yes: "Set up your VPN device for *VPN*"** | Remote IP, routing type, routes, source tunnel status. **Never the keys**: the user downloads the device guide from Runtime Manager | Changed: wording, raised once, no keys in text | Row 10 |
| 11 | BGP / ASN | With the VPN | Inside the VPN follow-up | Routing type (BGP or static), **remote ASN** | Changed: today remote ASN and routing type are not read or sent; dynamic routing needs them | Row 11 |
| 12 | Legacy VPN | Auto as a current VPN when readable, else Follow-up | **Yes, when not readable** | Remote IP, ASN, networks (detail endpoint unconfirmed) | Changed: today blocks every VPC of the BG | Row 12 |
| 13 | Transit Gateway | Follow-up (read in Discover via `/tgws`) | **Yes: "Connect *space* to your Transit Gateway"** | Attachment name, TGW id, AWS account, routes, region | New: today not read; blueprint says "endpoint answered 404" though nothing is called | Row 13, N5 |
| 14 | VPC peering | Follow-up; range reserved; no block | **Yes: "Replace VPC peering with a Transit Gateway or VPN"** | Peer CIDR, peer name | Changed: today blocks the VPC step | N13a |
| 15 | Direct Connect | Same as 14 | **Yes**, same | Same | Changed: same | N13a |

### Dedicated load balancer, TLS, addresses

| # | Source item | Tool action | Follow-up? | Source details the follow-up reads | Today → change | Plan ref |
|---|---|---|---|---|---|---|
| 16 | DLB | Follow-up (the space's ingress replaces it) | **Yes: "Replace load balancer *name*"** (one per DLB, lists the others below) | Name, Gov address (`…lb-gprod-rt.anypointdns.net`), HTTP mode, timeout, keep URL encoding, static IPs on/off | Reworded: drop "DNS cutover / DLB failover" | Row 16, N6 |
| 17 | Mapping rules | Follow-up per app (later: Runtime tab sets the endpoint itself) | **Yes: "New address for *app*"** | Per SSL endpoint: rule order, input path, app, output path, protocol | Changed: read rules per SSL endpoint (C2); today generic VPN-worded text | § Row 17 |
| 18 | Allowlist | Auto for private ranges (inbound rule); public ranges not sent | **Yes, for public ranges** | Each CIDR, whether public | Changed: today every CIDR becomes a 443 rule | Row 18 |
| 19 | Denylist | None (CH1 has none, C3) | No | — | Dropped | — |
| 20 | Certificates / custom domains | Follow-up; the tool never reads or uploads keys | **Yes: "Create a TLS context for *domain*"** | Certificate name (CN), expiry, cipher set, whether a client CA is set | New as a follow-up; dead create code removed | Row 20 |
| 21 | Two-way SSL | Inside the TLS context follow-up | Inside 20 | Client CA name, verification mode (on / optional) | New | Row 21 |
| 22 | Ciphers | Flag | **Yes, when the cipher set is OldDefault or has SHA1 suites** | `defaultCipherSuiteName` | New; TLS 1.0/1.1 dropped (C4) | N9 |
| 23 | DLB static IPs | Follow-up | **Yes: "Clients that allow *addresses*"** | Current DLB addresses | Reworded | Row 23 |
| 24 | App static IPs (outbound) | Follow-up | **Yes: "Backends that allow *app*'s addresses"** | App, old addresses | Changed: names the space range over VPN/TGW (C11), not only NAT IPs | Row 24 |

### Apps and other runtimes

| # | Source item | Tool action | Follow-up? | Source details the follow-up reads | Today → change | Plan ref |
|---|---|---|---|---|---|---|
| 25 | Shared load balancer URL `<app>.usg-w1.gov.cloudhub.io` | Follow-up per app (Runtime tab) | **Yes: "New address for *app*"** (same as 17) | Old URL, new endpoint, space | New | Row 25 |
| 26 | `mule-worker-internal-*`, ports 8091/8092 | Detect in the app (Runtime JAR scan), Follow-up | **Yes: "*app* calls other apps by their old internal name"** | Hits of `mule-worker-internal-`, `mule-worker-`, `:8091`, `:8092`, `http.private.port` | New | Row 26 |
| 27 | Shared workers (no VPC) | Auto: app goes to the default space | Covered by 25 | — | New (today not modelled) | N12 |
| 28 | Hybrid servers | None in Network | **Yes (Runtime tab): "Let *server* reach GovCloud Plus"** | Server name | New | — |

### CH2-only objects (no CH1 source)

| Object | Tool action | Follow-up? | Reads | Today → change |
|---|---|---|---|---|
| Outbound access (egress) | Editor in Plan | **Yes: "Outbound access for *space*"** | Apps in the space and their outbound hosts (Runtime JAR analysis already finds them) | Changed: today one sentence in the firewall text |
| Space advanced settings (HTTP requests, timeout) | Auto from the DLB: HTTP mode → *HTTP Requests* (Redirect / Accept / Drop), timeout → read-response timeout | No | DLB HTTP mode, timeout | New (to confirm the payload) |
| Outbound PrivateLink | Offered in the egress follow-up | Inside egress | — | New |
| Inbound PrivateLink | Named as a client path | Inside 16 | — | Not documented in the mirror |

**Count:** 19 items raise their own follow-up; 2 add steps to another one (11 → VPN, 21 → TLS context); 1 only when
something fails (1); 6 never do (2, 4, 5, 6, 19, 27).

## 2. How a follow-up reads

Every follow-up has the same five parts, in plain words: no plan codes, ids, API paths or raw option values.

```
<Title>                         e.g. Connect prod-space to your Transit Gateway
Why                             one sentence
What your source had            the values read from the source (names, ranges, addresses)
Steps                           a checklist
Done when                       what the user checks before Resolve
```

They are grouped on the Report by **space**, then **load balancer**, then **app**, and in the order the user works
(§4). Each is raised once per object; a rerun doesn't reopen a resolved one unless its source details changed.

## 3. Follow-up wording (draft)

### New address range for *space*
- **Why:** the space can't reuse *old range* while the old VPC still runs; it gets *new range*. The range can't change
  after the space is created.
- **Source:** old range; VPN remote networks; Transit Gateway routes; DNS servers.
- **Steps:** [ ] add *new range* to on-premises routes and firewalls that allow *old range* (keep the old one until the
  VPC is retired); [ ] route *new range* through the new VPN tunnels or Transit Gateway on your side; [ ] update
  partner allowlists that name *old range*; [ ] search configs, DNS records and database allowlists for addresses in
  *old range*.
- **Done when:** your network team confirms the routes and firewalls.

### Check name resolution in *space*
- **Why:** the space uses your DNS servers *servers* for *domains*; they are reachable only once the VPN or Transit
  Gateway is up.
- **Steps:** [ ] after the connection is up, deploy or use an app in the space and resolve a name under each domain;
  [ ] if a name doesn't resolve, check the servers allow queries from *new range*.

### Set up your VPN device for *VPN*
- **Why:** GovCloud Plus created a new VPN with new tunnel addresses and keys.
- **Source:** remote device *IP*; routing *BGP (your ASN n) / static: routes*; source tunnels were *status*.
- **Steps:** [ ] in Runtime Manager → Private Spaces → *space* → Network, open the VPN and download the connection
  guide for your device; [ ] configure both tunnels from it; [ ] check both tunnels show Up; [ ] for static routing,
  check the routes; for BGP, check the session is established.
- Never shows keys.

### Connect *space* to your Transit Gateway
- **Why:** the old VPC used Transit Gateway attachment *name*; a new space doesn't inherit it.
- **Source:** attachment name, TGW id, AWS account, routes, source region.
- **Steps:** [ ] the gateway must be in the **same region as the space** (*target region*); a gateway in another
  region can't be attached; [ ] add firewall rules and routes on the space first; [ ] in AWS RAM, share the gateway
  with the MuleSoft account shown in Runtime Manager (allow external accounts); [ ] in Runtime Manager → *space* →
  Network → Create Connection → Transit Gateway, paste the share ID and owner; [ ] in AWS, accept the pending
  attachment; [ ] add *new range* to the gateway's route tables and the routes *routes* on the space.
- **Done when:** the attachment shows Available and an app reaches a host behind the gateway.

### Replace VPC peering (or Direct Connect) with a Transit Gateway or VPN
- **Why:** GovCloud Plus has no VPC peering or Direct Connect. *peer range* is reserved on the space so it doesn't clash.
- **Steps:** [ ] choose a Transit Gateway or VPN to reach *peer range*; [ ] set it up (see that follow-up).

### Replace load balancer *name*
- **Why:** GovCloud Plus has no separate load balancer and no public entry point. Clients reach apps over your VPN,
  Transit Gateway or PrivateLink, at new addresses.
- **Source:** address *…lb-gprod-rt.anypointdns.net*; certificates *list*; *n* routing rules; allowlist *list*; static
  IPs *on/off*; HTTP mode *x*; timeout *s*.
- **Steps:** [ ] each client: confirm how it will reach the space (VPN, Transit Gateway or PrivateLink); [ ] create the
  TLS contexts (follow-ups below); [ ] set each app's new address (follow-ups below); [ ] give clients the new
  addresses; [ ] keep the old load balancer until every client has moved, then retire it.
- HTTP mode and timeout are set on the space by the tool; listed for the record.

### New address for *app*
- **Why:** the old address *old URL* stays on the old load balancer; *app* gets *new URL*.
- **Source:** the routing rule (or the shared load balancer address) that sent traffic to *app*: *input path →
  output path, protocol*.
- **Steps:** [ ] in Runtime Manager → *app* → Settings → Ingress, add the endpoint: domain *d*, subdomain *s* or path
  *p*, path rewrite *r*; [ ] if the old rule used HTTPS to the app, turn on Last-Mile Security; [ ] tell the clients:
  *old URL* → *new URL*; [ ] clients sending POST must include Content-Length.
- **Warning line** when rules overlapped: "On the old load balancer an earlier rule *x* caught some of this traffic;
  check the new addresses don't change which app answers."

### Create a TLS context for *domain*
- **Why:** the old load balancer served *domain* with certificate *CN* (expires *date*). The tool never handles
  private keys.
- **Steps:** [ ] get the certificate and key for the **new** domain name from your certificate store; [ ] Runtime
  Manager → *space* → Domains & TLS → Create TLS Context, upload PEM or JKS; [ ] (two-way SSL) add the client CA
  certificates to the truststore, and turn on Forward SSL Session on the apps that read client-certificate headers;
  [ ] create a CNAME for the domain to the space's address shown after creation.
- **Cipher line** when the source used old ciphers: "Clients that only support the old SHA1 ciphers won't connect;
  GovCloud Plus uses TLS 1.2 and 1.3."

### Clients that allow *addresses*
- **Why:** clients that allowlist the old load balancer addresses *addresses* must allow the space's inbound addresses.
- **Steps:** [ ] read the inbound addresses in Runtime Manager → *space* → Network; [ ] send them to each client; [ ]
  remove the old ones after the load balancer is retired.

### Backends that allow *app*'s addresses
- **Why:** *app* called out from *addresses*. In GovCloud Plus outbound internet is off: over a VPN or Transit
  Gateway the backend sees *new range*; over the internet (if you turn it on) the space's outbound addresses.
- **Steps:** [ ] for each backend, decide the path; [ ] ask the backend owner to allow *new range* (or the outbound
  addresses); [ ] remove *addresses* after the old app is retired.

### Outbound access for *space*
- **Why:** GovCloud Plus has no outbound internet by default. These apps call hosts outside the space: *app → host*.
- **Steps:** [ ] for each host, reach it through the VPN, Transit Gateway or PrivateLink, or ask for outbound
  internet and add an outbound rule; [ ] test the call from the app.

### *app* calls other apps by their old internal name
- **Why:** found *hits*. CloudHub 2.0 has no `mule-worker-internal-…` names and no ports 8091/8092; apps listen on 8081.
- **Steps:** [ ] change the calls to the app's internal address shown in Runtime Manager, or `http://<app>:8081` in the
  same environment; [ ] redeploy and test.

### Let *server* reach GovCloud Plus
- **Steps:** [ ] allow outbound HTTPS (443, and 8443) to `gprod1.platform.mulesoft.com`,
  `runtime-manager.gprod1.platform.mulesoft.com`, `analytics-ingest.gprod1.platform.mulesoft.com`; don't allow by IP;
  [ ] register the server in the target.

## 4. The user's checklist, in order

Built from the follow-ups above; shown on the Report as one list per space.

1. **Before Execute:** confirm the region; agree the new range with the network team; have certificates for the new
   domain names ready.
2. **After the space is created** (up to 30 minutes): set up the VPN device; connect the Transit Gateway; replace
   peering or Direct Connect; check name resolution; set outbound access.
3. **Before clients use the new addresses:** TLS contexts and CNAMEs; each app's new address; clients' inbound
   addresses; backends' allowlists; apps calling old internal names.
4. **After the move:** watch for 1–2 weeks; retire in order: stop apps, stop and delete the load balancer, remove
   environments from the VPC, delete connections, delete the VPC (non-prod first, prod last).

## 5. How far this is from the tool today

| | Items | Which |
|---|---|---|
| Same or reworded only | 3 | 6, 16, 23 |
| Behaviour changed | 16 | 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 15, 17, 18, 24 |
| New (nothing today) | 8 | 13, 20, 21, 22, 25, 26, 27, 28 |
| Dropped | 1 | 19 |

Plus the CH2-only rows: egress follow-up (changed), space advanced settings (new).

By layer:

| Layer | Today | Plan | Size |
|---|---|---|---|
| Discover (reads) | VPC, routes, VPN (no remote ASN), legacy count, DLB (rules read at the wrong level), app IPs | + TGW (`/tgws`), DLB rules per SSL endpoint, cipher set, HTTP mode, timeout; VPN routing type and remote ASN; legacy VPN detail; whole org | Medium |
| Plan | Source CIDR and region; All / Sandbox / Production; legacy and peering block | New range, region option, two default spaces, prod/non-prod rule, no upgrade-only blocks or warnings, rule editor | Large |
| Execute | Sends source CIDR and region; allowlist → 443 rules | Planned range and region; private allowlist only; advanced settings | Small–medium |
| Follow-ups | ~20 texts, generic level texts, raw ids, reopen every run, "cutover" wording | 13 follow-up types with source values and checklists, grouped, raised once | Large (almost every text rewritten) |
| Runtime tab | No network follow-ups; deploy sends Last-Mile off and the default URL | New address per app, old internal names, hybrid reachability; fix Last-Mile / `publicUrl` mismatch | Medium |
| Removed | — | Dead TLS-context create path and its key file picker; upgrade-only warnings (25% free, default VPC); legacy / peering blocks | Small |
| Bugs fixed on the way | — | `blueprint.ts:290` fake domains; rules read at the DLB level; Runtime deploy vs pom transform | Small |

In short: what the tool *creates* stays close to today (space, rules, DNS, VPN); the change is in the inputs (new
range, region, two default spaces) and above all in the follow-ups, which today are mostly generic sentences and in
this plan become the main output of the Network tab.

## 6. Still to verify before building

| What | Why it matters | How |
|---|---|---|
| GovCloud Plus regions | Region option, TGW same-region rule | Open Create Private Space in the target and read the region list (user) |
| DLB GET response | Rows 16–23 field names; rules per SSL endpoint | Seed a DLB on a test org (`NETWORK_PLAN_V2.md` NT57). Risk: Gov Cloud says "self-signed certificates are not supported" (about Mule runtimes; may or may not apply to the DLB) |
| `/tgws` on a test org | Row 13 read | One GET on the test org root |
| VPN detail: routing type, remote ASN field names | Row 11 | GET on a source VPN (none on the test org yet) |
| GovCloud Plus default firewall and egress rules on a new space | Row 18 "public ranges not sent"; egress follow-up | Read a new space in the target (needs entitlement) |
| Space advanced-settings payload | HTTP mode and timeout carried over | HAR when that step is built |
| Inbound PrivateLink in GovCloud Plus | Client path in row 16 | Ask the GovCloud Plus team |

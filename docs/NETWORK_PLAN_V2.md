# Network Configurations — plan v2 (living doc)

Next round of Network tab work. Items are added here as they come up, then implemented and tested together.
Everything Network is in this doc: the v2 items (N), the open Network rows from `ISSUES.md` and `TEST_TODO.md`
(§ Existing placeholders and tests), and the v2 tests (§ Test plan).

What the tool does today: `network-current/` (snapshot, 2026-11-26), mainly `guide-14-network-configurations.md`.
Background, doc sources and the CH1 → GovCloud Plus map: `network-current/NETWORK_REFERENCE.md` (live copy:
`../../Runtime manager/NETWORK_REFERENCE.md`). Test data on staging: `../../Runtime manager/NETWORK_SEED_LOG.md`.
MuleSoft's own CH1 → CH2 migration pages, kept as a reference the tool follows: `CH2_MIGRATION_DOCS.md` (N13).
Supersedes the open parts of `NETWORK_MIGRATION_PLAN.md` (which still says nothing is built; see N10).
Which rows 1–28 raise a follow-up, the user wording and checklist, and the gap to today's tool:
`NETWORK_FOLLOWUPS_PLAN.md` (2026-11-30, proposed).

Status: planning, started 2026-11-26. Nothing below is built.

## Progress

| # | Item | Status | ISSUES / TEST_TODO rows |
|---|---|---|---|
| N1 | CIDR registry: every range in use, from source, target, other waves, user list, platform | Planned | NT1–NT4; open question on F3 (source only) |
| N2 | Suggested target CIDR per space, user-editable, overlap-checked | Planned | NT5–NT8; F76 |
| N3 | Execute uses the planned CIDR and target region (not the source's) | Planned | NT9–NT11; closes F79, Q20 |
| N4 | User's do-not-use ranges also sent as the space's reserved CIDRs | Planned | NT12 |
| N5 | Transit Gateways: read in Discover | Open (needs TGW endpoint) | NT13; F84, Q23 |
| N6 | GovCloud Plus has no public ingress: load balancer follow-up says so | Planned | NT14 |
| N7 | ~~Firewall rule ports: flag CH1-only ports~~ | Dropped 2026-11-26 (row 7b) | ~~NT15~~ |
| N8 | Egress follow-up: outbound internet is off in GovCloud Plus | Planned | NT16 |
| N9 | TLS 1.0/1.1, SHA1 ciphers, DLB denylist: detect and flag | Open (needs DLB sample) | NT17 |
| N10 | Bring `NETWORK_MIGRATION_PLAN.md` in line with the code | Planned | n/a |
| N12 | Default Private Spaces (non-prod and prod) from the source default VPC, else user-entered; user-added spaces; allowance check; global read | Decided 2026-11-26; entitlement endpoint open | NT18–NT28 |
| N13 | Follow MuleSoft's CH1 → CH2 migration pages (`CH2_MIGRATION_DOCS.md`): checks, follow-ups, new-space-path limits | Proposed 2026-11-26; N13a decided 2026-11-26 | NT37–NT44 |
| N14 | VPC range conversion CH1 → CH2: how the two range models differ, how a source range becomes one or two new ranges, what the network team must change | Proposed 2026-11-26; extends N1–N4, rows 3 and 5 | NT50–NT56 |
| N11 | Existing Network placeholders: decide or fix each (T15) | Open | § Existing placeholders and tests |

## Review of the map (reference §1, row by row)

We go through `network-current/NETWORK_REFERENCE.md` one row at a time. A row is **Decided** when its answer is in
this doc (N item); then the reference gets a pointer to it. Goal: no open item left in the reference, everything
accounted here.

| Ref row | Topic | Status | Where decided |
|---|---|---|---|
| 1 | VPC → Private Space | Decided | N12 (default, extra and user-added spaces; allowance open) |
| 2 | Default VPC flag | Decided | N12 (two default spaces, Only sandbox / Only production) |
| 3 | CIDR block | Decided | N1–N3 (new same-size block, editable, overlap-checked) |
| 4 | Region | Decided | N3 (target region, default us-gov-east-1) |
| 5 | Environment associations | Decided | N12 (Only sandbox / Only production, never All; no empty space) |
| 6 | Business group sharing | Decided | N12 (this BG and its children / a specific BG) |
| 7 | Inbound firewall rules | Decided | § Row 7 (7a–7e; UDP Manual; HAR parked) |
| 8 | Internal DNS | Decided | N12 (block when a special domain equals the source's; servers not compared); N13d |
| 9 | Static routes | Decided | Row 9 in the decisions table (reserve + overlap check; VPN routes sent; other hops follow-up; 95 warning). Shape of a real non-default `vpcRoutes` entry unconfirmed |
| 10 | IPsec VPN | Decided | Row 10 in the decisions table (created on the new space; keys regenerated, device reconfigured by the user; Manual when IP or ASN missing) |
| 11 | BGP / ASN, tunnel settings | Decided | Covered by row 10 + ASN-range warning (N13e) |
| 12 | Legacy IPsec VPN | Decided | Row 12 in the decisions table (no block; recreate as a current VPN; N13a) |
| 13 | Transit Gateway | Decided 2026-11-30 | Manual: tool creates nothing; follow-up to attach the new space (RAM share, both CIDRs in route tables). Reading TGWs into N1 still waits on the endpoint (N5). Region: TGW must be in the space's region (N13h); whether the target is us-gov-east-1 is **to verify** (only `blueprint.ts` `DEFAULT_TARGET_REGION` says so) |
| 14 | VPC peering | Decided 2026-11-30 | N13a + row 9: no block, range reserved, follow-up "move to TGW or VPN" |
| 15 | Direct Connect | Decided 2026-11-30 | Same as row 14 |
| 16 | DLB | Decided 2026-11-30 | No object created; space ingress replaces it; N6 follow-up (no public ingress: VPN, TGW or PrivateLink); one inventory follow-up per DLB |
| 17 | DLB mapping rules | Proposed 2026-11-30 | § Row 17. Follow-ups per DLB setting; waits on a real DLB sample (NT57) |
| 18 | DLB allowlist | To review |  |
| 19 | DLB denylist | To review |  |
| 20 | DLB certificates / custom domains | To review |  |
| 21 | DLB two-way SSL | To review |  |
| 22 | TLS 1.0/1.1, SHA1 ciphers | To review |  |
| 23 | DLB static IPs (inbound) | To review |  |
| 24 | App static IPs (outbound) | To review |  |
| 25 | Shared load balancer / default endpoint | To review |  |
| 26 | mule-worker-internal, ports 8091/8092 | To review |  |
| 27 | Shared workers (no VPC) | To review |  |
| 28 | Hybrid servers, groups, clusters | To review |  |
| §2 | CH2-only objects (egress, PrivateLink, mTLS truststores, multiple endpoints) | To review |  |
| §6 | Tool gaps list (7) | To review |  |

## Row 7. Firewall rules (decided 2026-11-26)

What the Private Space UI offers (user, 2026-11-26): **Ingress**: protocol HTTP or HTTPS; source Any source, Custom IP
or Local network; port range 0–65535. **Egress**: protocol Any, TCP, UDP, HTTP or HTTPS; source the same three;
port range 0–65535. CH1 VPC rules are inbound only (protocol, CIDR, port range).

| # | Decision |
|---|---|
| 7a | **Send every rule as it is, whatever the port.** No dropping: the UI takes any port 0–65535, so a rule outside 80/443/30500–32500 is allowed (the MuleSoft upgrade dropping them is not a reason for the tool to). Reverses my first proposal. Source for the upgrade's behaviour: S4 (docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-considerations), *Enable Cross-Platform Communication*: "The upgrade removes VPC firewall rules for ports other than 80, 443, and 30500–32500, which drops rules for ports such as 8081/8082 that internal app-to-app calls might depend on", and "recreate any dropped firewall rules the connection needs"; also the warning in *Maintain Business Continuity During Migration*. Only 8081/8082 are named there, **8091/8092 are not**: the reference's "8081/8082/8091/8092" is an inference. About the upgrade only, not about what the GovCloud Plus API accepts |
| 7b | **Dropped** (user): no note for the CH1 worker ports. N7 (flag CH1-only ports) is dropped with it |
| 7c | A rule from 0.0.0.0/0 gets a warning only (no public ingress in GovCloud Plus, so only the private network reaches it) |
| 7d | The tool adds **no** default rules and removes none, except the existing DLB-allowlist behaviour (row 18, still to review). The user adds what they want |
| 7e | In Plan the user can add, edit and remove ingress **and egress** rules on any space, with the UI's options: protocol, source (Any source / Custom IP / Local network), port range. Egress is CH2-only (no CH1 source): it only comes from the user, and is where "outbound internet is off by default" (N8) is handled |

Source mapping: a CH1 rule's CIDR 0.0.0.0/0 → *Any source*; any other CIDR → *Custom IP*; *Local network* has no CH1
source (user-added only).

**Decided:** a CH1 `udp` rule is **flagged Manual** (the ingress form has only HTTP / HTTPS), not sent.

**Parked until the rules editor step:** how the UI's HTTP / HTTPS choice, *Local network* and egress rules look in the
API payload. The user will give a HAR of adding one ingress and one egress rule on a space **when we reach that
step** (raise it then, not before).

## Rows 16, 20–22. Domains and TLS (started 2026-11-26, not decided)

The target form (**Create TLS Context**, space *Domains & TLS*), as the user pasted it:
- **Name** (letters, numbers, space, hyphens), e.g. `prod-us-content`.
- **Keystore**: source *Upload PEM files*: **public certificate**, **private key**, **key password** (empty if
  unencrypted), optional **CA path certificate**.
- **Configure DNS**: per domain in the keystore, the user creates a `CNAME` at their DNS provider: host `*`, value
  the space's ingress address (an `…cloudhub.io` name shown after creation); up to 24 h to take effect.
- **Truststore** (optional): client certificates, for mutual TLS with that keystore.

How it lines up with the CH1 DLB (reference rows 20, 21, 22), as understood, **to confirm with the user**:
- DLB SSL endpoint (certificate + private key + CA, per custom domain) → TLS context **keystore**.
- DLB two-way SSL (client CA / certs) → TLS context **truststore**.
- DLB TLS 1.0/1.1 and SHA1 ciphers → not carried: N9 flags them.
- The TLS context belongs to the **space** (the VPC's counterpart), not to an app; the DLB sits inside a VPC, so
  each DLB's endpoints go to its VPC's space.
- A private key is not expected to be readable from CH1 (**not verified**): the tool could create the context's
  shell and the user supplies the PEM files, or the plan raises a follow-up per domain. The tool reads or stores no
  key without a decision.
- The CNAME is a follow-up after the space exists: host `*` (or the domain), value from the space.

**Decided 2026-11-27 (user): assume clients adopt the new URL.** No DNS cutover of the existing name, so the old
DLB URL and the new space URL run side by side and each app moves on its own wave. Consequences:
- No "domain's apps must move together" check and no split-domain warning (a single CNAME can't serve both sides, which
  is why that check would have been needed).
- The follow-up per migrated app is **old URL → new URL** for clients to adopt, not "switch the CNAME".
- A custom domain on the space uses a **new** name (for example `api-v2.example.com`) with its own TLS context
  and CNAME; the old name stays on the DLB until clients have moved and the DLB is decommissioned (user, outside the tool).
- Static IPs, allowlist and the certificate for the new name are still needed before clients use the new URL.
- Still open (user): does the tool create the TLS context from supplied PEM files, or only list follow-ups.

Wording and code written on the old "repoint the same CNAME" assumption, to change when this is built (none changed yet):
- `blueprint.ts` (~284–307, 401–403): the "Vanity domain DNS cutover" section with TTL steps and rollback becomes an
  old URL → new URL table per app, plus the new custom name and its CNAME if any; drop the TTL constants (lines 37–39).
- `docs/guide/14-network-configurations.md` (lines 107, 110, 148, 184, 310, 322): "cutover" becomes "before clients
  use the new URL".
- N6 follow-up wording, N13h static-IP line ("before cutover") and the N13k checklist: same rewording.
- `Runtime manager/DLB_GUIDE.md` §10 (vanity-domain row, steps 5–6, line 336): says "repoint the same CNAME"; it is a
  reference note, edit only if you want it kept in line.
- Note: MuleSoft's own pages (CH2_MIGRATION_DOCS.md, lines 181, 212–215) assume a migrated app keeps its vanity domain;
  the new-URL choice means one extra change for clients that MuleSoft's flow avoids.

Questions for the user: does the tool create the TLS context (needs the user's PEM files given to the tool), or only
list what's needed per DLB domain as follow-ups with the CNAME to set; how is the context attached to an app's
ingress; is the DLB's domain list readable from CH1 (needs a DLB sample, as N9).

## Row 17. DLB mapping rules (proposed 2026-11-30)

CH2 has no DLB and no rule list. Split by level:

| Level | Where | What |
|---|---|---|
| Space | Network tab | TLS context follow-up (domain, certificate, CNAME); no keys handled (row 20) |
| App | Runtime tab | Endpoint derived from the mapping rules (path, rewrite); user can edit it in Plan |
| Report | Follow-ups | Old URL → new URL per app, for clients (11-27 "new URL" decision) |

Follow-ups built from what the DLB has (the tool already reads these fields, `networkConfig.ts:275-310`; not yet
turned into follow-ups):

| DLB setting | Follow-up |
|---|---|
| Rule `/{app}/` → `{app}` (or no rules: the DLB's default) | One per app in the VPC's environments: `old-domain/<app>/…` → `new-domain/<app>/…`; endpoint path `/<app>`, rewrite to `/` |
| Rule `/` → `{subdomain}` | One per app: `<app>.old-domain` → `<app>.new-domain`; TLS context needs a wildcard certificate |
| Fixed rule, e.g. `/v1/x` → `app-x` → `/` | For `app-x`: endpoint path `/v1/x`, rewrite `/` |
| Input starts with an earlier rule's input | Warning: CH1 "first match wins" sent this traffic to the earlier app; check the new endpoints |
| `upstreamProtocol` https / wss (app port 8092) | The app needs Last-Mile Security on CH2 |
| SSL endpoint (CN, expiry) | TLS context follow-up per domain: new name, certificate from the customer's store, CNAME target (row 20) |
| `mutualAuthentication` / client CA | Truststore + Forward SSL Session; check apps reading `X-SSL-*` (row 21) |
| Allowlist | Row 18 |
| DLB static IPs | Row 23 |

To verify: CH2 has no `{app}`-style variable rule (one endpoint per app); whether a wildcard TLS context gives every
app `<app>.<domain>` with no per-app setup (would make the subdomain pattern space-level only).

**Blocker (NT57):** field names come from code written against one live org; no real DLB response has been seen.
Unclear whether `mappings` sits on the DLB or on each SSL endpoint: the code reads both, and `blueprint.ts:290` treats
`sslEndpoints[].mappings` as domains, which looks wrong. Fix: seed a DLB on staging (seed plan step 3), GET it, compare
with the code.

## Decisions so far and the work they need (reference rows 1–9)

Built from the review above; each line is a decision (D) and its actions (A), with the reference row it comes from.
Code paths are where the change lands. Nothing is built; the user says when to implement.

| Row | D: what we decided | A: what to build | Code | Tests |
|---|---|---|---|---|
| 1 VPC | Every source VPC becomes a Private Space; the plan can also hold spaces that have no source VPC (user-added). A created space is recorded as migrated and mapped to its source VPC, and later waves attach to it | Space as a plan object with an optional source link; add / edit / remove in Plan; map store on create; reuse the mapped space on later waves | `networkPlan.ts`, `NetworkPlanPanel.tsx`, `networkExecute.ts`, `vpcToPrivateSpace.ts`, tool DB | NT25, NT26 |
| 1 | Allowance: show "*n* planned, *x* of *y* used", block when over | Read the org's Private Spaces entitlement and the existing count. **Open: endpoint (user will share)** | new read in `networkConfig.ts` / `privateSpaces.ts`, Plan | NT27 |
| 1, 3 | Spaces and VPCs read for every business group of source and target; a BG the user can't read is skipped with a warning | Org-wide Network sync (check `networkSync.ts`); per-BG error becomes a warning, ranges marked unchecked | `networkSync.ts`, `networkConfig.ts`, `privateSpaces.ts` | NT1, NT3, NT28 |
| 2 Default VPC | A source default VPC gives two default spaces, **Only sandbox** and **Only production**, seeded from its config. No default VPC: the user decides (same form as any new space). A wave with Runtime Manager steps and no default space is Blocked | Drop the "is the default VPC" warning; split the default VPC into the two spaces; the block rule | `vpcToPrivateSpace.ts:32`, `networkPlan.ts` | NT18, NT19, NT21, NT22 |
| 3 CIDR | New block, same size as the source, /16–/24, from the registry; editable; overlap refused; DNS/CIDR checks as in N1/N2 | N1 registry, N2 suggestion and edit | `blueprint.ts` (`firstFree`, AVOID + 172.17.0.0/16), `networkPlan.ts`, `NetworkPlanPanel.tsx`, `networkTypes.ts` | NT1–NT8 |
| 4 Region | Target region, default us-gov-east-1, an option; Execute stops sending the source region | N3 | `privateSpaces.ts:215`, `vpcToPrivateSpace.ts:30`, plan options | NT9, NT10; closes F79, Q20 |
| 5 Environments | Per space **Only sandbox** or **Only production**, never All. One space never serves both prod and non-prod (checked on every space). A space with no matching environment in the target is Blocked | Option per space in Plan; the rule check; the empty-space block; a VPC serving both is split. The prod half is planned when its environments are migrated | `networkPlan.ts`, `privateSpaces.ts` associations, `NetworkPlanPanel.tsx` | NT22–NT24, NT31, NT32 |
| 6 BG sharing | Per space: *this business group and its children* or *a specific business group* | Same choice in Plan; the existing share rows keep blocking when the BG isn't in the target | `networkPlan.ts`, `privateSpaces.ts` | NT26 |
| 8 DNS | Target DNS names must not equal the source's: the plan blocks it. Source values are the starting point and stay editable | Compare on plan and on edit. **Decided 2026-11-26: block only when a special domain equals one of the source's; DNS servers are not compared** | `networkPlan.ts`, `vpcToPrivateSpace.ts` | NT29 |
| 7 Firewall | Send all rules unchanged (7a), warn on 0.0.0.0/0 (7c), add no defaults (7d); user adds ingress and egress rules in Plan with the UI's options (7e) | Remove nothing from today's copy; add the 0.0.0.0/0 warning; flag `udp` rules Manual; rules editor in Plan; egress rules in Execute. **Parked: payload shape (HAR at the editor step)** | `networkPlan.ts`, `privateSpaces.ts` (rules PATCH), `NetworkPlanPanel.tsx` | NT33–NT36 |
| 4 (reserved) | User do-not-use ranges and source static routes go in the space's reserved CIDRs | N4 | `privateSpaces.ts` | NT12 |
| 9 Static routes | **Decided 2026-11-26.** A static route is a `vpcRoutes` entry whose next hop is not Local or Internet Gateway: a corporate range reached through a VPN, TGW or peering. (1) Every such range goes into the space's reserved CIDRs and counts in the N1 / N13c overlap check, whether or not a VPN exists. (2) Ranges that belong to a VPN the tool creates are sent with that VPN (its `staticRoutes`); warn above 95 routes (N13e). (3) Routes through peering, Direct Connect or TGW create nothing: the range is reserved and a follow-up says "recreate through a TGW or VPN" | Add the source static ranges to the N1 "reachable networks"; keep `reservedCidrs`; add the 95 warning; keep the VPN `staticRoutes` copy; follow-up wording for non-VPN hops. **Open: a real non-default `vpcRoutes` entry has not been seen (seed-vpc-a only has Local and Internet Gateway); capture GET on the Child Group VPC that has the VPN** | `vpcToPrivateSpace.ts:53`, `networkConfig.ts:158,252`, `privateSpaces.ts:188`, `networkPlan.ts` | NT45, NT46 |
| 10 IPsec VPN | **Decided 2026-11-26.** Each source VPN is created on the matching new space with the same name, remote IP, local ASN and remote networks (counts as migrated). Tunnel keys and the AWS-side tunnel endpoints are regenerated by the target, so the user reconfigures the remote device and confirms the tunnels are up: a follow-up, not something the tool does. A VPN with no remote IP or no ASN is flagged Manual with the reason and nothing is sent. The 95-route and ASN-range warnings apply (N13e). Both the CH1 VPC and the new space reach the same on-premises range during the move (N13h) | Keep today's create; add the Manual flag; wording of the "new endpoints and keys" follow-up; tunnel status check after create. **Open: VPN create payload on a Child Group space, and the staging VPN, still need a HAR** | `networkConfig.ts:229-264`, `privateSpaces.ts:184-202`, `networkPlan.ts` | NT47, NT48 |
| 11 BGP / ASN | **Decided 2026-11-26.** No separate handling: the local ASN and remote IP are sent with the VPN (row 10); the ASN must be 64512–65534 or 4200000000–4294967294 (N13e, warn); tunnel keys, endpoints and inside CIDRs are regenerated by the target and listed as a follow-up | None beyond row 10 and N13e | `networkPlan.ts`, `privateSpaces.ts` | NT40, NT47 |
| 12 Legacy VPN | **Decided 2026-11-26** (follows N13a). A legacy IPsec VPN (`/legacyipsec`) no longer blocks the space step. It is created as a current VPN on the new space when its remote IP and ASN are readable; otherwise Manual. Follow-up: "recreate as a current VPN" | Read each legacy VPN's detail (today only the count is read); map it into the same VPN create as row 10; remove the legacy block (N13a). **Open: legacy detail shape needs a sample (staging cannot create one)** | `networkConfig.ts:419,447-457`, `privateSpaces.ts:184-202` | NT43, NT49 |

Rules that cut across rows: prod and non-prod never share a space; a space can't be created empty; the same-name
space question (Q19, F77) is **not** decided; a CIDR change anywhere re-runs the overlap check against the registry
and the other spaces in the plan.

Open items from this review: allowance endpoint (user), rule payload HAR at the editor step (user), whether
`networkSync.ts` is already org-wide.

## N1. CIDR registry

One list of every range the new spaces must not overlap, rebuilt on each sync and shown in Plan.

| Origin | Ranges | Read from | Strength |
|---|---|---|---|
| Source org, **all business groups** (not only the wave's) | VPC CIDRs, static routes, VPN remote networks, TGW routes (N5), DNS server IPs | Source APIs on sync | Block |
| Source firewall sources | Client CIDRs on firewall rules and LB allowlists (0.0.0.0/0 ignored) | Source APIs | Warn only: clients, not routed networks |
| Target org, all business groups | Existing Private Space CIDRs and reserved CIDRs; their VPN/TGW routes | `runtimefabric/api/organizations/{org}/privatespaces` (+ `/connections`) | Block |
| Other waves | CIDRs planned for spaces not yet created | Tool DB | Block (released when the plan step is dropped) |
| User list | On-prem, partner and AWS ranges the user enters once (paste or CSV: `cidr,label`) | Tool DB, per source/target org pair | Block |
| Platform | 100.64.0.0/10, 172.17.0.0/16, 198.19.0.0/16, 169.254.0.0/16, 127.0.0.0/8, 224.0.0.0/4, 0.0.0.0/8 | Built in (`ps-gather-setup-info`) | Block |

Every entry keeps where it came from (org, BG, object, or user label), so a conflict message can name it.

Open: does Discover read the whole source org or only the wave's business groups today? Check `networkSync.ts`
before building; N1 needs org-wide.

UI: a **Network ranges** panel (in Plan options, or an initial-setup step) listing all entries with origin, plus
add / remove / import for the user list.

## N2. Suggested target CIDR

- Per VPC the plan suggests a block: the source prefix clamped to /16–/24, first free in 10/8 → 172.16/12 → 192.168/16
  against the N1 registry. Today's logic in `src/main/network/blueprint.ts` (`firstFree`) is the base; add 172.17.0.0/16
  to its avoid list.
- The user can edit it in Plan. On edit, check: valid CIDR, prefix /16–/24, private range, no overlap with any N1
  entry **or another space in this plan**. A conflict names the clash, e.g. "overlaps 10.10.0.0/20, source VPC
  cg-vpc-a (Child Group)". A blocking conflict blocks the step.
- The plan step text shows "CIDR *new* (source *old*)".
- The exported blueprint uses the same planned CIDRs and lists the registry.

## N3. Execute uses the plan

- `src/main/anypoint/privateSpaces.ts` creates the network with `spec.cidrBlock` and `spec.region`, both from the
  source VPC (`vpcToPrivateSpace.ts`). Change to the planned CIDR (N2) and the target region (plan option; default
  `us-gov-east-1`, as `blueprint.ts` `DEFAULT_TARGET_REGION`).
- Just before creating a space, re-read the target's Private Spaces and re-check overlap; if something new overlaps,
  fail the step with the clash and create nothing.

## N4. Reserved CIDRs

Send the user's do-not-use ranges (N1 user list) that sit in the platform pool, plus the source static routes (today's
`reservedCidrs`), in `network.reservedCidrs` on create. Show them in the plan step.

## N5. Transit Gateways

Today one placeholder row, L3. GovCloud Plus relies on transit networking, so read them. Needs the TGW list endpoint
(HAR of the Runtime Manager → Transit Gateways page on a source org that has one). staging: AWS account 123456789012 has
an SCP deny on TGW create, so a real one needs another account.

## N6–N9. Follow-up wording and checks

- N6: load balancer → ingress follow-up: "GovCloud Plus has no public ingress; clients must reach the app over VPN,
  Transit Gateway or PrivateLink".
- N7: dropped (row 7b: rules are sent as they are, no note).
  Confirm with a real space what it accepts.
- N8: egress follow-up names the apps (from Runtime Manager discover) whose space has no outbound internet.
- N9: flag DLBs using TLS 1.0/1.1, the four SHA1 ciphers, or a denylist (no CH2 equivalent).

## N12. Default Private Space and space management

Decided 2026-11-26 (user). Today a default VPC only gets a warning ("a Private Space is not the default",
`vpcToPrivateSpace.ts:32`). **Verified by the user: in GovCloud Plus nothing deploys until a Private Space exists**
(no shared space), so the plan must always end up with the spaces Runtime Manager apps will deploy to.

**Seeding from the source.** The target follows the source exactly where the source has it:
- A source **default VPC** (`isDefault`, already read by `networkConfig.ts:114`) becomes a default space with the
  VPC's config as its start: firewall rules, DNS, reserved CIDRs, shares, environments.
- CIDR: a **new** block of the same size (prefix), from N2 / N3, never the source's. Region: target region (N3).
- DNS: the target space's DNS must **not be the same** as the source's, and the **DNS name is what is blocked**
  (user, 2026-11-26): CH1 `internalDns` has `dnsServers` and `specialDomains`; the plan blocks a space whose DNS
  names are identical to the source VPC's. **Decided 2026-11-26: the check compares special domains only** (a space
  is blocked when any of its special domains equals one of the source's); **DNS servers are not compared**, since
  both orgs often use the same corporate DNS servers. The source values are the starting point to edit (the servers
  must stay reachable from the new space, usually behind the VPN or TGW). Space-name clashes are not part of this rule: same-name reuse stays as Q19 / F77.

**Space options follow the Private Space create form.** Two choices, as in the UI:
- **Business groups:** *This business group and its children* or *a specific business group* (also on the space's
  own business group choice).
- **Environments:** *All environments*, *Only sandbox*, *Only production*. **"All" is not offered** (rule below), so a
  space is **Only sandbox** or **Only production**. No explicit environment list.

**Prod and non-prod never share a space (rule).**
- A source default VPC gives **two** default spaces: **Only sandbox** (all non-prod) and **Only production**.
  Which environments each covers is the option itself, not a computed list (settles the earlier question).
- Rule, checked in Plan (blocks the step): one space can't be associated with both a production and a non-production
  environment. Applies to every space, not only the default ones.
- A source VPC that serves both (e.g. a default VPC): the plan splits it into a non-prod space and a prod space;
  the prod environments are taken off the non-prod space's create list. Migrating the prod environments later (own
  wave) **creates the prod space then**, so it must be possible to plan the second half after the first is done.

**The space is mapped to its source and kept.** Once a space is created it is recorded as migrated and mapped to the
source VPC (as every migrated object is). A later wave for other environments of the same VPC attaches them to that
space, not a new one. One source VPC with several environments is one space (not one per VPC per wave).

**User-added spaces.** The plan lets the user add, configure and remove spaces that aren't in the source, with the
same options the Runtime Manager UI offers when creating one (name, business group, region, CIDR, reserved CIDRs,
environments, firewall rules, DNS, shares). Same checks as N2 on CIDR, plus the prod / non-prod rule.

**Private Space allowance.** Read how many Private Spaces the target org (and each target business group) is
entitled to, and how many exist. Plan shows "*n* spaces planned, *x* of *y* used" and blocks or warns when the plan
needs more than are available, naming what to change (ask for more entitlement, or merge spaces / drop a space).
**OPEN: the entitlement endpoint; the user will share it.** staging shows Private Spaces = None, so Execute can't
create there and this can't be tested on staging.

**Global read.** Spaces (and VPCs) are read for **every** business group of the target and source, not only the ones in
the wave, so the CIDR check (N1) is complete. A business group the user has no access to is skipped with a warning
that says its ranges are unchecked.

Drop the "is the default VPC" warning; replace it with "becomes the default space".

**A space can't be created with no environments** (user, 2026-11-26): a space whose option matches no environment in
the target (e.g. Only production, and the target has no production environment yet) is **Blocked**, saying to
migrate the environments in Access Management first.

Still open: (a) the entitlement endpoint (user will share). The DNS block rule is decided (special domains only).

## N13. Follow MuleSoft's CH1 → CH2 migration pages (proposed 2026-11-26)

The pages are summarised in `CH2_MIGRATION_DOCS.md` (overview, plan, infrastructure, new space, VPC upgrade,
considerations, apps, validate, finalize, troubleshoot, space create / setup info / firewall). The tool takes their
**new private space** path (the VPC upgrade tool works inside one org; ours crosses orgs), so rules that belong to the
upgrade path are advice, not blocks. GovCloud Plus overrides the commercial pages where they differ (reference §0).
Everything below is **proposed** except N13a (decided); nothing is built.

| # | Change | Source page | Notes |
|---|---|---|---|
| N13a | **Decided 2026-11-26 (yes):** legacy VPN, VPC peering and Direct Connect stop being *Blocked* for the space step and become follow-ups (move to TGW or VPN) | plan, new-space | Today `networkConfig.ts:447-457` blocks on them, citing the upgrade page. A new space doesn't need them gone. Recommend: drop the block, keep the warning text |
| N13b | Space name: 1-36 characters, alphanumeric and hyphens; check in Plan | setup info | Confirm what the code does today first |
| N13c | CIDR checks: /16-/24, the forbidden ranges, MuleSoft pool (100.64/66/67/68.0.0/16 can be reserved, not used), size hint (a /22 holds ~500 apps). Add VPN static routes and TGW ranges as "reachable networks" in the N1 registry | setup info, new-space | Overlap with "any network reachable through the VPC" is a MuleSoft rule |
| N13d | Internal DNS: flag domains MuleSoft can't resolve internally (cloudhub.io, mulesoft.com, anypointdns.net, amazon.com, amazonaws.com, compute.internal, io, com, net, internal, local, domain.com and their subdomains); suggest the CNAME workaround | setup info | Sits next to the row 8 "must differ" rule |
| N13e | VPN: warn above 95 routes; local ASN 64512-65534 or 4200000000-4294967294 | setup info | Tunnel keys and inside CIDRs stay generated by the target (already a follow-up) |
| N13f | Firewall rule with an IPv6 CIDR: Manual (CH2 has no IPv6 rules) | firewall rules | Duplicates are already skipped |
| N13g | DLB follow-ups worded from the page: denylist has no equivalent (allowlist trusted CIDRs, or WAF / Flex Gateway); mapping rules become per-app path and rewrite in the Ingress tab; two-way SSL becomes a truststore plus Forward SSL Session; custom ciphers only in a custom TLS context | considerations | Rows 17, 19, 21, 22 |
| N13h | Coexistence follow-ups: CH1 DLB allowlist gets 100.64/66/67/68.0.0/16 for CH2 → CH1 calls; the space needs an ingress rule for the CH1 VPC CIDR for CH1 → CH2; attach the space to the existing TGW (same region; both CIDRs in the route tables); static IPs: the space's NAT IPs are shared and new, keep both lists until decommission | considerations | Text only; the tool never writes to the source |
| N13i | Allowance: failed space creations still count, so the check must not allow blind retries | setup info | Adds to N12; endpoint still open |
| N13j | Space creation takes up to 30 min; a failed network is deleted and recreated; say in Plan that name and network can't change after create | create-configure | Confirm what Execute does today |
| N13k | "After the migration" checklist in the follow-ups: traffic switch prerequisites (DLB restart, Network Administrator permission, keep CH1 app STARTED until the link exists, Last-Mile Security, `publicUrl`, `content-length`), 1-2 week observation, decommission order (stop apps, stop DLB, delete DLB, dissociate envs, delete connections, delete VPCs non-prod first and prod last), six-month limit, double entitlements | plan, apps, validate, finalize | User's work; wording only |

Not followed on purpose: the upgrade page's "firewall rules for ports other than 80, 443 and 30500-32500 are
dropped" is about the CH1 VPC after an upgrade, not our new space, so row 7a (send every rule) stands. The commercial
firewall page fixes inbound HTTP/HTTPS to 80/443 and inbound TCP to 30500-32500; the create form shows 0-65535 and
Custom IP, so the rules-editor HAR decides.

Pages still to fetch when their step is reached: `ch2-migration-apps-new-space`, `ch2-migration-validate-switch`,
`ch2-migration-validate-cutover`, `ps-config-domains` (404 on the path used; find it through `llms.txt`),
`ps-config-app-level-egress`, `ps-create-configure-tgw`, `ps-create-configure-vpn`, `ch2-networking-guide`.

## N14. VPC range conversion, CH1 → CH2 (proposed 2026-11-26)

A CH1 VPC and a CH2 Private Space both have a CIDR block, but they use it differently, so a range can't just be
copied. N1–N4 already give the rules for picking a new, non-overlapping block; this item records **why** and adds
what is still missing: sizing, the one-to-two split, coexistence, and the hand-off to the network team.
Nothing below is built. Facts marked (MuleSoft) come from `CH2_MIGRATION_DOCS.md` and the guide; those marked
**(verify)** are general CloudHub knowledge to confirm against MuleSoft's pages or a real space before building.

### N14a. How the two models differ

| | CH1 VPC | CH2 Private Space | What it means for conversion |
|---|---|---|---|
| Size limits | /16–/24 (MuleSoft) | /16–/24 (MuleSoft) | The same limits, so a source prefix always fits |
| What the range is used for | Divided into subnets (**verify**: one per availability zone); each worker takes an address from it | One block for the whole space; /22 holds about 500 apps (MuleSoft size hint) | Sizing follows what will run in the space, not the source prefix |
| Free space | The VPC upgrade needs 25% free space and 100 free IPs per subnet (guide); cannot be read from the API | No such check, but the block is fixed once created | Show the size hint in Plan, and tell the user the range can't be grown |
| Changing it | A VPC can be edited (**verify**) | **Name and network can't change after creation** (N13j) | Confirm the range before Execute; a wrong one means recreating the space |
| Reserved ranges | Static routes and reserved corporate ranges | `reservedCidrs`; 100.64/66/67/68.0.0/16 can be reserved, not used (MuleSoft) | Source static routes go into the reserved CIDRs (row 9, N4) |
| Overlap rule | Must not overlap networks reachable from the VPC | The same, **and** the MuleSoft pool and the forbidden ranges (N13c) | N1 registry, with the platform ranges blocked |
| Who can use it | One VPC, shared by several environments (can serve prod and non-prod at once) | One space is **Only sandbox or Only production**, never both (row 5) | One source VPC can become **two** spaces, each needing its own range |
| Both live at once | n/a | The old VPC and the new space run side by side during the move | They must not share a range, or routing to on-premises breaks (N2: never the source's) |

### N14b. Conversion rules

| # | Rule | Status |
|---|---|---|
| a | **Never reuse the source range.** The new block is always different from the VPC's (N2) | Decided (row 3) |
| b | **Same prefix as the default, but sized for what will run.** Start from the source prefix, clamped to /16–/24 (N2). Show the size hint (/22 ≈ 500 apps) in the plan step, and warn when the Runtime Manager discover count of apps for the space looks too big for the chosen prefix | Proposed. Today's rule is "same size"; a /18 source gives a /18 target even when it is far larger than needed |
| c | **One VPC, two spaces.** A VPC serving prod and non-prod becomes two spaces (row 5): each gets its **own** block, both checked against each other and against the registry. The plan step names both: "CIDR *new-prod* and *new-non-prod* (source *old*)" | Decided as part of row 5; the range split is new |
| d | **Old → new range map.** Every converted range is listed as *old range → new range, per space*: in the plan, in the exported blueprint and in the follow-ups. It is the network team's change list | Proposed |
| e | **Coexistence.** While both run, the new space needs an ingress rule for the old VPC range (CH1 → CH2 calls), and the old load balancer allowlist needs the MuleSoft ranges 100.64/66/67/68.0.0/16 (CH2 → CH1 calls). Worded as follow-ups; the tool never writes to the source (N13h) | Proposed (N13h) |
| f | **Re-check before create.** Re-read the target's spaces and re-check overlap just before creating; if something new overlaps, create nothing (N3) | Decided (N3) |
| g | **A changed range re-runs every check.** Editing any block re-checks overlap against the registry, other waves and the other spaces in the plan | Decided |

### N14c. What the network team has to change

A new range is invisible to everything that still points at the old one. The follow-up for each converted VPC
lists, from the old → new map (N14b d):

- **On-premises routes and firewalls** that send traffic to or allow the old VPC range: add the new range (and keep
  the old one until the old VPC is decommissioned).
- **Partner and client allowlists** that name the old range or its addresses: the space's outbound (NAT) addresses
  are shared and new, so keep both lists until decommission (N13h).
- **VPN and Transit Gateway routes** on the far side: the remote network must route the new range through the new
  tunnels (row 10) or the attachment (N5).
- **Anything that uses a private address from the old range directly**: apps, configuration, DNS records or
  database allowlists that hard-code an address (**verify** how common this is). The tool can't find these; the
  follow-up asks the team to search for them.

### N14d. Plan step wording

The create step reads: "Create Private Space *name*: CIDR *new* (source *old*), region *region*. The name and
network can't be changed after creation." When the source VPC splits, there are two such steps with the same
"(source *old*)", and a line under them: "This VPC served production and non-production; each gets its own range."
The size hint and any "may be too small" warning sit under the step. The reason text names the clash if any
(N2).

## Existing placeholders and tests

Copied from `ISSUES.md` and `TEST_TODO.md` on 2026-11-26, shortened. The originals stay the record: when a row
changes there, update it here. Most were parked as "Placeholder: Network untested (T15)", because another developer
built the tab; v2 testing is when they get decided.

### Open Network rows in ISSUES.md

| Row | Type | Step | Issue (short) | Status there | v2 |
|---|---|---|---|---|---|
| F2 | Wrong text | Execute | Intro and confirm mention only Private Spaces; TLS contexts and VPNs counted as "Private Space(s)" | Placeholder (T15) | N11 |
| F3 | Wrong text | Discover | Texts say source and target are read; Network reads the source only | Placeholder (T15) | N1 reads the target too: fix with it |
| F4 | Unreachable | Plan | TLS contexts table never shows (not planned); executor branch unreachable | Placeholder (T15) | N9 |
| F5 | Wrong text | Plan | Out-of-date banner adds ", options" only for Runtime; Network options also count | Placeholder (T15) | N11 (N2 edits are options too) |
| F6 | Wrong text | Plan | "…pick a target business group for the space" shows on non-VPC rows | Placeholder (T15) | N11 |
| F7 | UX | Discover, Plan | Drawers show internal keys and raw JSON (`privateSpace`) | Placeholder (T15) | N11; N2 shows CIDR in the step |
| F13 (Network part) | Bug | Report | Manual/Blocked follow-ups and VPN keys reopen every run, even after Resolve (no `onlyIfNew`) | Placeholder (T15, T29) | N11 |
| F15 | Bug | Report | With Show skipped off, Latest shows "Every object was skipped."; all-follow-up run shows succeeded, Execute shows **0 done** | Placeholder (T15) | N11 |
| F31 | UX | Plan | **Blocked by** never filled on Network | Placeholder | N11 (N2 overlap block should fill it) |
| F42 | Bug | Plan | **Runs after** always empty though reason says "Waits for Private Space step #n" | Placeholder (T15) | N11 |
| F44 | Stale comment | Plan | Two comments say Network has no create steps | Placeholder (T15) | N11 |
| F53 | UX | Execute | Nothing newly created + one failure ends **Failed**, not "Finished with failures" | Placeholder (T15) | N11 |
| F67 | UX | Plan | Step drawer hides the target business group | Placeholder | N11; N2 step drawer |
| F76 | Bug? | Plan | CIDR block row always Skip "Set with the Private Space…", even when its VPC isn't ticked or is blocked | Placeholder (T15) | N2 |
| F77 | Bug? | Execute | Same-name Private Space in target reused untouched, no follow-up | Placeholder, waits on Q19 (T14) | N3 (re-check before create) |
| F78 | Bug | Execute, Report | Rerun skips its own space and closes "handle on the new space" / "network failed" follow-ups though nothing was done | Placeholder (T15) | N3 |
| F79 | Wrong text / Bug? | Plan, Execute | Plan says choose a GovCloud Plus region; no option exists, Execute sends the source region | Placeholder (T15) | **N3 fixes** |
| F80 | UX | Plan | Reasons show raw `all` / `sandbox` / `production` and raw BG ids | Placeholder (T15) | N11 |
| F81 | Wrong text | Plan | Proxy rules get the VPN "tunnel up…" reason | Placeholder (T15) | N11 |
| F82 | UX | Plan | Per-VPC table only after a plan exists; environments choice can't be cleared | Placeholder (T15) | N2 (CIDR editing lives in that table) |
| F83 | UX | Discover | VPC narrowing hides ticked rows; they stay selected and are planned | Placeholder (T15) | N11 |
| F84 | Unreachable | Discover | TGWs never read; table only shows the placeholder; "Manual" ≠ category level | Placeholder (T15) | **N5** |
| F85 | Consistency | Plan | Some settings applied with the space whether ticked or not, others only when ticked | Placeholder (T15), Q22 | N11 |
| F86 | UX | Plan | Plan panel labels lack `htmlFor`; button in `<summary>` folds the card | Placeholder (T15) | N11 (N1 panel: build it right) |
| F99 | UX | Discover | VPC **Environments** shows raw ids, misses environments only on the associations endpoint | Placeholder (T15) | N11 |
| F100 | Bug? | Execute | Unreadable VPN connections list treated as empty → rerun can duplicate the VPN | Placeholder (T15) | N11 |
| F101 | Unreachable | Execute | "The step has no Private Space or target business group" can't occur | Placeholder (T15) | N11 |
| F102 | Wrong text | Execute | Confirm's "record the other *m* step(s) as follow-ups" counts Skip steps | Placeholder (T15) | N11 |
| F103 | UX | Plan | **Private Space business group** card stays open until a default BG is picked | Placeholder (T15) | N11 |
| F104 | Bug? | Plan | Pom transform writes files before the report dialog; cancel leaves them; count includes unchanged | Placeholder (T15) | N11 |
| F105 | Unreachable | Plan | Pom transform's `targetByRegion` never passed → `<private-space-name>` | Placeholder (T15) | N11 |
| F106 | Unreachable | Plan | Ticked VPC with no `privateSpace` would be Manual; every synced VPC has one | Placeholder (T15) | N11 |
| C3 | Doc conflict | All | Old USER_GUIDE says the four tabs work the same; Network reads source only (F1 since fixed, F3 open) | "add a todo to add stop" (Stop done in F1) | N11 |
| G9 | Guide | Report | Network chapter dropped the "No Discover comparison…" line; add back as a link or leave out | Open | N11 |
| Q19 | Product | Execute | Same-name space reused untouched with no follow-up: intended? | Placeholder (T14) | Decide in NT10 |
| Q20 | Product | Execute | Which region: plan says GovCloud Plus, Execute sends source, blueprint assumes us-gov-east-1 | Placeholder (T15) | **N3: target region option, default us-gov-east-1** |
| Q21 | Product | Plan | Legacy VPN / peering / Direct Connect block a VPC, and every VPC gets the "25% free space" upgrade warning, though the tool recreates rather than upgrades | Placeholder (T15) | Likely drop both (recreate, not upgrade): decide in v2 |
| Q22 | Product | Plan | Firewall, DNS, CIDR applied whether ticked; shares and LB allowlist only when ticked | Placeholder (T15) | Decide with F85 |
| Q23 | Product | Discover | TGW placeholder says "Manual", category level is Validate | Placeholder (T15) | N5 |

Fixed already (for context, tests below): F1 Stop / sign-in pause / lock (T18), F11 Re-plan refused during a run
(T20), F12 Resolve comparison (T24), F30 run-lock message (T36), F40 skip counting (T41; Network already right),
F52 early-end follow-ups (T46; Network writes per step), F55 consolidated report (T56).

### Network rows in TEST_TODO.md

| Row | What | Link | Status there |
|---|---|---|---|
| T14 | Same-name Private Space already in the target: does the source have spaces at all; run one that clashes; check space and Report | Q19, F77 | Placeholder |
| T15 | The Network tab end to end, then every Network Placeholder row above | Network F/Q | Placeholder |
| T18 | Stop after current step; sign-in pause and retry; run lock | F1 | To test |
| T20 | Re-plan refused while Network runs | F11 | To test |
| T24 | Resolve on a Network follow-up: "Network Configurations objects aren't compared…" | F12 | To test |
| T29 | Resolve a Manual follow-up and a VPN tunnel-keys one, re-plan, rerun: do they reopen? | F13 | Placeholder |
| T36 | Network guide has no "Another Execute…" row | F30 | To test |
| T41 | Network part: skip + fail → Failed; create + fail → partial; all skip → Succeeded | F40 | To test |
| T46 | Network part: quit mid-run, restart, run marked Aborted, follow-ups written | F52 | To test |
| T56 | Network part: consolidated report and its CSV/JSON exports | F55 | To test |

## Test plan

Run once v2 is built, together with the rows above (T15 covers the F/Q list). When an NT row's change is built it
also gets its T row in `TEST_TODO.md` (and NT is renamed to that T number here).

**Test data.** staging source has 6 CH1 VPCs: root `test` 10.0.0.0/18, `seed-vpc-a` 10.1.0.0/18, `seed-vpc-b`
10.2.0.0/20; Child Group `cg-vpc-a` 10.10.0.0/20, `cg-vpc-b` 10.11.0.0/22; Child Group 2 `cg2-vpc-a` 10.20.0.0/22.
AWS VPC 172.16.0.0/16 (user-list entry). Still to seed: a VPC whose CIDR clashes with a target space; a VPN on Child
Group (entitlement 0, needs HAR); a DLB (HAR); a VPC in a commercial region; a TGW (SCP-blocked in account
123456789012). **Target blocker:** staging has no Private Spaces entitlement, so NT9–NT12 need a target org that has it.

| Test | Item | Steps | Expected | Status |
|---|---|---|---|---|
| NT1 | N1 | Sync Network with a wave that has only Child Group ticked | Registry lists all 6 source VPC CIDRs (every BG), each with org/BG/VPC name | Placeholder |
| NT2 | N1 | Add 172.16.0.0/16 "AWS seed" by hand, then import a CSV of two `cidr,label` rows; remove one | All listed with origin "User"; kept after restart; removed one gone | Placeholder |
| NT3 | N1 | Sync with a target that has a Private Space | Its CIDR and reserved CIDRs appear with origin "Target" | Placeholder (needs PS target) |
| NT4 | N1 | Plan a space in wave A, open wave B | Wave A's planned CIDR is in B's registry as "Other wave"; dropping A's step frees it | Placeholder |
| NT5 | N2 | Plan `seed-vpc-a` (/18) and `cg-vpc-b` (/22) | Each gets a suggestion with the same prefix (clamped /16–/24), not overlapping any registry entry or each other; step reads "CIDR *new* (source *old*)" | Placeholder |
| NT6 | N2 | Edit a suggestion to 10.10.0.0/20 | Blocked: "overlaps 10.10.0.0/20, source VPC cg-vpc-a (Child Group)"; step **Blocked**, **Blocked by** filled | Placeholder |
| NT7 | N2 | Edit to /25, /15, a public range, and 172.17.0.0/16 | Each refused with the rule it breaks | Placeholder |
| NT8 | N2 | Two VPCs in one plan, edit both to the same block | Second is refused: overlaps the first space in this plan | Placeholder |
| NT9 | N3 | Run a planned space | Target space has the planned CIDR and region us-gov-east-1 (or the chosen one), not the source's | Placeholder (needs PS target) |
| NT10 | N3 | Before Run, create a space in the target overlapping the plan; also one with the same name (T14) | Overlap: step fails naming the clash, nothing created. Same name: per Q19 decision | Placeholder (needs PS target) |
| NT11 | N3 | Export the blueprint | Same CIDRs as the plan; registry listed | Placeholder |
| NT12 | N4 | User range inside the platform pool + a source static route, then run | Both in the space's reserved CIDRs; shown in the plan step | Placeholder (needs PS target) |
| NT13 | N5 | Sync a source with a TGW | TGW rows with routes; routes in the registry | Placeholder (needs TGW + endpoint) |
| NT14 | N6 | Plan a VPC with a DLB | Ingress follow-up says GovCloud Plus has no public ingress (VPN, TGW or PrivateLink) | Placeholder (needs DLB) |
| NT15 | N7 | (dropped with N7) | | |
| NT16 | N8 | Plan a VPC with apps deployed (Runtime Manager synced) | Egress follow-up names the apps | Placeholder |
| NT17 | N9 | DLB with TLS 1.0, a SHA1 cipher, a denylist | Each flagged | Placeholder (needs DLB) |
| NT18 | N12 | Source has a default VPC (root `test`): plan | Default-space step takes its firewall rules, DNS, shares, environments; CIDR and region are the new suggestions, not the source's | Placeholder |
| NT19 | N12 | Source BG with no default VPC | Form asks for name, BG, region, CIDR, environments; plan blocked until filled | Placeholder |
| NT20 | N12 | Edit any default-space value, including a CIDR that overlaps | Edits kept; overlap refused as in NT6 | Placeholder |
| NT21 | N12 | Wave with Runtime Manager steps and no default space | Blocked, says why | Placeholder |
| NT22 | N12 | Source default VPC serving prod and non-prod environments | Plan shows two spaces: non-prod, prod; the prod environments aren't on the non-prod space | Placeholder |
| NT23 | N12 | Associate a production and a non-production environment to one space (default or added) | Blocked: "a space can't serve both production and non-production environments" | Placeholder |
| NT24 | N12 | Run the non-prod wave, then plan the prod environments of the same VPC | Prod space is created now and mapped to the same source VPC; the non-prod space is untouched | Placeholder (needs PS target) |
| NT25 | N12 | Run a wave for a second environment of a VPC already migrated | It attaches to the existing space; no new space | Placeholder (needs PS target) |
| NT26 | N12 | Add a space by hand in Plan with its CIDR, environments, rules | Step is created with those values; CIDR overlap refused | Placeholder |
| NT27 | N12 | Plan more spaces than the target's allowance | Shows used / total and blocks, saying what to change | Placeholder (needs entitlement endpoint) |
| NT28 | N12 | A target business group the user can't read | Skipped with a warning that its ranges are unchecked; the others still checked | Placeholder |
| NT29 | N12 | Plan a space with a special domain equal to the source VPC's; then one with only the DNS servers equal | First blocked: DNS must differ from the source; second accepted | Placeholder |
| NT30 | N12 | Plan a space named like an existing target space not made by the tool | Today's reuse (F77); expected behaviour per Q19, still to decide | Placeholder (needs PS target) |
| NT31 | N12 | Try to set a space to All environments | Not offered; only Only sandbox / Only production | Placeholder |
| NT32 | N12 | Plan an Only production space when the target has no production environment | Blocked: no environment to associate | Placeholder |
| NT33 | N12 / row 7 | Plan a VPC with the default CH1 rules (8081, 8082) and one on port 3000 | All three are sent unchanged; no extra note | Placeholder |
| NT34 | N12 / row 7 | A rule from 0.0.0.0/0 | Plan row warns; rule still sent | Placeholder |
| NT35 | N12 / row 7 | Add an ingress rule (HTTPS, Custom IP, port range) and an egress rule (TCP, Any source) on a space in Plan, run | Both are on the space with the values entered | Placeholder (needs PS target, HAR) |
| NT36 | N12 / row 7 | A `udp` CH1 rule | Flagged Manual; not sent | Placeholder |
| NT37 | N13b | Plan a space name of 37 characters, and one with an underscore | Blocked with the reason | Placeholder |
| NT38 | N13c | CIDR 100.64.0.0/16, 172.17.0.0/16, a /25, a /15 | Each blocked with the reason | Placeholder |
| NT39 | N13d | Internal DNS domain `corp.cloudhub.io`, then `corp.example.com` | First flagged, second accepted | Placeholder |
| NT40 | N13e | VPN with 96 static routes; local ASN 70000 | Warned | Placeholder |
| NT41 | N13f | Firewall rule with an IPv6 CIDR | Manual, not sent | Placeholder |
| NT42 | N13g | A DLB with a denylist | Follow-up says no equivalent and names the options | Placeholder (needs DLB sample) |
| NT43 | N13a | A VPC with a legacy VPN or peering | Space step not Blocked; follow-up listed (N13a decided) | Placeholder |
| NT44 | N13k | Open the follow-ups of a migrated VPC | "After the migration" checklist is there | Placeholder |
| NT45 | Row 9 | A VPC with a VPN static route 192.168.0.0/16; plan a new space with CIDR 192.168.4.0/22 | Blocked as overlapping; 192.168.0.0/16 is in the reserved CIDRs on create | Placeholder (needs a VPC with a VPN) |
| NT46 | Row 9 | A route whose hop is peering or Direct Connect | Range reserved, nothing created, follow-up says recreate through a TGW or VPN | Placeholder |
| NT47 | Row 10 | A VPC with a VPN (remote IP, ASN, remote networks), run | VPN with the same name, IP, ASN and networks exists on the new space; follow-up says new tunnel endpoints and keys, reconfigure the device and confirm the tunnels | Placeholder (needs a source VPN and a PS target) |
| NT48 | Row 10 | A source VPN with no remote IP or no ASN | Flagged Manual with the reason; nothing sent | Placeholder |
| NT49 | Row 12 | An org with a legacy VPN that has a remote IP and ASN, then one without | First created as a current VPN on the new space; second Manual; neither blocks the space | Placeholder (needs a legacy VPN sample) |
| NT50 | N14b a | Plan a VPC, then edit the new CIDR to the source's own range | Refused: never the source's range | Placeholder |
| NT51 | N14b b | A /18 source VPC with few apps; then a /24 source with many apps | Both suggest a block; the size hint shows; the second warns it may be too small | Placeholder (needs app counts from Runtime Manager discover) |
| NT52 | N14b c | A source VPC serving prod and non-prod | Two spaces, two different blocks, neither overlapping the other or the registry; step names both | Placeholder |
| NT53 | N14b d | Plan any VPC, export the blueprint | The old → new range map is in the plan, the blueprint and the follow-up | Placeholder |
| NT54 | N14b e | Run a VPC with a load balancer | Follow-ups name the ingress rule for the old range and the MuleSoft ranges for the old load balancer allowlist | Placeholder |
| NT55 | N14b f | Plan, then create a space in the target that overlaps, then Execute | Step fails naming the clash; nothing created | Placeholder (needs a Private Spaces target) |
| NT56 | N14c | Open the follow-ups of a converted VPC | The network team's list: on-premises routes, allowlists, VPN/TGW routes, hard-coded addresses | Placeholder |
| NT57 | Row 17 | Seed one DLB on staging root (seed plan step 3): two SSL endpoints (self-signed; one with a client CA), three rules (`/{app}/`, a fixed path, one overlapping an earlier rule), an allowlist, static IPs on. GET `/cloudhub/api/organizations/{org}/vpcs/{vpcId}/loadbalancers` and compare with `networkConfig.ts:275-310` and `blueprint.ts:290` | Every field the code reads exists under that name; where `mappings` sits (DLB or SSL endpoint) is known and the code fixed to match; the row 17 follow-ups can then be built and tested. Save the response (no keys) as the test sample | To do |

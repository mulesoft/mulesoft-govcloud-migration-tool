# CloudHub 1.0 → 2.0 network: what migrates to what (reference)

Working reference for the GovCloud migration tool's Network tab and the staging seed. Built up as sources are checked.
Status: in progress, 2026-11-26. "Tool" = govcloud-migration-tool as of this date (`src/shared/networkTypes.ts`,
`src/main/anypoint/networkConfig.ts`, `src/main/network/vpcToPrivateSpace.ts`, `docs/guide/14-network-configurations.md`).
"Upgrade" = MuleSoft's own in-org VPC upgrade tool; the migration tool can't use it (it copies org → org), so the
upgrade column only says what MuleSoft considers carry-over-able. Tool levels: L1 automatic, L2 create + validate, L3 manual.

## 0. The target is GovCloud Plus, not commercial CH2

GovCloud Plus narrows what "CH2" means [S11]. These override the generic CH2 column below:

| GovCloud Plus rule | Effect on the map |
|---|---|
| CloudHub 2.0 **Private Spaces only**; Shared Spaces "Not planned" | Rows 25 and 27: apps on CH1 shared workers / the SLB must go to a Private Space, not a shared space |
| CloudHub 1.0 "Not planned" | Everything is converted; nothing stays CH1 in the target |
| All inbound and outbound external traffic goes through **IPsec VPN, AWS Transit Gateway or AWS PrivateLink**; "Doesn't provision external load balancers" | Rows 16–18, 23, 25: no internet-facing ingress or DLB equivalent. Public DLB / SLB clients must reach the app over VPN, TGW or PrivateLink. Allowlists and inbound static IPs become rules on those paths |
| Outbound internet off by default; deleting the default egress route is available | Row 24 and §2 egress: apps that called public hosts need an explicit route; per-app outbound static IPs have no direct meaning |
| PrivateLink available | §2: inbound PrivateLink is a target option (but not on upgraded spaces [S1]; the tool creates new spaces, so it applies) |
| Runtime Fabric locked by default; Hybrid Standalone available | Row 28: hybrid stays hybrid |
| Mule 4.9 LTS / 4.13 Edge only; FIPS 140-3 verified connectors only | Not network, but blocks app moves (Runtime tab) |

Source Gov Cloud (CH1) VPN specifics [S12]: IKEv1, or IKEv2 for route-based only; AES 128/256 CBC/GCM; SHA-2;
DH 14–21. Lifetimes as in [S13].

## 1. Map: CH1 source → CH2 target, and the tool

### VPC and its settings

| # | CH1 source | Becomes in CH2 | MuleSoft upgrade | Tool today | staging seed |
|---|---|---|---|---|---|
| 1 | VPC | Private Space | Cloned into a new space [S1] | **L1** creates the space (`network_isolation`) | 6 VPCs |
| 2 | Default VPC flag | none (a space is never default) | Not supported; turn off default first [S1] | Warning on the VPC row | root `test` |
| 3 | CIDR block | Space CIDR (can't change later) | Same block kept, compatibility checked [S1] | **L1**, copied as is | varied |
| 4 | Region | Space region (can't change later) | Same region | Copied; warns if not `us-gov-*` | all `us-gov-west-1` (no warning case yet) |
| 5 | Environment associations | Space environments (CH2: one env can use many spaces; CH1: one VPC per env per region) | Kept in sync; bulk association can detach envs from other VPCs [S1] | **L1**, but uses the plan option (All / Sandbox / Production), not the VPC's own env list | root default VPC only |
| 6 | Business group sharing (`sharedWith`) | Space business groups | Not documented | **L1** when the share rows are ticked; blocked if the BG isn't in the target | none |
| 7 | Inbound firewall rules | Space inbound firewall rules | Copied, **but rules for ports other than 80, 443, 30500–32500 are dropped** (so 8081/8082/8091/8092 go) [S4] | **L1**, copied as inbound rules (port semantics not translated: see §3) | varied |
| 8 | Internal DNS servers and special domains | Space internal DNS | Not migrated as such; verify resolution after [S1] | **L1**; error on MuleSoft domains (`mulesoft.com`, `cloudhub.io`, `anypointdns.net`) | 4 VPCs with DNS; no bad-domain case |
| 9 | Static routes (`vpcRoutes` other than Local / Internet Gateway) | Space reserved CIDRs, or VPN static routes | Not documented | Read as reserved CIDRs; static routes themselves are an L3 follow-up | none (come with a VPN) |

### Connectivity

| # | CH1 source | Becomes in CH2 | MuleSoft upgrade | Tool today | staging seed |
|---|---|---|---|---|---|
| 10 | IPsec VPN (per VPC, `/vpcs/{id}/ipsec`; up to 10 per VPC [S13]) | VPN connection on the space | Transfers [S1] | **L2**: creates it on the new space when the source has remote IP + ASN; new tunnel keys, so the remote device is a follow-up | none (Child Group VPN entitlement 0) |
| 11 | BGP / ASN, tunnel settings | Same, on the space VPN | Transfers with the VPN | Local ASN and remote IP sent on create | none |
| 12 | Legacy IPsec VPN (`/legacyipsec`) | none: recreate as a current VPN | Makes the VPC ineligible [S1] | Read; blocks the space step | not creatable |
| 13 | Transit Gateway attachment | Space TGW attachment | Transfers on upgrade; a manually created space inherits none, re-attach; route tables need both CIDRs [S4] | **Not read**: one placeholder row, L3 "create by hand" | AWS SCP denies TGW in account 123456789012 |
| 14 | VPC peering | **No CH2 equivalent**: move to TGW or VPN | Ineligible [S1][S3] | L3 follow-up; blocks the space step | not creatable (SCP deny) |
| 15 | AWS Direct Connect | **No CH2 equivalent**: move to TGW or VPN | Ineligible [S1][S3] | L3 follow-up; blocks the space step | not creatable |

### Load balancers, TLS and addresses

| # | CH1 source | Becomes in CH2 | MuleSoft upgrade | Tool today | staging seed |
|---|---|---|---|---|---|
| 16 | Dedicated load balancer (DLB) | Space ingress (built in; no separate LB object) | DLB configs checked; custom domains become TLS certs [S1] | **L2** row; cutover (DNS, DLB failover) is a follow-up | none (needs HAR) |
| 17 | DLB mapping (proxy) rules | Per-app ingress endpoint, path and path rewrite (Ingress tab / `publicUrl`) [S4] | Not migrated | L2 follow-up "recreate" | none |
| 18 | DLB allowlist | One inbound firewall rule per CIDR [S4] | n/a | Added as inbound HTTPS (443) rules when the LB row is ticked | none |
| 19 | DLB denylist | **No equivalent** (CH2 rules are allow-only; use WAF / Flex Gateway) [S4] | n/a | Not handled (to check) | none |
| 20 | DLB custom domains + certificates (SSL endpoints) | Custom TLS context on the space | Best effort; add missing ones under Domains & TLS [S1] | **Not migrated**: TLS context row, certificate content not read, manual | none |
| 21 | DLB two-way SSL (client certs) | TLS context truststore (mTLS); "Forward SSL Session" for cert headers [S4] | Best effort | Manual (part of TLS context) | none |
| 22 | DLB TLS 1.0/1.1, cipher suites | TLS 1.2/1.3 only; ciphers only on custom TLS contexts; 4 SHA1 ciphers can't carry over [S1][S3] | Blocks upgrade if those ciphers are used | **Not checked** | none |
| 23 | DLB static IPs (inbound, 2 per DLB worker) | Space inbound static IPs, shared by all apps in the space [S4] | Not documented | L3 follow-up (`network_static_ips`) | none |
| 24 | App static IPs (outbound, per app; limit 2 × prod vCores) | Space outbound static IPs, shared by all apps; per-app IPs need separate spaces [S4] | Not documented; upgraded space may not show all IPs, ask Support [S4] | L3 follow-up, read through the applications API | staticIps entitlement 0 |
| 25 | Shared load balancer `<app>.<region>.cloudhub.io` (80→8081, 443→8082) | Space default endpoint or shared space `cloudhub.io`; MuleSoft says avoid the default domain during migration [S5][S6] | n/a | Not a network row; Runtime tab pom transform (`cloudHubDeployment` → `cloudhub2Deployment`, `publicUrl`) | apps deployed |
| 26 | `mule-worker-*` / `mule-worker-internal-*` DNS, ports 8091/8092 | CH2 internal endpoints; re-check app-to-app calls [S4][S6] | Rules for these ports dropped [S4] | Not handled | n/a |
| 27 | Shared workers (no VPC) | Shared space: no static IPs, VPN/TGW, vanity domains or custom certs [S7] | n/a | n/a (no network objects) | n/a |
| 28 | Hybrid servers, server groups, clusters | Hybrid in the target (no Anypoint-managed network) | n/a | Not a network row (Runtime Manager) | root 1 server; EC2 i-0example0000000001 ready |

## 2. CH2-only objects (no CH1 source)

| Object | Note |
|---|---|
| Outbound (egress) firewall rules | CH1 has none to copy; default allows all outbound [S3][S8]. Tool: follow-up "check egress rules" |
| Inbound Private Link | Not available on spaces made by the upgrade tool [S1] |
| Multiple truststores / mTLS per TLS context | CH1 DLB had a single client-cert setup [S3] |
| Multiple custom endpoints per app, path rewrite per app | Replaces DLB mapping rules [S3][S8] |
| Ingress logs, LB log download | [S3] |
| Wildcard domain + per-app subdomain | [S8] |
| Private (internal-only) endpoints | Private space only [S7] |

## 3. Limits and gotchas

- Upgrade prerequisite: ≥25% free space and ≥100 free IPs per subnet; VPC locked once started; 15–30 min [S1].
- Firewall ports: CH2 drops rules outside 80/443/30500–32500 on upgrade [S4]. The tool copies 8081/8091-style CH1 rules unchanged, which may be meaningless on a space. **To verify** with a real space.
- CH2 → CH1 during coexistence: add 100.64.0.0/16, 100.66.0.0/16, 100.67.0.0/16, 100.68.0.0/16 to the CH1 DLB allowlist; DLB must offer TLS 1.2+ [S4]. Also why the target CIDR must avoid 100.64.0.0/10.
- CH2 ingress requires `content-length` on POST, even 0 [S6].
- `publicUrl` in the pom must match Runtime Manager or ingress config is lost [S6].
- CH1 static IPs: 2 × production vCores; not for private IPs inside a VPC [S5].
- DLB: name globally unique; up to 4 units (8 workers); 2 static IPs per worker, half active at a time; default timeout 300 s [S9].
- VPN (CH1): 2 tunnels per connection to one remote public IP; up to 10 VPN connections per VPC (entitlement-bound);
  1.25 Gbps shared; max 95 route entries per VPC; no 0.0.0.0/0 advertisement; static or BGP routing [S13].
- Base VPC subscription: 2 VPCs [S10]. staging entitlements: see `NETWORK_SEED_PLAN.md`; Private Spaces are None on every staging org, so Execute can't create a space on staging.
- Plan double entitlements while CH1 and CH2 run side by side [S4].
- Gov Cloud domains: `<app>.usg-w1.gov.cloudhub.io` (prod Gov) [S5]; staging uses `usg-w1.staging.cloudhub.io`.

## 4. API endpoints seen

Source (CH1), from the tool's code and the staging seed:

| Call | Path | Confirmed |
|---|---|---|
| VPC list / detail / create | `GET/POST /cloudhub/api/organizations/{org}/vpcs[/{vpcId}]` | live, staging (create 201, 2026-11-25) |
| Env associations | `GET /cloudhub/api/organizations/{owner}/vpcs/associated-environments` | tool code |
| VPN list / detail / configs | `GET /cloudhub/api/organizations/{owner}/vpcs/{vpcId}/ipsec[/{id}|/configs]` | tool code (Runtime Manager HAR) |
| Legacy IPsec | `GET /cloudhub/api/organizations/{org}/legacyipsec` | tool code |
| Load balancers | `GET /cloudhub/api/organizations/{org}/vpcs/{vpcId}/loadbalancers` | tool code (live org); org-level `/loadbalancers` also 200 on staging |
| Apps (static IPs) | `GET /cloudhub/api/applications`, `/cloudhub/api/v2/applications/{domain}` | tool code |
| Hybrid | `GET /hybrid/api/v1/servers|serverGroups|clusters` + `X-ANYPNT-ORG-ID`, `X-ANYPNT-ENV-ID` | live, staging |
| Transit Gateway | not known | `/vpns`, `/transitGateways`, `/tgw` → 404 |

Target (CH2), tool code: `runtimefabric/api/organizations/{org}/privatespaces` (list / create),
`.../privatespaces/{spaceId}/connections` (VPN).

## 5. Sources

| Ref | URL | Confirms |
|---|---|---|
| S1 | https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-vpc-upgrade | What the upgrade clones; ineligible items; ciphers; prerequisites |
| S2 | https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure | Two paths (new space vs upgrade); VPC → space mapping |
| S3 | https://docs.mulesoft.com/cloudhub-2/ch2-features | CH1 vs CH2 feature table (peering/DX not supported, egress, static IPs, mTLS, TLS 1.0/1.1) |
| S4 | https://docs.mulesoft.com/cloudhub-2/ch2-migration-infrastructure-considerations | DLB → ingress, allowlist/denylist, static IPs, dropped ports, coexistence ranges, TGW re-attach |
| S5 | https://docs.mulesoft.com/cloudhub/cloudhub-networking-guide | CH1 SLB, ports, static IP limits, DNS records, Gov domain |
| S6 | https://docs.mulesoft.com/cloudhub-2/ch2-migration-apps | Default domain risk, `publicUrl`, vanity domains, `content-length` |
| S7 | https://docs.mulesoft.com/cloudhub-2/ch2-shared-space-about | Shared space limits |
| S8 | https://docs.mulesoft.com/cloudhub-2/ch2-private-space-about | Space objects: network, firewall in/out, TLS contexts, endpoints |
| S9 | https://docs.mulesoft.com/cloudhub/cloudhub-dedicated-load-balancer | DLB units, static IPs, timeouts |
| S10 | https://docs.mulesoft.com/cloudhub/virtual-private-cloud | CH1 VPC connectivity options, base subscription |
| S11 | https://docs.mulesoft.com/govcloud-plus/ | GovCloud Plus: Private Spaces only, no shared space, no CH1, transit-only external traffic, no external LBs, egress off |
| S12 | https://docs.mulesoft.com/gov-cloud/gov-cloud-anypoint-vpn | Gov Cloud VPN IPsec settings |
| S13 | https://docs.mulesoft.com/cloudhub/vpn-about | CH1 VPN: tunnels, routing, 10 per VPC, 95 routes |
| — | https://docs.mulesoft.com/gov-cloud/, https://docs.mulesoft.com/cloudhub-2/ps-setup | Overviews (Gov Cloud: CH1 control plane in US GovCloud West; Runtime Fabric not supported in Gov Cloud) |
| — | https://docs.mulesoft.com/cloudhub/vpc-upgrade, https://docs.mulesoft.com/cloudhub/ch-ch2-migration-configuration, https://docs.mulesoft.com/cloudhub/ch-ch2-migration-completion, https://docs.mulesoft.com/cloudhub/tgw-about | Overviews; little detail beyond the above |
| 404 | `cloudhub-2/ch2-migration-comparison`, `cloudhub-2/ps-architecture`, `cloudhub-2/ps-config-static-ips`, `cloudhub-2/ps-config-private-link`, `cloudhub/vpc-vpn-about`, `cloudhub/vpc-ipsec-vpn-about`, `cloudhub/cloudhub-tgw-about`, `cloudhub-2/ch2-gov-cloud`, `llms.txt` | Wrong slugs; don't retry |

Not yet verified (docs not found): DLB HTTP mode / redirect, keep URL encoding, TGW on the Gov Cloud (CH1) source,
static IPs in GovCloud Plus, whether GovCloud Plus private endpoints can be reached over TGW from another account.

## 6. Gaps in the tool this points to (for discussion, not filed)

1. TGW is not read (row 13). GovCloud Plus relies on transit networking, so TGW matters more there than in commercial.
2. DLB / SLB public ingress has no GovCloud Plus target (§0). The tool's "load balancer → ingress" follow-up should say
   clients must come over VPN / TGW / PrivateLink.
3. Firewall ports copied as is (row 7); CH2 drops other ports on upgrade. Check what a space accepts.
4. Egress: GovCloud Plus has outbound internet off; the follow-up should name the apps that call public hosts.
5. TLS ciphers / TLS 1.0–1.1 (row 22) and DLB denylist (row 19) aren't checked.
6. Environment associations use the plan option, not the VPC's own env list (row 5).
7. `NETWORK_MIGRATION_PLAN.md` is out of date versus the code (says nothing is built; TGW listed as Level 2).



The map is in NETWORK_REFERENCE.md, with a doc URL behind each row and the API endpoints the tool uses. Here is the condensed version.

The biggest finding is that the GovCloud Plus target is stricter than ordinary CloudHub 2.0:

Private Spaces only. There's no shared space and no CloudHub 1.0.
No external load balancers. All outside traffic comes in and goes out over VPN, Transit Gateway or PrivateLink.
Outbound internet is off by default.
So the public side of a DLB or the shared load balancer has nothing to map to.

CH1 source	Becomes in GovCloud Plus	In tool?
VPC	Private Space	Yes, created automatically
CIDR block / region	Space CIDR / region, which can't be changed after creation	Yes. Warns if the region isn't us-gov
Default VPC	Nothing; a space is never default	Warns
Environment associations	Space environments	Partly: uses the plan option (All / Sandbox / Prod), not the VPC's own list
BG sharing	Space business groups	Yes
Inbound firewall rules	Space inbound rules. MuleSoft's own upgrade drops ports other than 80, 443 and 30500–32500	Copied as is, ports not translated (a gap)
Internal DNS	Space internal DNS. MuleSoft domains aren't allowed	Yes, and it errors on them
Static routes	Reserved CIDRs	Read; the routes themselves are manual
IPsec VPN, BGP/ASN	VPN on the space, with new tunnel keys	Yes, created then validated
Legacy IPsec VPN	Nothing: recreate as a current VPN	Detected, blocks the space step
Transit Gateway	Space TGW attachment, which has to be re-attached	No: a placeholder row, created by hand
VPC peering / Direct Connect	No equivalent: move to TGW or VPN	Manual follow-up, blocks the space step
DLB	Space ingress, but no public ingress in GovCloud Plus	Validate follow-up
DLB mapping rules	Per-app ingress path and path rewrite	Follow-up
DLB allowlist	Inbound firewall rules	Yes, as port 443 rules
DLB denylist	No equivalent: CH2 rules are allow-only	Not handled
DLB certificates / custom domains	Custom TLS context	No, manual
DLB two-way SSL	mTLS truststore on the TLS context	No, manual
TLS 1.0/1.1 and 4 SHA1 ciphers	Not supported	Not checked
DLB static IPs (inbound)	Space inbound IPs, shared by all apps in the space	Manual
App static IPs (outbound)	Space outbound IPs, shared by all apps in the space	Manual
SLB <app>.<region>.cloudhub.io	Private Space endpoint only (no shared space)	Runtime tab pom transform, not a network row
Shared workers (no VPC)	Must move to a Private Space	n/a
mule-worker-internal, ports 8091/8092	Internal endpoints; app-to-app calls need re-checking	Not handled
Hybrid servers, groups, clusters	Hybrid Standalone	Runtime Manager, not the network tab
(no CH1 source)	Egress rules, PrivateLink, mTLS truststores, multiple endpoints per app	Egress is a follow-up only
## 7. CIDR and IP mapping (VPC → Private Space)

Private Space CIDR rules [S14]: /16 to /24 (recommended /22); private range (RFC 1918 recommended); can't change after
creation; must not overlap other private spaces or the corporate network. Forbidden: 100.64.0.0/10, 198.19.0.0/16,
224.0.0.0/4, 169.254.0.0/16, 127.0.0.0/8, **172.17.0.0/16**, 0.0.0.0/8. Reserved CIDRs = ranges the platform won't use
inside the space. Max 95 route entries per space. VPN tunnel inside CIDRs: /30 from 169.254.0.0/16, unique.

What carries over and what doesn't:

| Address | CH1 | GovCloud Plus space |
|---|---|---|
| Network range | VPC CIDR | Same range allowed technically (different org / AWS account), but see below |
| App private IPs | Per worker; `mule-worker-internal-*` DNS | New, dynamic per replica; nothing keeps worker IPs |
| Outbound public IPs | Per-app static IPs (2 × prod vCores) | New NAT IPs per space, shared by all apps; every backend allowlist changes |
| Inbound IPs | DLB static IPs | New space ingress IPs; no public ingress in GovCloud Plus (transit only) |

Same CIDR vs new CIDR:
- MuleSoft's in-org upgrade keeps the same block [S1], because the VPC is replaced in place.
- This tool runs source and target **side by side** (different platform, region us-gov-west-1 → us-gov-east-1). With the
  same block, any network connected to both (the on-prem router, a TGW route table, CH2 → CH1 calls) can't route the
  range to two places, so both can't be live at once: it forces a big-bang VPN/TGW cutover.
- Requirement 8 asks for "Private Space CIDR block recommendations (non-overlapping with source VPCs and avoiding the
  100.64.0.0/10 CGNAT range)".

What the tool does (2026-11-26):
- `src/main/network/blueprint.ts` recommends a **new** block per VPC: same prefix clamped to /16–/24, first free in
  10/8 → 172.16/12 → 192.168/16, avoiding every source VPC, route, VPN remote network, firewall source, DNS server,
  100.64.0.0/10 and 169.254.0.0/16. Exported as the network blueprint.
- **But Execute creates the space with the source CIDR** (`privateSpaces.ts` PATCH `network.cidrBlock = spec.cidrBlock`,
  from `vpcToPrivateSpace.ts`), and with the **source region**. There's no plan option for CIDR or region.
- Blueprint's avoid list misses 172.17.0.0/16 (inside its 172.16/12 pool) and the other forbidden ranges above
  (outside its pools, so harmless).

| Ref | URL | Confirms |
|---|---|---|
| S14 | https://docs.mulesoft.com/cloudhub-2/ps-gather-setup-info | Space CIDR sizes, forbidden ranges, overlap rules, reserved CIDRs, 95 routes, tunnel /30s |

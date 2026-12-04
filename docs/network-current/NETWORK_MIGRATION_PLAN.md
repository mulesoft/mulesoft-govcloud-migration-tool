# Network Configurations Migration — Plan (draft)

Adds the **Network Configurations** workspace tab (`network_configurations`). Today the tab is a placeholder;
this doc is the proposed scope. Nothing below is built yet.

## 1. What the MuleSoft docs give us (and don't)

Sources: [vpc-upgrade](https://docs.mulesoft.com/cloudhub/vpc-upgrade), [app-migration](https://docs.mulesoft.com/cloudhub/app-migration),
[ch-ch2-migration-completion](https://docs.mulesoft.com/cloudhub/ch-ch2-migration-completion),
[ch-ch2-migration-configuration](https://docs.mulesoft.com/cloudhub/ch-ch2-migration-configuration).

| Topic | What the docs say | Usable here? |
|---|---|---|
| VPC → Private Space | Runtime Manager's VPC upgrade tool retains an eligible VPC config in place, 15–30 min | **No, not as-is.** It upgrades inside one org. This tool copies source org → GovCloud Plus, so the Private Space has to be **created in the target**; the docs only tell us which settings to carry over |
| CIDR | Same block is retained, compatibility validated | Yes: copy and check the block doesn't clash in the target |
| Firewall rules | Migrated; "manual verification required" | Yes (Level 1), with a verify follow-up |
| Transit Gateway, VPN | "Transfer" on upgrade; legacy VPNs ineligible; VPN must be stable first | **No transfer across orgs.** Recreate and validate (Level 2). GovCloud is a separate AWS partition, so assume attachments can't be reused (verify) |
| DLB certificates | Migrated "best effort"; add manually under Domains & TLS if missing | Partly; always emit a verify follow-up |
| TLS | Default certs automatic; custom contexts manual | Level 2 |
| DNS | Validate internal/external resolution after upgrade (manual) | Config copy is Level 1; resolution check is a follow-up |
| Direct Connect, VPC peering | Ineligible; move to TGW/VPN first | Level 3, follow-up only |
| DLB → ingress | Map DLB config to ingress endpoints; `publicUrl` in pom must match the UI or ingress config is lost; DNS update and DLB failover at cutover are manual | Level 2/3 + cutover follow-ups |
| Static routes, BGP, route associations, internal DNS server specifics | **Not documented** | Need real API contracts (see §5) |

## 2. Automation levels → plan step behaviour

The Plan/Execute engine already has "created / skipped / follow-up" outcomes (see Anypoint MQ and API Manager follow-ups).
Reuse them rather than add new concepts:

| Level | Step behaviour | Execute does |
|---|---|---|
| 1 Automate | `create` step | Creates it in the target; compares afterwards |
| 2 Recreate + validate | `create` step + a `validate` follow-up | Creates it, then records a follow-up the operator must confirm (tunnel up, BGP session, TLS handshake) |
| 3 Manual | follow-up only | Writes no target data; lists what the network team must do |

Level 1: VPC ref → Private Space ref, CIDR (when compatible; incompatible CIDR downgrades to Level 3), firewall rules,
internal DNS servers, static routes, custom domain and certificate references.
Level 2: VPN and tunnels, TGW attachments, BGP, route associations, TLS contexts and mutual TLS, ingress endpoints.
Level 3: peering replacements, Direct Connect redesign, DLB proxy rules with no CH2 equivalent, custom architecture changes,
routing changes needing network-team approval.

## 3. Module split

Recommendation: **one tab, nine categories** (as Access Management has several categories), not nine tabs. Each category is
a section in Discover/Plan/Execute/Report, ordered by dependency:

1. `network_isolation`: VPC → Private Space (everything else hangs off it)
2. `network_addressing`: CIDR
3. `network_environment_associations`: which environments use which Private Space (needs Access Management envs in target first)
4. `firewall_rules`
5. `dns_configuration`
6. `network_routing`: static routes, route associations, BGP
7. `network_connectivity`: VPN, TGW, peering, Direct Connect (the last two are Level 3)
8. `tls_and_certificates`: TLS contexts, mTLS, cert references
9. `load_balancer_ingress`: DLB → ingress endpoints

Each asset row carries its level (1/2/3) so Discover can filter and the Overview can show "N automatic, N validate, N manual".
Network objects are per business group, so the table is per BG like Runtime Manager is per environment.

## 4. Dependencies on existing modules

- Business groups and environments must exist in the target first (Access Management), as for Runtime and MQ.
- Runtime Manager applications reference the Private Space, so network must run **before** Runtime in the wave.
- Secrets (certificate private keys, VPN pre-shared keys) must never reach the renderer or the logs; follow the `raw` rule in
  `ADDING_A_NEW_OBJECT.md` §2. Private keys likely can't be read back at all, so those become manual follow-ups.

## 5. Open items (blockers before code)

Per `ADDING_A_NEW_OBJECT.md` §0 we don't guess API contracts. Needed, as HARs or sample responses, from the source Anypoint UI:

- [ ] VPC list/detail (CIDR, firewall rules, DNS, static routes) in the source
- [ ] Private Space create (and its network, firewall, ingress calls) in the target GovCloud Plus
- [ ] VPN, TGW, DLB and TLS context list/detail
- [ ] Whether the target control plane exposes the same endpoints (GovCloud Plus may differ)
- [ ] Confirm the cross-partition TGW/VPN assumption with the network/cloud team

## 6. Phasing

1. **Read-only Discover** for all nine categories, with level classification. No writes, so it's safe to ship alone and
   gives the network team an inventory.
2. **Level 1 Plan + Execute** (Private Space, CIDR, firewall, DNS, static routes, domain/cert refs).
3. **Level 2** create-and-validate, with validate follow-ups.
4. **Level 3** follow-ups and cutover checklist (DNS update, DLB failover, `publicUrl` check, decommission after verification).

## 7. VPC → Private Space mapping

From [vpc-upgrade](https://docs.mulesoft.com/cloudhub/vpc-upgrade) and the Private Space creation page. Implemented in
`src/main/network/vpcToPrivateSpace.ts` (pure); shown in the Plan step. Creating the space in the target is **not built**.

| VPC | Private Space | Note |
|---|---|---|
| name | name | Can't be renamed later |
| region | region | Commercial region ≠ GovCloud Plus region: warn, operator picks |
| cidrBlock | CIDR block | Retained as is; network can't change after creation (delete and recreate) |
| vpcRoutes (static routes) | reserved corporate CIDRs | Our reading, to confirm |
| internalDnsServers / SpecialDomains | internal DNS | Can't include MuleSoft or public domains: error |
| firewallRules | firewall rules | Copied |
| environments / sharedWith | associated environments | Stay attached |
| default VPC | n/a | Upgrade requires the default setting disabled: warning |
| peering, Direct Connect, legacy VPN | not carried over | Level 3 |

Creation is two steps in the UI: create the space (name only), then configure its network (up to 30 minutes). The API
calls for both, for firewall rules and for environment association are not documented; capture them from the target UI
(HAR) before building Execute.

## 8. Layout by deployment target

Source: Hybrid (self-hosted) and CloudHub 1.0. Target: Hybrid, CloudHub 2.0 and Runtime Fabric.
The categories follow the Runtime Manager menu (CloudHub: VPCs, VPNs, Transit Gateways, Load Balancers;
CloudHub 2.0: Private Spaces; Self Hosted: Runtime Fabrics) and `NetworkCategoryDef.platform`.

| Platform | Source | Categories | Becomes in the target |
|---|---|---|---|
| CloudHub 1.0 | Yes | VPCs (+ CIDR, environment associations, firewall rules, DNS, static routes), VPNs, Transit Gateways, Peering / Direct Connect, Load balancers (+ TLS contexts) | CloudHub 2.0 Private Space and its settings; the VPC step creates the space |
| CloudHub 2.0 | No (nothing to read) | none | The Private Space created from each VPC |
| Runtime Fabric | No (nothing to read) | none | Not a migration target for network objects |
| Hybrid | n/a | none (no Anypoint-managed network) | n/a |

The source Private Spaces listing was removed from Discover: the source has none, and it showed VPCs under the
Private Space heading. Plan/Execute/Report headings read "CloudHub 1.0 · …". The old `network_connectivity`
category is split into `network_vpn`, `network_transit_gateway` and `network_peering`.

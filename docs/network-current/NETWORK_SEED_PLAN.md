# gstg network and hybrid seed plan

Goal: fill the gstg source orgs with network and hybrid objects so the GovCloud Plus migration tool's Discover, Plan and
Report steps have something to read for every network category. Source model is CloudHub 1.0 (Gov Cloud, US-West);
target is CloudHub 2.0 Private Spaces, Runtime Fabric and Hybrid (see GovCloudPlus-Migration-Tool-Requirements.md, requirement 8
and section 6 "Network Layer"; and govcloud-migration-tool/docs/NETWORK_MIGRATION_PLAN.md).

Status: plan only, nothing created yet. Date: 2026-11-25.

## What the tool reads

Nine CloudHub 1.0 network categories, per business group: VPCs (with CIDR, environment associations, firewall rules, internal DNS,
static routes), VPNs, Transit Gateways, Peering / Direct Connect, Load balancers (with TLS contexts). Hybrid has no
Anypoint-managed network; its servers, server groups and clusters are read under Runtime Manager.
Target-side CIDRs must avoid the 100.64.0.0/10 range, and the tool must flag CIDR conflicts between source VPCs.

## Orgs and entitlements (gstg, 2026-11-25)

| Business group | Org id | VPCs | Load balancers | VPNs | Network connections |
|---|---|---|---|---|---|
| GovCloudOktaIDP (root) | e75af166-4730-4734-a6cf-3cd0661374dc | 20 | 20 | 1 | 20 |
| Child Group | b0651ee4-86a5-4151-8da5-09fb90eef030 | 8 | 8 | 0 | 8 |
| Child Group 2 | 7a03f08f-a826-4a7d-9717-ae5f7f2e1c81 | 4 | 4 | 0 | 4 |

Design environments are ignored, as before.

## What exists today

| Business group | VPCs | DLBs | Hybrid servers | Server groups | Clusters |
|---|---|---|---|---|---|
| Root | 1 | 0 | 1 (gstg-fips140-3-test-...) | 0 | 0 |
| Child Group | 0 | 0 | 0 | 0 | 0 |
| Child Group 2 | 0 | 0 | 0 | 0 | 0 |

VPN and Transit Gateway listing endpoints are not known yet: `/cloudhub/api/organizations/{org}/vpns` and `.../transitGateways`
return 404.

## Steps, in dependency order

| # | Step | How | Needs |
|---|---|---|---|
| 1 | Read the existing root VPC so new CIDRs don't overlap it | API read | token |
| 2 | VPCs: root 2, Child Group 2, Child Group 2 with 1. Vary CIDR, firewall rules, internal DNS servers, static routes. Associate with environments | CH1 `/cloudhub/api/organizations/{org}/vpcs` (list works; create is likely scriptable) | token |
| 3 | Dedicated load balancers on some VPCs, plus a TLS context from a throwaway self-signed cert | script | token, HAR of DLB create |
| 4 | VPN on root only (the only org with a VPN entitlement). Dummy customer-gateway IP, tunnel stays down | script | token, HAR of VPN create |
| 5 | Transit gateway: pending attachment with a fake AWS account id | script | token, HAR of TGW create |
| 6 | Hybrid: register 2 to 3 servers from local `mule-enterprise-standalone-4.11.4` (`amc_setup` with a registration token), then 1 server group and 1 cluster | local runtimes plus API calls | token; local runtimes started |
| 7 | Re-run the inventory report with Network and Hybrid sections to confirm no zeros | existing `report_gstg_inventory.py`, extended | token |

## Limits

- Peering and Direct Connect cannot be created on gstg by script (both need real AWS). The tool treats them as manual follow-ups.
- API contracts for VPN, TGW and DLB create are not guessed; one HAR each from the gstg UI is needed first.
- A VPN or TGW with fake endpoints never comes up. That is enough for Discover and Plan; it cannot prove the "validate tunnel" follow-ups.
- Created objects are recorded in `gstg-state.json`; the user cleans the org when done.

## Open questions

- VPN and TGW on root only, or bump child-group entitlements too? Recommended: root only.
- OK to run local Mule runtimes on the Mac for the hybrid servers?

## First action once approved

Steps 1 and 2 (VPCs): no HAR needed.

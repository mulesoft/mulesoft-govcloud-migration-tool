# gstg network and hybrid seed — running log

Reference of what was done, what worked and what didn't, for future testing. Plan: [NETWORK_SEED_PLAN.md](NETWORK_SEED_PLAN.md).
Newest entries at the bottom. Secrets (tokens, pre-shared keys, private keys) are never written here.

## Decisions (2026-11-25)

- VPN and Transit Gateway go on **Migration-BG** (user's call; replaces the plan's "root only").
- Hybrid server runs on the user's **own AWS account**, not local runtimes; the TGW should connect to that AWS account.
- Step by step; each step's result is logged here before the next starts.

## Open: which org is "Migration-BG"?

- In the repo, `Migration-BG` is a business group of the commercial org Mulesoft-Q3 (id 17984343-d530-4731-a52d-aeb450fab76f, anypoint.mulesoft.com), see `migration-cac/cac.yaml`.
- The gstg orgs seeded so far are GovCloudOktaIDP, Child Group and Child Group 2. No Migration-BG seen there yet.
- Checked the gstg hierarchy (2026-11-25): GovCloudOktaIDP (root) > Child Group > Child Group 2, plus a separate org "My performance test org" (f0fd7c6e-9c45-4ba6-a203-559a29c0288f). **No Migration-BG in gstg.**
- VPN entitlement is 1 on root only (Child Group and Child Group 2: 0), so a VPN can't go on a child group without raising its entitlement. Awaiting the user's call: root, or create a BG named Migration-BG under root and raise its VPN/TGW entitlement.

## Log

### 1. Existing state read (read-only), 2026-11-25

- Entitlements per BG: root VPCs 20, LBs 20, VPNs 1, network connections 20; Child Group 8/8/0/8; Child Group 2 4/4/0/4.
- Existing: root has 1 VPC and 1 hybrid server (`gstg-fips140-3-test-...`); everything else 0.
- Works: `GET /cloudhub/api/organizations/{org}/vpcs` and `/loadbalancers` (200); `GET /hybrid/api/v1/servers|serverGroups|clusters` with headers `X-ANYPNT-ORG-ID` and `X-ANYPNT-ENV-ID` (200).
- Doesn't exist: `/cloudhub/api/organizations/{org}/vpns`, `/transitGateways`, `/tgw` (404). Real VPN and TGW paths need a HAR from the UI.

### 2. Hybrid/network read of root VPC, 2026-11-25

- Existing VPC `test` (vpc-0798cf8b02d808941), us-gov-west-1, 10.0.0.0/18, default, associated with root Sandbox, 4 firewall rules, no DNS.
- Response shape includes `vpcRoutes` (Local + Internet Gateway), `sharedWith`, and `vpcReadonly/vpnReadonly/tgwReadonly` flags.

### 3. VPCs created, 2026-11-25 (worked first time, no HAR needed)

- `POST /cloudhub/api/organizations/{org}/vpcs` with JSON body `{name, region, cidrBlock, isDefault:false, internalDns:{dnsServers, specialDomains}, firewallRules:[{cidrBlock, protocol, fromPort, toPort}], associatedEnvironments:[]}` returns **201** and the VPC. Region `us-gov-west-1`.
- Script: `api-manager-assets/seed_gstg_network.py` (idempotent by name, records ids in `gstg-state.json` under `network`).
- Created: root `seed-vpc-a` 10.1.0.0/18 (DNS + special domain, 1 rule) and `seed-vpc-b` 10.2.0.0/20 (2 DNS servers, 2 special domains, 4 rules); Child Group `cg-vpc-a` 10.10.0.0/20, `cg-vpc-b` 10.11.0.0/22 (no DNS); Child Group 2 `cg2-vpc-a` 10.20.0.0/22.
- CIDRs are distinct from each other and from 10.0.0.0/18, and avoid 100.64.0.0/10.
- Not done yet: environment associations (new VPCs have none; root Sandbox is on the default VPC), static routes.

### 4. Decisions update + AWS scripts written, 2026-11-25

- **VPN and TGW go on Child Group** (b0651ee4-86a5-4151-8da5-09fb90eef030). Its VPN entitlement is 0 (root has 1), so the VPN create may be refused until the entitlement is raised; to be tested once the HAR is in.
- AWS side is scripted, user runs it after logging in with aws-cli: `aws/setup_aws.sh` (VPC 172.16.0.0/16, public subnet, IGW, route table, SG, key pair `gstg-seed`, one t3.medium AL2023 instance for the hybrid server, a Transit Gateway with a VPC attachment, route 10.0.0.0/8 via TGW) and `aws/teardown_aws.sh`. Everything is tagged `Project=gstg-migration-seed`; ids go to `aws/aws-resources.env` (no secrets); the key goes to `~/.ssh/gstg-seed.pem`.
- 172.16.0.0/16 chosen to avoid the gstg VPC ranges (10.x) and 100.64.0.0/10.
- Next: user runs setup_aws.sh and shares the account id and region; then install the Mule runtime on the instance and register it as a hybrid server in Child Group (registration token from Runtime Manager); then HARs for VPN and TGW create in gstg.
- gstg token expired during this step (401); needs a fresh one for the hybrid registration and VPN/TGW calls.

### 5. AWS side created, 2026-11-25 (account 250967748352, us-east-2)

- `aws/setup_aws.sh` ran (first by the user, then re-run to completion). Created: VPC vpc-0cad58535354ee407 (172.16.0.0/16), subnet subnet-054739ea645315b94, IGW, route table, SG (SSH from the user's IP, all traffic from 10.0.0.0/8), key pair `gstg-seed`, EC2 i-0134e6cffa56c763d (t3.medium, AL2023, the future hybrid server) and an Elastic IP 13.184.222.165 on it. Ids in `aws/aws-resources.env`.
- **Transit Gateway: blocked.** `ec2:CreateTransitGateway` has an explicit deny from a service control policy on the AWS org (the user's SSO role AWSReservedSSO_AccountUser). The script now preflights with `create-transit-gateway --dry-run` and skips with a message instead of failing. A real AWS TGW can't be created in this account.
- Dry-run results in this account: VPC peering **denied** (explicit SCP deny); customer gateway, virtual private gateway and Elastic IP **allowed**.
- Consequence for the TGW test: the Anypoint TGW attachment will point at a non-existent/foreign TGW id (stays pending), which is enough for Discover/Plan but won't connect. A real one needs an account without the SCP, or an SCP exception.
- VPN plan: the Elastic IP is the remote (customer gateway) IP for the Anypoint VPN on Child Group. The tunnel only comes up if strongSwan is configured on the instance with the PSK that Anypoint gives; optional.
- Lesson: when a `aws ... --dry-run` check is wrapped in a helper, pass args as separate words (a quoted string made aws report "invalid choice").

# Network docs: snapshot of today (2026-11-26)

Copies taken before the Network plan v2 work (`../NETWORK_PLAN_V2.md`), so what the tool does today can be read
next to what v2 changes. **Don't edit these copies**; edit the originals. Re-copy if a fresh snapshot is needed.

| File | Original | What it is |
|---|---|---|
| `guide-14-network-configurations.md` | `docs/guide/14-network-configurations.md` | In-app guide: what the Network tab does today (written from the code, 2026-11-19). The best "current behaviour" reference. Its `#…` links and `{{…}}` placeholders only work in the app |
| `NETWORK_MIGRATION_PLAN.md` | `docs/NETWORK_MIGRATION_PLAN.md` | The original build plan. Stale: says nothing is built (v2 N10) |
| `NETWORK_REFERENCE.md` | `../Runtime manager/NETWORK_REFERENCE.md` | CH1 → CH2 / GovCloud Plus map, limits, endpoints, doc sources, CIDR rules (§7) |
| `NETWORK_SEED_PLAN.md` | `../Runtime manager/NETWORK_SEED_PLAN.md` | staging network seed plan. Partly stale: VPN and TGW moved to Child Group, hybrid server on AWS (see the log) |
| `NETWORK_SEED_LOG.md` | `../Runtime manager/NETWORK_SEED_LOG.md` | What was seeded on staging and AWS, step by step, with what failed |

Not copied (live, change often): the Network rows of `ISSUES.md` and `TEST_TODO.md`. They are listed with their
status in `../NETWORK_PLAN_V2.md` § Existing placeholders and tests.

MuleSoft's own CH1 → CH2 migration pages are summarised, with the gaps against the tool, in `../CH2_MIGRATION_DOCS.md`.

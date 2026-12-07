---
layout: default
title: "Glossary"
nav_order: 9
description: "Terms used in this guide."
---
<!--
  Copyright (c) 2026, Salesforce, Inc.
  SPDX-License-Identifier: Apache-2.0
  For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
-->

{% raw %}
## 14. Glossary

| **Term** | **Meaning** |
| --- | --- |
| **Acknowledge** | Accept a difference between source and target as expected, with a reason, so the object counts as migrated |
| **Blocked** | A plan step that can't run until something else is fixed, e.g. its business group isn't in the target yet |
| **Connected App** | The app in each org that the tool signs in through, created by the org admin |
| **Consolidated report** | Every object in the wave's scope with its current state, plan step and last result |
| **Control plane** | An Anypoint Platform address that an org lives on |
| **Counterpart** | The object in the target paired with a source object |
| **Differs** | The object exists in the target, but compared fields differ, or it has open follow-ups |
| **Follow-up** | A work item for a person: something the tool couldn't do, tracked until resolved |
| **Manual** | A plan step the tool can't do; it becomes a follow-up |
| **Module** | A tab of the tool for one platform area, e.g. Exchange |
| **Org-level** | An object that belongs to the whole org, shown whatever the wave's scope |
| **Org pair** | The source and target orgs a session is signed in to |
| **Out of date** | A plan whose selection, scope or synced data changed after it was built; it must be re-planned |
| **Plan, step** | The plan is the ordered list of steps Execute will run; a step is one object to create or update |
| **Private Space** | The CloudHub 2.0 network a CloudHub 1.0 VPC is recreated as |
| **Run** | One Execute pass over the plan |
| **Scope** | The business groups and environments a wave covers |
| **Snapshot** | The tool's saved copy of both orgs' business groups and environments |
| **Sync** | Reading a module's objects from both orgs into the tool and comparing them |
| **Wave** | A named, saved unit of work: business groups and environments migrated together |
{% endraw %}

/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

import type { FollowUp, WorkspaceModule } from '../../../shared/workspaceTypes'
import { FOLLOW_UP_LABELS, followUpKindLabel } from '../../../shared/followUpLabels'
import { ASSET_STATUS_LABELS, MODULE_CATEGORIES, PLAN_SECTION_LABELS, TABS } from './workspaceView'

// How follow-ups read on the Report, the Overview and the Discover drawer (F12).

export { FOLLOW_UP_LABELS }

export const kindLabel = (f: FollowUp): string => followUpKindLabel(f.reason)

export const tabLabel = (module: WorkspaceModule): string => TABS.find((t) => t.key === module)?.label ?? module

// A step or asset type's plural label: the asset table's, else the plan step type's.
export function typeLabel(module: WorkspaceModule, key: string): string {
  return MODULE_CATEGORIES[module]?.find((c) => c.key === key)?.plural ?? PLAN_SECTION_LABELS[module]?.[key] ?? key
}

// The object's name: its Discover row's (with what it's part of), else the follow-up's own text.
export function followUpName(f: FollowUp): string {
  if (f.category === 'follow_up') return f.whatToDo.split(' — ')[0]
  const d = f.discover
  if (!d?.name) return f.sourceObjectId
  return d.link === 'parent' ? `${d.name} (${typeLabel(f.module, f.category)})` : d.name
}

export const discoverStatusText = (f: FollowUp): string | null =>
  f.discover?.status ? `Discover: ${ASSET_STATUS_LABELS[f.discover.status]}` : null

// How to resolve each kind of follow-up, per tab. Placeholder: to be written per kind.
const HOW_TO_RESOLVE: Partial<Record<WorkspaceModule, Record<string, string>>> = {}

export const howToResolve = (f: FollowUp): string => HOW_TO_RESOLVE[f.module]?.[f.reason] ?? 'To be added.'

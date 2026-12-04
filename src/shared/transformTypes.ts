/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Configuration transformation report (CloudHub 1.0 -> CloudHub 2.0): every change the engine
// made or declined to make, with the old and new value, for customer review and audit.
// Values that are credentials are never recorded: they are masked before they get here.

// auto = applied as is; review = applied, but a person should confirm it; manual = not changed,
// the customer must act.
export type ChangeKind = 'auto' | 'review' | 'manual'

export interface TransformChange {
  app: string
  // Where the value lives, e.g. 'pom.xml › cloudHubDeployment'.
  location: string
  field: string
  oldValue: string | null
  newValue: string | null
  rule: string
  kind: ChangeKind
  note?: string
}

// A value the customer must put into the target's Secrets Manager or build settings themselves.
// Names only; the tool never reads or moves the value.
export interface SecretToPopulate {
  app: string
  name: string
  where: string
}

export interface TransformReport {
  generatedAt: string
  changes: TransformChange[]
  secrets: SecretToPopulate[]
}

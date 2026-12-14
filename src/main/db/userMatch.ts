/*
 * Copyright (c) 2026, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2.0
 * For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */

// Which target user each source user is (USER_ONBOARDING_PLAN.md P4). Pure: the Users sync reads both orgs, the
// identity provider links and the choices made by hand, and this works out the match. Usernames repeat across
// identity providers, so the email alone isn't enough: a federated source user matches a target user with the same
// email on a linked target identity provider; a local one (Anypoint password) matches any target user with that email.

import { providerNameKey } from './repositories/identityProviders'
import type { UserMatchCandidate, UserMatchStatus } from '../../shared/workspaceTypes'

export interface MatchProvider {
  // null when the profile carries no provider id.
  id: string | null
  name: string
  idpUserName: string | null
}

export interface MatchUser {
  id: string
  username: string
  email: string
  name: string
  // Federated profiles only; [] = a local user.
  providers: MatchProvider[]
}

// A source provider's link (Discover's Identity providers card): the target provider, not linked yet, or set to
// "Not in target" by the user.
export type ProviderLink = { kind: 'linked'; id: string | null; name: string } | { kind: 'none' } | { kind: 'not_in_target' }

export interface UserPick {
  // null = "None of these".
  targetUserId: string | null
  by: string
  at: string
}

export interface MatchResult {
  // unmatched: no target user; the sync decides between invited and pending.
  status: 'matched' | 'unmatched' | UserMatchStatus
  target: MatchUser | null
  // Every target user with the same email.
  candidates: MatchUser[]
  byHand: { by: string; at: string; none: boolean } | null
  heldBy: string | null
  detail: string | null
}

export const candidateOf = (u: MatchUser): UserMatchCandidate => ({
  id: u.id,
  username: u.username,
  email: u.email,
  name: u.name,
  identityProviders: u.providers.map((p) => p.name)
})

const lower = (s: string): string => s.trim().toLowerCase()
const list = (names: string[]): string => [...new Set(names)].join(', ')

function onProvider(target: MatchUser, link: { id: string | null; name: string }): MatchProvider | undefined {
  return target.providers.find((p) => (link.id && p.id ? p.id === link.id : providerNameKey(p.name) === providerNameKey(link.name)))
}

// Narrows to the one whose username, then whose sign-in name at the identity provider, is the source user's.
function tieBreak(source: MatchUser, fits: MatchUser[], idpNames: (t: MatchUser) => string[]): MatchUser[] {
  if (fits.length < 2) return fits
  const byUsername = fits.filter((t) => lower(t.username) === lower(source.username))
  if (byUsername.length === 1) return byUsername
  const narrowed = byUsername.length > 1 ? byUsername : fits
  const sourceIdpNames = new Set(source.providers.map((p) => p.idpUserName && lower(p.idpUserName)).filter(Boolean))
  const byIdpName = narrowed.filter((t) => idpNames(t).some((n) => sourceIdpNames.has(lower(n))))
  return byIdpName.length === 1 ? byIdpName : narrowed
}

function matchOne(source: MatchUser, sameEmail: MatchUser[], linkOf: (p: MatchProvider) => ProviderLink): MatchResult {
  const base = { candidates: sameEmail, byHand: null, heldBy: null }
  const links = source.providers.map((p) => ({ p, link: linkOf(p) }))
  const linked = links.flatMap(({ p, link }) => (link.kind === 'linked' ? [{ p, link }] : []))
  const notInTarget = links.filter(({ link }) => link.kind === 'not_in_target').map(({ p }) => p.name)
  const notLinked = links.filter(({ link }) => link.kind === 'none').map(({ p }) => p.name)
  const local = source.providers.length === 0

  let fits: MatchUser[]
  let idpNames: (t: MatchUser) => string[]
  if (local) {
    const localTargets = sameEmail.filter((t) => t.providers.length === 0)
    fits = localTargets.length > 0 ? localTargets : sameEmail
    idpNames = (t) => t.providers.map((p) => p.idpUserName ?? '').filter(Boolean)
  } else {
    fits = sameEmail.filter((t) => linked.some(({ link }) => onProvider(t, link)))
    idpNames = (t) => linked.map(({ link }) => onProvider(t, link)?.idpUserName ?? '').filter(Boolean)
  }

  if (fits.length === 0) {
    // Nobody is invited by mistake: with no linked provider the user is settled by hand.
    if (!local && linked.length === 0) {
      const parts = [
        notLinked.length > 0 && `isn't linked to a target identity provider yet (${list(notLinked)})`,
        notInTarget.length > 0 && `is set to Not in target (${list(notInTarget)})`
      ].filter(Boolean)
      return {
        ...base,
        status: 'idp_not_linked',
        target: null,
        detail: `Its identity provider ${parts.join(', and ')}. Link it on Discover's Identity providers card and sync Users again, or choose "None of these" in the details to invite the user anyway.`
      }
    }
    if (sameEmail.length > 0) {
      const theirs = list(sameEmail.flatMap((t) => (t.providers.length ? t.providers.map((p) => p.name) : ['Anypoint password'])))
      const wanted = list(linked.map(({ link }) => link.name))
      return {
        ...base,
        status: 'idp_mismatch',
        target: null,
        detail: `The target has a user with this email, but signing in with ${theirs}, not ${wanted}. Choose the target user in the details if it's the same person, or "None of these" to invite a new one.`
      }
    }
    return { ...base, status: 'unmatched', target: null, detail: null }
  }

  const narrowed = tieBreak(source, fits, idpNames)
  if (narrowed.length > 1) {
    return {
      ...base,
      status: 'ambiguous',
      target: null,
      detail: `${narrowed.length} target users have this email (${list(narrowed.map((t) => t.username))}). Choose the right one in the details.`
    }
  }
  return { ...base, status: 'matched', target: narrowed[0], detail: null }
}

// Each source user's match, by source user id. A choice made by hand wins while its target user still exists; then
// one target user goes to one source user: the hand choice, else the one with the same username, else none of them.
export function matchUsers(
  sources: MatchUser[],
  targets: MatchUser[],
  linkOf: (p: MatchProvider) => ProviderLink,
  picks: Map<string, UserPick>
): Map<string, MatchResult> {
  const targetsByEmail = new Map<string, MatchUser[]>()
  for (const t of targets) if (t.email) targetsByEmail.set(lower(t.email), [...(targetsByEmail.get(lower(t.email)) ?? []), t])
  const targetById = new Map(targets.map((t) => [t.id, t]))

  const results = new Map<string, MatchResult>()
  const sourceById = new Map(sources.map((s) => [s.id, s]))
  for (const source of sources) {
    const sameEmail = source.email ? targetsByEmail.get(lower(source.email)) ?? [] : []
    const pick = picks.get(source.id)
    const picked = pick?.targetUserId ? targetById.get(pick.targetUserId) : undefined
    if (pick && (pick.targetUserId === null || picked)) {
      results.set(source.id, {
        status: picked ? 'matched' : 'unmatched',
        target: picked ?? null,
        candidates: sameEmail,
        byHand: { by: pick.by, at: pick.at, none: !picked },
        heldBy: null,
        detail: null
      })
      continue
    }
    results.set(source.id, matchOne(source, sameEmail, linkOf))
  }

  const claims = new Map<string, string[]>()
  for (const [sourceId, r] of results) if (r.target) claims.set(r.target.id, [...(claims.get(r.target.id) ?? []), sourceId])
  for (const [targetId, sourceIds] of claims) {
    if (sourceIds.length < 2) continue
    const target = targetById.get(targetId)!
    const byHand = sourceIds.filter((id) => results.get(id)!.byHand)
    const sameUsername = sourceIds.filter((id) => lower(sourceById.get(id)!.username) === lower(target.username))
    const keeper = byHand.length === 1 ? byHand[0] : byHand.length === 0 && sameUsername.length === 1 ? sameUsername[0] : null
    for (const id of sourceIds) {
      if (id === keeper) continue
      const r = results.get(id)!
      // A hand choice keeps its target (saving refuses a second one); only automatic matches give way.
      if (r.byHand) continue
      const others = sourceIds.filter((o) => o !== id).map((o) => sourceById.get(o)!.username)
      results.set(id, {
        ...r,
        status: 'conflict',
        target: null,
        byHand: null,
        heldBy: keeper ? sourceById.get(keeper)!.username : null,
        detail: keeper
          ? `Target user ${target.username} is already the match for source user ${sourceById.get(keeper)!.username}. Choose another target user in the details, or "None of these" to invite a new one.`
          : `Target user ${target.username} fits ${sourceIds.length} source users (this one and ${list(others)}). Choose which one it is in the details.`
      })
    }
  }
  return results
}

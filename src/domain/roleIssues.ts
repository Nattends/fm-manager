import { defaultRoleFor } from './defaultRoles'
import { patchShape, phaseSlots, resolveRole } from './lineup'
import { positionAt } from './pitch'
import type { Position } from './positions'
import { rateRole } from './rating'
import { roleFits, roleRule, type RoleRule } from './roleRules'
import type { Phase, Player, RoleDefinition, TacticSlot } from './types'

/** Rôle d'une tactique que FM27 ne propose pas à cette place. */
export interface RoleIssue {
  slotId: string
  phase: Phase
  position: Position
  role: RoleDefinition
  rule: RoleRule
}

export function roleIssues(slots: TacticSlot[], roles: RoleDefinition[]): RoleIssue[] {
  return (['ip', 'oop'] as const).flatMap((phase) => {
    const view = phaseSlots(slots, phase)
    return view.flatMap((s) => {
      const position = positionAt(s.row, s.col)
      if (!position) return []
      const role = resolveRole(s.roleId, roles, position, phase)
      const rule = roleRule(role, s, view, phase)
      return rule ? [{ slotId: s.slotId, phase, position, role, rule }] : []
    })
  })
}

/**
 * Remplace les rôles que FM27 ne propose pas par le mieux noté des rôles possibles pour le joueur placé, ou par le
 * rôle par défaut du poste s'il n'y a personne. Les cases et les autres rôles ne changent pas.
 */
export function fixRoles(slots: TacticSlot[], players: Player[], roles: RoleDefinition[]): TacticSlot[] {
  let next = slots
  for (const { slotId, phase, position } of roleIssues(slots, roles)) {
    const view = phaseSlots(slots, phase)
    const slot = view.find((s) => s.slotId === slotId)!
    const player = players.find((p) => p.id === slot.lockedPlayerId)
    const best = player && roles
      .filter((r) => roleFits(r, position, phase) && !roleRule(r, slot, view, phase))
      .map((r) => ({ id: r.id, score: rateRole(player, r, position).score }))
      .reduce<{ id: string; score: number } | null>((a, b) => (a && a.score >= b.score ? a : b), null)
    next = patchShape(next, phase, slotId, { roleId: best?.id ?? defaultRoleFor(position, phase) })
  }
  return next
}

/** Pressing Defensive Midfielder et Pressing Central Midfielder ensemble sans ballon. */
export function hasPressingClash(slots: TacticSlot[]): boolean {
  const ids = new Set(slots.map((s) => s.oop.roleId))
  return ids.has('fm-pressing-defensive-midfielder') && ids.has('fm-pressing-central-midfielder')
}
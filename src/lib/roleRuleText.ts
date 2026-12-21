import { rolePositions, type RoleRule } from '@/domain/roleRules'
import type { Phase, RoleDefinition } from '@/domain/types'
import type { useI18n } from '@/i18n'

/** Raison pour laquelle FM27 ne propose pas un rôle à une place. */
export function roleRuleText(t: ReturnType<typeof useI18n>['t'], role: RoleDefinition, rule: RoleRule, phase: Phase): string {
  if (rule !== 'position') return t.tactic.roleRules[rule]
  const positions = rolePositions(role, phase)
  if (!positions) return t.tactic.roleOtherPhase[role.phase!]
  return t.tactic.roleOnlyFor(positions.map((p) => t.positions[p]).join(' / '))
}

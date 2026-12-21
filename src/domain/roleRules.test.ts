import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES } from './defaultRoles'
import { FORMATIONS, getFormation } from './formations'
import { defaultTacticSlots, moveSlot, patchShape, phaseSlots } from './lineup'
import { demoSquad } from './demoSquad'
import { fixRoles, hasPressingClash, roleIssues } from './roleIssues'
import { roleRule } from './roleRules'
import { optimizeTactic } from './tacticOptimizer'
import type { Phase, Player } from './types'

const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === `fm-${id}`)!
const rule = (formation: string, slotId: string, id: string, phase: Phase) => {
  const { slots } = getFormation(formation)
  return roleRule(role(id), slots.find((s) => s.id === slotId)!, slots, phase)
}
const squad: Player[] = demoSquad().map((p, i) => ({ ...p, id: i + 1, clubId: 1, photo: null, photoLookup: null }))

describe('roleRule', () => {
  it('Pressing Defensive Midfielder : deux milieux défensifs, jamais au poste de MC', () => {
    expect(rule('4-3-3', 'dm', 'pressing-defensive-midfielder', 'oop')).toBe('two_dm')
    expect(rule('4-2-3-1', 'dml', 'pressing-defensive-midfielder', 'oop')).toBeNull()
    expect(rule('4-3-3', 'mcl', 'pressing-defensive-midfielder', 'oop')).toBe('position')
    expect(rule('4-3-3', 'mcl', 'pressing-central-midfielder', 'oop')).toBeNull()
  })

  it('les autres conditions de forme', () => {
    expect(rule('4-3-3', 'dm', 'box-to-box-midfielder', 'ip')).toBe('two_dm')
    expect(rule('4-3-3', 'dcl', 'wide-centre-back', 'ip')).toBe('back_three')
    expect(rule('3-5-2', 'dcl', 'wide-centre-back', 'ip')).toBeNull()
    expect(rule('3-5-2', 'dc', 'wide-centre-back', 'ip')).toBe('back_three')
    expect(rule('4-3-3', 'st', 'splitting-outlet-centre-forward', 'oop')).toBe('two_st')
    expect(rule('4-4-2', 'stl', 'splitting-outlet-centre-forward', 'oop')).toBeNull()
    expect(rule('4-2-3-1', 'amc', 'splitting-outlet-attacking-midfielder', 'oop')).toBe('two_amc')
    expect(rule('5-3-2', 'mc', 'wide-central-midfielder', 'ip')).toBe('side_mc')
    expect(rule('5-3-2', 'mcl', 'wide-central-midfielder', 'ip')).toBeNull()
  })

  it('refuse un rôle de l’autre phase, jamais un rôle créé par l’utilisateur', () => {
    expect(rule('4-3-3', 'dm', 'screening-defensive-midfielder', 'ip')).toBe('position')
    const { slots } = getFormation('4-3-3')
    expect(roleRule({ ...role('poacher'), id: 'mine' }, slots[1], slots, 'oop')).toBeNull()
  })
})

describe('rôles d’une tactique', () => {
  it('les formations par défaut n’ont que des rôles possibles', () => {
    for (const f of FORMATIONS) expect(roleIssues(defaultTacticSlots(f), DEFAULT_ROLES), f.id).toEqual([])
  })

  it('signale puis remplace les rôles impossibles, sans toucher aux autres', () => {
    const base = defaultTacticSlots(getFormation('4-3-3')).map((s, i) => ({ ...s, lockedPlayerId: i % 2 ? squad[i].id : null }))
    let slots = patchShape(base, 'oop', 'dm', { roleId: 'fm-pressing-defensive-midfielder' })
    slots = patchShape(slots, 'ip', 'dm', { roleId: 'fm-box-to-box-midfielder' })
    slots = patchShape(slots, 'oop', 'mcl', { roleId: 'fm-pressing-defensive-midfielder' })
    expect(roleIssues(slots, DEFAULT_ROLES).map((i) => [i.slotId, i.phase, i.rule])).toEqual([
      ['dm', 'ip', 'two_dm'], ['dm', 'oop', 'two_dm'], ['mcl', 'oop', 'position'],
    ])
    const fixed = fixRoles(slots, squad, DEFAULT_ROLES)
    expect(roleIssues(fixed, DEFAULT_ROLES)).toEqual([])
    for (const [i, s] of fixed.entries()) if (s.slotId !== 'dm' && s.slotId !== 'mcl') expect(s).toEqual(base[i])
  })

  it('une carte déplacée ne garde pas un rôle que la nouvelle forme ne propose pas', () => {
    const slots = patchShape(defaultTacticSlots(getFormation('5-3-2')), 'ip', 'mcl', { roleId: 'fm-wide-central-midfielder' })
    // mcl prend la place du milieu axial
    const moved = moveSlot(slots, 'mcl', 2, 2, DEFAULT_ROLES)
    expect(moved.find((s) => s.slotId === 'mcl')!.roleId).toBe('fm-central-midfielder')
  })

  it('la tactique optimale ne propose que des rôles possibles', () => {
    // effectifs différents : un schéma différent peut gagner
    for (const pool of [squad, squad.slice(4), squad.filter((p) => !p.positions.AML), squad.filter((p) => !p.positions.DM), []]) {
      const { slots } = optimizeTactic(pool, DEFAULT_ROLES)
      expect(roleIssues(slots, DEFAULT_ROLES)).toEqual([])
      expect(hasPressingClash(slots)).toBe(false)
    }
  })

  it('deux lignes de pressing : repérées sans ballon', () => {
    let slots = defaultTacticSlots(getFormation('4-3-3'))
    slots = patchShape(slots, 'oop', 'dm', { roleId: 'fm-pressing-defensive-midfielder' })
    expect(hasPressingClash(slots)).toBe(false)
    slots = patchShape(slots, 'oop', 'mcl', { roleId: 'fm-pressing-central-midfielder' })
    expect(hasPressingClash(slots)).toBe(true)
    expect(phaseSlots(slots, 'ip')).toEqual(slots)
  })
})

import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES } from './defaultRoles'
import { FORMATIONS, getFormation } from './formations'
import { defaultTacticSlots, moveSlot, patchShape, phaseSlots } from './lineup'
import { demoSquad } from './demoSquad'
import { fixRoles, roleIssues } from './roleIssues'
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
    expect(rule('4-3-3', 'dm', 'box-to-box-midfielder', 'ip')).toBe('pair_dm')
    expect(rule('4-3-3', 'dcl', 'wide-centre-back', 'ip')).toBe('back_three')
    expect(rule('3-5-2', 'dcl', 'wide-centre-back', 'ip')).toBeNull()
    expect(rule('3-5-2', 'dc', 'wide-centre-back', 'ip')).toBe('back_three')
    expect(rule('4-3-3', 'st', 'splitting-outlet-centre-forward', 'oop')).toBe('pair_st')
    expect(rule('4-4-2', 'stl', 'splitting-outlet-centre-forward', 'oop')).toBeNull()
    expect(rule('4-2-3-1', 'amc', 'splitting-outlet-attacking-midfielder', 'oop')).toBe('pair_amc')
    expect(rule('5-3-2', 'mc', 'wide-central-midfielder', 'ip')).toBe('side_mc')
    expect(rule('5-3-2', 'mcl', 'wide-central-midfielder', 'ip')).toBeNull()
  })

  /** Relevé dans FM27 (22/12/2026) : rôles sans ou avec ballon proposés à une case, hors rôle de base. */
  const offered = (cells: { row: number; col: number }[], phase: Phase, base: string) => DEFAULT_ROLES
    .filter((r) => !roleRule(r, cells[0], cells, phase) && r.id !== `fm-${base}${phase === 'oop' ? '-oop' : ''}`).map((r) => r.name).sort()
  const line = (row: number, ...cols: number[]) => cols.map((col) => ({ row, col }))

  it('listes relevées dans le jeu', () => {
    const oopDm = (...cols: number[]) => offered(line(3, ...cols), 'oop', 'defensive-midfielder').map((n) => n.replace(' Defensive Midfielder', ''))
    expect(oopDm(1, 3)).toEqual(['Dropping', 'Pressing', 'Screening', 'Wide Covering'])
    expect(oopDm(1)).toEqual(['Dropping', 'Screening', 'Wide Covering'])
    expect(oopDm(2)).toEqual(['Dropping', 'Screening'])
    expect(oopDm(2, 1, 3)).toContain('Pressing')
    const ipDm = ['Deep-Lying Playmaker', 'Half-Back']
    expect(offered(line(3, 2), 'ip', 'defensive-midfielder')).toEqual(ipDm)
    expect(offered(line(3, 2, 1, 3), 'ip', 'defensive-midfielder')).toEqual(ipDm)
    expect(offered(line(3, 1, 3), 'ip', 'defensive-midfielder')).toContain('Box-to-Box Midfielder')
    expect(offered(line(2, 2, 1, 3), 'oop', 'central-midfielder')).toEqual(['Pressing Central Midfielder', 'Screening Central Midfielder'])
    expect(offered(line(0, 2, 1, 3), 'oop', 'centre-forward')).toEqual(['Central Outlet Centre Forward', 'Tracking Centre Forward'])
    expect(offered(line(1, 2), 'oop', 'attacking-midfielder')).toEqual(['Central Outlet Attacking Midfielder', 'Tracking Attacking Midfielder'])
  })

  it('rôles de base sans ballon : leur version sans ballon, à leurs postes', () => {
    expect(rule('4-3-3', 'dcl', 'centre-back-oop', 'oop')).toBeNull()
    expect(rule('4-3-3', 'aml', 'winger-oop', 'oop')).toBeNull()
    expect(rule('4-4-2', 'ml', 'winger-oop', 'oop')).toBe('position')
    expect(rule('4-4-2', 'ml', 'wide-midfielder-oop', 'oop')).toBeNull()
    expect(rule('4-4-2', 'ml', 'wide-midfielder', 'oop')).toBe('position')
    expect(rule('4-3-3', 'dl', 'wing-back-oop', 'oop')).toBe('position')
    expect(rule('4-3-3', 'dcl', 'ball-playing-centre-back', 'oop')).toBe('position')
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
      ['dm', 'ip', 'pair_dm'], ['dm', 'oop', 'two_dm'], ['mcl', 'oop', 'position'],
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

  it('sans ballon, un rôle de base suit la carte ou reprend le rôle par défaut sans ballon', () => {
    const view = phaseSlots(patchShape(defaultTacticSlots(getFormation('4-3-3')), 'oop', 'mcl', { roleId: 'fm-central-midfielder-oop' }), 'oop')
    const role = (row: number, col: number) => moveSlot(view, 'mcl', row, col, DEFAULT_ROLES, 'oop').find((s) => s.slotId === 'mcl')!.roleId
    expect(role(2, 2)).toBe('fm-central-midfielder-oop')
    expect(role(3, 1)).toBe('fm-screening-defensive-midfielder')
  })

  it('la tactique optimale ne propose que des rôles possibles', () => {
    // effectifs différents : un schéma différent peut gagner
    for (const pool of [squad, squad.slice(4), squad.filter((p) => !p.positions.AML), squad.filter((p) => !p.positions.DM), []]) {
      const { slots } = optimizeTactic(pool, DEFAULT_ROLES)
      expect(roleIssues(slots, DEFAULT_ROLES)).toEqual([])
    }
  })
})

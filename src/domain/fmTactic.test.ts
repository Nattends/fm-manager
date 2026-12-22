import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES } from './defaultRoles'
import { encodeFmTactic } from './fmTactic'
import { FORMATIONS, getFormation } from './formations'
import { defaultTacticSlots, patchShape } from './lineup'
import { positionAt } from './pitch'
import { DEFAULT_TEAM_INSTRUCTIONS, PLAYER_INSTRUCTION_DEFS, type TeamInstructions } from './tacticInstructions'
import type { RoleDefinition, TacticSlot } from './types'

interface Rec { mask: number; role: bigint; instructions: bigint; selected: bigint }

/** Relit le contenu écrit, en consommant chaque octet. */
function decode(body: Uint8Array) {
  const v = new DataView(body.buffer)
  let o = 0
  const hex = (n: number) => { o += n; return [...body.subarray(o - n, o)].map((b) => b.toString(16).padStart(2, '0')).join('') }
  const u32 = () => { o += 4; return v.getUint32(o - 4, true) }
  const u64 = () => { o += 8; return v.getBigUint64(o - 8, true) }
  expect(hex(12)).toBe('00'.repeat(12))
  const settings = hex(6)
  const team = hex(12)
  expect(hex(1)).toBe('ff')
  expect(u32()).toBe(6)
  expect(new TextDecoder().decode(body.subarray(o, o + 10))).toBe('CustomLLUN')
  o += 10
  const record = (): Rec => {
    expect(hex(3)).toBe('440002')
    const mask = u32()
    expect(hex(3)).toBe('000101')
    const options = u32()
    let option = 0n
    let instructions = 0n
    if (options) {
      expect(options).toBe(1)
      option = u64()
      expect(hex(3)).toBe('020202')
      instructions = u64()
      expect(instructions).not.toBe(0n)
      expect(hex(5)).toBe('ff00000000')
    }
    expect(u32()).toBe(0)
    const selected = u64()
    const role = selected & ~0xe00000n
    if (options) expect(option).toBe(role)
    return { mask, role, instructions, selected }
  }
  const slots = Array.from({ length: 11 }, (_, i) => {
    const ip = record()
    const oop = record()
    expect(hex(1)).toBe(i.toString(16).padStart(2, '0'))
    return { ip, oop }
  })
  expect(hex(1)).toBe('00')
  expect(u32()).toBe(1)
  expect(hex(187)).toBe('00'.repeat(187))
  expect(o).toBe(body.length)
  return { mentality: Number.parseInt(settings.slice(4, 6), 16), settings, team, slots }
}

const team = (patch: Partial<TeamInstructions>) => ({ team: { ...DEFAULT_TEAM_INSTRUCTIONS, ...patch } })
const CELLS = [0, 1, 2, 3, 4, 5].flatMap((row) => [2, 1, 3, 0, 4].map((col) => ({ row, col })))
const base = () => defaultTacticSlots(getFormation('4-3-3'))

describe('export d’une tactique vers FM27', () => {
  it('écrit les postes, les rôles et les devoirs des deux phases', () => {
    let slots = base()
    slots = patchShape(slots, 'oop', 'st', { row: 1, col: 3, roleId: 'fm-tracking-attacking-midfielder' })
    const { body, notices } = encodeFmTactic(slots, DEFAULT_ROLES)
    const t = decode(body)
    expect(notices).toEqual([])
    // gardien, puis défense de droite à gauche
    expect(t.slots.slice(0, 5).map((s) => s.ip.mask)).toEqual([1, 4, 0x200010, 0x100010, 8])
    expect(t.slots[10].ip).toMatchObject({ mask: 0x4000, role: 2048n, selected: 2048n | 0x800000n })
    expect(t.slots[10].oop).toMatchObject({ mask: 0x202000, role: 2147483648n, selected: 2147483648n | 0x200000n })
  })

  it('connaît tous les rôles de l’appli, avec un code différent pour chacun', () => {
    for (const phase of ['ip', 'oop'] as const) {
      const roles = DEFAULT_ROLES.filter((r) => r.phase === phase)
      const codes = roles.map((role) => {
        const cell = CELLS.find((c) => positionAt(c.row, c.col) === role.positions[0])!
        // le même poste onze fois : seul le code du rôle compte ici
        const slots = base().map((s) => (phase === 'ip' ? { ...s, ...cell, roleId: role.id } : { ...s, oop: { ...cell, roleId: role.id } }))
        const { body, notices } = encodeFmTactic(slots, DEFAULT_ROLES)
        expect(notices.filter((n) => n.kind === 'role_replaced' && n.phase === phase), role.id).toEqual([])
        return decode(body).slots[0][phase].role
      })
      expect(new Set(codes).size).toBe(roles.length)
    }
  })
  it('écrit chaque formation prédéfinie avec 11 places différentes', () => {
    for (const f of FORMATIONS) {
      const t = decode(encodeFmTactic(defaultTacticSlots(getFormation(f.id)), DEFAULT_ROLES).body)
      expect(new Set(t.slots.map((s) => s.ip.mask)).size, f.id).toBe(11)
      expect(new Set(t.slots.map((s) => s.oop.mask)).size, f.id).toBe(11)
    }
  })

  // Consignes d'équipe des styles prédéfinis du jeu : mêmes octets que ses propres fichiers. Les bits que l'interface
  // de FM27 ne montre pas (33, 74, 75) sont retirés.
  it('écrit les consignes d’équipe comme le jeu', () => {
    const presets: [string, Partial<TeamInstructions>][] = [
      ['800000000840502262900000', { // gegenpress
        tempo: 'much_higher', attackingWidth: 'narrower', timeWasting: 'standard', buildUpStrategy: 'play_through_press',
        attackingTransition: 'counter', inTransitionLost: 'counter_press', gkDistribution: 'centre_backs', lineOfEngagement: 'high_press',
        defensiveLine: 'higher', defensiveLineAction: 'step_up_more', triggerPress: 'much_more_often', preventShortGk: true,
      }],
      ['240100000084408404210000', { // contre direct
        timeWasting: 'never',
        passingDirectness: 'more_direct', tempo: 'higher', buildUpStrategy: 'bypass_press', passReception: 'pass_into_space',
        attackingTransition: 'counter', gkSpeed: 'distribute_quickly', lineOfEngagement: 'low_block', defensiveLine: 'lower',
        defensiveLineAction: 'drop_off_more', triggerPress: 'more_often', tackling: 'get_stuck_in',
      }],
      ['040000031080444004000200', { // jeu sur les ailes
        timeWasting: 'never',
        passingDirectness: 'more_direct', tempo: 'higher', attackingWidth: 'much_wider', progressThrough: 'both_flanks',
        supportingRuns: 'overlap_both', attackingTransition: 'counter', gkDistribution: 'full_backs', triggerPress: 'more_often',
        midBlockTrap: 'trap_outside',
      }],
    ]
    for (const [bytes, t] of presets) expect(decode(encodeFmTactic(base(), DEFAULT_ROLES, team(t)).body).team).toBe(bytes)
  })

  it('écrit la mentalité', () => {
    expect(decode(encodeFmTactic(base(), DEFAULT_ROLES).body).mentality).toBe(4)
    expect(decode(encodeFmTactic(base(), DEFAULT_ROLES, team({ mentality: 'very_attacking' })).body).settings).toBe('040207070203')
  })

  it('écrit chaque consigne individuelle dans sa phase', () => {
    const slots: TacticSlot[] = base().map((s) => (s.slotId === 'st'
      ? { ...s, instructions: ['roam_from_position', 'shoot_more_often', 'tackle_harder'] } : s))
    const st = decode(encodeFmTactic(slots, DEFAULT_ROLES).body).slots[10]
    expect(st.ip.instructions).toBe((1n << 24n) | (1n << 18n))
    expect(st.oop.instructions).toBe(1n << 31n)
    // toutes ont un code
    for (const d of PLAYER_INSTRUCTION_DEFS) {
      const { body } = encodeFmTactic(base().map((s) => ({ ...s, instructions: [d.key] })), DEFAULT_ROLES)
      const t = decode(body)
      expect(t.slots.some((s) => s[d.phase].instructions !== 0n), d.key).toBe(true)
      expect(t.slots.every((s) => s[d.phase === 'ip' ? 'oop' : 'ip'].instructions === 0n), d.key).toBe(true)
    }
  })

  it('signale ce que FM27 ne peut pas reprendre', () => {
    const mine: RoleDefinition = { id: 'mine', name: 'Mine', positions: ['ST'], weights: {} }
    const roles = [...DEFAULT_ROLES, mine]
    let slots = patchShape(base(), 'ip', 'st', { roleId: 'mine' })
    slots = patchShape(slots, 'oop', 'dm', { roleId: 'fm-pressing-defensive-midfielder' })
    const { body, notices } = encodeFmTactic(slots, roles, team({
      gkDistribution: 'short', finalThirdDribbling: 'dribble_less', progressionDribbling: 'run_at_defence',
      highPressTrap: 'balanced', midBlockTrap: 'trap_inside',
    }))
    expect(notices).toEqual([
      { kind: 'gk_short' },
      { kind: 'single_setting', field: 'dribbling', used: 'dribble_less' },
      { kind: 'role_rule', phase: 'oop', position: 'DM', roleId: 'fm-pressing-defensive-midfielder' },
      { kind: 'role_replaced', phase: 'ip', position: 'ST', roleId: 'mine', usedId: 'fm-centre-forward' },
    ])
    expect(decode(body).slots[10].ip.role).toBe(2048n)
  })
})

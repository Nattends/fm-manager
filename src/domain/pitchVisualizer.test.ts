import { describe, expect, it } from 'vitest'
import { FM_ROLES } from './fmRoles'
import { getFormation } from './formations'
import { defaultTacticSlots } from './lineup'
import {
  PITCH_ZONES,
  ROLE_PROFILES,
  clampBall,
  computeDynamicPositions,
  zoneForBall,
} from './pitchVisualizer'
import {
  DEFAULT_TEAM_INSTRUCTIONS,
  type PlayerInstructionKey,
  type TacticInstructions,
  type TeamInstructions,
} from './tacticInstructions'
import type { TacticSlot } from './types'

function makeSlots(formationId = '4-3-3'): TacticSlot[] {
  return defaultTacticSlots(getFormation(formationId))
}

function withTeam(patch: Partial<TeamInstructions>): TacticInstructions {
  return { team: { ...DEFAULT_TEAM_INSTRUCTIONS, ...patch } }
}

function patchSlotRole(
  slots: TacticSlot[],
  slotId: string,
  phase: 'ip' | 'oop',
  roleId: string,
): TacticSlot[] {
  return slots.map((s) => {
    if (s.slotId !== slotId) return s
    return phase === 'ip' ? { ...s, roleId } : { ...s, oop: { ...s.oop, roleId } }
  })
}

function patchSlotInstructions(
  slots: TacticSlot[],
  slotId: string,
  instructions: PlayerInstructionKey[],
): TacticSlot[] {
  return slots.map((s) => (s.slotId === slotId ? { ...s, instructions } : s))
}

function byId(snap: ReturnType<typeof computeDynamicPositions>, slotId: string) {
  const p = snap.players.find((pl) => pl.slotId === slotId)
  if (!p) throw new Error(`Missing player ${slotId}`)
  return p
}

describe('pitchVisualizer', () => {
  it('couvre les 79 rôles FM26/27 dans ROLE_PROFILES', () => {
    const missing = FM_ROLES.filter((r) => !(r.id in ROLE_PROFILES)).map((r) => r.id)
    expect(missing).toEqual([])
  })

  it('classe les 9 zones tactiques et borne la position du ballon', () => {
    expect(PITCH_ZONES).toHaveLength(9)
    expect(zoneForBall({ x: 18, y: 18 })).toEqual({ third: 'attacking', lane: 'left' })
    expect(zoneForBall({ x: 50, y: 50 })).toEqual({ third: 'middle', lane: 'centre' })
    expect(zoneForBall({ x: 82, y: 82 })).toEqual({ third: 'defensive', lane: 'right' })
    expect(clampBall({ x: -10, y: 120 })).toEqual({ x: 5, y: 95 })
    expect(clampBall({ x: Number.NaN, y: Number.POSITIVE_INFINITY })).toEqual({ x: 50, y: 50 })
  })

  it('reste continu, sans NaN et strictement dans les bornes du terrain', () => {
    const slots = makeSlots('4-2-3-1')
    for (const phase of ['ip', 'oop'] as const) {
      let prev = computeDynamicPositions(slots, phase, { x: 18, y: 82 })
      for (let step = 1; step <= 20; step++) {
        const t = step / 20
        const next = computeDynamicPositions(slots, phase, { x: 18 + t * 64, y: 82 - t * 64 })
        for (const p of next.players) {
          expect(Number.isFinite(p.x)).toBe(true)
          expect(Number.isFinite(p.y)).toBe(true)
          expect(Number.isFinite(p.shiftDistance)).toBe(true)
          expect(p.x).toBeGreaterThanOrEqual(6)
          expect(p.x).toBeLessThanOrEqual(94)
          expect(p.y).toBeGreaterThanOrEqual(6)
          expect(p.y).toBeLessThanOrEqual(95)

          const prevP = byId(prev, p.slotId)
          // Un petit déplacement du ballon ne doit pas provoquer de saut brutal.
          const delta = Math.hypot(p.x - prevP.x, p.y - prevP.y)
          expect(delta).toBeLessThan(12)
        }
        prev = next
      }
    }
  })

  it('distingue IP et OOP : bloc OOP plus compact et plus décalé vers le ballon', () => {
    const slots = makeSlots('4-3-3')
    const ball = { x: 82, y: 50 }
    const ip = computeDynamicPositions(slots, 'ip', ball)
    const oop = computeDynamicPositions(slots, 'oop', ball)

    const avgX = (snap: typeof ip) => {
      const out = snap.players.filter((p) => p.position !== 'GK')
      return out.reduce((acc, p) => acc + p.x, 0) / out.length
    }

    expect(oop.metrics.width).toBeLessThan(ip.metrics.width)
    expect(avgX(oop)).toBeGreaterThan(avgX(ip))
    expect(ip.players.some((p) => p.isBallHolder)).toBe(true)
    expect(oop.players.some((p) => p.isPressing)).toBe(true)
    expect(ip.players.some((p) => p.isPressing)).toBe(false)
    expect(oop.players.some((p) => p.isBallHolder)).toBe(false)
  })

  it('élargit le bloc IP avec much_wider par rapport à much_narrower', () => {
    const slots = makeSlots('4-3-3')
    const narrow = computeDynamicPositions(slots, 'ip', { x: 50, y: 50 }, withTeam({ attackingWidth: 'much_narrower' }))
    const wide = computeDynamicPositions(slots, 'ip', { x: 50, y: 50 }, withTeam({ attackingWidth: 'much_wider' }))
    expect(wide.metrics.width).toBeGreaterThan(narrow.metrics.width + 12)
  })

  it('fait monter le bloc avec le ballon en IP et avec le pressing haut en OOP', () => {
    const slots = makeSlots('4-2-3-1')
    const buildup = computeDynamicPositions(slots, 'ip', { x: 50, y: 82 })
    const finalThird = computeDynamicPositions(slots, 'ip', { x: 50, y: 18 })
    expect(finalThird.metrics.defensiveLineY).toBeLessThan(buildup.metrics.defensiveLineY - 12)
    expect(finalThird.metrics.engagementLineY).toBeLessThan(buildup.metrics.engagementLineY)

    const lowBlock = computeDynamicPositions(
      slots,
      'oop',
      { x: 50, y: 50 },
      withTeam({ defensiveLine: 'much_lower', lineOfEngagement: 'low_block' }),
    )
    const highPress = computeDynamicPositions(
      slots,
      'oop',
      { x: 50, y: 50 },
      withTeam({ defensiveLine: 'much_higher', lineOfEngagement: 'high_press' }),
    )
    expect(highPress.metrics.defensiveLineY).toBeLessThan(lowBlock.metrics.defensiveLineY - 10)
    expect(highPress.metrics.engagementLineY).toBeLessThan(lowBlock.metrics.engagementLineY - 10)
  })

  it('respecte les comportements spécifiques des rôles FM26/27', () => {
    // 1. Half-Back décroche entre les défenseurs centraux en relance.
    const hbSlots = patchSlotRole(makeSlots('4-3-3'), 'dm', 'ip', 'fm-half-back')
    const dmSlots = patchSlotRole(makeSlots('4-3-3'), 'dm', 'ip', 'fm-defensive-midfielder')
    const hbSnap = computeDynamicPositions(hbSlots, 'ip', { x: 50, y: 82 })
    const dmSnap = computeDynamicPositions(dmSlots, 'ip', { x: 50, y: 82 })
    expect(byId(hbSnap, 'dm').y).toBeGreaterThan(byId(dmSnap, 'dm').y + 8)

    // 2. Inside Wing-Back rentre dans l'axe par rapport au Wing-Back.
    const iwbSlots = patchSlotRole(makeSlots('4-3-3'), 'dl', 'ip', 'fm-inside-wing-back')
    const wbSlots = patchSlotRole(makeSlots('4-3-3'), 'dl', 'ip', 'fm-wing-back')
    const iwbSnap = computeDynamicPositions(iwbSlots, 'ip', { x: 50, y: 50 })
    const wbSnap = computeDynamicPositions(wbSlots, 'ip', { x: 50, y: 50 })
    expect(byId(iwbSnap, 'dl').x).toBeGreaterThan(byId(wbSnap, 'dl').x + 12)

    // 3. Winger reste plus large que Inside Forward.
    const wSlots = patchSlotRole(makeSlots('4-3-3'), 'aml', 'ip', 'fm-winger')
    const ifSlots = patchSlotRole(makeSlots('4-3-3'), 'aml', 'ip', 'fm-inside-forward')
    const wSnap = computeDynamicPositions(wSlots, 'ip', { x: 50, y: 30 })
    const ifSnap = computeDynamicPositions(ifSlots, 'ip', { x: 50, y: 30 })
    expect(byId(wSnap, 'aml').x).toBeLessThan(byId(ifSnap, 'aml').x - 10)

    // 4. False Nine décroche plus bas que Poacher.
    const f9Slots = patchSlotRole(makeSlots('4-3-3'), 'st', 'ip', 'fm-false-nine')
    const pSlots = patchSlotRole(makeSlots('4-3-3'), 'st', 'ip', 'fm-poacher')
    const f9Snap = computeDynamicPositions(f9Slots, 'ip', { x: 50, y: 50 })
    const pSnap = computeDynamicPositions(pSlots, 'ip', { x: 50, y: 50 })
    expect(byId(f9Snap, 'st').y).toBeGreaterThan(byId(pSnap, 'st').y + 12)

    // 5. Sweeper Keeper joue plus haut que Line-Holding Keeper en ligne haute OOP.
    const highLine = withTeam({ defensiveLine: 'much_higher', lineOfEngagement: 'high_press' })
    const skSlots = patchSlotRole(makeSlots('4-3-3'), 'gk', 'oop', 'fm-sweeper-keeper')
    const lhkSlots = patchSlotRole(makeSlots('4-3-3'), 'gk', 'oop', 'fm-line-holding-keeper')
    const skSnap = computeDynamicPositions(skSlots, 'oop', { x: 50, y: 35 }, highLine)
    const lhkSnap = computeDynamicPositions(lhkSlots, 'oop', { x: 50, y: 35 }, highLine)
    expect(byId(skSnap, 'gk').y).toBeLessThan(byId(lhkSnap, 'gk').y - 6)

    // 6. Tracking Winger redescend plus bas que Wide Outlet Winger en OOP.
    const twSlots = patchSlotRole(makeSlots('4-3-3'), 'aml', 'oop', 'fm-tracking-winger')
    const woSlots = patchSlotRole(makeSlots('4-3-3'), 'aml', 'oop', 'fm-wide-outlet-winger')
    const twSnap = computeDynamicPositions(twSlots, 'oop', { x: 50, y: 65 })
    const woSnap = computeDynamicPositions(woSlots, 'oop', { x: 50, y: 65 })
    expect(byId(twSnap, 'aml').y).toBeGreaterThan(byId(woSnap, 'aml').y + 15)
  })

  it('applique les consignes individuelles (largeur, profondeur, pressing)', () => {
    const base = makeSlots('4-3-3')

    const wider = computeDynamicPositions(
      patchSlotInstructions(base, 'dl', ['stay_wider']),
      'ip',
      { x: 50, y: 50 },
    )
    const narrower = computeDynamicPositions(
      patchSlotInstructions(base, 'dl', ['sit_narrower']),
      'ip',
      { x: 50, y: 50 },
    )
    expect(byId(wider, 'dl').x).toBeLessThan(byId(narrower, 'dl').x - 8)

    const fwd = computeDynamicPositions(
      patchSlotInstructions(base, 'mcl', ['get_further_forward']),
      'ip',
      { x: 50, y: 50 },
    )
    const hold = computeDynamicPositions(
      patchSlotInstructions(base, 'mcl', ['hold_position']),
      'ip',
      { x: 50, y: 50 },
    )
    expect(byId(fwd, 'mcl').y).toBeLessThan(byId(hold, 'mcl').y - 6)

    const morePress = computeDynamicPositions(
      patchSlotInstructions(base, 'mcr', ['trigger_press_more']),
      'oop',
      { x: 60, y: 45 },
    )
    const lessPress = computeDynamicPositions(
      patchSlotInstructions(base, 'mcr', ['trigger_press_less']),
      'oop',
      { x: 60, y: 45 },
    )
    const dist = (p: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(p.x - b.x, p.y - b.y)
    expect(dist(byId(morePress, 'mcr'), { x: 60, y: 45 }))
      .toBeLessThan(dist(byId(lessPress, 'mcr'), { x: 60, y: 45 }))
  })

  it('évite les chevauchements entre joueurs de champ', () => {
    const slots = makeSlots('4-2-3-1')
    for (const phase of ['ip', 'oop'] as const) {
      for (const zone of PITCH_ZONES) {
        const snap = computeDynamicPositions(
          slots,
          phase,
          { x: zone.x, y: zone.y },
          withTeam({ attackingWidth: 'much_narrower', defensiveLine: 'much_higher', lineOfEngagement: 'high_press' }),
        )
        const outfield = snap.players.filter((p) => p.position !== 'GK')
        for (let i = 0; i < outfield.length; i++) {
          for (let j = i + 1; j < outfield.length; j++) {
            const d = Math.hypot(outfield[i].x - outfield[j].x, outfield[i].y - outfield[j].y)
            expect(d).toBeGreaterThanOrEqual(6.0)
          }
        }
      }
    }
  })
})

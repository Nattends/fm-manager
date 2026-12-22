import { describe, expect, it } from 'vitest'
import { FM_ROLES } from './fmRoles'
import { syntheticScouting } from './parity/syntheticDb'
import { decodeScouting, scoutAsPlayer, scoutKey, scoutToday } from './scouting'
import { formBonus, squadForm, type PlayerForm } from './squadForm'

const db = decodeScouting(syntheticScouting())!
const role = (id: string) => FM_ROLES.find((r) => r.id === id)!
const regular = db.players.filter((p) => (p.stats?.minutes ?? 0) >= 900).slice(0, 5)
const squad = regular.map((p, i) => ({ ...scoutAsPlayer(p, db, scoutToday(db)), id: i + 1 }))

describe('squadForm', () => {
  it('retrouve les joueurs par leur identité d’historique, même renommés', () => {
    const renamed = squad.map((p) => ({ ...p, name: `Renommé ${p.id}` }))
    const history = regular.map((p, i) => ({ subject: scoutKey(p), playerId: i + 1, gameDate: '2026-01-01', data: {} as never }))
    const form = squadForm(db, renamed, history)
    expect([...form.keys()].sort()).toEqual([1, 2, 3, 4, 5])
    regular.forEach((p, i) => expect(form.get(i + 1)!.minutes).toBe(p.stats!.minutes))
    expect(squadForm(db, renamed, []).size).toBe(0)
  })
})

describe('formBonus', () => {
  const player = { ...squad[0], avgRating: null, ratedMatches: null }
  const form = (finishing: number, minutes = 2700): PlayerForm => ({ minutes, levels: { finishing, pressing: 50 }, threat: finishing, creation: null, threat90: null })

  it('suit les stats du domaine demandé par le rôle, bornées et pondérées par le temps de jeu', () => {
    const poacher = role('fm-poacher')
    expect(formBonus(player, poacher, 'ip', undefined)).toBe(0)
    expect(formBonus(player, poacher, 'ip', form(100, 200))).toBe(0)
    expect(formBonus(player, poacher, 'ip', form(100))).toBeCloseTo(3)
    expect(formBonus(player, poacher, 'ip', form(0))).toBeCloseTo(-3)
    expect(formBonus(player, poacher, 'ip', form(100, 900))).toBeCloseTo(2)
    // un rôle qui ne demande pas de finition n'en profite pas
    expect(formBonus(player, role('fm-no-nonsense-centre-back'), 'ip', form(100))).toBe(0)
  })

  it('tient compte de la note moyenne, peu sur quelques matchs', () => {
    const rated = (avgRating: number, ratedMatches: number) => formBonus({ ...player, avgRating, ratedMatches }, role('fm-poacher'), 'ip', undefined)
    expect(rated(8.3, 2)).toBeCloseTo(0.4)
    expect(rated(7.5, 24)).toBeCloseTo(1.5)
    expect(rated(6.3, 24)).toBeCloseTo(-1.5)
  })
})

import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES } from './attributes'
import { DEFAULT_ROLES } from './defaultRoles'
import { isoDate } from './fmSave'
import { contractTable, gameDateOf, leavesBefore, seasonsFrom, seasonYear, squadPlan } from './planning'
import type { Attributes, Player, TacticSlot } from './types'

let nextId = 1
function keeper(name: string, level: number, over: Partial<Player> = {}): Player {
  const attributes: Attributes = Object.fromEntries(ALL_ATTRIBUTES.map((a) => [a, level]))
  return {
    id: nextId++, name, age: 25, nationality: 'fr', clubId: 1, club: '', onLoan: false, foot: 'right', positions: { GK: 20 },
    caStars: 3, paStars: 3, contractEnd: null, wage: null, value: null, status: 'rotation', notes: '', attributes, photo: null, photoLookup: null,
    ...over,
  }
}

const GK_SLOT: TacticSlot = {
  slotId: 'gk', row: 5, col: 2, roleId: 'fm-goalkeeper', oop: { row: 5, col: 2, roleId: 'fm-goalkeeper' }, lockedPlayerId: null,
}
// 1er octobre 2026 (jour 274)
const TODAY = { day: 274, year: 2026 }

describe('saisons', () => {
  it('relit une date ISO', () => {
    expect(gameDateOf('2026-10-01')).toEqual(TODAY)
    expect(isoDate(gameDateOf('2028-02-29'))).toBe('2028-02-29')
  })

  it('change de saison au 1er juillet', () => {
    expect(seasonYear({ day: 100, year: 2027 })).toBe(2026)
    expect(seasonYear({ day: 200, year: 2027 })).toBe(2027)
    expect(seasonsFrom(TODAY, 2).map((s) => s.label)).toEqual(['2026/27', '2027/28', '2028/29'])
  })

  it('un contrat qui finit le 30 juin manque la saison suivante', () => {
    const [now, next, after] = seasonsFrom(TODAY, 2)
    const p = { contractEnd: '2027-06-30' }
    expect(leavesBefore(p, now)).toBe(false)
    expect(leavesBefore(p, next)).toBe(true)
    expect(leavesBefore({ contractEnd: '2028-06-30' }, next)).toBe(false)
    expect(leavesBefore({ contractEnd: null }, after)).toBe(false)
  })
})

describe('couverture des postes', () => {
  const roles = DEFAULT_ROLES

  it('signale un trou quand le titulaire part et qu\'aucun remplaçant n\'est au niveau', () => {
    const starter = keeper('Titulaire', 15, { contractEnd: '2027-06-30' })
    const backup = keeper('Doublure', 8)
    const [slot] = squadPlan([GK_SLOT], [starter, backup], roles, TODAY, { seasons: 2, declineAge: 32, coverMargin: 5 })
    expect(slot.starter?.id).toBe(starter.id)
    expect(slot.seasons[0].players.map((c) => c.player.name)).toEqual(['Titulaire'])
    expect(slot.seasons[0].players[0].lastYear).toBe(true)
    // seul couvreur en dernière année : trou dès cette saison, puis plus personne
    expect(slot.seasons.map((s) => s.risk)).toEqual(['gap', 'gap', 'gap'])
    expect(slot.seasons[1].players).toEqual([])
  })

  it('compte l\'âge de déclin et le retour des prêtés', () => {
    const veteran = keeper('Vétéran', 15, { age: 31 })
    const young = keeper('Jeune', 14, { age: 20, onLoan: true, club: 'Prêt FC' })
    const [slot] = squadPlan([GK_SLOT], [veteran, young], roles, TODAY, { seasons: 1, declineAge: 32, coverMargin: 20 })
    // saison en cours : le prêté n'est pas là, le vétéran (31 ans) seul → fragile
    expect(slot.seasons[0].players.map((c) => c.player.name)).toEqual(['Vétéran'])
    expect(slot.seasons[0].risk).toBe('thin')
    // saison suivante : le vétéran a 32 ans (déclin), le jeune revient
    expect(slot.seasons[1].players.map((c) => [c.player.name, c.old])).toEqual([['Vétéran', true], ['Jeune', false]])
    expect(slot.seasons[1].risk).toBe('thin')
  })

  it('classe les contrats du plus court au plus long', () => {
    const a = keeper('A', 15, { contractEnd: '2029-06-30' })
    const b = keeper('B', 12, { contractEnd: '2027-06-30' })
    const c = keeper('C', 10)
    const plan = squadPlan([GK_SLOT], [a, b, c], roles, TODAY)
    const rows = contractTable([a, b, c], plan, TODAY)
    expect(rows.map((r) => [r.player.name, r.leaves, r.starts])).toEqual([['B', 0, []], ['A', 2, ['gk']], ['C', null, []]])
  })
})

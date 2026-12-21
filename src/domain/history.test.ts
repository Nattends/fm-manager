import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES } from './defaultRoles'
import {
  attributeChanges, historyDates, historyOf, mergeArchived, oldSaveEntries, parseSnapshot, progressOf, saveSubject, snapshotFromSave, squadProgress, type HistoryEntry, type Snapshot,
} from './history'
import type { SavePlayer } from './fmSave'
import type { SeasonStats } from './scouting'
import type { Player } from './types'

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    age: 20, attributes: { finishing: 10, pace: 12 }, positions: { ST: 20 }, ca: 100, pa: 150, value: 1e6, wage: 1e4,
    avgRating: null, ratedMatches: null, club: '', minutes: null, goals: null, assists: null, ...over,
  }
}

const entry = (subject: string, gameDate: string, playerId: number | null, data = snap()): HistoryEntry => ({ subject, gameDate, playerId, data })

describe('historique', () => {
  it("complète l'historique enregistré par les archives sans doublon de date", () => {
    const stored = [entry('x', '2026-08-01', 7), entry('x', '2026-09-01', 7)]
    const archived = [entry('x', '2026-07-01', null), entry('x', '2026-08-01', null), entry('z', '2026-08-01', null)]
    const h = historyOf(mergeArchived(stored, archived), { playerId: 7 })
    expect(h.map((e) => [e.gameDate, e.playerId])).toEqual([['2026-07-01', null], ['2026-08-01', 7], ['2026-09-01', 7]])
  })

  it("enrichit l'instantané enregistré des champs connus de l'archive à la même date", () => {
    const stored = [entry('x', '2026-08-01', 7, snap({ minutes: 500, club: 'Mon club' }))]
    const archived = [entry('x', '2026-08-01', null, snap({ minutes: 500, goals: 3, assists: 2, stats: { minutes: 500, goals: 3 } as SeasonStats }))]
    const h = mergeArchived(stored, archived)
    expect(h).toHaveLength(1)
    expect(h[0].playerId).toBe(7)
    expect(h[0].data).toMatchObject({ minutes: 500, goals: 3, assists: 2, club: 'Mon club' })
    expect(h[0].data.stats?.minutes).toBe(500)
    // les champs de l'enregistrement font foi face à l'archive
    const kept = mergeArchived([entry('x', '2026-08-01', 7, snap({ goals: 1 }))], [entry('x', '2026-08-01', null, snap({ goals: 9 }))])
    expect(kept[0].data.goals).toBe(1)
  })

  it('identifie un joueur de la sauvegarde comme dans la base de scouting', () => {
    expect(saveSubject({ name: 'Jean Dupont', birth: { day: 10, year: 2004 }, nation: 143 })).toBe('Jean Dupont|2004-10|fr')
  })

  it('prend un instantané d\'un joueur de la sauvegarde', () => {
    const p: SavePlayer = {
      name: 'Jean', firstName: '', lastName: '', birth: { day: 1, year: 2006 }, nation: 143, positions: [20, ...Array(14).fill(1)],
      values: Array(54).fill(50), contractEnd: null, wage: 0, value: null, avgRating: 7.1, ratedMatches: 4, ca: 90, pa: 160,
      onLoan: true, hostClub: 'Prêt FC',
    }
    const s = snapshotFromSave(p, { day: 200, year: 2026 }, 'Mon club')
    expect(s).toMatchObject({ age: 20, ca: 90, pa: 160, avgRating: 7.1, ratedMatches: 4, club: 'Prêt FC', positions: { GK: 20 } })
    expect(s.attributes.finishing).toBe(10)
  })

  it('relie les instantanés d\'un joueur suivi avant son arrivée', () => {
    const all = [
      entry('x', '2026-08-01', null, snap({ ca: 90 })),
      entry('x', '2026-12-01', 7, snap({ ca: 100 })),
      entry('x', '2026-12-01', null, snap({ ca: 1 })),
      entry('y', '2026-12-01', 8),
    ]
    const h = historyOf(all, { playerId: 7 })
    expect(h.map((e) => [e.gameDate, e.data.ca])).toEqual([['2026-08-01', 90], ['2026-12-01', 100]])
    expect(historyOf(all, { subject: 'y' })).toHaveLength(1)
  })

  it('mesure la progression entre le premier et le dernier instantané', () => {
    const h = [
      entry('x', '2026-08-01', 1, snap({ ca: 100, attributes: { finishing: 10, pace: 12 } })),
      entry('x', '2027-01-01', 1, snap({ ca: 112, attributes: { finishing: 13, pace: 11 } })),
    ]
    const p = progressOf(h, DEFAULT_ROLES)!
    expect(p.ca).toBe(12)
    expect(p.attributes).toBe(2)
    expect(p.changes).toEqual([{ attr: 'finishing', from: 10, to: 13 }, { attr: 'pace', from: 12, to: 11 }])
    expect(p.rating).toBeGreaterThan(0)
    expect(progressOf(h.slice(0, 1), DEFAULT_ROLES)).toBeNull()
    expect(attributeChanges(snap(), snap())).toEqual([])
  })

  it('compare l\'effectif au point choisi', () => {
    const p = { id: 1, name: 'A', attributes: {}, positions: { ST: 20 } } as Player
    const all = [
      entry('a', '2026-08-01', 1, snap({ ca: 100 })),
      entry('a', '2026-10-01', 1, snap({ ca: 104 })),
      entry('a', '2027-01-01', 1, snap({ ca: 110 })),
    ]
    const at = (from: string) => squadProgress(all, [p], DEFAULT_ROLES, from)[0].ca
    expect(at('first')).toBe(10)
    expect(at('previous')).toBe(6)
    expect(at('2026-12-31')).toBe(6)
    expect(at('2026-01-01')).toBe(10)
    expect(squadProgress(all.slice(0, 1), [p], DEFAULT_ROLES, 'first')[0]).toMatchObject({ ca: null, snapshots: 1 })
    expect(historyDates(all)).toEqual(['2026-08-01', '2026-10-01', '2027-01-01'])
  })

  it('relie les joueurs d\'une ancienne sauvegarde sans comparer l\'âge', () => {
    const save = (name: string, year: number): SavePlayer => ({
      name, firstName: '', lastName: '', birth: { day: 1, year }, nation: 143, positions: Array(15).fill(1),
      values: Array(54).fill(50), contractEnd: null, wage: 0, value: null, avgRating: null, ratedMatches: 0, ca: 80, pa: 150,
      onLoan: false, hostClub: '',
    })
    const existing = [
      { id: 1, name: 'Paul Martin', age: 24 } as Player,
      { id: 2, name: 'Autre Nom', age: 30 } as Player,
    ]
    // le joueur 2 est connu par son identité (renommé dans l'appli), le joueur 1 par son nom, le dernier est parti
    const old = [save('Paul Martin', 2002), save('Luc Bernard', 1996), save('Parti Depuis', 2000)]
    const history = [entry(saveSubject(old[1]), '2027-01-01', 2)]
    const out = oldSaveEntries(old, existing, history, { day: 200, year: 2024 }, 'Club')
    expect(out.map((e) => e.playerId)).toEqual([1, 2, null])
    expect(out[0]).toMatchObject({ gameDate: '2024-07-18', data: { age: 22, club: 'Club' } })
  })

  it('relit un instantané incomplet', () => {
    expect(parseSnapshot({ ca: 80 })).toMatchObject({ ca: 80, pa: null, attributes: {}, club: '' })
    expect(parseSnapshot(null)).toBeNull()
    expect(parseSnapshot({ stats: { minutes: 900, goals: 5 } })?.stats).toMatchObject({ minutes: 900, goals: 5 })
    expect(parseSnapshot({ stats: 'abîmé' })?.stats).toBeUndefined()
    expect(parseSnapshot({ stats: { goals: 5 } })?.stats).toBeUndefined()
  })
})

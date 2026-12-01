import { describe, expect, it } from 'vitest'
import { clubLeague, clubLeagueLevel, leagueLabel, leagueLevels, leagueName } from './leagues'

describe('championnats', () => {
  it('donne un nom lisible aux règles du jeu', () => {
    expect(leagueName('eng_prem')).toBe('Premier')
    expect(leagueName('eng_champ')).toBe('Championship')
    expect(leagueName('eng_league_one')).toBe('League One')
    expect(leagueName('esp_second_b_group')).toBe('Second B Group')
    expect(leagueName('ita_b_20_teams')).toBe('B')
    expect(leagueName('dan_prem_3_6_euro_teams')).toBe('Premier')
    expect(leagueName('fra_national_2_region_17_teams')).toBe('National 2 Region')
    expect(leagueName('jpn_first_2026')).toBe('First')
    expect(leagueName('ned_first_no_relegation')).toBe('First')
    expect(leagueName('svk_first_4_qualifiers')).toBe('First')
    expect(leagueName('nor_second_division_2022_group_2')).toBe('Second Division Group 2')
    expect(leagueName('mex_exp_leag')).toBe('Expansion League')
    expect(leagueName('xyz')).toBe('xyz')
  })

  it('ajoute le numéro du groupe', () => {
    expect(leagueLabel({ rule: 'ita_c_division', nation: 'it', group: 2 })).toBe('C Division (2)')
    expect(leagueLabel({ rule: 'ita_a', nation: 'it', group: 0 })).toBe('A')
    expect(leagueLabel(undefined)).toBe('')
  })

  it('niveau = moyenne des niveaux de ses clubs connus', () => {
    const db = {
      leagues: [{ rule: 'esp_first', nation: 'es', group: 0 }, { rule: 'esp_second', nation: 'es', group: 0 }],
      clubs: [
        { name: 'A', nation: 'es', league: 0 }, { name: 'B', nation: 'es', league: 0 }, { name: 'C', nation: 'es', league: 0 },
        { name: 'D', nation: 'es', league: 0 }, { name: 'E', nation: 'es', league: 1 }, { name: 'F', nation: 'es', league: -1 },
      ],
    }
    const levels = leagueLevels(db, new Float32Array([80, 70, 60, NaN, 50, 90]))
    expect(levels[0]).toBeCloseTo(70)
    expect(levels[1]).toBeNaN() // un seul club connu
    expect(leagueLevels(db, new Float32Array([80, 70, 60, NaN, 50, 90]), 1)[1]).toBeCloseTo(50)
    expect(clubLeague(db, 4)).toBe(1)
    expect(clubLeague(db, -1)).toBe(-1)
    expect(clubLeagueLevel(db, levels, 2)).toBeCloseTo(70)
    expect(clubLeagueLevel(db, levels, 5)).toBeNaN()
  })
})

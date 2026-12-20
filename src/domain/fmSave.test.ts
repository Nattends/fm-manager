import { describe, expect, it } from 'vitest'
import {
  ageAt, contractOwnership, displayValue, FM_NATIONS, footFrom, isoDate, pickSaveClub, planSaveImport, SAVE_VALUES, saveFields, valueEuros, wageEuros, youthCategory, youthTeamLabels, type SavePlayer, type YouthPlayer,
} from './fmSave'
import { ALL_ATTRIBUTES } from './attributes'
import type { Player } from './types'

/** Héctor Fort dans la sauvegarde de test A (31 juillet 2026). */
function fort(overrides: Partial<SavePlayer> = {}): SavePlayer {
  const values = SAVE_VALUES.map(() => 50)
  values[SAVE_VALUES.indexOf('concentration')] = 46
  values[SAVE_VALUES.indexOf('leftFoot')] = 60
  values[SAVE_VALUES.indexOf('rightFoot')] = 100
  return {
    name: 'Héctor Fort',
    firstName: 'Héctor',
    lastName: 'Fort',
    birth: { day: 214, year: 2006 },
    nation: 170,
    positions: [1, 1, 18, 16, 20, 1, 10, 1, 12, 10, 1, 12, 1, 17, 19],
    values,
    contractEnd: { day: 181, year: 2031 },
    wage: 42951,
    value: 25_625_382,
    avgRating: 6.866666,
    ratedMatches: 9,
    onLoan: false,
    hostClub: '',
    contractOwner: '',
    ...overrides,
  }
}

const today = { day: 212, year: 2026 }

describe('conversion des valeurs de la sauvegarde', () => {
  it('ramène l’échelle 1-100 à 1-20', () => {
    expect(displayValue(46)).toBe(9)
    expect(displayValue(48)).toBe(10)
    expect(displayValue(100)).toBe(20)
    expect(displayValue(1)).toBe(1)
  })

  it('lit les dates en jour de l’année', () => {
    expect(isoDate({ day: 181, year: 2031 })).toBe('2031-06-30')
    expect(isoDate({ day: 182, year: 2028 })).toBe('2028-06-30')
    expect(isoDate({ day: 83, year: 1995 })).toBe('1995-03-24')
  })

  it('calcule l’âge à la date du jeu', () => {
    expect(ageAt({ day: 214, year: 2006 }, today)).toBe(19)
    expect(ageAt({ day: 212, year: 2006 }, today)).toBe(20)
  })

  it('convertit le salaire en euros', () => {
    expect(wageEuros(42951)).toBe(50000)
    expect(wageEuros(7207)).toBe(8400)
    expect(wageEuros(0)).toBeNull()
  })

  it('convertit la valeur en euros (Oyarzábal : 64 427 392 £, fourchette du jeu 68-75 M€)', () => {
    expect(valueEuros(64_427_392)).toBe(75_000_000)
    expect(valueEuros(0)).toBe(0)
    expect(valueEuros(null)).toBeNull()
  })

  it('déduit le pied fort', () => {
    expect(footFrom(60, 100)).toBe('right')
    expect(footFrom(100, 40)).toBe('left')
    expect(footFrom(85, 100)).toBe('both')
  })

  it('a une valeur pour chaque attribut, une seule fois', () => {
    const keys = SAVE_VALUES.filter((k) => k && k !== 'leftFoot' && k !== 'rightFoot')
    expect(new Set(keys).size).toBe(keys.length)
    expect([...keys].sort()).toEqual([...ALL_ATTRIBUTES].sort())
  })

  it('n’a que des codes de drapeau valides', () => {
    expect(FM_NATIONS[170]).toBe('es')
    expect(FM_NATIONS[139]).toBe('gb-eng')
    expect(Object.values(FM_NATIONS).every((c) => /^[a-z]{2}(-[a-z]{3})?$/.test(c))).toBe(true)
  })

  it('convertit un joueur', () => {
    const f = saveFields(fort(), today)
    expect(f.age).toBe(19)
    expect(f.nationality).toBe('es')
    expect(f.foot).toBe('right')
    expect(f.attributes.concentration).toBe(9)
    expect(f.positions).toEqual({ DL: 18, DC: 16, DR: 20, ML: 10, MR: 12, AML: 10, AMR: 12, WBL: 17, WBR: 19 })
    expect(f.contractEnd).toBe('2031-06-30')
    expect(f.wage).toBe(50000)
    expect(f.club).toBe('')
    expect(f.contractOwner).toBe('')
  })

  it('garde le club d’accueil des joueurs prêtés', () => {
    const f = saveFields(fort({ onLoan: true, hostClub: 'Oviedo' }), today)
    expect(f.onLoan).toBe(true)
    expect(f.club).toBe('Oviedo')
    expect(f.contractOwner).toBe('')
  })

  it('distingue un prêt entrant d’un contrat avec le club géré', () => {
    const f = saveFields(fort({ contractOwner: 'Real Oviedo' }), today)
    expect(f.onLoan).toBe(false)
    expect(f.club).toBe('')
    expect(f.contractOwner).toBe('Real Oviedo')
  })
})

describe('propriétaire du contrat dans la fiche', () => {
  const linked = { name: 'My club', saveId: 1 }

  it('distingue contrat du club, prêt entrant et prêt sortant', () => {
    expect(contractOwnership({ onLoan: false, contractOwner: '' }, linked)).toEqual({
      contractOwner: '', loanOwner: null, contractOwnerName: 'My club',
    })
    expect(contractOwnership({ onLoan: false, contractOwner: 'Real Oviedo' }, linked)).toEqual({
      contractOwner: 'Real Oviedo', loanOwner: 'Real Oviedo', contractOwnerName: 'Real Oviedo',
    })
    expect(contractOwnership({ onLoan: true, contractOwner: '' }, linked)).toEqual({
      contractOwner: '', loanOwner: null, contractOwnerName: 'My club',
    })
  })

  it('laisse le propriétaire inconnu pour une sauvegarde liée non relue et le déduit pour un club manuel', () => {
    expect(contractOwnership({ onLoan: false }, linked).contractOwner).toBeUndefined()
    expect(contractOwnership({ onLoan: false }, { name: 'Manual club', saveId: null })).toEqual({
      contractOwner: '', loanOwner: null, contractOwnerName: 'Manual club',
    })
  })
})

describe('plan d’import depuis la sauvegarde', () => {
  const club = { id: 4, name: 'Real Sociedad' }
  const existing: Player = {
    id: 12, name: 'Hector Fort', age: 19, nationality: 'es', clubId: 4, club: '', onLoan: false, foot: 'right',
    positions: { DR: 20 }, caStars: 3, paStars: 4.5, contractEnd: null, wage: 50000, value: 1e8, status: 'key',
    notes: 'note', attributes: { passing: 13 }, photo: 'data:x', photoLookup: 'Hector Fort',
  }

  it('met à jour un joueur connu sans perdre ce que la sauvegarde ne donne pas', () => {
    const plan = planSaveImport([fort()], [existing], club, today)
    expect(plan.actions).toHaveLength(1)
    const a = plan.actions[0]
    expect(a.kind).toBe('update')
    expect(a.player).toMatchObject({
      id: 12, name: 'Hector Fort', wage: 50000, value: 29_831_000, caStars: 3, status: 'key', notes: 'note', photo: 'data:x',
      contractEnd: '2031-06-30',
    })
    // note moyenne de la saison : arrondie au centième ; sans match noté, elle est effacée
    expect(a.player).toMatchObject({ avgRating: 6.87, ratedMatches: 9 })
    expect(planSaveImport([fort({ avgRating: null, ratedMatches: 0 })], [existing], club, today).actions[0].player)
      .toMatchObject({ avgRating: null, ratedMatches: null })
    // valeur inconnue dans la sauvegarde : celle déjà enregistrée est gardée
    expect(planSaveImport([fort({ value: null })], [existing], club, today).actions[0].player.value).toBe(1e8)
    // CA / PA : lus dans la sauvegarde (les étoiles saisies restent) ; illisibles, les précédents sont gardés
    const withAbility = planSaveImport([fort({ ca: 121, pa: 165 })], [existing], club, today).actions[0].player
    expect(withAbility).toMatchObject({ ca: 121, pa: 165, caStars: 3, paStars: 4.5 })
    expect(planSaveImport([fort({ ca: null, pa: null })], [{ ...existing, ca: 120, pa: 160 }], club, today).actions[0].player)
      .toMatchObject({ ca: 120, pa: 160 })
    expect(saveFields(fort({ ca: 121, pa: 165 }), today)).toMatchObject({ ca: 121, pa: 165 })
    expect(a.player.attributes.concentration).toBe(9)
    expect(a.player.positions.WBR).toBe(19)
    expect(plan.missing).toEqual([])
  })

  it('met à jour le propriétaire du contrat et le réinitialise au retour d’un prêt', () => {
    const incoming = planSaveImport([fort({ contractOwner: 'Real Oviedo' })], [existing], club, today).actions[0].player
    expect(incoming).toMatchObject({ onLoan: false, contractOwner: 'Real Oviedo' })
    const returned = planSaveImport([fort()], [{ ...existing, contractOwner: 'Real Oviedo' }], club, today).actions[0].player
    expect(returned.contractOwner).toBe('')
  })

  it('crée les autres et signale les absents', () => {
    const other = { ...existing, id: 13, name: 'Mikel Goti', age: 24 }
    const plan = planSaveImport([fort({ name: 'Jon Martín' })], [existing, other], club, today)
    expect(plan.actions[0].kind).toBe('create')
    expect(plan.actions[0].player.clubId).toBe(4)
    expect(plan.actions[0].player.value).toBe(29_831_000)
    expect(plan.missing.map((p) => p.id)).toEqual([12, 13])
  })
})

describe('pickSaveClub', () => {
  const club = (id: number, name: string, shortName = name) => ({ id, name, shortName, nation: 0, players: 25 })
  // partie où l'on est passé de Qviding à Panevėžys : la sauvegarde d'avant la prise de poste nommait encore Qviding
  const summary = {
    manager: 'N', managedClubId: 1590, gameDate: null, totalPlayers: 0,
    clubs: [club(1590, 'Qviding FIF'), club(27114, 'FK Panevėžys', 'Panevėžys'), club(800, 'Real San Sebastián', 'R. San Sebastián')],
  }

  it("préfère le club qui porte le nom du club de l'application", () => {
    expect(pickSaveClub(summary, 'FK Panevėžys', 1590)?.id).toBe(27114)
    expect(pickSaveClub(summary, 'panevezys', null)?.id).toBe(27114)
  })

  it('reprend sinon le club retenu, puis le club géré', () => {
    expect(pickSaveClub(summary, 'Real Sociedad', 800)?.id).toBe(800)
    expect(pickSaveClub(summary, 'Real Sociedad', null)?.id).toBe(1590)
    expect(pickSaveClub(summary, 'Real Sociedad', 42)?.id).toBe(1590)
    expect(pickSaveClub({ ...summary, managedClubId: null }, 'Real Sociedad')).toBeUndefined()
  })

  it('départage les homonymes par le club retenu puis le club géré', () => {
    const twins = { ...summary, managedClubId: 2, clubs: [club(1, 'Nacional'), club(2, 'Nacional'), club(3, 'Nacional')] }
    expect(pickSaveClub(twins, 'Nacional', 3)?.id).toBe(3)
    expect(pickSaveClub(twins, 'Nacional', null)?.id).toBe(2)
    expect(pickSaveClub({ ...twins, managedClubId: null }, 'Nacional')?.id).toBe(1)
  })
})

describe('équipes de jeunes', () => {
  const nov2026 = { day: 331, year: 2026 }
  const range = (from: number, counts: number[]) => counts.flatMap((n, i) => Array<number>(n).fill(from + i))

  it('déduit la catégorie des années de naissance (relevés de la sauvegarde de test B)', () => {
    // Real San Sebastián, Arsenal, Juventus, PSG
    expect(youthCategory(range(2008, [8, 6, 3]), nov2026, false)).toBe('U19')
    expect(youthCategory([2005, ...range(2006, [3, 6, 9, 1])], nov2026, true)).toBe('U21')
    expect(youthCategory(range(2008, [2, 3]), nov2026, true)).toBe('U18')
    expect(youthCategory([1989, 1990, 1999, ...range(2003, [1, 2, 6, 3, 15])], nov2026, false)).toBe('U23')
    expect(youthCategory(range(2009, [7, 15]), nov2026, false)).toBe('U17')
    // avant juillet : saison commencée l'année précédente
    expect(youthCategory(range(2008, [8, 6, 3]), { day: 100, year: 2027 }, false)).toBe('U19')
    expect(youthCategory([], nov2026, false)).toBe('?')
  })

  it('nomme les équipes de jeunes et affiliées', () => {
    const y = (kind: 0 | 1, rank: number, year: number, teamClub = ''): YouthPlayer => ({ ...fort({ birth: { day: 10, year } }), kind, rank, teamClub })
    const players = [y(0, 0, 2008), y(0, 1, 2008), y(1, 0, 2004, 'Sanse'), y(1, 1, 2003), y(0, 0, 2009)]
    expect(youthTeamLabels(players, nov2026, false)).toEqual(['U19', 'U19 (2)', 'Sanse', 'C', 'U19'])
  })
})

import { describe, expect, it } from 'vitest'
import { ALL_ATTRIBUTES, attributesOf, isAttributeKey, type AttributeKey } from './attributes'
import { DEFAULT_ROLES, DEFAULT_ROLE_BY_POSITION, defaultRoleFor, isRoleList } from './defaultRoles'
import { FORMATIONS, getFormation } from './formations'
import { hungarianMax } from './hungarian'
import { BACKUPS_PER_SLOT,
  bestEleven, benchPlayer, canPlace, clearEleven, computeLineup, fillEmptySlots, keyAttributesAt, rateAtSlot, copyInPossession, defaultTacticSlots, layoutName, mergePhase, moveSlot, normalizeTacticSlots,
  narrowHalfSpaceGrid, optimalTactic, patchShape, phaseSlots, placePlayer, resolveRole, setAllPinned, setPinned, summarizeLineup,
} from './lineup'
import { PITCH_COLS, PITCH_ROWS, fieldCells, formationName, positionAt } from './pitch'
import { POSITIONS, isPosition, type Position } from './positions'
import {
  allRoleRatings, DEFAULT_RATING_PARAMS, familiarityFactor, nextWeight, normalizeRatingParams, OTHER_ATTRIBUTES_SHARE, rateRole,
  scoreFromAverage, setRatingParams,
} from './rating'
import type { Attributes, Player, TacticSlot } from './types'

let nextId = 1
function player(name: string, positions: Partial<Record<Position, number>>, attributes: Attributes = {}, caStars = 3): Player {
  return {
    id: nextId++, name, age: 25, nationality: 'FRA', clubId: 1, club: '', onLoan: false, foot: 'right', positions,
    caStars, paStars: caStars, contractEnd: null, wage: null, value: null,
    status: 'rotation', notes: '', attributes, photo: null, photoLookup: null,
  }
}

/** Tous les attributs à la même valeur. */
function level(n: number): Attributes {
  return Object.fromEntries(ALL_ATTRIBUTES.map((a) => [a, n]))
}

/** Anciens noms courts utilisés par les tests → rôles FM équivalents. */
const ALIAS: Record<string, string> = { str: 'fm-centre-forward', cb: 'fm-centre-back', fb: 'fm-full-back', gk: 'fm-goalkeeper' }
const role = (id: string) => DEFAULT_ROLES.find((r) => r.id === (ALIAS[id] ?? id))!

describe('données par défaut', () => {
  it('les rôles ne référencent que des attributs et postes existants, avec des poids positifs', () => {
    for (const r of DEFAULT_ROLES) {
      for (const [a, w] of Object.entries(r.weights)) {
        expect(isAttributeKey(a), `${r.id}: ${a}`).toBe(true)
        expect(w, `${r.id}: ${a}`).toBeGreaterThan(0)
      }
      for (const p of r.positions) expect(isPosition(p), `${r.id}: ${p}`).toBe(true)
    }
    expect(new Set(DEFAULT_ROLES.map((r) => r.id)).size).toBe(DEFAULT_ROLES.length)
    expect(isRoleList(DEFAULT_ROLES)).toBe(true)
  })

  it('chaque poste a un profil par défaut qui le couvre', () => {
    for (const p of POSITIONS) expect(role(DEFAULT_ROLE_BY_POSITION[p]).positions, p).toContain(p)
  })

  it('chaque formation a 11 postes avec un rôle par défaut valide pour ce poste', () => {
    for (const f of FORMATIONS) {
      expect(f.slots, f.id).toHaveLength(11)
      expect(new Set(f.slots.map((s) => s.id)).size, f.id).toBe(11)
      for (const s of f.slots) expect(role(s.defaultRole).positions, `${f.id}/${s.id}`).toContain(s.position)
    }
  })

  it('ignore les rôles enregistrés à l\'ancien format (clés / secondaires)', () => {
    expect(isRoleList([{ id: 'p', name: 'x', positions: ['ST'], key: [], secondary: [] }])).toBe(false)
  })
})

describe('poids des rôles', () => {
  // Attributs pseudo-aléatoires mais déterministes.
  const attrs = Object.fromEntries(ALL_ATTRIBUTES.map((a, i) => [a, 4 + ((i * 7) % 17)])) as Record<AttributeKey, number>
  const p = player('N', { GK: 20, DL: 20, DC: 20, DM: 20, MC: 20, ML: 20, AMC: 20, ST: 20 }, attrs)

  it('les autres attributs comptent ensemble pour 15 % du poids (ceux de gardien seulement pour les gardiens)', () => {
    for (const r of [role('fm-full-back'), role('fm-goalkeeper'), role('fm-centre-forward')]) {
      const gk = r.positions.includes('GK')
      const keys = ALL_ATTRIBUTES.filter((a) => gk || !attributesOf('goalkeeping').includes(a) || r.weights[a])
      const inRole = keys.filter((a) => r.weights[a])
      const others = keys.filter((a) => !r.weights[a])
      const mean = (list: AttributeKey[], w: (a: AttributeKey) => number) =>
        list.reduce((s, a) => s + attrs[a] * w(a), 0) / list.reduce((s, a) => s + w(a), 0)
      const expected = (1 - OTHER_ATTRIBUTES_SHARE) * mean(inRole, (a) => r.weights[a]!) + OTHER_ATTRIBUTES_SHARE * mean(others, () => 1)
      expect(rateRole(p, r).average).toBeCloseTo(expected, 1)
    }
  })
})
describe('rateRole', () => {
  it('ne dépend pas des étoiles', () => {
    const a = player('A', { ST: 20 }, level(15), 1)
    const b = player('B', { ST: 20 }, level(15), 5)
    expect(rateRole(a, role('str')).score).toBe(rateRole(b, role('str')).score)
  })

  it('sans attribut du rôle : pas de note', () => {
    const r = rateRole(player('C', { ST: 20 }, {}, 5), role('str'))
    expect(r.rated).toBe(false)
    expect(r.score).toBe(0)
  })

  it('ignore les attributs non renseignés et signale une note partielle', () => {
    const r = rateRole(player('D', { ST: 20 }, { finishing: 16, composure: 16 }), role('str'))
    expect(r.average).toBe(16)
    expect(r.estimated).toBe(true)
  })

  it('courbe calée sur la base : meilleur joueur du monde ≈ 97, top 1000 ≈ 74', () => {
    expect(scoreFromAverage(17.8)).toBeCloseTo(97.4, 1)
    expect(scoreFromAverage(13.8)).toBeCloseTo(74.2, 1)
    expect(scoreFromAverage(15)).toBe(85)
    expect(scoreFromAverage(16)).toBe(92)
    expect(scoreFromAverage(20)).toBe(100)
    // Entre 11,5 et 16, chaque point d'attribut moyen vaut nettement plus que 5 points de note.
    expect(scoreFromAverage(14) - scoreFromAverage(13)).toBeGreaterThan(5)
    expect(rateRole(player('E', { ST: 20 }, level(16)), role('str')).score).toBe(92)
  })

  it('pénalité de poste allégée pour les familiarités faibles', () => {
    expect(familiarityFactor(20)).toBe(1)
    expect(familiarityFactor(17)).toBeCloseTo(0.96)
    expect(familiarityFactor(14)).toBeCloseTo(0.88)
    expect(familiarityFactor(10)).toBeCloseTo(0.8)
    expect(familiarityFactor(7)).toBeCloseTo(0.72)
    expect(familiarityFactor(3)).toBeCloseTo(0.62)
    expect(familiarityFactor(undefined)).toBe(0.5)
    const natural = rateRole(player('F', { ST: 20 }, level(16)), role('str'))
    const never = rateRole(player('G', { DC: 20 }, level(16)), role('str'))
    expect(never.score).toBeCloseTo(natural.score * 0.5, 0)
  })
})

describe('écran Rôles et fiche joueur', () => {
  it('le clic fait tourner le poids : ×0 → ×5 → ×3 → ×1 → ×0', () => {
    expect([0, 5, 3, 1].map(nextWeight)).toEqual([5, 3, 1, 0])
    // Poids hors paliers (rôle importé) : palier inférieur le plus proche.
    expect(nextWeight(11)).toBe(5)
    expect(nextWeight(8)).toBe(5)
    expect(nextWeight(4)).toBe(3)
    expect(nextWeight(2)).toBe(1)
  })

  it('la fiche liste tous les rôles, y compris aux postes non joués', () => {
    const rows = allRoleRatings(player('H', { DC: 20 }, level(15)), DEFAULT_ROLES)
    expect(rows).toHaveLength(DEFAULT_ROLES.length)
    expect(rows[0].role.positions).toContain('DC')
    expect(rows[0].playsPosition).toBe(true)
    const striker = rows.find((r) => r.role.id === 'fm-centre-forward')!
    expect(striker.playsPosition).toBe(false)
    expect(striker.rating.familiarityFactor).toBe(0.5)
    expect(striker.rating.base).toBe(85)
  })
})

describe('grille et formations', () => {
  it('chaque formation prédéfinie occupe des cases distinctes et est reconnue', () => {
    for (const f of FORMATIONS) {
      expect(new Set(f.slots.map((s) => `${s.row}:${s.col}`)).size, f.id).toBe(11)
      expect(layoutName(defaultTacticSlots(f)).presetId).toBe(f.id)
    }
    expect(formationName(getFormation('4-2-3-1').slots)).toBe('4-2-3-1')
    expect(formationName(getFormation('4-4-2').slots)).toBe('4-4-2')
  })

  it('le poste découle de la case : 5 couloirs par ligne, 3 en attaque', () => {
    expect(positionAt(4, 0)).toBe('DL')
    expect(positionAt(4, 3)).toBe('DC')
    expect(positionAt(4, 4)).toBe('DR')
    expect(positionAt(3, 0)).toBe('WBL')
    expect(positionAt(3, 2)).toBe('DM')
    expect(positionAt(1, 1)).toBe('AMC')
    expect(positionAt(0, 1)).toBe('ST')
    expect(positionAt(0, 3)).toBe('ST')
    expect(positionAt(0, 0)).toBeNull()
    expect(positionAt(0, 4)).toBeNull()
    expect(positionAt(5, 2)).toBe('GK')
    expect(positionAt(5, 1)).toBeNull()
    expect(positionAt(2, 5)).toBeNull()
    expect(fieldCells()).toHaveLength(4 * 5 + 3)
  })

  it('déplacer une carte change le poste, garde un rôle compatible et sinon prend le profil du poste', () => {
    const slots = defaultTacticSlots(getFormation('4-2-3-1'))
    // L'ailier de gauche descend en MG : rôle toujours valable.
    const a = moveSlot(slots, 'aml', 2, 0, DEFAULT_ROLES)
    expect(a.find((s) => s.slotId === 'aml')).toMatchObject({ row: 2, col: 0, roleId: 'fm-winger' })
    expect(layoutName(a)).toEqual({ presetId: 'custom', shape: '4-2-1-2-1' })
    // Le MOC descend en MDC : rôle incompatible → rôle par défaut du MDC.
    const b = moveSlot(slots, 'amc', 3, 2, DEFAULT_ROLES)
    expect(b.find((s) => s.slotId === 'amc')!.roleId).toBe('fm-defensive-midfielder')
    // Sans ballon, le rôle de remplacement est un rôle sans ballon.
    const oop = moveSlot(phaseSlots(slots, 'oop'), 'amc', 3, 2, DEFAULT_ROLES, 'oop')
    expect(oop.find((s) => s.slotId === 'amc')!.roleId).toBe('fm-screening-defensive-midfielder')
  })

  it('déposer une carte sur une case occupée échange les deux cartes', () => {
    const slots = defaultTacticSlots(getFormation('4-4-2'))
    const a = moveSlot(slots, 'ml', 2, 1, DEFAULT_ROLES)
    expect(a.find((s) => s.slotId === 'ml')).toMatchObject({ row: 2, col: 1 })
    expect(a.find((s) => s.slotId === 'mcl')).toMatchObject({ row: 2, col: 0 })
  })

  it('refuse de bouger le gardien ou d\'aller sur une case inexistante', () => {
    const slots = defaultTacticSlots(getFormation('4-4-2'))
    expect(moveSlot(slots, 'gk', 4, 4, DEFAULT_ROLES)).toBe(slots)
    expect(moveSlot(slots, 'stl', 0, 0, DEFAULT_ROLES)).toBe(slots)
    expect(moveSlot(slots, 'dcl', 5, 4, DEFAULT_ROLES)).toBe(slots)
  })

  it('les cartes se placent côte à côte sur une ligne, mais jamais en attaquant excentré', () => {
    const slots = defaultTacticSlots(getFormation('4-3-3'))
    // Le MDC recule en défense centrale, entre les deux DC : 5 défenseurs côte à côte.
    expect(canPlace(slots, 'dm', 4, 2)).toBe(true)
    const a = moveSlot(slots, 'dm', 4, 2, DEFAULT_ROLES)
    expect(a.filter((s) => s.row === 4).map((s) => s.col).sort()).toEqual([0, 1, 2, 3, 4])
    expect(canPlace(slots, 'st', 0, 4)).toBe(false)
    expect(moveSlot(slots, 'st', 0, 4, DEFAULT_ROLES)).toBe(slots)
  })

  it('ramène les tactiques de la grille à demi-espaces (9 colonnes) sur les 5 couloirs', () => {
    const cell = (slotId: string, row: number, col: number) => ({ slotId, row, col })
    const old = [
      cell('gk', 5, 4), cell('dl', 4, 0), cell('dcl', 4, 2), cell('dcr', 4, 6), cell('dr', 4, 8),
      // deux milieux dans les demi-espaces gauches : le second passe à droite du premier
      cell('mc1', 2, 1), cell('mc2', 2, 3),
      // quatre attaquants : le 4e descend en milieu offensif
      cell('s1', 0, 1), cell('s2', 0, 3), cell('s3', 0, 5), cell('s4', 0, 7),
    ]
    const narrowed = narrowHalfSpaceGrid(old)
    const at = (id: string) => { const s = narrowed.find((x) => x.slotId === id)!; return [s.row, s.col] }
    expect(at('gk')).toEqual([5, 2])
    expect(['dl', 'dcl', 'dcr', 'dr'].map(at)).toEqual([[4, 0], [4, 1], [4, 3], [4, 4]])
    expect(at('mc1')).toEqual([2, 1])
    expect(at('mc2')).toEqual([2, 2])
    expect(['s1', 's2', 's3'].map(at)).toEqual([[0, 1], [0, 2], [0, 3]])
    expect(at('s4')).toEqual([1, 3])
    // la phase sans ballon est convertie aussi
    const withOop = narrowHalfSpaceGrid([{ ...cell('st', 0, 3), oop: { row: 1, col: 6, roleId: 'x' } }])
    expect(withOop[0]).toMatchObject({ row: 0, col: 1, oop: { row: 1, col: 3, roleId: 'x' } })
  })

  it('complète les tactiques enregistrées sans cases, sans reprendre l\'ancien devoir', () => {
    // tactique enregistrée avant FM26 : un devoir (« attack ») qui n'existe plus
    const stored = { slotId: 'st', roleId: 'str', duty: 'attack', lockedPlayerId: 7 }
    const old: Partial<TacticSlot>[] = [stored]
    const slots = normalizeTacticSlots(old, '4-3-3')
    expect(slots).toHaveLength(11)
    const st = slots.find((s) => s.slotId === 'st')!
    expect(st).toMatchObject({ row: 0, col: 2, roleId: 'str', lockedPlayerId: 7 })
    expect('duty' in st || 'duty' in st.oop).toBe(false)
  })

  it('un ancien identifiant de rôle retombe sur le profil du poste', () => {
    expect(resolveRole('cd', DEFAULT_ROLES, 'DC').id).toBe('fm-centre-back')
    expect(resolveRole('af', DEFAULT_ROLES, 'ST').id).toBe('fm-centre-forward')
    expect(resolveRole('cb', DEFAULT_ROLES, 'DC', 'oop').id).toBe('fm-covering-centre-back')
  })
})

describe('hungarianMax', () => {
  it('trouve l\'affectation optimale (pas la gloutonne)', () => {
    // Glouton : ligne 0 → col 0 (10), ligne 1 → col 1 (1) = 11. Optimal : 9 + 8 = 17.
    expect(hungarianMax([[10, 9], [8, 1]])).toEqual([1, 0])
  })

  it('gère plus de colonnes que de lignes', () => {
    expect(hungarianMax([[1, 5, 3]])).toEqual([1])
  })
})

describe('paramètres de la note', () => {
  it('les courbes et la part hors rôle réglées changent les notes, puis les valeurs par défaut reviennent', () => {
    const before = scoreFromAverage(13)
    setRatingParams({ ...DEFAULT_RATING_PARAMS, ratingCurve: [[1, 0], [20, 100]], neverPlayed: 0.25 })
    try {
      expect(scoreFromAverage(13)).toBeCloseTo((12 / 19) * 100)
      expect(familiarityFactor(undefined)).toBe(0.25)
    } finally {
      setRatingParams(DEFAULT_RATING_PARAMS)
    }
    expect(scoreFromAverage(13)).toBe(before)
  })

  it('réglages enregistrés : points triés, valeurs invalides remplacées par défaut', () => {
    const p = normalizeRatingParams({ otherShare: 2, ratingCurve: [[20, 100], [1, 0], ['x', 3]], familiarityCurve: [[1, 1]] })
    expect(p.otherShare).toBe(0.9)
    expect(p.ratingCurve).toEqual([[1, 0], [20, 100]])
    expect(p.familiarityCurve).toEqual(DEFAULT_RATING_PARAMS.familiarityCurve)
    expect(normalizeRatingParams(undefined)).toEqual(DEFAULT_RATING_PARAMS)
  })
})

describe('computeLineup', () => {
  const f = getFormation('4-3-3')
  const squad: Player[] = [
    player('Gardien', { GK: 20 }, level(14)),
    player('DG', { DL: 20 }, level(14)), player('DD', { DR: 20 }, level(14)),
    player('DC1', { DC: 20 }, level(14)), player('DC2', { DC: 20 }, level(14)),
    player('MDC', { DM: 20 }, level(14)), player('MC1', { MC: 20 }, level(14)), player('MC2', { MC: 20 }, level(14)),
    player('AG', { AML: 20 }, level(14)), player('AD', { AMR: 20 }, level(14)),
    player('BU', { ST: 20 }, level(16)), player('BU2', { ST: 20 }, level(12)),
    player('Blessé', { ST: 20 }, level(19)),
    player('Prêté', { ST: 20 }, level(19)),
  ]
  squad[squad.length - 2].status = 'unavailable'
  squad[squad.length - 1].onLoan = true

  it('place chaque joueur à son poste naturel et exclut les indisponibles et les prêtés', () => {
    const lineup = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES)
    const at = (id: string) => lineup.slots.find((s) => s.slot.id === id)!.starter?.player.name
    expect(at('gk')).toBe('Gardien')
    expect(at('dl')).toBe('DG')
    expect(at('st')).toBe('BU')
    expect(lineup.bench.map((p) => p.name)).toEqual(['BU2'])
    expect(lineup.slots.find((s) => s.slot.id === 'st')!.backups[0].player.name).toBe('BU2')
  })

  it("la tactique optimale choisit la formation, les rôles et les joueurs de l'effectif", () => {
    const opt = optimalTactic(squad, DEFAULT_ROLES)
    expect(opt.formation.id).toBe('4-3-3')
    const lineup = computeLineup(opt.slots, squad, DEFAULT_ROLES, [], 'ip', false)
    expect(lineup.slots.find((s) => s.slot.id === 'st')!.starter?.player.name).toBe('BU')
    expect(lineup.slots.every((s) => s.starter && s.role.positions.includes(s.slot.position))).toBe(true)
    // chaque rôle est le meilleur du titulaire à son poste : aucun autre rôle du poste ne fait mieux
    for (const s of lineup.slots) {
      const others = DEFAULT_ROLES.filter((r) => r.positions.includes(s.slot.position) && (!r.phase || r.phase === 'ip'))
      for (const r of others) expect(rateRole(s.starter!.player, r, s.slot.position).score).toBeLessThanOrEqual(s.starter!.rating.score)
    }
    expect(opt.slots.some((s) => s.lockedPlayerId === squad[squad.length - 1].id)).toBe(false)
  })

  it("ne met un remplaçant en doublure que d'un seul poste", () => {
    const extra = [player('BU3', { DC: 20 }, level(13)), player('BU4', { MC: 20 }, level(13)), player('BU5', { ST: 20 }, level(10))]
    const lineup = computeLineup(defaultTacticSlots(f), [...squad, ...extra], DEFAULT_ROLES)
    const names = lineup.slots.flatMap((s) => s.backups.map((b) => b.player.name))
    expect(names.sort()).toEqual(['BU2', 'BU3', 'BU4', 'BU5'])
    const of = (id: string) => lineup.slots.find((s) => s.slot.id === id)!.backups.map((b) => b.player.name)
    expect(of('st')).toContain('BU2')
    expect(lineup.slots.filter((s) => s.backups.length > BACKUPS_PER_SLOT)).toHaveLength(0)
  })

  it('résume le XI : âge moyen, lignes, joueurs hors poste', () => {
    const slots = defaultTacticSlots(f).map((s) => (s.slotId === 'dl' ? { ...s, lockedPlayerId: squad[11].id } : s))
    const summary = summarizeLineup(computeLineup(slots, squad, DEFAULT_ROLES))
    expect(summary.averageAge).toBe(25)
    expect(summary.outOfPosition).toBe(1)
    expect(summary.emptySlots).toBe(0)
    expect(summary.lines.attack).toBeGreaterThan(summary.lines.defence!)
  })
  it('respecte un joueur verrouillé', () => {
    const slots = defaultTacticSlots(f).map((s) => (s.slotId === 'st' ? { ...s, lockedPlayerId: squad[11].id } : s))
    const lineup = computeLineup(slots, squad, DEFAULT_ROLES)
    const st = lineup.slots.find((s) => s.slot.id === 'st')!
    expect(st.starter?.player.name).toBe('BU2')
    expect(st.locked).toBe(true)
  })

  it('n\'aligne pas un joueur écarté', () => {
    const bu = squad.find((p) => p.name === 'BU')!
    const lineup = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES, [bu.id])
    expect(lineup.slots.find((s) => s.slot.id === 'st')!.starter?.player.name).toBe('BU2')
    expect(lineup.bench.map((p) => p.name)).toEqual([])
  })

  it('glisser un titulaire sur un autre poste échange les deux joueurs', () => {
    const lineup = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES)
    const dg = squad.find((p) => p.name === 'DG')!
    const dd = squad.find((p) => p.name === 'DD')!
    const a = placePlayer(lineup, [], dg.id, 'dr')
    expect(a.slots.find((s) => s.slotId === 'dr')!.lockedPlayerId).toBe(dg.id)
    expect(a.slots.find((s) => s.slotId === 'dl')!.lockedPlayerId).toBe(dd.id)
    const after = computeLineup(a.slots, squad, DEFAULT_ROLES)
    expect(after.slots.find((s) => s.slot.id === 'dl')!.starter?.player.name).toBe('DD')
  })

  it('glisser un remplaçant sur un titulaire le remplace : le titulaire sort du XI', () => {
    const bu2 = squad.find((p) => p.name === 'BU2')!
    const placed = fillEmptySlots(defaultTacticSlots(f), squad, DEFAULT_ROLES, [])
    const lineup = computeLineup(placed, squad, DEFAULT_ROLES, [], 'ip', false)
    const a = placePlayer(lineup, [], bu2.id, 'st')
    expect(a.excludedPlayerIds).toEqual([])
    const after = computeLineup(a.slots, squad, DEFAULT_ROLES, a.excludedPlayerIds, 'ip', false)
    expect(after.slots.find((s) => s.slot.id === 'st')!.starter?.player.name).toBe('BU2')
    expect(after.slots.some((s) => s.starter?.player.name === 'BU')).toBe(false)
    // Les autres postes ne bougent pas.
    expect(after.slots.filter((s) => s.slot.id !== 'st').map((s) => s.starter?.player.name))
      .toEqual(lineup.slots.filter((s) => s.slot.id !== 'st').map((s) => s.starter?.player.name))
  })

  it('compare deux joueurs sur un poste : note par phase et attributs clés', () => {
    const ip = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES, [], 'ip')
    const oop = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES, [], 'oop')
    const st = (l: typeof ip) => l.slots.find((s) => s.slot.id === 'st')!
    const bu = rateAtSlot(squad.find((p) => p.name === 'BU')!, st(ip), st(oop))
    const bu2 = rateAtSlot(squad.find((p) => p.name === 'BU2')!, st(ip), st(oop))
    expect(bu.overall).toBeGreaterThan(bu2.overall)
    expect(bu.ip.score).toBe(st(ip).starter!.rating.score)
    const keys = keyAttributesAt(st(ip), st(oop))
    expect(keys).toHaveLength(6)
    expect(keys).toContain('finishing')
  })

  it('par défaut le terrain est vide ; on comble les postes vides ou on prend le meilleur XI', () => {
    const empty = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES, [], 'ip', false)
    expect(empty.slots.every((s) => s.starter === null)).toBe(true)
    // Un seul joueur placé : les autres postes sont comblés sans le déplacer.
    const bu2 = squad.find((p) => p.name === 'BU2')!
    const one = defaultTacticSlots(f).map((s) => (s.slotId === 'gk' ? { ...s, lockedPlayerId: bu2.id } : s))
    const filled = fillEmptySlots(one, squad, DEFAULT_ROLES, [])
    expect(filled.find((s) => s.slotId === 'gk')!.lockedPlayerId).toBe(bu2.id)
    expect(filled.every((s) => s.lockedPlayerId !== null)).toBe(true)
    const manual = computeLineup(filled, squad, DEFAULT_ROLES, [], 'ip', false)
    expect(manual.slots.find((s) => s.slot.id === 'st')!.starter?.player.name).toBe('BU')
    // Meilleur XI : le gardien retrouve sa place.
    const best = bestEleven(filled, squad, DEFAULT_ROLES)
    const bestLineup = computeLineup(best.slots, squad, DEFAULT_ROLES, best.excludedPlayerIds, 'ip', false)
    expect(bestLineup.slots.find((s) => s.slot.id === 'gk')!.starter?.player.name).toBe('Gardien')
    expect(clearEleven(best.slots).every((s) => s.lockedPlayerId === null)).toBe(true)
  })

  it('échanger deux titulaires n\'écarte personne', () => {
    const lineup = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES)
    const dg = squad.find((p) => p.name === 'DG')!
    expect(placePlayer(lineup, [], dg.id, 'dr').excludedPlayerIds).toEqual([])
  })

  it('renvoyer un titulaire sur le banc le déverrouille et l\'écarte', () => {
    const bu = squad.find((p) => p.name === 'BU')!
    const lineup = computeLineup(defaultTacticSlots(f), squad, DEFAULT_ROLES)
    const locked = placePlayer(lineup, [], bu.id, 'st')
    const a = benchPlayer(computeLineup(locked.slots, squad, DEFAULT_ROLES), locked.excludedPlayerIds, bu.id)
    expect(a.slots.every((s) => s.lockedPlayerId !== bu.id)).toBe(true)
    expect(a.excludedPlayerIds).toEqual([bu.id])
  })

  it('laisse des postes vides si l\'effectif est trop court', () => {
    const lineup = computeLineup(defaultTacticSlots(f), squad.slice(0, 3), DEFAULT_ROLES)
    expect(lineup.slots.filter((s) => s.starter).length).toBe(3)
  })
})

describe('phases avec et sans ballon', () => {
  const f = getFormation('4-3-3')
  const amr = () => defaultTacticSlots(f).find((s) => positionAt(s.row, s.col) === 'AMR')!
  /** Case libre du poste MD dans la vue sans ballon. */
  const mrCell = (slots: ReturnType<typeof defaultTacticSlots>) => {
    for (let row = 0; row < PITCH_ROWS; row++) {
      for (let col = 0; col < PITCH_COLS; col++) {
        if (positionAt(row, col) === 'MR' && !slots.some((s) => s.row === row && s.col === col)) return { row, col }
      }
    }
    throw new Error('aucune case MD libre')
  }
  /** Tactique dont l'ailier droit redescend milieu droit sans ballon. */
  const withMrOutOfPossession = () => {
    const slots = defaultTacticSlots(f)
    const view = phaseSlots(slots, 'oop')
    const { row, col } = mrCell(view)
    return mergePhase(slots, 'oop', moveSlot(view, amr().slotId, row, col, DEFAULT_ROLES, 'oop'))
  }

  it('par défaut, sans ballon : mêmes cases, rôles sans ballon du poste', () => {
    const slots = defaultTacticSlots(f)
    expect(phaseSlots(slots, 'oop').map(({ row, col, roleId }) => [row, col, roleId]))
      .toEqual(slots.map(({ row, col }) => [row, col, defaultRoleFor(positionAt(row, col)!, 'oop')]))
  })

  it('déplacer un poste sans ballon ne change pas la disposition avec ballon', () => {
    const slots = withMrOutOfPossession()
    const moved = slots.find((s) => s.slotId === amr().slotId)!
    expect(positionAt(moved.row, moved.col)).toBe('AMR')
    expect(positionAt(moved.oop.row, moved.oop.col)).toBe('MR')
    expect(layoutName(phaseSlots(slots, 'ip')).shape).toBe(layoutName(defaultTacticSlots(f)).shape)
    expect(copyInPossession(slots).find((s) => s.slotId === moved.slotId)!.oop.row).toBe(moved.row)
  })

  it('poste verrouillé : la case sans ballon suit la case avec ballon, dans les deux sens', () => {
    const id = amr().slotId
    const pinnedOne = (slots: ReturnType<typeof defaultTacticSlots>) => slots.find((s) => s.slotId === id)!
    // verrouiller reprend la case avec ballon
    const diverged = withMrOutOfPossession()
    const pinned = setPinned(diverged, id, true)
    expect(pinnedOne(pinned).oop.row).toBe(pinnedOne(pinned).row)
    expect(pinnedOne(pinned).oop.col).toBe(pinnedOne(pinned).col)
    // un déplacement sans ballon déplace aussi la case avec ballon
    const view = phaseSlots(pinned, 'oop')
    const { row, col } = mrCell(view)
    const moved = pinnedOne(mergePhase(pinned, 'oop', moveSlot(view, id, row, col, DEFAULT_ROLES, 'oop')))
    expect([moved.row, moved.col, moved.oop.row, moved.oop.col]).toEqual([row, col, row, col])
    // et inversement
    const ipView = phaseSlots(pinned, 'ip')
    const back = pinnedOne(mergePhase(pinned, 'ip', moveSlot(ipView, id, row, col, DEFAULT_ROLES)))
    expect([back.oop.row, back.oop.col]).toEqual([row, col])
    // un poste non verrouillé garde sa case propre
    expect(pinnedOne(setPinned(pinned, id, false)).pinned).toBe(false)
    expect(setAllPinned(diverged, true).every((s) => s.oop.row === s.row && s.oop.col === s.col)).toBe(true)
  })

  it('modifie le rôle d\'une seule phase', () => {
    const slots = patchShape(defaultTacticSlots(f), 'oop', amr().slotId, { roleId: 'fm-winger' })
    const s = slots.find((x) => x.slotId === amr().slotId)!
    expect(s.oop.roleId).toBe('fm-winger')
    expect(s.roleId).toBe(amr().roleId)
  })

  it('anciennes tactiques : la phase sans ballon reprend les cases, avec le rôle sans ballon du poste', () => {
    const legacy = defaultTacticSlots(f).map(({ oop: _oop, ...s }) => s)
    const slots = normalizeTacticSlots(legacy, f.id)
    expect(slots.every((s) => s.oop.row === s.row && s.oop.col === s.col
      && s.oop.roleId === defaultRoleFor(positionAt(s.row, s.col)!, 'oop'))).toBe(true)
  })

  it('le meilleur XI tient compte des deux phases', () => {
    const squad = [player('Ailier', { AMR: 20 }, level(16)), player('Polyvalent', { AMR: 20, MR: 20 }, level(15))]
    const starterAt = (slots: ReturnType<typeof defaultTacticSlots>, phase: 'ip' | 'oop' = 'ip') =>
      computeLineup(slots, squad, DEFAULT_ROLES, [], phase).slots.find((s) => s.tacticSlot.slotId === amr().slotId)!
    expect(starterAt(defaultTacticSlots(f)).starter?.player.name).toBe('Ailier')
    const slots = withMrOutOfPossession()
    expect(starterAt(slots).starter?.player.name).toBe('Polyvalent')
    // La vue sans ballon affiche le poste MD et la note à ce poste.
    const oop = starterAt(slots, 'oop')
    expect(oop.slot.position).toBe('MR')
    expect(oop.starter!.rating.familiarityFactor).toBe(1)
  })
})

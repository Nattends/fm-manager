import { describe, expect, it } from 'vitest'
import {
  AGE_BANDS, buildOutput, compactRows, contractDays, hydrateRows, crossLeague, DEFAULT_MONEYBALL_PARAMS, DEPTH_SHARE, evaluate, expectedScore, feeFactor, fitCurve, leagueFactor, leagueTier, outputPoints,
  primaryPosition, reachOf, normalizeMoneyballParams, outputIndex, OUTPUT_WEIGHTS, rankMoneyball, readCurve, regress, slotGain, squadClubIndex, statValue, withinReach,
  type MoneyballModel, type ModelView, type TeamSlot, allowedPlayers, evalRequest, modelFromView, modelRequest, rankedFromRust, rankRequest, rowsFromEval,
} from './moneyball'
import type { ScoutDb, ScoutPlayer } from './scouting'
import type { Player, RoleDefinition } from './types'

const TODAY = { day: 182, year: 2026 }
const ONES = { ...DEFAULT_MONEYBALL_PARAMS, weights: { gain: 1, surplus: 1, perf: 1, contract: 1, tier: 1 } }

/** Joueur de la base : postes dans l'ordre GK, SW, DL, DC, DR, DM, ML, MC, MR, AML, AMC, AMR, ST, WBL, WBR ; valeurs à 50 (10/20). */
function scout(over: Partial<ScoutPlayer> & { pos?: number }): ScoutPlayer {
  const positions = new Uint8Array(15).fill(1)
  positions[over.pos ?? 12] = 20
  return {
    index: 0, name: 'Joueur', birth: { day: 1, year: 2000 }, nationality: 'fr', positions, values: new Uint8Array(54).fill(50),
    club: 0, owner: -1, contractEnd: { day: 182, year: 2029 }, wage: 10_000, value: 5_000_000, avgRating: null, ratedMatches: 0, stats: null, ca: null, pa: null,
    ...over,
  }
}

const stats = (over: Partial<NonNullable<ScoutPlayer['stats']>> = {}): ScoutPlayer['stats'] => ({
  minutes: 1800, starts: 20, subs: 0, goals: 8, assists: 2, pom: 1, passes: 400, passesDone: 300, tackles: 20, tacklesWon: 10,
  dribbles: 20, shots: 40, shotsOnTarget: 15, xg: 8, xa: 2, extended: true,
  fouls: 0, fouled: 0, aerials: 0, aerialsWon: 0, offsides: 0, crosses: 0, crossesDone: 0, saves: 0, conceded: 0, ...over,
})

describe('courbes', () => {
  it('suit les points et ne descend jamais', () => {
    const points = [1, 2, 3, 4, 5, 6, 7, 8].map((x) => ({ x, y: x === 5 ? 1 : x * 10 }))
    const curve = fitCurve(points, 1)
    for (let i = 1; i < curve.length; i++) expect(curve[i][1]).toBeGreaterThanOrEqual(curve[i - 1][1])
    expect(readCurve(curve, 8)).toBe(80)
    expect(readCurve(curve, 100)).toBe(80)
    expect(readCurve(curve, 0)).toBe(curve[0][1])
  })

  it('interpole entre deux points', () => {
    expect(readCurve([[0, 10], [10, 20]], 5)).toBe(15)
    expect(readCurve([], 5)).toBe(0)
  })
})

describe('coût et contrat', () => {
  it('réduit l\'indemnité quand le contrat se termine', () => {
    expect(contractDays({ day: 182, year: 2027 }, TODAY)).toBe(365)
    expect(contractDays(null, TODAY)).toBeNull()
    // fin de contrat inconnue : valeur entière, même sans club (club non décodé)
    expect(feeFactor(scout({ club: -1, contractEnd: null }), TODAY)).toBe(1)
    expect(feeFactor(scout({ contractEnd: { day: 100, year: 2026 } }), TODAY)).toBe(0)
    expect(feeFactor(scout({ contractEnd: { day: 300, year: 2026 } }), TODAY)).toBe(0.35)
    expect(feeFactor(scout({ contractEnd: { day: 100, year: 2027 } }), TODAY)).toBe(0.7)
    expect(feeFactor(scout({}), TODAY)).toBe(1)
  })
})

describe('gain d\'équipe', () => {
  it('compte le nouveau titulaire et, en partie, la nouvelle doublure', () => {
    // meilleur que le titulaire (70) : +5, et le titulaire devient doublure (60 → 70)
    expect(slotGain(75, { starter: 70, backup: 60 })).toBeCloseTo(5 + DEPTH_SHARE * 10)
    // entre les deux : seule la doublure progresse
    expect(slotGain(65, { starter: 70, backup: 60 })).toBeCloseTo(DEPTH_SHARE * 5)
    expect(slotGain(50, { starter: 70, backup: 60 })).toBe(0)
    // poste vide
    expect(slotGain(40, { starter: 0, backup: 0 })).toBe(40)
  })
})

describe('rendement', () => {
  it('ramène les stats à 90 minutes', () => {
    const p = scout({ stats: stats(), avgRating: 6.9 })
    expect(statValue(p, 'xg')).toBeCloseTo(0.4)
    expect(statValue(p, 'goals')).toBeCloseTo(0.4)
    expect(statValue(p, 'passPct')).toBe(75)
    expect(statValue(p, 'rating')).toBe(6.9)
    // ligue sans stats détaillées : ni passes ni tirs, mais les buts restent connus
    const bare = scout({ stats: stats({ passes: 0, passesDone: 0, shots: 0, shotsOnTarget: 0, xg: 0 }) })
    expect(statValue(bare, 'xg')).toBeNull()
    expect(statValue(bare, 'passPct')).toBeNull()
    expect(statValue(bare, 'goals')).toBeCloseTo(0.4)
    expect(statValue(scout({}), 'xg')).toBeNull()
  })

  it('gardiens : % d\'arrêts, buts encaissés comptés en négatif', () => {
    const gk = (conceded: number) => scout({ pos: 0, stats: stats({ saves: 40, conceded }) })
    expect(statValue(gk(10), 'savePct')).toBe(80)
    expect(statValue(gk(10), 'conceded')).toBeCloseTo(0.5)
    // joueur de champ ou base sans stats étendues : inconnues
    expect(statValue(scout({ stats: stats() }), 'savePct')).toBeNull()
    expect(statValue(scout({ stats: stats({ aerials: 20, aerialsWon: 10, extended: false }) }), 'aerialPct')).toBeNull()
    const norms = new Map([['conceded' as const, { mean: 1, sd: 0.5 }]])
    const weights = { ...OUTPUT_WEIGHTS, gk: { conceded: 1 } }
    expect(outputIndex(norms, gk(10), 'gk', weights)).toBeCloseTo(1)
    expect(outputIndex(norms, gk(30), 'gk', weights)).toBeCloseTo(-1)
  })

  it('régression à deux et trois variables', () => {
    const points = [[1, 2], [2, 1], [3, 5], [4, 3], [5, 4]].map(([x1, x2]) => ({ x: [x1, x2], y: 1 + 2 * x1 - 0.5 * x2 }))
    const [a, b, c] = regress(points)!
    expect(a).toBeCloseTo(1)
    expect(b).toBeCloseTo(2)
    expect(c).toBeCloseTo(-0.5)
    expect(regress(points.map((q) => ({ ...q, x: [q.x[0], q.x[0]] })))).toBeNull()
    const three = [[1, 2, 7], [2, 1, 3], [3, 5, 1], [4, 3, 8], [5, 4, 2], [6, 6, 5]].map((x) => ({ x, y: 3 - x[0] + 0.5 * x[1] + 2 * x[2] }))
    regress(three)!.forEach((v, i) => expect(v).toBeCloseTo([3, -1, 0.5, 2][i]))
    expect(regress(three.slice(0, 3))).toBeNull() // pas plus de points que de variables
  })

  it('compare la production à celle attendue pour la note et le niveau du club', () => {
    // attaquants : xG par 90 = 0,01 × note − 0,2 (+ bruit qui s'annule) ; les autres stats suivent la même pente
    const samples = Array.from({ length: 400 }, (_, i) => {
      const score = 40 + (i % 40)
      const noise = i % 2 ? 0.05 : -0.05
      const per90 = Math.max(0.01, 0.01 * score - 0.2 + noise)
      const n = (v: number) => (v * 1800) / 90
      const p = scout({
        index: i, avgRating: 6 + per90, stats: stats({ goals: n(per90), xg: n(per90), xa: n(per90 / 2), shotsOnTarget: n(per90 * 2), dribbles: n(per90 * 3) }),
      })
      return { p, group: 'att' as const, score, level: 60 + (i % 7), league: NaN }
    })
    const model = buildOutput(samples)
    expect(model.fits.get('att')!.b).toBeGreaterThan(0)
    // championnats inconnus : régression sur la note et le club seuls
    expect(model.fits.get('att')!.d).toBe(0)
    expect(model.fits.has('gk')).toBe(false)
    const at = (score: number, per90: number, minutes = 1800) => outputPoints(model, scout({
      avgRating: 6 + per90, stats: stats({ minutes, goals: (per90 * minutes) / 90, xg: (per90 * minutes) / 90, xa: (per90 * minutes) / 180, shotsOnTarget: (per90 * minutes) / 45, dribbles: (per90 * minutes) / 30 }),
    }), 'att', score, 63)
    // produit comme un joueur noté 70 : note 50 → au-dessus (plafonné), note 70 → ≈ 0, note 90 → en dessous
    expect(at(50, 0.5)!).toBeGreaterThan(8)
    expect(Math.abs(at(70, 0.5)!)).toBeLessThan(1.5)
    expect(at(90, 0.5)!).toBeLessThan(-8)
    // peu de minutes : écart réduit ; trop peu : inconnu
    expect(Math.abs(at(60, 0.5, 600)!)).toBeLessThan(Math.abs(at(60, 0.5)!))
    expect(at(60, 0.5, 300)).toBeNull()
  })

  it('attend moins de production face à des adversaires plus forts (niveau du championnat)', () => {
    // xG par 90 = 0,01 × note + 0,02 × (niveau du club − 60) − 0,015 × (niveau du championnat − 60) + bruit
    const samples = Array.from({ length: 600 }, (_, i) => {
      const score = 40 + (i % 40)
      const level = 55 + (i % 11)
      const league = 50 + ((i * 7) % 23)
      const per90 = Math.max(0.01, 0.01 * score - 0.2 + 0.02 * (level - 60) - 0.015 * (league - 60) + (i % 2 ? 0.03 : -0.03))
      const n = (v: number) => (v * 1800) / 90
      const p = scout({ index: i, stats: stats({ goals: n(per90), xg: n(per90), xa: n(per90 / 2), shotsOnTarget: n(per90 * 2), dribbles: n(per90 * 3) }) })
      return { p, group: 'att' as const, score, level, league }
    })
    const weights = { ...OUTPUT_WEIGHTS, att: { xg: 1 } }
    const model = buildOutput(samples, weights)
    const fit = model.fits.get('att')!
    expect(fit.c).toBeGreaterThan(0)
    expect(fit.d).toBeLessThan(0)
    // même production, même club : au-dessus de l'attendu dans un championnat fort, en dessous dans un faible
    const p = scout({ stats: stats({ goals: 10, xg: 10, minutes: 1800 }) })
    const strong = outputPoints(model, p, 'att', 60, 60, DEFAULT_MONEYBALL_PARAMS, 72)!
    const weak = outputPoints(model, p, 'att', 60, 60, DEFAULT_MONEYBALL_PARAMS, 50)!
    expect(strong).toBeGreaterThan(weak)
    // championnat inconnu : celui du club sert de repère
    expect(outputPoints(model, p, 'att', 60, 60)).toBeCloseTo(outputPoints(model, p, 'att', 60, 60, DEFAULT_MONEYBALL_PARAMS, 60)!)
  })

  it('pondère le rendement selon l\'écart entre championnats', () => {
    expect(leagueFactor(60, 70)).toBeCloseTo(0.6)
    expect(leagueFactor(80, 70)).toBeCloseTo(1.4)
    expect(leagueFactor(30, 70)).toBe(DEFAULT_MONEYBALL_PARAMS.leagueFactorMin)
    expect(leagueFactor(100, 70)).toBe(DEFAULT_MONEYBALL_PARAMS.leagueFactorMax)
    expect(leagueFactor(NaN, 70)).toBe(1)
    expect(leagueFactor(60, NaN)).toBe(1)
    expect(leagueFactor(60, 70, { ...DEFAULT_MONEYBALL_PARAMS, leagueFactorPerPoint: 0 })).toBe(1)
    // bon rendement en championnat faible : réduit ; mauvais : accentué
    expect(crossLeague(5, 0.5)).toBe(2.5)
    expect(crossLeague(-5, 0.5)).toBe(-10)
    expect(crossLeague(-5, 1.25)).toBe(-4)
  })
})
describe('évaluation', () => {
  const role: RoleDefinition = { id: 'st', name: 'Buteur', positions: ['ST'], weights: { finishing: 5 } }
  const slot: TeamSlot = {
    slotId: 'a', ip: { role, position: 'ST' }, oop: { role, position: 'ST' }, starter: 50, starterName: 'Titulaire', backup: 30,
  }
  // note 60 partout, marché : 40 pour 1 M€, 80 pour 100 M€ (log10 6 → 8)
  const model: MoneyballModel = {
    scores: new Float32Array([60]),
    market: { byGroup: new Map(), byLine: new Map([['att', [[6, 40], [8, 80]]]]), ageBands: AGE_BANDS },
    output: { norms: new Map(), fits: new Map(), weights: OUTPUT_WEIGHTS },
    clubLevels: new Float32Array([70, 80]),
    leagueLevels: new Float32Array([68, NaN]),
    clubLeagues: Int32Array.from([0, -1]),
    leagueLabels: ['First', 'Second'],
  }

  it('additionne gain, surplus et contrat', () => {
    // 1 M€ de valeur → note attendue 40, surplus 20
    const r = evaluate(scout({ value: 1_000_000, wage: 0 }), 26, model, [slot], [60], TODAY, ONES)
    expect(r.slot?.slotId).toBe('a')
    expect(r.slotRating).toBe(60)
    expect(r.gain).toBeCloseTo(10 + DEPTH_SHARE * 20)
    expect(r.surplus).toBe(20)
    expect(r.contract).toBe(0)
    expect(r.fee).toBe(1_000_000)
    expect(r.score).toBeCloseTo(r.gain + 20)
    expect(r.perf).toBeNull() // pas de stats
    expect(r).toMatchObject({ league: 0, leagueLabel: 'First', leagueLevel: 68 })
    expect(evaluate(scout({ club: 1 }), 26, model, [slot], [60], TODAY, ONES)).toMatchObject({ league: -1, leagueLabel: '', leagueLevel: null })
  })

  it('applique la pondération inter-ligues au rendement', () => {
    // rendement brut de +5 : modèle où l'indice attendu est 0 et l'écart-type 1 (une stat, xG par 90 réduit)
    const output = {
      norms: new Map([['att' as const, new Map([['xg' as const, { mean: 0, sd: 1 }]])]]),
      fits: new Map([['att' as const, { a: 0, b: 0, c: 0, d: 0, sd: 1, level: 70, league: 68 }]]),
      weights: { ...OUTPUT_WEIGHTS, att: { xg: 1 } },
    }
    const withOutput = { ...model, output }
    const params = { ...ONES, outputPointsPerSd: 5, outputPriorMinutes: 0 }
    const p = scout({ stats: stats({ minutes: 900, xg: 10 }) })
    const same = evaluate(p, 26, withOutput, [slot], [60], TODAY, params, 68)
    expect(same).toMatchObject({ perfRaw: 5, perf: 5, perfFactor: 1 })
    // notre championnat est plus fort de 10 points : × 0,6
    const weaker = evaluate(p, 26, withOutput, [slot], [60], TODAY, params, 78)
    expect(weaker.perfFactor).toBeCloseTo(0.6)
    expect(weaker.perf).toBe(3)
    // rendement −2, championnat 10 points plus faible : −2,5
    expect(same.tier).toBe(0)
    expect(weaker.tier).toBe(-2.5)
    expect(weaker.score).toBeCloseTo(same.score - 2 - 2.5)
  })

  it('donne un bonus ou un malus selon le niveau du championnat', () => {
    expect(leagueTier(78, 70)).toBeCloseTo(2)
    expect(leagueTier(60, 70)).toBeCloseTo(-2.5)
    expect(leagueTier(40, 70)).toBe(-DEFAULT_MONEYBALL_PARAMS.tierCap)
    expect(leagueTier(100, 70)).toBe(DEFAULT_MONEYBALL_PARAMS.tierCap)
    expect(leagueTier(NaN, 70)).toBeNull()
    expect(leagueTier(60, NaN)).toBeNull()
    expect(leagueTier(60, 70, { ...DEFAULT_MONEYBALL_PARAMS, tierPerPoint: 0 })).toBe(0)
    // championnat inconnu : compte 0, poids nul : ignoré
    const known = evaluate(scout({ value: 1_000_000, wage: 0 }), 26, model, [slot], [60], TODAY, ONES, 60)
    const unknown = evaluate(scout({ value: 1_000_000, wage: 0 }), 26, model, [slot], [60], TODAY, ONES)
    expect(known.tier).toBe(2)
    expect(unknown.tier).toBeNull()
    expect(known.score).toBeCloseTo(unknown.score + 2)
    expect(rankMoneyball([known], { weights: { ...ONES.weights, tier: 0 }, sort: 'score', limit: 1 }).rows[0].score).toBeCloseTo(unknown.score)
  })

  it('recompose les lignes renvoyées par le worker', () => {
    const p = scout({ value: 1_000_000, wage: 0 })
    const row = evaluate(p, 26, model, [slot], [60], TODAY, ONES)
    const db = { players: [p] } as unknown as ScoutDb
    const [back] = hydrateRows(db, [slot], structuredClone(compactRows([row])))
    expect(back).toEqual(row)
    expect(back.player).toBe(p)
    expect(back.slot).toBe(slot)
  })

  it('donne un bonus de contrat quand l\'indemnité baisse', () => {
    const r = evaluate(scout({ value: 100_000_000, wage: 0, contractEnd: { day: 300, year: 2026 } }), 26, model, [slot], [60], TODAY, ONES)
    expect(r.surplus).toBe(-20)
    expect(r.fee).toBe(35_000_000)
    // 35 M€ : log10 ≈ 7.54 → ≈ 70.9 ; bonus ≈ 9.1
    expect(r.contract).toBeCloseTo(80 - (40 + (Math.log10(35e6) - 6) * 20), 0)
  })

  it('poids nuls : le score ne compte que les critères gardés', () => {
    const r = evaluate(scout({ value: 1_000_000, wage: 0 }), 26, model, [slot], [60], TODAY, { ...ONES, weights: { ...ONES.weights, gain: 0 } })
    expect(r.score).toBe(20)
  })

  it('applique les réglages : part de la doublure et réduction de contrat', () => {
    const params = { ...ONES, depthShare: 0, fee: { ...ONES.fee, short: 0.5 } }
    const r = evaluate(scout({ value: 100_000_000, wage: 0, contractEnd: { day: 300, year: 2026 } }), 26, model, [slot], [60], TODAY, params)
    expect(r.gain).toBe(10)
    expect(r.fee).toBe(50_000_000)
  })

  it('classe sans réévaluer : poids et tri appliqués aux lignes déjà notées', () => {
    const a = evaluate(scout({ index: 0, name: 'B', value: 1_000_000, wage: 0 }), 26, model, [slot], [60], TODAY, ONES)
    const b = { ...a, player: { ...a.player, index: 1, name: 'A' }, surplus: null }
    const byScore = rankMoneyball([b, a], { weights: ONES.weights, sort: 'score', limit: 10 })
    expect(byScore.rows.map((r) => r.player.name)).toEqual(['B', 'A'])
    // sans le surplus, les deux scores sont égaux : ordre de la base
    const noSurplus = rankMoneyball([b, a], { weights: { ...ONES.weights, surplus: 0 }, sort: 'score', limit: 10 })
    expect(noSurplus.rows.map((r) => r.player.index)).toEqual([0, 1])
    // valeur inconnue toujours en dernier, quel que soit le sens
    expect(rankMoneyball([b, a], { weights: ONES.weights, sort: 'surplus', desc: false, limit: 10 }).rows[1].player.name).toBe('A')
    expect(rankMoneyball([a, b], { weights: ONES.weights, sort: 'name', limit: 1 })).toMatchObject({ total: 2, rows: [{ player: { name: 'A' } }] })
  })

  it('réglages : garde les valeurs par défaut pour un réglage absent ou invalide et borne les autres', () => {
    expect(normalizeMoneyballParams(null)).toEqual(DEFAULT_MONEYBALL_PARAMS)
    const p = normalizeMoneyballParams({ depthShare: 3, minGain: 'x', weights: { gain: 2 }, ageBands: [30, 20, 20, 99], outputWeights: { att: { xg: 3, goals: -1 } } })
    expect(p.depthShare).toBe(1)
    expect(p.minGain).toBe(DEFAULT_MONEYBALL_PARAMS.minGain)
    expect(p.weights).toEqual({ ...DEFAULT_MONEYBALL_PARAMS.weights, gain: 2 })
    expect(p.ageBands).toEqual([20, 30])
    expect(p.outputWeights.att).toEqual({ xg: 3 })
    expect(p.outputWeights.gk).toEqual(DEFAULT_MONEYBALL_PARAMS.outputWeights.gk)
  })

  it('valeur à 0 € : inconnue (non calculée par le jeu), pas gratuite', () => {
    const r = evaluate(scout({ value: 0 }), 26, model, [slot], [60], TODAY, ONES)
    expect(r.fee).toBeNull()
    expect(r.surplus).toBeNull()
    expect(r.contract).toBe(0)
    expect(r.score).toBeCloseTo(r.gain)
  })

  it('mode réaliste : club pas trop fort, joueur atteignable, prix et salaire dans les moyens', () => {
    const reach = { clubLevel: 75, level: 65, fee: 10e6, wage: 50_000 }
    const ok = (over: Partial<ScoutPlayer>, fee: number | null = 5e6) => withinReach(reach, { player: scout(over), fee }, model)
    expect(ok({ club: 0 })).toBe(true)
    expect(ok({ club: 1 })).toBe(false) // club de niveau 80
    expect(ok({ club: -1 })).toBe(true) // niveau de club inconnu
    expect(ok({}, 20e6)).toBe(false)
    expect(ok({}, null)).toBe(true) // valeur inconnue
    expect(ok({ wage: 80_000 })).toBe(false)
    expect(ok({ wage: null })).toBe(true)
    expect(withinReach({ ...reach, level: 55 }, { player: scout({}), fee: 5e6 }, model)).toBe(false) // note 60
  })

  it('lit le marché par ligne quand la tranche d\'âge manque', () => {
    expect(expectedScore(model.market, 'att', 19, 1e7)).toBe(60)
    expect(expectedScore(model.market, 'gk', 19, 1e7)).toBeNull()
  })
})

describe('club de l\'effectif', () => {
  it('trouve le club où sont la plupart des joueurs de l\'effectif', () => {
    const db = {
      clubs: [], players: [
        scout({ index: 0, name: 'Á Un', club: 3 }), scout({ index: 1, name: 'Deux', club: 3 }),
        scout({ index: 2, name: 'Trois', club: 5, owner: 3 }), scout({ index: 3, name: 'Quatre', club: 7 }),
      ],
    } as unknown as ScoutDb
    const squad = ['A Un', 'Deux', 'Trois', 'Quatre'].map((name) => ({ name, nationality: 'fr' }) as Player)
    expect(squadClubIndex(db, squad)).toBe(3)
    expect(squadClubIndex(db, squad.slice(0, 2))).toBe(-1)
  })

  it('plafonds du mode réaliste', () => {
    const squad = [{ value: 30e6, wage: 50_000 }, { value: 10e6, wage: 20_000 }, { value: null, wage: null }]
    expect(reachOf(new Float32Array([NaN, 72]), 1, squad)).toEqual({ clubLevel: 75, level: 84, fee: 20e6, wage: 60_000 })
    expect(reachOf(new Float32Array([NaN]), 0, [])).toEqual({ clubLevel: null, level: null, fee: null, wage: null })
  })

  it('poste principal : le plus familier', () => {
    expect(primaryPosition(scout({ pos: 3 }))).toBe('DC')
    expect(primaryPosition(scout({ positions: new Uint8Array(15).fill(1) }))).toBeNull()
  })
})

describe('calcul en Rust', () => {
  const role: RoleDefinition = { id: 'st', name: 'Buteur', positions: ['ST'], weights: { finishing: 5 } }
  const team: TeamSlot[] = ['a', 'b'].map((slotId) => ({
    slotId, ip: { role, position: 'ST' }, oop: { role, position: 'ST' }, starter: 50, starterName: null, backup: 30,
  }))
  const db = {
    refreshedAt: new Date(1000), savePath: '', gameDate: TODAY,
    leagues: [{ rule: 'eng_prem', nation: 'gb-eng', group: 0, fullName: 'Premier League' }], clubs: [{ name: 'A', nation: 'fr', league: 0 }],
    players: [scout({ index: 0, name: 'Élan Silva' }), scout({ index: 1, name: 'Autre' })],
  } as ScoutDb

  it('prépare les demandes : poids des stats dans leur ordre, joueurs filtrés par nom et shortlist', () => {
    const req = modelRequest(db, [role], TODAY, DEFAULT_MONEYBALL_PARAMS, 'k')
    expect(req.params.outputWeights[0]).toEqual(['gk', Object.entries(OUTPUT_WEIGHTS.gk)])
    expect(req.rating).toMatchObject({ refreshedAt: 1000, count: 2 })
    expect(allowedPlayers(db, { search: 'elan', only: null })).toEqual([0])
    expect(allowedPlayers(db, { search: '', only: new Set(['nope']) })).toEqual([])
    expect(allowedPlayers(db, { search: '', only: null })).toBeNull()
    const f = { search: '', slotId: 'b', minAge: null, maxAge: null, maxFee: null, maxWage: null, hideLoaned: false, onlyGain: false, ownClub: -1 }
    const ev = evalRequest(db, req, team, f, DEFAULT_MONEYBALL_PARAMS)
    expect(ev.slots).toEqual([{ starter: 50, backup: 30 }])
    expect(ev.parts).toEqual([{ role: 0, positions: [12] }, { role: 0, positions: [12] }])
  })

  it('reconstruit le modèle et les lignes renvoyés', () => {
    const view: ModelView = {
      byGroup: [['att:2', [[6, 40]]]], byLine: [['att', [[6, 40]]]], ageBands: AGE_BANDS, norms: [['att', [['xg', 0.3, 0.1]]]],
      fits: [['att', { a: 1, b: 2, c: 3, d: 0, sd: 1, level: 50, league: 50 }]], scores: [61.5, 0], clubLevels: [null], leagueLevels: [55.25],
    }
    const model = modelFromView(db, view, DEFAULT_MONEYBALL_PARAMS)
    expect(model.market.byGroup.get('att:2')).toEqual([[6, 40]])
    expect(model.output.norms.get('att')?.get('xg')).toEqual({ mean: 0.3, sd: 0.1 })
    expect(Number.isNaN(model.clubLevels[0])).toBe(true)
    expect(model.leagueLabels).toEqual(['Premier League'])
    const values = Float64Array.from([1, 26, 0, 60, 61.5, NaN, 0, 55.3, 10, NaN, 2, 2, 1, 0, NaN, 1e6, 11])
    const [row] = rowsFromEval(db, model, team, { slotId: 'b' }, values)
    expect(row).toMatchObject({
      player: db.players[1], age: 26, slot: team[1], slotRating: 60, clubLevel: null, leagueLabel: 'Premier League', leagueLevel: 55.3,
      surplus: null, perf: 2, tier: null, fee: 1e6, score: 11,
    })
  })
})

describe('classement en Rust', () => {
  it('envoie les classes alphabétiques et relit les lignes classées', () => {
    const db = {
      clubs: [], leagues: [],
      players: [scout({ index: 0, name: 'José' }), scout({ index: 1, name: 'Jose' }), scout({ index: 2, name: 'Ana' })],
    } as unknown as ScoutDb
    const rank = { weights: DEFAULT_MONEYBALL_PARAMS.weights, sort: 'name' as const, limit: 2 }
    expect(rankRequest(db, { leagueLabels: [] }, 'k', rank)).toMatchObject({ key: 'k', sort: 'name', desc: null, limit: 2, textRank: [1, 1, 0] })
    expect(rankRequest(db, { leagueLabels: ['B', '', 'a'] }, 'k', { ...rank, sort: 'league' }).textRank).toEqual([2, -1, 1])
    expect(rankRequest(db, { leagueLabels: [] }, 'k', { ...rank, sort: 'gain' })).not.toHaveProperty('textRank')
    const model = { leagueLabels: [] } as unknown as MoneyballModel
    const buf = Float64Array.from([5, 2, 26, -1, 60, 61.5, NaN, -1, NaN, 10, NaN, NaN, NaN, 1, 0, NaN, NaN, 9]).buffer
    const res = rankedFromRust(db, model, [], { slotId: null }, buf)
    expect(res.total).toBe(5)
    expect(res.rows[0]).toMatchObject({ player: db.players[2], slot: null, gain: 10, score: 9, fee: null })
  })

  it('départage comme des égaux deux noms jugés égaux', () => {
    const a = { ...scout({ index: 0, name: 'José' }) }
    const rows = [
      { player: a, score: 1 }, { player: scout({ index: 1, name: 'Jose' }), score: 5 },
    ].map(({ player, score }) => ({
      player, age: 20, slot: null, slotRating: 0, rating: 50, clubLevel: null, league: -1, leagueLabel: '', leagueLevel: null, gain: score,
      surplus: null, perf: null, perfRaw: null, perfFactor: 1, contract: 0, tier: null, fee: null, score,
    }))
    expect(rankMoneyball(rows, { weights: ONES.weights, sort: 'name', limit: 2 }).rows.map((r) => r.player.index)).toEqual([1, 0])
  })
})

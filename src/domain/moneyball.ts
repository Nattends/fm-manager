import { ageAt, SAVE_POSITIONS, type GameDate } from './fmSave'
import { clubLeagueLevel, leagueLabel, leagueLevels } from './leagues'
import { clearEleven, computeLineup } from './lineup'
import { normalizeText } from './photoMatch'
import type { Position } from './positions'
import {
  bestScores, bestScoresPayload, normalizedNames, partsPayload, textClasses, scoutAges, scoutKey, scoutRater, type RatingPayload, type RolePart, type ScoutDb, type ScoutPlayer,
} from './scouting'
import { seasonStat } from './seasonStats'
import type { Player, RoleDefinition, TacticSlot } from './types'

/**
 * Moneyball : repérer les joueurs que le marché sous-évalue et qui renforcent vraiment l'équipe.
 * Cinq critères, tous exprimés en points de note (même échelle que les notes de rôle) pour pouvoir les additionner :
 * - gain : hausse de la note du titulaire (et, en partie, du remplaçant) au meilleur poste de la tactique ;
 * - surplus : note du joueur moins la note habituelle d'un joueur du même coût, de la même ligne et du même âge ;
 * - rendement : production sur le terrain (xG, xA, tirs, dribbles, tacles, passes, duels aériens, centres, arrêts, note…) au-dessus ou
 *   en dessous de celle attendue d'après ses attributs, le niveau de son club et celui de son championnat, convertie en
 *   points de note, puis pondérée selon l'écart entre son championnat et le nôtre (`leagueFactor`) ;
 * - contrat : surplus gagné grâce à une indemnité réduite (libre, fin de contrat proche) ;
 * - championnat (`tier`) : bonus ou malus selon l'écart entre le niveau de son championnat et celui du nôtre (`leagueTier`).
 * Tous les coefficients sont dans `MoneyballParams` (réglables dans Settings) ; les valeurs par défaut sont ci-dessous.
 */

/** Gain minimal (points de note) pour « renforce mon équipe » : en dessous, le joueur ne change rien. */
export const MIN_GAIN = 1
/** Part du gain sur le remplaçant comptée dans le gain d'équipe (la profondeur compte, moins que le XI). */
export const DEPTH_SHARE = 0.3
/** Minutes minimum dans la saison pour juger le rendement d'un joueur (et pour apprendre le modèle). */
export const OUTPUT_MIN_MINUTES = 450
/** Minutes « fictives » au rendement attendu : un écart sur 450 minutes compte un tiers, sur 30 matchs presque entièrement. */
export const OUTPUT_PRIOR_MINUTES = 900
/** Points de note par écart-type de rendement : 1 écart-type au-dessus de l'attendu ≈ un joueur 4 points meilleur. */
export const OUTPUT_POINTS_PER_SD = 4
/** Écart de rendement maximal, en points de note (3 écarts-types). */
export const OUTPUT_CAP = 12

export type Line = 'gk' | 'def' | 'mid' | 'att'

const LINE_OF: Record<Position, Line> = {
  GK: 'gk',
  DL: 'def', DC: 'def', DR: 'def', WBL: 'def', WBR: 'def',
  DM: 'mid', ML: 'mid', MC: 'mid', MR: 'mid',
  AML: 'att', AMC: 'att', AMR: 'att', ST: 'att',
}

/**
 * Bornes hautes des tranches d'âge du marché (la dernière tranche va au-delà) : à note égale, les jeunes coûtent plus
 * cher (on paie leur potentiel) et les plus de 30 ans de moins en moins (déclin).
 */
export const AGE_BANDS = [20, 23, 27, 30, 32, 34]

/** Valeur de transfert connue : 0 € (un quart des joueurs sous contrat, souvent hors des ligues chargées) veut dire non calculée. */
export function knownValue(p: Pick<ScoutPlayer, 'value'>): number | null {
  return p.value !== null && p.value > 0 ? p.value : null
}

function ageBand(age: number, bands: readonly number[]): number {
  const i = bands.findIndex((max) => age <= max)
  return i < 0 ? bands.length : i
}

/** Poste le plus familier du joueur, null s'il n'en a aucun. */
export function primaryPosition(p: ScoutPlayer): Position | null {
  let best: Position | null = null
  let fam = 1
  for (let i = 0; i < SAVE_POSITIONS.length; i++) {
    const pos = SAVE_POSITIONS[i]
    if (pos && p.positions[i] > fam) {
      fam = p.positions[i]
      best = pos
    }
  }
  return best
}

/** Jours avant la fin du contrat (négatif s'il est fini), null si inconnue. */
export function contractDays(end: GameDate | null, today: GameDate): number | null {
  if (!end) return null
  return Math.round((Date.UTC(end.year, 0, end.day) - Date.UTC(today.year, 0, today.day)) / 86400000)
}

/** Réduction de l'indemnité selon la fin de contrat. */
export interface FeeParams {
  /** Part payée pour un contrat terminé. */
  expired: number
  /** Jours restants en dessous desquels on paie `short` (pré-contrat possible). */
  shortDays: number
  short: number
  /** Jours restants en dessous desquels on paie `year`. */
  yearDays: number
  year: number
}

export const DEFAULT_FEE: FeeParams = { expired: 0, shortDays: 183, short: 0.35, yearDays: 365, year: 0.7 }

/**
 * Part de la valeur à payer, selon le contrat (estimation) : rien pour un contrat fini, environ un tiers à moins
 * de 6 mois (pré-contrat possible), 70 % à moins d'un an. Fin de contrat inconnue (environ la moitié de la base) :
 * valeur entière. « Sans club » ne veut pas dire libre : le club de certains joueurs n'est pas décodé.
 */
export function feeFactor(p: Pick<ScoutPlayer, 'contractEnd'>, today: GameDate, fee: FeeParams = DEFAULT_FEE): number {
  const days = contractDays(p.contractEnd, today)
  if (days === null) return 1
  if (days <= 0) return fee.expired
  if (days <= fee.shortDays) return fee.short
  if (days <= fee.yearDays) return fee.year
  return 1
}

// --- courbes ---------------------------------------------------------------------------------------------

/** Courbe croissante (x, y), lue par interpolation linéaire, bornée aux extrémités. */
export type Curve = [x: number, y: number][]

export function readCurve(curve: Curve, x: number): number {
  if (!curve.length) return 0
  if (x <= curve[0][0]) return curve[0][1]
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i]
    if (x <= x1) {
      const [x0, y0] = curve[i - 1]
      return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0)
    }
  }
  return curve[curve.length - 1][1]
}

const median = (sorted: number[]) => {
  const m = sorted.length >> 1
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2
}

/**
 * Courbe croissante qui suit des points : paquets de `binSize` points (médianes de x et de y),
 * puis régression isotone (les paquets qui descendent sont fusionnés) pour que y ne baisse jamais quand x monte.
 */
export function fitCurve(points: { x: number; y: number }[], binSize: number): Curve {
  if (!points.length) return []
  const sorted = [...points].sort((a, b) => a.x - b.x)
  const count = Math.max(1, Math.round(sorted.length / Math.max(1, binSize)))
  const bins: { x: number; y: number; w: number }[] = []
  for (let b = 0; b < count; b++) {
    const chunk = sorted.slice(Math.floor((b * sorted.length) / count), Math.floor(((b + 1) * sorted.length) / count))
    if (!chunk.length) continue
    bins.push({ x: median(chunk.map((p) => p.x)), y: median(chunk.map((p) => p.y).sort((u, v) => u - v)), w: chunk.length })
  }
  // fusion des paquets voisins qui ne montent pas (pool adjacent violators)
  const pools: { x: number; y: number; w: number }[] = []
  for (const bin of bins) {
    pools.push({ ...bin })
    while (pools.length > 1 && pools[pools.length - 2].y >= pools[pools.length - 1].y) {
      const b = pools.pop()!
      const a = pools.pop()!
      const w = a.w + b.w
      pools.push({ x: (a.x * a.w + b.x * b.w) / w, y: (a.y * a.w + b.y * b.w) / w, w })
    }
  }
  return pools.map((p) => [p.x, p.y])
}

// --- paramètres -----------------------------------------------------------------------------------------

/**
 * Groupes de comparaison du rendement : plus fins que les lignes, un sentinelle ne produit pas comme un relayeur
 * ni un latéral comme un axial.
 */
export type OutputGroup = 'gk' | 'cb' | 'fb' | 'dm' | 'mid' | 'att'
export const OUTPUT_GROUPS: OutputGroup[] = ['gk', 'cb', 'fb', 'dm', 'mid', 'att']

export type OutputStat =
  | 'xg' | 'goals' | 'xa' | 'shotsOnTarget' | 'dribbles' | 'tacklesWon' | 'passes' | 'passPct'
  | 'aerialsWon' | 'aerialPct' | 'crossPct' | 'savePct' | 'conceded' | 'rating'
export const OUTPUT_STATS: OutputStat[] = [
  'xg', 'goals', 'xa', 'shotsOnTarget', 'dribbles', 'tacklesWon', 'passes', 'passPct',
  'aerialsWon', 'aerialPct', 'crossPct', 'savePct', 'conceded', 'rating',
]
/** Pourcentages (affichés en %), et stats où moins = mieux (comptées en négatif dans l'indice). */
export const OUTPUT_PCT_STATS: OutputStat[] = ['passPct', 'aerialPct', 'crossPct', 'savePct']
export const OUTPUT_LOWER_BETTER: OutputStat[] = ['conceded']

export type OutputWeights = Record<OutputGroup, Partial<Record<OutputStat, number>>>

/**
 * Poids des stats dans l'indice de chaque ligne : ce qui fait un bon attaquant n'est pas ce qui fait un bon défenseur.
 * Les xG pèsent plus que les buts (la finition varie beaucoup d'une saison à l'autre). Les duels aériens comptent
 * surtout pour les défenseurs centraux ; les gardiens sont jugés sur le % d'arrêts et les buts encaissés (qui dépendent
 * aussi de la défense : le niveau du club, dans la régression, en corrige une partie).
 */
export const OUTPUT_WEIGHTS: OutputWeights = {
  att: { xg: 2, goals: 1, xa: 1, shotsOnTarget: 0.5, dribbles: 0.5, aerialsWon: 0.25, rating: 1 },
  mid: { xa: 1.5, xg: 0.75, passes: 0.75, passPct: 0.5, tacklesWon: 0.75, dribbles: 0.5, rating: 1 },
  dm: { tacklesWon: 1.25, passes: 0.75, passPct: 0.75, xa: 0.5, xg: 0.25, aerialPct: 0.25, rating: 1 },
  fb: { tacklesWon: 0.75, xa: 1, dribbles: 0.5, passPct: 0.5, passes: 0.25, crossPct: 0.25, rating: 1.5 },
  cb: { tacklesWon: 1, aerialsWon: 0.5, aerialPct: 0.75, passPct: 0.75, passes: 0.5, xg: 0.25, rating: 1.5 },
  gk: { savePct: 2, conceded: 0.75, passPct: 0.5, rating: 1.5 },
}

export interface MoneyballWeights {
  gain: number
  surplus: number
  perf: number
  contract: number
  tier: number
}

/**
 * Poids par défaut : le gain d'équipe compte entier ; le surplus et le contrat à moitié (la valeur FM baisse déjà
 * quand le contrat se termine, et un très bon rapport note / prix ne sert à rien s'il ne renforce pas l'équipe).
 */
export const DEFAULT_WEIGHTS: MoneyballWeights = { gain: 1, surplus: 0.5, perf: 1, contract: 0.5, tier: 1 }

/** Tous les réglages du Moneyball. */
export interface MoneyballParams {
  /** Poids des quatre critères dans le score. */
  weights: MoneyballWeights
  minGain: number
  depthShare: number
  outputMinMinutes: number
  outputPriorMinutes: number
  outputPointsPerSd: number
  outputCap: number
  outputWeights: OutputWeights
  fee: FeeParams
  /** Bornes hautes des tranches d'âge du marché, croissantes. */
  ageBands: number[]
  /** Joueurs minimum d'une tranche (ligne × âge) pour lui apprendre sa propre courbe de marché. */
  marketMinGroup: number
  /** Joueurs comptés dans le niveau d'un club, et minimum pour qu'il soit connu. */
  clubTop: number
  clubMinPlayers: number
  /** Mode réaliste. */
  reachClubMargin: number
  reachLevelMargin: number
  reachFeeTop: number
  reachWageFactor: number
  /** Pondération inter-ligues du rendement : voir `leagueFactor`. */
  leagueFactorPerPoint: number
  leagueFactorMin: number
  leagueFactorMax: number
  /** Critère championnat : points de note par point d'écart de niveau, et bonus / malus maximal (voir `leagueTier`). */
  tierPerPoint: number
  tierCap: number
}

export const DEFAULT_MONEYBALL_PARAMS: MoneyballParams = {
  weights: DEFAULT_WEIGHTS,
  minGain: MIN_GAIN,
  depthShare: DEPTH_SHARE,
  outputMinMinutes: OUTPUT_MIN_MINUTES,
  outputPriorMinutes: OUTPUT_PRIOR_MINUTES,
  outputPointsPerSd: OUTPUT_POINTS_PER_SD,
  outputCap: OUTPUT_CAP,
  outputWeights: OUTPUT_WEIGHTS,
  fee: DEFAULT_FEE,
  ageBands: AGE_BANDS,
  marketMinGroup: 100,
  clubTop: 16,
  clubMinPlayers: 11,
  reachClubMargin: 3,
  reachLevelMargin: 12,
  reachFeeTop: 11,
  reachWageFactor: 1.2,
  leagueFactorPerPoint: 0.04,
  leagueFactorMin: 0.3,
  leagueFactorMax: 1.5,
  tierPerPoint: 0.25,
  tierCap: 5,
}

/** Réglages enregistrés remis d'aplomb : valeur manquante ou invalide = valeur par défaut, bornes appliquées. */
export function normalizeMoneyballParams(raw: unknown): MoneyballParams {
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
  const r = obj(raw)
  const d = DEFAULT_MONEYBALL_PARAMS
  const num = (v: unknown, def: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : def
  const int = (v: unknown, def: number, min: number, max: number) => Math.round(num(v, def, min, max))
  const w = obj(r.weights)
  const f = obj(r.fee)
  const ow = obj(r.outputWeights)
  const outputWeights = Object.fromEntries(OUTPUT_GROUPS.map((g) => {
    const stored = ow[g]
    if (!stored || typeof stored !== 'object') return [g, d.outputWeights[g]]
    const s = obj(stored)
    const entries = OUTPUT_STATS.flatMap((stat) => {
      const v = num(s[stat], 0, 0, 10)
      return v > 0 ? [[stat, v] as const] : []
    })
    return [g, Object.fromEntries(entries)]
  })) as OutputWeights
  const bands = Array.isArray(r.ageBands)
    ? [...new Set(r.ageBands.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 14 && v <= 45).map(Math.round))].sort((a, b) => a - b)
    : d.ageBands
  return {
    weights: {
      gain: num(w.gain, d.weights.gain, 0, 5),
      surplus: num(w.surplus, d.weights.surplus, 0, 5),
      perf: num(w.perf, d.weights.perf, 0, 5),
      contract: num(w.contract, d.weights.contract, 0, 5),
      tier: num(w.tier, d.weights.tier, 0, 5),
    },
    minGain: num(r.minGain, d.minGain, 0, 30),
    depthShare: num(r.depthShare, d.depthShare, 0, 1),
    outputMinMinutes: int(r.outputMinMinutes, d.outputMinMinutes, 0, 5000),
    outputPriorMinutes: int(r.outputPriorMinutes, d.outputPriorMinutes, 0, 10000),
    outputPointsPerSd: num(r.outputPointsPerSd, d.outputPointsPerSd, 0, 20),
    outputCap: num(r.outputCap, d.outputCap, 0, 50),
    outputWeights,
    fee: {
      expired: num(f.expired, d.fee.expired, 0, 1),
      shortDays: int(f.shortDays, d.fee.shortDays, 0, 3650),
      short: num(f.short, d.fee.short, 0, 1),
      yearDays: int(f.yearDays, d.fee.yearDays, 0, 3650),
      year: num(f.year, d.fee.year, 0, 1),
    },
    ageBands: bands,
    marketMinGroup: int(r.marketMinGroup, d.marketMinGroup, 10, 100000),
    clubTop: int(r.clubTop, d.clubTop, 1, 60),
    clubMinPlayers: int(r.clubMinPlayers, d.clubMinPlayers, 1, 60),
    reachClubMargin: num(r.reachClubMargin, d.reachClubMargin, -50, 100),
    reachLevelMargin: num(r.reachLevelMargin, d.reachLevelMargin, -50, 100),
    reachFeeTop: int(r.reachFeeTop, d.reachFeeTop, 1, 60),
    reachWageFactor: num(r.reachWageFactor, d.reachWageFactor, 0, 20),
    leagueFactorPerPoint: num(r.leagueFactorPerPoint, d.leagueFactorPerPoint, 0, 1),
    leagueFactorMin: num(r.leagueFactorMin, d.leagueFactorMin, 0.05, 1),
    leagueFactorMax: num(r.leagueFactorMax, d.leagueFactorMax, 1, 10),
    tierPerPoint: num(r.tierPerPoint, d.tierPerPoint, 0, 5),
    tierCap: num(r.tierCap, d.tierCap, 0, 50),
  }
}

/** Partie des réglages utilisée pour apprendre le modèle (les autres ne demandent pas de le recalculer). */
export function modelParamsKey(p: MoneyballParams): string {
  return JSON.stringify([p.outputMinMinutes, p.outputWeights, p.ageBands, p.marketMinGroup, p.clubTop, p.clubMinPlayers])
}

// --- modèles appris sur la base ------------------------------------------------------------------------

export interface MarketModel {
  /** Note habituelle par ligne et tranche d'âge, selon le log10 du coût. */
  byGroup: Map<string, Curve>
  /** Repli par ligne (tous âges) quand une tranche a trop peu de joueurs. */
  byLine: Map<Line, Curve>
  /** Tranches d'âge utilisées pour apprendre `byGroup`. */
  ageBands: readonly number[]
}

/**
 * Rendement : un indice de production par ligne (moyenne pondérée des écarts réduits de ses stats), comparé à celui
 * attendu d'après la note du joueur, le niveau de son club (un club qui domine produit plus) et celui de son
 * championnat (des adversaires plus forts font produire moins).
 */
export interface OutputModel {
  /** Moyenne et écart-type de chaque stat, par ligne (joueurs ayant assez joué). */
  norms: Map<OutputGroup, Map<OutputStat, { mean: number; sd: number }>>
  /**
   * Indice attendu = a + b × note + c × niveau du club + d × niveau du championnat ; sd = écart-type des écarts à l'attendu,
   * level / league = niveaux moyens (remplacent un niveau inconnu).
   */
  fits: Map<OutputGroup, OutputFit>
  /** Poids des stats utilisés pour apprendre le modèle. */
  weights: OutputWeights
}

export interface OutputFit {
  a: number
  b: number
  c: number
  /** 0 quand les championnats ne sont pas connus (base lue avant la v0.27). */
  d: number
  sd: number
  level: number
  league: number
}

export interface MoneyballModel {
  market: MarketModel
  output: OutputModel
  /** Meilleure note de chaque joueur (par `index`). */
  scores: Float32Array
  /** Niveau de chaque club (par index de club), NaN si trop peu de joueurs : voir `clubLevels`. */
  clubLevels: Float32Array
  /** Niveau de chaque championnat (par index de championnat), NaN si inconnu : voir `leagueLevels`. */
  leagueLevels: Float32Array
  /** Championnat de chaque club (par index de club, -1 = inconnu) et nom affiché de chaque championnat. */
  clubLeagues: Int32Array
  leagueLabels: string[]
}

/** Championnat d'un club dans le modèle (-1 si inconnu) et son niveau (NaN si inconnu). */
export function leagueOfClub(model: Pick<MoneyballModel, 'clubLeagues' | 'leagueLevels'>, club: number): { league: number; level: number } {
  const league = club >= 0 ? model.clubLeagues[club] ?? -1 : -1
  return { league, level: league >= 0 ? model.leagueLevels[league] ?? NaN : NaN }
}

/**
 * Niveau de chaque club : moyenne des meilleures notes de ses `top` meilleurs joueurs (prêtés compris, au club
 * qui les accueille), NaN sous `minPlayers` joueurs. Sert de réputation : la sauvegarde ne la donne pas.
 */
export function clubLevels(db: ScoutDb, scores: Float32Array, top = DEFAULT_MONEYBALL_PARAMS.clubTop, minPlayers = DEFAULT_MONEYBALL_PARAMS.clubMinPlayers): Float32Array {
  const byClub: number[][] = db.clubs.map(() => [])
  for (const p of db.players) if (p.club >= 0) byClub[p.club]?.push(scores[p.index])
  return Float32Array.from(byClub, (list) => {
    if (list.length < minPlayers) return NaN
    const best = list.sort((a, b) => b - a).slice(0, top)
    return best.reduce((s, x) => s + x, 0) / best.length
  })
}

/** Plafonds du mode réaliste ; null = pas de plafond. */
export interface Reach {
  /** Niveau de club maximal d'où un joueur accepterait de venir. */
  clubLevel: number | null
  /** Note maximale d'un joueur qui accepterait de venir. */
  level: number | null
  /** Indemnité estimée maximale, en euros. */
  fee: number | null
  /** Salaire hebdomadaire maximal, en euros. */
  wage: number | null
}

/** Marge au-dessus du niveau du club : un joueur d'un club un peu plus fort peut venir, pas d'un club bien plus fort. */
export const REACH_CLUB_MARGIN = DEFAULT_MONEYBALL_PARAMS.reachClubMargin
/** Note maximale d'une recrue, au-dessus du niveau du club. */
export const REACH_LEVEL_MARGIN = DEFAULT_MONEYBALL_PARAMS.reachLevelMargin
/** Salaire maximal : plus gros salaire de l'effectif × ce facteur. */
export const REACH_WAGE_FACTOR = DEFAULT_MONEYBALL_PARAMS.reachWageFactor

/**
 * Plafonds du mode réaliste, d'après le niveau du club dans la base et les valeurs et salaires de l'effectif :
 * indemnité ≤ moyenne des valeurs des `reachFeeTop` joueurs les plus chers, salaire ≤ plus gros salaire × `reachWageFactor`.
 */
export function reachOf(levels: Float32Array, ownClub: number, squad: Pick<Player, 'value' | 'wage'>[], params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS): Reach {
  const own = ownClub >= 0 ? levels[ownClub] : NaN
  const values = squad.map((p) => p.value ?? 0).filter((v) => v > 0).sort((a, b) => b - a).slice(0, params.reachFeeTop)
  const wages = squad.map((p) => p.wage ?? 0).filter((v) => v > 0)
  return {
    clubLevel: Number.isNaN(own) ? null : own + params.reachClubMargin,
    level: Number.isNaN(own) ? null : own + params.reachLevelMargin,
    fee: values.length ? values.reduce((s, v) => s + v, 0) / values.length : null,
    wage: wages.length ? Math.max(...wages) * params.reachWageFactor : null,
  }
}

/** Le joueur entre-t-il dans les plafonds ? Montant ou niveau de club inconnu : accepté. */
export function withinReach(reach: Reach, row: Pick<MoneyballRow, 'player' | 'fee'>, model: MoneyballModel): boolean {
  const p = row.player
  if (reach.level !== null && model.scores[p.index] > reach.level) return false
  const club = p.club >= 0 ? model.clubLevels[p.club] : NaN
  if (reach.clubLevel !== null && !Number.isNaN(club) && club > reach.clubLevel) return false
  if (reach.fee !== null && row.fee !== null && row.fee > reach.fee) return false
  if (reach.wage !== null && p.wage !== null && p.wage > reach.wage) return false
  return true
}

const groupKey = (line: Line, band: number) => `${line}:${band}`
const logCost = (cost: number) => Math.log10(Math.max(cost, 1e4))

/** Apprend sur toute la base ce que coûte une note (marché) et ce qu'une note donne en match. */
export function buildModel(db: ScoutDb, roles: RoleDefinition[], today: GameDate, params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS): MoneyballModel {
  const { scores } = bestScores(db, roles)
  const groups = new Map<string, { x: number; y: number }[]>()
  const lines = new Map<Line, { x: number; y: number }[]>()
  const levels = clubLevels(db, scores, params.clubTop, params.clubMinPlayers)
  const leagues = leagueLevels(db, levels)
  const played: OutputSample[] = []
  for (const p of db.players) {
    const score = scores[p.index]
    const pos = primaryPosition(p)
    if (score <= 0 || !pos) continue
    if ((p.stats?.minutes ?? 0) >= params.outputMinMinutes) {
      played.push({ p, group: OUTPUT_GROUP_OF[pos], score, level: p.club >= 0 ? levels[p.club] : NaN, league: clubLeagueLevel(db, leagues, p.club) })
    }
    // marché : joueurs d'un club connu avec une valeur connue
    const value = knownValue(p)
    if (p.club < 0 || value === null) continue
    // coût = valeur de transfert seule : le salaire est inconnu pour près de la moitié de la base
    const point = { x: logCost(value), y: score }
    const line = LINE_OF[pos]
    const key = groupKey(line, ageBand(ageAt(p.birth, today), params.ageBands))
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(point)
    if (!lines.has(line)) lines.set(line, [])
    lines.get(line)!.push(point)
  }
  const fit = (pts: { x: number; y: number }[]) => fitCurve(pts, Math.max(40, Math.ceil(pts.length / 25)))
  const byGroup = new Map<string, Curve>()
  for (const [key, pts] of groups) if (pts.length >= params.marketMinGroup) byGroup.set(key, fit(pts))
  const byLine = new Map<Line, Curve>()
  for (const [line, pts] of lines) byLine.set(line, fit(pts))

  return {
    market: { byGroup, byLine, ageBands: params.ageBands }, output: buildOutput(played, params.outputWeights), scores,
    clubLevels: levels, leagueLevels: leagues,
    clubLeagues: Int32Array.from(db.clubs, (c) => c.league), leagueLabels: db.leagues.map(leagueLabel),
  }
}

// --- rendement ------------------------------------------------------------------------------------------

export const OUTPUT_GROUP_OF: Record<Position, OutputGroup> = {
  GK: 'gk',
  DC: 'cb', DL: 'fb', DR: 'fb', WBL: 'fb', WBR: 'fb',
  DM: 'dm', ML: 'mid', MC: 'mid', MR: 'mid',
  AML: 'att', AMC: 'att', AMR: 'att', ST: 'att',
}

/**
 * Valeur d'une stat de la saison : par 90 minutes, sauf le pourcentage de passes réussies et la note moyenne.
 * null si elle n'est pas connue (pas de stats, aucune passe : certaines ligues n'ont que buts et notes).
 */
export function statValue(p: Pick<ScoutPlayer, 'stats' | 'avgRating'>, stat: OutputStat): number | null {
  const s = p.stats
  if (stat === 'rating') return p.avgRating
  if (!s?.minutes) return null
  const per90 = (n: number) => (n * 90) / s.minutes
  switch (stat) {
    case 'goals': return per90(s.goals)
    case 'passPct': return s.passes >= 20 ? (s.passesDone / s.passes) * 100 : null
    // stats étendues (base FMS6), mêmes règles que la fiche Scouting
    case 'aerialsWon': return seasonStat(p, 'aerialsWon90')
    case 'aerialPct': return seasonStat(p, 'aerialWinPct')
    case 'crossPct': return seasonStat(p, 'crossPct')
    case 'savePct': return seasonStat(p, 'savePct')
    case 'conceded': return seasonStat(p, 'conceded90')
    default:
      // stats détaillées absentes (ligue sans suivi) : ni passes ni tirs
      if (!s.passes && !s.shots) return null
      return per90({ xg: s.xg, xa: s.xa, shotsOnTarget: s.shotsOnTarget, dribbles: s.dribbles, tacklesWon: s.tacklesWon, passes: s.passes }[stat])
  }
}

interface OutputSample {
  p: ScoutPlayer
  group: OutputGroup
  score: number
  /** Niveau du club (NaN si inconnu). */
  level: number
  /** Niveau de son championnat (NaN si inconnu). */
  league: number
}

/** Joueurs d'un groupe dont le championnat est connu, minimum pour apprendre son effet sur la production. */
const OUTPUT_MIN_LEAGUE_SAMPLES = 100

/** Niveau de championnat pris pour un joueur : le sien, sinon celui de son club (un club moyen de son championnat), sinon la moyenne. */
function leagueOrProxy(league: number, level: number, fit: Pick<OutputFit, 'league'>): number {
  return !Number.isNaN(league) ? league : !Number.isNaN(level) ? level : fit.league
}

/** Indice de production d'un joueur : moyenne pondérée des écarts réduits de ses stats ; null sans stat connue. */
export function outputIndex(
  norms: Map<OutputStat, { mean: number; sd: number }> | undefined, p: Pick<ScoutPlayer, 'stats' | 'avgRating'>, group: OutputGroup,
  weights: OutputWeights = OUTPUT_WEIGHTS,
): number | null {
  if (!norms) return null
  let sum = 0
  let weight = 0
  for (const [stat, w] of Object.entries(weights[group]) as [OutputStat, number][]) {
    const v = statValue(p, stat)
    const n = norms.get(stat)
    if (v === null || !n || !n.sd || !w) continue
    const sign = OUTPUT_LOWER_BETTER.includes(stat) ? -1 : 1
    sum += (sign * w * (v - n.mean)) / n.sd
    weight += w
  }
  return weight ? sum / weight : null
}

/**
 * Moyennes et écarts-types des stats par groupe, puis régression de l'indice sur la note, le niveau du club et celui
 * du championnat (sur la note et le club seuls quand trop peu de championnats sont connus).
 */
export function buildOutput(samples: OutputSample[], weights: OutputWeights = OUTPUT_WEIGHTS): OutputModel {
  const norms = new Map<OutputGroup, Map<OutputStat, { mean: number; sd: number }>>()
  const fits = new Map<OutputGroup, OutputFit>()
  for (const group of OUTPUT_GROUPS) {
    const list = samples.filter((s) => s.group === group)
    const stats = new Map<OutputStat, { mean: number; sd: number }>()
    for (const stat of Object.keys(weights[group]) as OutputStat[]) {
      const vs = list.map((s) => statValue(s.p, stat)).filter((v): v is number => v !== null)
      if (vs.length < 50) continue
      const mean = vs.reduce((a, v) => a + v, 0) / vs.length
      const sd = Math.sqrt(vs.reduce((a, v) => a + (v - mean) ** 2, 0) / vs.length)
      stats.set(stat, { mean, sd })
    }
    norms.set(group, stats)
    const mean = (vs: number[]) => (vs.length ? vs.reduce((a, v) => a + v, 0) / vs.length : 0)
    const level = mean(list.map((s) => s.level).filter((v) => !Number.isNaN(v)))
    const knownLeagues = list.map((s) => s.league).filter((v) => !Number.isNaN(v))
    const league = knownLeagues.length ? mean(knownLeagues) : level
    const points = list.flatMap((s) => {
      const y = outputIndex(stats, s.p, group, weights)
      return y === null ? [] : [{ x: [s.score, Number.isNaN(s.level) ? level : s.level, leagueOrProxy(s.league, s.level, { league })], y }]
    })
    if (points.length < 100) continue
    const withLeague = knownLeagues.length >= OUTPUT_MIN_LEAGUE_SAMPLES ? regress(points) : null
    const coef = withLeague ?? regress(points.map((q) => ({ x: q.x.slice(0, 2), y: q.y })))
    if (!coef) continue
    const [a, b, c, d = 0] = coef
    const sd = Math.sqrt(points.reduce((s, q) => s + (q.y - a - b * q.x[0] - c * q.x[1] - d * q.x[2]) ** 2, 0) / points.length)
    if (sd > 0) fits.set(group, { a, b, c, d, sd, level, league })
  }
  return { norms, fits, weights }
}

/**
 * Moindres carrés y = c0 + c1 × x[0] + c2 × x[1] + … (équations normales sur les écarts à la moyenne, pivot de Gauss) ;
 * renvoie [c0, c1, …], null si les variables sont colinéaires.
 */
export function regress(points: { x: number[]; y: number }[]): number[] | null {
  const n = points.length
  const k = points[0]?.x.length ?? 0
  if (n <= k) return null
  const mx = Array.from({ length: k }, (_, j) => points.reduce((s, q) => s + q.x[j], 0) / n)
  const my = points.reduce((s, q) => s + q.y, 0) / n
  // matrice augmentée [Sxx | Sxy]
  const m = Array.from({ length: k }, () => new Array<number>(k + 1).fill(0))
  for (const q of points) {
    const dx = q.x.map((v, j) => v - mx[j])
    const dy = q.y - my
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) m[i][j] += dx[i] * dx[j]
      m[i][k] += dx[i] * dy
    }
  }
  const scale = m.map((row, j) => row[j])
  for (let col = 0; col < k; col++) {
    let pivot = col
    for (let r = col + 1; r < k; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r
    // colinéarité : pivot négligeable devant la variance de la variable
    if (Math.abs(m[pivot][col]) <= 1e-9 * scale[col]) return null
    ;[m[col], m[pivot]] = [m[pivot], m[col]]
    for (let r = 0; r < k; r++) {
      if (r === col) continue
      const f = m[r][col] / m[col][col]
      for (let c = col; c <= k; c++) m[r][c] -= f * m[col][c]
    }
  }
  const coef = m.map((row, i) => row[k] / row[i])
  return [my - coef.reduce((s, c, j) => s + c * mx[j], 0), ...coef]
}

/**
 * Écart de rendement en points de note : indice de production au-dessus (ou en dessous) de celui attendu pour sa note,
 * le niveau de son club et celui de son championnat, en écarts-types (× outputPointsPerSd), réduit s'il a peu joué.
 * La production suit peu les attributs : diviser par la pente donnerait des écarts démesurés.
 * null si pas assez de minutes ou de stats.
 */
export function outputPoints(
  model: OutputModel, p: Pick<ScoutPlayer, 'stats' | 'avgRating'>, group: OutputGroup, score: number, level: number,
  params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS, league = NaN,
): number | null {
  const minutes = p.stats?.minutes ?? 0
  const fit = model.fits.get(group)
  if (minutes < params.outputMinMinutes || !fit) return null
  const index = outputIndex(model.norms.get(group), p, group, model.weights)
  if (index === null) return null
  const expected = fit.a + fit.b * score + fit.c * (Number.isNaN(level) ? fit.level : level) + fit.d * leagueOrProxy(league, level, fit)
  const gap = ((index - expected) / fit.sd) * params.outputPointsPerSd * (minutes / (minutes + params.outputPriorMinutes))
  return Math.max(-params.outputCap, Math.min(params.outputCap, gap))
}

/**
 * Pondération inter-ligues du rendement : facteur 1 + `leagueFactorPerPoint` × (niveau de son championnat − niveau du
 * nôtre), borné à [`leagueFactorMin`, `leagueFactorMax`] ; 1 si l'un des deux est inconnu.
 */
export function leagueFactor(league: number, ownLeague: number, params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS): number {
  if (Number.isNaN(league) || Number.isNaN(ownLeague)) return 1
  const f = 1 + params.leagueFactorPerPoint * (league - ownLeague)
  return Math.max(params.leagueFactorMin, Math.min(params.leagueFactorMax, f))
}

/**
 * Rendement pondéré : un bon rendement dans un championnat plus faible que le nôtre compte moins (× facteur), un mauvais
 * compte plus (÷ facteur) ; l'inverse dans un championnat plus fort (prouvé à plus haut niveau).
 */
export function crossLeague(perf: number, factor: number): number {
  return perf >= 0 ? perf * factor : perf / factor
}

/**
 * Critère championnat, en points de note : `tierPerPoint` × (niveau de son championnat − niveau du nôtre), borné à
 * ±`tierCap` ; positif s'il joue dans un championnat plus fort (niveau prouvé), négatif dans un plus faible.
 * null si l'un des deux championnats est inconnu (compte 0 dans le score).
 */
export function leagueTier(league: number, ownLeague: number, params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS): number | null {
  if (Number.isNaN(league) || Number.isNaN(ownLeague)) return null
  const points = params.tierPerPoint * (league - ownLeague)
  // `|| 0` : pas de « −0 » quand le réglage vaut 0
  return Math.max(-params.tierCap, Math.min(params.tierCap, points)) || 0
}

/** Note habituelle d'un joueur de cette ligne et de cet âge pour ce coût ; null sans courbe. */
export function expectedScore(market: MarketModel, line: Line, age: number, cost: number): number | null {
  const curve = market.byGroup.get(groupKey(line, ageBand(age, market.ageBands))) ?? market.byLine.get(line)
  return curve?.length ? readCurve(curve, logCost(cost)) : null
}

// --- équipe ---------------------------------------------------------------------------------------------

export interface TeamSlot {
  slotId: string
  ip: { role: RoleDefinition; position: Position }
  oop: { role: RoleDefinition; position: Position }
  /** Note globale du titulaire du meilleur XI (0 = poste vide). */
  starter: number
  starterName: string | null
  /** Note globale du meilleur remplaçant (0 = aucun). */
  backup: number
}

/** Postes de la tactique avec le titulaire et le remplaçant du meilleur XI (placements ignorés). */
export function teamSlots(slots: TacticSlot[], players: Player[], roles: RoleDefinition[]): TeamSlot[] {
  const free = clearEleven(slots)
  const ip = computeLineup(free, players, roles, [], 'ip')
  const oop = computeLineup(free, players, roles, [], 'oop')
  return ip.slots.map((s, i) => ({
    slotId: s.tacticSlot.slotId,
    ip: { role: s.role, position: s.slot.position },
    oop: { role: oop.slots[i].role, position: oop.slots[i].slot.position },
    starter: s.starter?.overall ?? 0,
    starterName: s.starter?.player.name ?? null,
    backup: s.backups[0]?.overall ?? 0,
  }))
}

/** Gain d'équipe d'un joueur noté `rating` sur un poste : nouveau titulaire, et en partie (`depthShare`) nouvelle doublure. */
export function slotGain(rating: number, slot: Pick<TeamSlot, 'starter' | 'backup'>, depthShare = DEPTH_SHARE): number {
  const starter = Math.max(rating, slot.starter)
  const backup = Math.max(Math.min(rating, slot.starter), slot.backup)
  return starter - slot.starter + depthShare * (backup - slot.backup)
}

/**
 * Index du club de l'effectif dans la base : club (propriétaire pour un prêté) le plus fréquent parmi les joueurs
 * de l'effectif retrouvés par nom et nationalité ; -1 si moins de 3 sont retrouvés.
 */
export function squadClubIndex(db: ScoutDb, squad: Player[]): number {
  const wanted = new Set(squad.map((p) => `${normalizeText(p.name)}|${p.nationality}`))
  const names = normalizedNames(db)
  const counts = new Map<number, number>()
  for (const p of db.players) {
    if (!wanted.has(`${names[p.index]}|${p.nationality}`)) continue
    const club = p.owner >= 0 ? p.owner : p.club
    if (club >= 0) counts.set(club, (counts.get(club) ?? 0) + 1)
  }
  let best = -1
  let n = 2
  for (const [club, c] of counts) if (c > n) { best = club; n = c }
  return best
}

// --- recherche ------------------------------------------------------------------------------------------

export type MoneyballSort =
  | 'score' | 'gain' | 'surplus' | 'perf' | 'contract' | 'tier' | 'slotRating' | 'fee' | 'wage' | 'age' | 'name'
  | 'rating' | 'value' | 'contractEnd' | 'avgRating' | 'ca' | 'pa' | 'minutes' | 'goals' | 'assists' | 'xg' | 'xa' | 'clubLevel'
  | 'league' | 'leagueLevel'

/** Filtres qui décident quels joueurs sont évalués (le tri et les poids sont appliqués ensuite, sans tout recalculer). */
export interface MoneyballFilters {
  search: string
  /** Poste de la tactique visé, null = le meilleur poste du joueur. */
  slotId: string | null
  minAge: number | null
  maxAge: number | null
  /** Capacité actuelle minimale (1-200), null/undefined = sans limite ; inconnue = écartée. */
  minCa?: number | null
  /** Potentiel minimal (1-200), null/undefined = sans limite ; inconnu = écarté. */
  minPa?: number | null
  /** Indemnité estimée maximale (après réduction de contrat), en euros. */
  maxFee: number | null
  /** Salaire hebdomadaire maximal, en euros (un salaire inconnu passe : il l'est pour près de la moitié de la base). */
  maxWage: number | null
  hideLoaned: boolean
  /** Seulement les joueurs qui améliorent l'équipe d'au moins `params.minGain`. */
  onlyGain: boolean
  /** Club de l'effectif dans la base (ses joueurs sont écartés), -1 = aucun. */
  ownClub: number
  /** Mode réaliste : seulement les joueurs qui viendraient et que le club peut payer ; null = tous. */
  reach?: Reach | null
  only?: ReadonlySet<string> | null
}

export interface MoneyballRank {
  weights: MoneyballWeights
  sort: MoneyballSort
  desc?: boolean | null
  limit: number
}

export interface MoneyballRow {
  player: ScoutPlayer
  age: number
  /** Poste de la tactique où il apporte le plus (ou le poste visé). */
  slot: TeamSlot | null
  /** Note globale sur ce poste (moyenne avec et sans ballon). */
  slotRating: number
  /** Meilleure note du joueur (tous rôles avec ballon). */
  rating: number
  /** Niveau de son club, null s'il n'est pas connu. */
  clubLevel: number | null
  /** Son championnat (index dans `db.leagues`, -1 si inconnu) et le niveau de celui-ci (null si inconnu). */
  league: number
  leagueLabel: string
  leagueLevel: number | null
  gain: number
  /** Null si sa valeur est inconnue. */
  surplus: number | null
  /**
   * Écart de rendement (stats de la saison), après la pondération inter-ligues (`leagueFactor`) ; null s'il a trop
   * peu joué ou si ses stats ne sont pas suivies.
   */
  perf: number | null
  /** Écart de rendement avant pondération, et facteur appliqué (1 si un championnat est inconnu). */
  perfRaw: number | null
  perfFactor: number
  contract: number
  /** Critère championnat (`leagueTier`), null si son championnat ou le nôtre est inconnu. */
  tier: number | null
  /** Indemnité estimée (valeur × réduction de contrat), null si la valeur est inconnue. */
  fee: number | null
  /** Somme pondérée des critères (calculée au classement, d'après les poids). */
  score: number
}

/** Sens d'un premier clic : meilleures valeurs d'abord ; nom, âge, montants et fin de contrat croissants. */
export function moneyballDescending(sort: MoneyballSort): boolean {
  return !(sort === 'name' || sort === 'age' || sort === 'fee' || sort === 'wage' || sort === 'value' || sort === 'contractEnd')
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** Score d'une ligne : somme des critères multipliés par leur poids. */
export function weightedScore(r: Pick<MoneyballRow, 'gain' | 'surplus' | 'perf' | 'contract' | 'tier'>, w: MoneyballWeights): number {
  return round1(w.gain * r.gain + w.surplus * (r.surplus ?? 0) + w.perf * (r.perf ?? 0) + w.contract * r.contract + w.tier * (r.tier ?? 0))
}

/**
 * Note un joueur pour l'équipe et le marché (score calculé avec `params.weights`) ; `ratings[i]` = sa note globale
 * sur `slots[i]` (moyenne avec et sans ballon, voir `slotRater`) ; `ownLeague` = niveau de notre championnat
 * (NaN si inconnu), pour la pondération inter-ligues du rendement.
 */
export function evaluate(
  p: ScoutPlayer, age: number, model: MoneyballModel, slots: TeamSlot[], ratings: ArrayLike<number>,
  today: GameDate, params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS, ownLeague = NaN,
): MoneyballRow {
  let best: { slot: TeamSlot | null; rating: number; gain: number } = { slot: null, rating: 0, gain: -1 }
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]
    const rating = ratings[i]
    const gain = slotGain(rating, s, params.depthShare)
    if (gain > best.gain || (gain === best.gain && rating > best.rating)) best = { slot: s, rating, gain }
  }
  const score = model.scores[p.index]
  const club = p.club >= 0 ? model.clubLevels[p.club] : NaN
  const league = leagueOfClub(model, p.club)
  const pos = primaryPosition(p)
  const value = knownValue(p)
  const fee = value === null ? null : value * feeFactor(p, today, params.fee)
  let surplus: number | null = null
  let contract = 0
  let perfRaw: number | null = null
  const perfFactor = leagueFactor(league.level, ownLeague, params)
  if (pos && score > 0) {
    const line = LINE_OF[pos]
    perfRaw = outputPoints(model.output, p, OUTPUT_GROUP_OF[pos], score, club, params, league.level)
    const full = value === null ? null : expectedScore(model.market, line, age, value)
    if (full !== null) {
      surplus = score - full
      // contrat : note qu'on peut s'offrir en plus grâce à l'indemnité réduite
      contract = Math.max(0, full - expectedScore(model.market, line, age, fee!)!)
    }
  }
  const cap = (v: number) => Math.max(-params.outputCap, Math.min(params.outputCap, v))
  const perf = perfRaw === null ? null : cap(crossLeague(perfRaw, perfFactor))
  const tier = leagueTier(league.level, ownLeague, params)
  const row = {
    player: p, age, slot: best.slot, slotRating: round1(best.rating), rating: score, clubLevel: Number.isNaN(club) ? null : round1(club),
    league: league.league, leagueLabel: model.leagueLabels[league.league] ?? '', leagueLevel: Number.isNaN(league.level) ? null : round1(league.level),
    gain: round1(Math.max(0, best.gain)), surplus: surplus === null ? null : round1(surplus), perf: perf === null ? null : round1(perf),
    perfRaw: perfRaw === null ? null : round1(perfRaw), perfFactor, contract: round1(contract),
    tier: tier === null ? null : round1(tier), fee, score: 0,
  }
  row.score = weightedScore(row, params.weights)
  return row
}

/** Couples rôle / poste notés pour des postes : avec ballon puis sans ballon, poste par poste. */
export function slotParts(slots: TeamSlot[]): RolePart[] {
  return slots.flatMap((s) => [s.ip, s.oop])
}

/** Postes évalués : le poste visé par les filtres, sinon tous. */
export function evaluatedSlots(team: TeamSlot[], f: Pick<MoneyballFilters, 'slotId'>): TeamSlot[] {
  return f.slotId ? team.filter((s) => s.slotId === f.slotId) : team
}

/**
 * Notes rapides d'un joueur de la base sur chaque poste de la tactique : `rate(p)` renvoie un tableau (réutilisé
 * d'un appel à l'autre) dont la case i est la note globale sur `slots[i]` (moyenne avec et sans ballon).
 */
export function slotRater(db: ScoutDb, slots: TeamSlot[], tenths?: Uint16Array | null): (p: ScoutPlayer) => Float64Array {
  const rate = scoutRater(db, slotParts(slots), tenths)
  const parts = new Float64Array(slots.length * 2)
  const ratings = new Float64Array(slots.length)
  return (p) => {
    rate(p, parts)
    for (let i = 0; i < slots.length; i++) ratings[i] = (parts[2 * i] + parts[2 * i + 1]) / 2
    return ratings
  }
}

/**
 * Joueurs de la base qui passent les filtres, évalués (la partie lente : toute la base est notée sur chaque poste).
 * Le classement (`rankMoneyball`) se fait ensuite : changer de tri ou de poids ne refait pas ce calcul.
 * `tenths` : notes de `slotParts(evaluatedSlots(team, f))` déjà calculées en Rust (voir `scoutRater`).
 */
export function evaluateMoneyball(
  db: ScoutDb, model: MoneyballModel, team: TeamSlot[], f: MoneyballFilters, today: GameDate, params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS,
  tenths?: Uint16Array | null,
): MoneyballRow[] {
  const slots = evaluatedSlots(team, f)
  if (!slots.length) return []
  const rate = slotRater(db, slots, tenths)
  const ages = scoutAges(db, today)
  const q = normalizeText(f.search)
  const ownLeague = leagueOfClub(model, f.ownClub).level
  const found: MoneyballRow[] = []
  for (const p of db.players) {
    if (f.hideLoaned && p.owner >= 0) continue
    if (f.ownClub >= 0 && (p.owner >= 0 ? p.owner : p.club) === f.ownClub) continue
    if (f.only && !f.only.has(scoutKey(p))) continue
    if (f.maxWage !== null && p.wage !== null && p.wage > f.maxWage) continue
    if (model.scores[p.index] <= 0) continue
    const age = ages[p.index]
    if (f.minAge !== null && age < f.minAge) continue
    if (f.maxAge !== null && age > f.maxAge) continue
    if (f.minCa != null && (p.ca === null || p.ca < f.minCa)) continue
    if (f.minPa != null && (p.pa === null || p.pa < f.minPa)) continue
    if (q && !normalizedNames(db)[p.index].includes(q)) continue
    const row = evaluate(p, age, model, slots, rate(p), today, params, ownLeague)
    if (f.maxFee !== null && (row.fee === null || row.fee > f.maxFee)) continue
    if (f.onlyGain && row.gain < params.minGain) continue
    if (f.reach && !withinReach(f.reach, row, model)) continue
    found.push(row)
  }
  return found
}

// --- calcul en Rust (src-tauri/src/scout_moneyball.rs) ---------------------------------------------------

/** Demande d'apprentissage du modèle pour le calcul en Rust (`fm_moneyball_model`). */
export interface ModelRequest {
  key: string
  rating: RatingPayload
  today: GameDate
  params: {
    outputMinMinutes: number
    outputWeights: [OutputGroup, [OutputStat, number][]][]
    ageBands: number[]
    marketMinGroup: number
    clubTop: number
    clubMinPlayers: number
  }
}

export function modelRequest(db: ScoutDb, roles: RoleDefinition[], today: GameDate, params: MoneyballParams, key: string): ModelRequest {
  return {
    key, rating: bestScoresPayload(db, roles), today,
    params: {
      outputMinMinutes: params.outputMinMinutes,
      // ordre des poids conservé : il fixe l'ordre des sommes de l'indice de production
      outputWeights: OUTPUT_GROUPS.map((g) => [g, Object.entries(params.outputWeights[g]) as [OutputStat, number][]]),
      ageBands: params.ageBands, marketMinGroup: params.marketMinGroup, clubTop: params.clubTop, clubMinPlayers: params.clubMinPlayers,
    },
  }
}

/** Modèle tel que le renvoie le calcul en Rust (NaN → null). */
export interface ModelView {
  byGroup: [string, Curve][]
  byLine: [Line, Curve][]
  ageBands: number[]
  norms: [OutputGroup, [OutputStat, number, number][]][]
  fits: [OutputGroup, OutputFit][]
  scores: number[]
  clubLevels: (number | null)[]
  leagueLevels: (number | null)[]
}

/** Modèle complet d'après la réponse du calcul en Rust et la base du front. */
export function modelFromView(db: ScoutDb, view: ModelView, params: MoneyballParams): MoneyballModel {
  const f32 = (list: (number | null)[]) => Float32Array.from(list, (v) => v ?? NaN)
  return {
    market: { byGroup: new Map(view.byGroup), byLine: new Map(view.byLine), ageBands: view.ageBands },
    output: {
      norms: new Map(view.norms.map(([g, list]) => [g, new Map(list.map(([stat, mean, sd]) => [stat, { mean, sd }]))])),
      fits: new Map(view.fits),
      weights: params.outputWeights,
    },
    scores: Float32Array.from(view.scores),
    clubLevels: f32(view.clubLevels),
    leagueLevels: f32(view.leagueLevels),
    clubLeagues: Int32Array.from(db.clubs, (c) => c.league),
    leagueLabels: db.leagues.map(leagueLabel),
  }
}

/** Joueurs qui passent la recherche par nom et la shortlist (index), null si ces filtres sont vides. */
export function allowedPlayers(db: ScoutDb, f: Pick<MoneyballFilters, 'search' | 'only'>): number[] | null {
  const q = normalizeText(f.search)
  if (!q && !f.only) return null
  const names = q ? normalizedNames(db) : null
  const list: number[] = []
  for (const p of db.players) {
    if (f.only && !f.only.has(scoutKey(p))) continue
    if (names && !names[p.index].includes(q)) continue
    list.push(p.index)
  }
  return list
}

/** Demande d'évaluation pour le calcul en Rust (`fm_moneyball_eval`), mêmes filtres que `evaluateMoneyball`. */
export function evalRequest(db: ScoutDb, model: ModelRequest, team: TeamSlot[], f: MoneyballFilters, params: MoneyballParams) {
  const slots = evaluatedSlots(team, f)
  const { request, parts } = partsPayload(db, slotParts(slots))
  return {
    model, rating: request, parts,
    slots: slots.map((s) => ({ starter: s.starter, backup: s.backup })),
    filters: {
      allowed: allowedPlayers(db, f), minAge: f.minAge, maxAge: f.maxAge, minCa: f.minCa ?? null, minPa: f.minPa ?? null,
      maxFee: f.maxFee, maxWage: f.maxWage, hideLoaned: f.hideLoaned, onlyGain: f.onlyGain, ownClub: f.ownClub, reach: f.reach ?? null,
    },
    params,
  }
}

/** Champs de chaque ligne renvoyée par le calcul en Rust (f64, NaN = null), voir `scout_moneyball::evaluate`. */
export const EVAL_ROW_FIELDS = 17

/** Lignes évaluées d'après la réponse du calcul en Rust ; `team` et `f` sont ceux de la demande. */
export function rowsFromEval(db: ScoutDb, model: MoneyballModel, team: TeamSlot[], f: Pick<MoneyballFilters, 'slotId'>, values: Float64Array): MoneyballRow[] {
  const slots = evaluatedSlots(team, f)
  const opt = (v: number) => (Number.isNaN(v) ? null : v)
  const rows: MoneyballRow[] = []
  for (let at = 0; at + EVAL_ROW_FIELDS <= values.length; at += EVAL_ROW_FIELDS) {
    const v = values.subarray(at, at + EVAL_ROW_FIELDS)
    rows.push({
      player: db.players[v[0]], age: v[1], slot: slots[v[2]] ?? null, slotRating: v[3], rating: v[4], clubLevel: opt(v[5]),
      league: v[6], leagueLabel: model.leagueLabels[v[6]] ?? '', leagueLevel: opt(v[7]), gain: v[8], surplus: opt(v[9]),
      perf: opt(v[10]), perfRaw: opt(v[11]), perfFactor: v[12], contract: v[13], tier: opt(v[14]), fee: opt(v[15]), score: v[16],
    })
  }
  return rows
}

const nameKeysCache = new WeakMap<ScoutDb, number[]>()

/**
 * Clés de tri par texte du classement en Rust (`fm_moneyball_rank`) : classe dans l'ordre de `collator` (comme
 * `rankMoneyball`), par joueur pour le nom, par championnat pour le championnat (-1 = sans libellé).
 */
export function rankTextKeys(db: ScoutDb, model: Pick<MoneyballModel, 'leagueLabels'>, sort: MoneyballSort): { textRank: number[] } | null {
  if (sort === 'name') {
    let rank = nameKeysCache.get(db)
    if (!rank) {
      rank = textClasses(db.players.map((p) => p.name), collator.compare)
      nameKeysCache.set(db, rank)
    }
    return { textRank: rank }
  }
  if (sort === 'league') {
    const labels = model.leagueLabels
    return { textRank: textClasses(labels, collator.compare).map((r, i) => (labels[i] ? r : -1)) }
  }
  return null
}

/** Demande de classement d'une évaluation gardée en Rust sous la clé `key`. */
export function rankRequest(db: ScoutDb, model: Pick<MoneyballModel, 'leagueLabels'>, key: string, rank: MoneyballRank) {
  return { key, weights: rank.weights, sort: rank.sort, desc: rank.desc ?? null, limit: rank.limit, ...rankTextKeys(db, model, rank.sort) }
}

/** Lignes classées renvoyées par le calcul en Rust (nombre total en f64, puis les lignes, voir `rowsFromEval`). */
export function rankedFromRust(
  db: ScoutDb, model: MoneyballModel, team: TeamSlot[], f: Pick<MoneyballFilters, 'slotId'>, buf: ArrayBuffer,
): { rows: MoneyballRow[]; total: number } {
  const values = new Float64Array(buf)
  return { total: values[0] ?? 0, rows: rowsFromEval(db, model, team, f, values.subarray(1)) }
}

/** Ligne évaluée sans ses objets (joueur, poste) : ce que renvoie le worker, recomposé par `hydrateRows`. */
export type CompactRow = Omit<MoneyballRow, 'player' | 'slot'> & { index: number; slotId: string | null }

export function compactRows(rows: MoneyballRow[]): CompactRow[] {
  return rows.map(({ player, slot, ...rest }) => ({ ...rest, index: player.index, slotId: slot?.slotId ?? null }))
}

/** Lignes complètes d'après la base et les postes de l'équipe de ce côté-ci. */
export function hydrateRows(db: ScoutDb, team: TeamSlot[], rows: CompactRow[]): MoneyballRow[] {
  const slots = new Map(team.map((s) => [s.slotId, s]))
  return rows.map(({ index, slotId, ...rest }) => ({ ...rest, player: db.players[index], slot: slotId === null ? null : slots.get(slotId) ?? null }))
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base' })

/** Valeur triée de chaque colonne ; null = inconnue (toujours en dernier). */
const SORT_KEY: Record<MoneyballSort, (r: MoneyballRow) => number | string | null> = {
  score: (r) => r.score,
  gain: (r) => r.gain,
  surplus: (r) => r.surplus,
  perf: (r) => r.perf,
  contract: (r) => r.contract,
  tier: (r) => r.tier,
  slotRating: (r) => r.slotRating,
  fee: (r) => r.fee,
  wage: (r) => r.player.wage,
  age: (r) => r.age,
  name: (r) => r.player.name,
  rating: (r) => r.rating,
  value: (r) => knownValue(r.player),
  contractEnd: (r) => (r.player.contractEnd ? r.player.contractEnd.year * 1000 + r.player.contractEnd.day : null),
  avgRating: (r) => r.player.avgRating,
  ca: (r) => r.player.ca,
  pa: (r) => r.player.pa,
  minutes: (r) => r.player.stats?.minutes ?? null,
  goals: (r) => r.player.stats?.goals ?? null,
  assists: (r) => r.player.stats?.assists ?? null,
  xg: (r) => statValue(r.player, 'xg'),
  xa: (r) => statValue(r.player, 'xa'),
  clubLevel: (r) => r.clubLevel,
  league: (r) => r.leagueLabel || null,
  leagueLevel: (r) => r.leagueLevel,
}

/**
 * Classement des joueurs évalués : score recalculé avec les poids, tri par colonne (valeurs inconnues en dernier,
 * puis score et ordre de la base à égalité), au plus `limit` lignes.
 */
export function rankMoneyball(rows: MoneyballRow[], rank: MoneyballRank): { rows: MoneyballRow[]; total: number } {
  const scored = rows.map((r) => ({ ...r, score: weightedScore(r, rank.weights) }))
  const k = SORT_KEY[rank.sort]
  const dir = (rank.desc ?? moneyballDescending(rank.sort)) ? -1 : 1
  // clés calculées une fois (le tri en compare des centaines de milliers de paires)
  const keyed = scored.map((r) => ({ r, k: k(r) }))
  keyed.sort((a, b) => {
    const x = a.k
    const y = b.k
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1
    } else if (x !== y) {
      // textes différents mais jugés égaux (« José » / « Jose ») : départagés comme des égaux (ordre total)
      const c = typeof x === 'string' ? collator.compare(x, String(y)) : x - Number(y)
      if (c) return c * dir
    }
    return b.r.score - a.r.score || a.r.player.index - b.r.player.index
  })
  return { rows: keyed.slice(0, rank.limit).map((e) => e.r), total: keyed.length }
}

/** Joueurs de la base qui passent les filtres, classés par critère moneyball, au plus `limit`. */
export function searchMoneyball(
  db: ScoutDb, model: MoneyballModel, team: TeamSlot[], f: MoneyballFilters & MoneyballRank, today: GameDate,
  params: MoneyballParams = DEFAULT_MONEYBALL_PARAMS,
): { rows: MoneyballRow[]; total: number } {
  return rankMoneyball(evaluateMoneyball(db, model, team, f, today, params), f)
}

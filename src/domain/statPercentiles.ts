// Percentiles des stats de la saison : un joueur comparé aux joueurs de son groupe de postes ayant assez joué.
import { clubLeague } from './leagues'
import { OUTPUT_GROUP_OF, primaryPosition, type OutputGroup } from './moneyball'
import type { ScoutDb, ScoutPlayer } from './scouting'
import { RATE_STATS, seasonStat, STAT_DEFS, type SeasonStat } from './seasonStats'

/** Minutes jouées pour entrer dans l'échantillon de comparaison. */
export const PERCENTILE_MIN_MINUTES = 900
/** En dessous de ce nombre de valeurs connues, pas de percentile. */
export const PERCENTILE_MIN_SAMPLE = 30

type Table = Map<OutputGroup, Map<SeasonStat, Float64Array>>
const cache = new WeakMap<ScoutDb, Table>()

export function statGroupOf(p: ScoutPlayer): OutputGroup | null {
  const pos = primaryPosition(p)
  return pos ? OUTPUT_GROUP_OF[pos] : null
}

/** Groupe de comparaison : le poste principal force GK pour un gardien et exclut ses stats des joueurs de champ. */
export function statComparisonGroup(p: ScoutPlayer, stat: SeasonStat, group = statGroupOf(p)): OutputGroup | null {
  const ownGroup = statGroupOf(p)
  if (ownGroup === 'gk') return 'gk'
  // Une stat réservée aux gardiens n'a pas de sens dans un échantillon de joueurs de champ.
  return STAT_DEFS[stat].keeper ? null : group
}

/** Valeurs triées de chaque stat, par groupe de postes (calculées une fois par base). */
function tableOf(db: ScoutDb): Table {
  let table = cache.get(db)
  if (table) return table
  const lists = new Map<OutputGroup, Map<SeasonStat, number[]>>()
  for (const p of db.players) {
    if ((p.stats?.minutes ?? 0) < PERCENTILE_MIN_MINUTES) continue
    const group = statGroupOf(p)
    if (!group) continue
    if (!lists.has(group)) lists.set(group, new Map(RATE_STATS.map((s) => [s, []])))
    const byStat = lists.get(group)!
    for (const stat of RATE_STATS) {
      // Ne jamais mélanger les stats de gardien avec celles des autres lignes.
      if (STAT_DEFS[stat].keeper && group !== 'gk') continue
      const v = seasonStat(p, stat)
      if (v !== null) byStat.get(stat)!.push(v)
    }
  }
  table = new Map([...lists].map(([g, byStat]) => [g, new Map([...byStat].map(([s, v]) => [s, Float64Array.from(v).sort()]))]))
  cache.set(db, table)
  return table
}

/** Nombre de joueurs de l'échantillon du groupe (pour la stat la plus renseignée). */
export function sampleSize(db: ScoutDb, group: OutputGroup): number {
  const byStat = tableOf(db).get(group)
  return byStat ? Math.max(0, ...[...byStat.values()].map((v) => v.length)) : 0
}

/** Valeurs triées d'une stat dans l'échantillon du groupe (null si trop peu de joueurs pour un percentile). */
export function statSample(db: ScoutDb, stat: SeasonStat, group: OutputGroup | null): Float64Array | null {
  if (STAT_DEFS[stat].percentile === false || (STAT_DEFS[stat].keeper && group !== 'gk')) return null
  const sorted = group ? tableOf(db).get(group)?.get(stat) : undefined
  return sorted && sorted.length >= PERCENTILE_MIN_SAMPLE ? sorted : null
}

export type StatComparisonScope = 'league' | 'nearby' | 'all'
export const NEARBY_LEVEL_MARGIN = 5

/** Championnats inclus dans le périmètre ; null = tous, ensemble vide = aucun. La ligue du joueur est exclue des ligues proches. */
export function comparisonLeagues(
  db: ScoutDb, p: ScoutPlayer, scope: StatComparisonScope, levels: ArrayLike<number> | null,
): ReadonlySet<number> | null {
  if (scope === 'all') return null
  const own = clubLeague(db, p.club)
  if (own < 0) return new Set()
  if (scope === 'league') return new Set([own])
  const ownLevel = levels?.[own]
  if (ownLevel === undefined || !Number.isFinite(ownLevel)) return new Set()
  const leagues = new Set<number>()
  for (let i = 0; i < db.leagues.length; i++) {
    const level = levels?.[i]
    if (i !== own && level !== undefined && Number.isFinite(level) && Math.abs(level - ownLevel) <= NEARBY_LEVEL_MARGIN) leagues.add(i)
  }
  return leagues
}

/** Valeurs triées d'une stat pour un groupe de postes et un périmètre de championnats. */
export function statSampleForLeagues(
  db: ScoutDb, stat: SeasonStat, group: OutputGroup | null, leagues: ReadonlySet<number> | null,
): Float64Array {
  if (!group || leagues?.size === 0 || STAT_DEFS[stat].percentile === false || (STAT_DEFS[stat].keeper && group !== 'gk')) return new Float64Array()
  const values: number[] = []
  for (const p of db.players) {
    if ((p.stats?.minutes ?? 0) < PERCENTILE_MIN_MINUTES || statGroupOf(p) !== group) continue
    if (leagues && !leagues.has(clubLeague(db, p.club))) continue
    const value = seasonStat(p, stat)
    if (value !== null && Number.isFinite(value)) values.push(value)
  }
  return Float64Array.from(values).sort()
}

export interface ValueComparison {
  /** Joueurs que le joueur considéré devance. */
  worse: number
  /** Joueurs à exactement la même valeur. */
  equal: number
  /** Joueurs qui le devancent. */
  better: number
  total: number
  /** Percentile usuel : joueurs devancés + moitié des égalités. */
  percentile: number
}

/** Compare une valeur à un échantillon trié ; null si la valeur est inconnue ou l'échantillon trop petit. */
export function compareValues(sorted: ArrayLike<number>, value: number | null, lowerBetter = false): ValueComparison | null {
  if (value === null || !Number.isFinite(value) || sorted.length < PERCENTILE_MIN_SAMPLE) return null
  let below = 0
  let equal = 0
  for (let i = 0; i < sorted.length; i++) {
    const x = sorted[i]
    if (x < value) below++
    else if (x === value) equal++
    else break
  }
  const total = sorted.length
  const above = total - below - equal
  const raw = Math.round(((below + equal / 2) / total) * 100)
  return {
    worse: lowerBetter ? above : below,
    equal,
    better: lowerBetter ? below : above,
    total,
    percentile: lowerBetter ? 100 - raw : raw,
  }
}

/** Part (0-100) des joueurs du groupe que le joueur devance ; les égalités comptent pour moitié. null si inconnu. */
export function statPercentile(db: ScoutDb, p: ScoutPlayer, stat: SeasonStat, group = statGroupOf(p)): number | null {
  const comparisonGroup = statComparisonGroup(p, stat, group)
  if (!comparisonGroup || STAT_DEFS[stat].percentile === false) return null
  const v = seasonStat(p, stat)
  const sorted = tableOf(db).get(comparisonGroup)?.get(stat)
  return sorted ? compareValues(sorted, v, STAT_DEFS[stat].lowerBetter)?.percentile ?? null : null
}

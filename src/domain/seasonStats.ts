// Stats de la saison d'un joueur de la base de scouting : totaux, valeurs par 90 minutes, pourcentages.
import type { ScoutPlayer, SeasonStats } from './scouting'

export const SEASON_STATS = [
  'apps', 'minutes', 'goals', 'assists', 'pom',
  'goals90', 'xg90', 'npXg90', 'xgDiff', 'shots90', 'shotsOnTarget90', 'shotAccuracy', 'conversion', 'xgPerShot',
  'assists90', 'xa90', 'keyPasses90', 'passes90', 'passPct', 'dribbles90', 'crosses90', 'crossPct',
  'tacklesWon90', 'tackleWinPct', 'pressuresCompleted90', 'aerialsWon90', 'aerialWinPct', 'fouls90', 'fouled90', 'offsides90',
  'saves', 'conceded', 'shotsFaced', 'saves90', 'shotsFaced90', 'savePct', 'conceded90',
] as const
export type SeasonStat = (typeof SEASON_STATS)[number]

/** total = nombre sur la saison, per90 = pour 90 minutes, pct = pourcentage, ratio = par tir, diff = écart signé. */
export type StatKind = 'total' | 'per90' | 'pct' | 'ratio' | 'diff'

/** Tirs, passes ou tacles minimum pour qu'un pourcentage ait du sens. */
export const MIN_SHOTS = 10
export const MIN_PASSES = 20
export const MIN_TACKLES = 10
export const MIN_AERIALS = 10
export const MIN_CROSSES = 10
/** Tirs cadrés subis (arrêts + buts encaissés). */
export const MIN_SHOTS_FACED = 10

interface StatDef {
  kind: StatKind
  /** Stat détaillée : absente des ligues sans suivi (ni passes ni tirs enregistrés, ou aucune donnée de gardien). */
  detailed?: boolean
  /** Stat étendue : absente des bases lues avant la v0.25 (format FMS5). */
  extended?: boolean
  /** Stat de gardien : null quand aucune donnée d'arrêt ou de but encaissé n'est enregistrée. */
  keeper?: boolean
  /** Moins = mieux (fautes, hors-jeu, buts encaissés) : le percentile est inversé. */
  lowerBetter?: boolean
  /** Faux pour une mesure de charge de travail sans sens de qualité (tirs affrontés). */
  percentile?: boolean
  value: (s: SeasonStats) => number | null
}

const per90 = (s: SeasonStats, n: number) => (n * 90) / s.minutes
const pct = (n: number, d: number, min: number) => (d >= min ? (n / d) * 100 : null)

export const STAT_DEFS: Record<SeasonStat, StatDef> = {
  apps: { kind: 'total', value: (s) => s.starts + s.subs },
  minutes: { kind: 'total', value: (s) => s.minutes },
  goals: { kind: 'total', value: (s) => s.goals },
  assists: { kind: 'total', value: (s) => s.assists },
  pom: { kind: 'total', value: (s) => s.pom },
  goals90: { kind: 'per90', value: (s) => per90(s, s.goals) },
  xg90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.xg) },
  npXg90: { kind: 'per90', detailed: true, value: (s) => (s.npXg === undefined ? null : per90(s, s.npXg)) },
  xgDiff: { kind: 'diff', detailed: true, value: (s) => s.goals - s.xg },
  shots90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.shots) },
  shotsOnTarget90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.shotsOnTarget) },
  shotAccuracy: { kind: 'pct', detailed: true, value: (s) => pct(s.shotsOnTarget, s.shots, MIN_SHOTS) },
  conversion: { kind: 'pct', detailed: true, value: (s) => pct(s.goals, s.shots, MIN_SHOTS) },
  xgPerShot: { kind: 'ratio', detailed: true, value: (s) => (s.shots >= MIN_SHOTS ? s.xg / s.shots : null) },
  assists90: { kind: 'per90', value: (s) => per90(s, s.assists) },
  xa90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.xa) },
  keyPasses90: { kind: 'per90', detailed: true, value: (s) => (s.keyPasses === undefined ? null : per90(s, s.keyPasses)) },
  passes90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.passes) },
  passPct: { kind: 'pct', detailed: true, value: (s) => pct(s.passesDone, s.passes, MIN_PASSES) },
  dribbles90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.dribbles) },
  tacklesWon90: { kind: 'per90', detailed: true, value: (s) => per90(s, s.tacklesWon) },
  tackleWinPct: { kind: 'pct', detailed: true, value: (s) => pct(s.tacklesWon, s.tackles, MIN_TACKLES) },
  pressuresCompleted90: { kind: 'per90', detailed: true, value: (s) => (s.pressuresCompleted === undefined ? null : per90(s, s.pressuresCompleted)) },
  crosses90: { kind: 'per90', detailed: true, extended: true, value: (s) => per90(s, s.crosses) },
  crossPct: { kind: 'pct', detailed: true, extended: true, value: (s) => pct(s.crossesDone, s.crosses, MIN_CROSSES) },
  aerialsWon90: { kind: 'per90', detailed: true, extended: true, value: (s) => per90(s, s.aerialsWon) },
  aerialWinPct: { kind: 'pct', detailed: true, extended: true, value: (s) => pct(s.aerialsWon, s.aerials, MIN_AERIALS) },
  fouls90: { kind: 'per90', detailed: true, extended: true, lowerBetter: true, value: (s) => per90(s, s.fouls) },
  fouled90: { kind: 'per90', detailed: true, extended: true, value: (s) => per90(s, s.fouled) },
  offsides90: { kind: 'per90', detailed: true, extended: true, lowerBetter: true, value: (s) => per90(s, s.offsides) },
  saves: { kind: 'total', detailed: true, extended: true, keeper: true, value: (s) => s.saves },
  conceded: { kind: 'total', detailed: true, extended: true, keeper: true, lowerBetter: true, value: (s) => s.conceded },
  shotsFaced: { kind: 'total', detailed: true, extended: true, keeper: true, value: (s) => s.saves + s.conceded },
  saves90: { kind: 'per90', detailed: true, extended: true, keeper: true, value: (s) => per90(s, s.saves) },
  shotsFaced90: { kind: 'per90', detailed: true, extended: true, keeper: true, percentile: false, value: (s) => per90(s, s.saves + s.conceded) },
  savePct: { kind: 'pct', detailed: true, extended: true, keeper: true, value: (s) => pct(s.saves, s.saves + s.conceded, MIN_SHOTS_FACED) },
  conceded90: { kind: 'per90', detailed: true, extended: true, keeper: true, lowerBetter: true, value: (s) => per90(s, s.conceded) },
}

export function isSeasonStat(v: string): v is SeasonStat {
  return v in STAT_DEFS
}

/**
 * Valeur brute d'une stat, null si elle est inconnue (aucune minute, ligue sans stats détaillées, trop peu de tirs…).
 * Le filtre par poste est appliqué dans `statPercentiles` et dans la fiche Stats, pas déduit de ces seules valeurs.
 */
export function seasonStat(p: Pick<ScoutPlayer, 'stats'>, stat: SeasonStat): number | null {
  const s = p.stats
  if (!s?.minutes) return null
  const def = STAT_DEFS[stat]
  if (def.extended && !s.extended) return null
  const hasKeeperData = s.saves !== 0 || s.conceded !== 0
  if (def.keeper && !hasKeeperData) return null
  // Les stats de gardien ont leurs propres données : ne pas les masquer parce que le joueur n'a ni passe ni tir.
  const detailed = def.keeper ? hasKeeperData : (s.passes > 0 || s.shots > 0)
  if (def.detailed && !detailed) return null
  return def.value(s)
}

/** Valeur affichée : entier pour un total, 2 décimales par 90 minutes et par tir, pourcentage arrondi, écart signé. */
export function formatStat(stat: SeasonStat, v: number | null, locale?: string): string {
  if (v === null) return '–'
  const n = (digits: number) => v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  switch (STAT_DEFS[stat].kind) {
    case 'total': return n(0)
    case 'pct': return `${n(0)}%`
    case 'diff': return `${v > 0 ? '+' : ''}${n(1)}`
    default: return n(2)
  }
}

/** Stats comparées entre joueurs (percentiles) : celles qui ne dépendent pas du temps de jeu. */
export const RATE_STATS = SEASON_STATS.filter((s) => STAT_DEFS[s].kind !== 'total' && STAT_DEFS[s].kind !== 'diff' && STAT_DEFS[s].percentile !== false)

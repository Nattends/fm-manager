import { clubLeague } from './leagues'
import type { OutputGroup } from './moneyball'
import type { ScoutDb, ScoutPlayer } from './scouting'
import { seasonStat, STAT_DEFS, type SeasonStat } from './seasonStats'
import { compareValues, PERCENTILE_MIN_MINUTES, statGroupOf } from './statPercentiles'

/** Axes du profil de complétion, dans l'ordre affiché sur le graphique de Nightingale. */
export const NIGHTINGALE_STATS = [
  'aerialWinPct', 'pressuresCompleted90', 'goals', 'npXg90', 'shots90',
  'shotAccuracy', 'xa90', 'keyPasses90', 'dribbles90', 'aerialsWon90',
] as const satisfies readonly SeasonStat[]
export const GOALKEEPER_NIGHTINGALE_STATS = [
  'savePct', 'saves90', 'conceded90', 'passes90', 'passPct',
] as const satisfies readonly SeasonStat[]
export type NightingaleStat = (typeof NIGHTINGALE_STATS)[number] | (typeof GOALKEEPER_NIGHTINGALE_STATS)[number]

export interface NightingaleAxis {
  stat: NightingaleStat
  /** Valeur brute du joueur, null si inconnue. */
  value: number | null
  /** Percentile dans le groupe de postes et le périmètre, null si inconnu ou échantillon trop petit. */
  percentile: number | null
  /** Joueurs avec une valeur connue dans l'échantillon, avant le minimum de 30. */
  sample: number
}

/**
 * Valeurs et percentiles des axes, calculés en une passe sur la base.
 * Le poste principal du joueur prime sur le groupe transmis ; un gardien n'est jamais comparé à des joueurs de champ.
 * `leagues` fonctionne comme `statSampleForLeagues` : null = toute la base, ensemble vide = aucun joueur.
 */
export function nightingaleAxes(
  db: ScoutDb, p: ScoutPlayer, group: OutputGroup | null, leagues: ReadonlySet<number> | null,
): NightingaleAxis[] {
  const comparisonGroup = statGroupOf(p) ?? group
  const stats: readonly NightingaleStat[] = comparisonGroup === 'gk' ? GOALKEEPER_NIGHTINGALE_STATS : NIGHTINGALE_STATS
  const samples: number[][] = stats.map(() => [])
  if (comparisonGroup && leagues?.size !== 0) {
    for (const other of db.players) {
      if ((other.stats?.minutes ?? 0) < PERCENTILE_MIN_MINUTES || statGroupOf(other) !== comparisonGroup) continue
      if (leagues && !leagues.has(clubLeague(db, other.club))) continue
      for (let i = 0; i < stats.length; i++) {
        const value = seasonStat(other, stats[i])
        if (value !== null && Number.isFinite(value)) samples[i].push(value)
      }
    }
  }
  return stats.map((stat, i) => {
    const sorted = Float64Array.from(samples[i]).sort()
    const value = seasonStat(p, stat)
    const comparison = compareValues(sorted, value, STAT_DEFS[stat].lowerBetter === true)
    return { stat, value, percentile: comparison?.percentile ?? null, sample: sorted.length }
  })
}

export interface Point {
  x: number
  y: number
}

/** Point polaire : 0° = haut, 90° = droite, sens horaire. */
export function polarPoint(cx: number, cy: number, radius: number, angle: number): Point {
  const radians = (angle - 90) * (Math.PI / 180)
  const round = (v: number) => Math.round(v * 100) / 100
  return { x: round(cx + radius * Math.cos(radians)), y: round(cy + radius * Math.sin(radians)) }
}

/** Secteur plein d'un graphique de Nightingale, entre deux angles dans le sens horaire. */
export function nightingaleWedge(cx: number, cy: number, radius: number, from: number, to: number): string {
  if (radius <= 0 || to <= from) return ''
  const a = polarPoint(cx, cy, radius, from)
  const b = polarPoint(cx, cy, radius, to)
  return `M ${cx} ${cy} L ${a.x} ${a.y} A ${radius} ${radius} 0 0 1 ${b.x} ${b.y} Z`
}

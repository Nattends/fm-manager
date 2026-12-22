import { historyOf, type HistoryEntry } from './history'
import type { AttributeKey } from './attributes'
import type { OutputGroup } from './moneyball'
import { findScoutPlayer, scoutKey, scoutToday, type ScoutDb, type ScoutPlayer } from './scouting'
import { seasonStat, STAT_DEFS, type SeasonStat } from './seasonStats'
import { compareValues, statGroupOf, statPercentile, statSample } from './statPercentiles'
import type { Phase, Player, RoleDefinition } from './types'

/**
 * Stats de la saison des joueurs de l'effectif, ramenées à ce qu'une tactique leur demande (finir, créer, centrer,
 * presser…), et leur effet sur le choix des rôles.
 */

export type Need = 'finishing' | 'creation' | 'crossing' | 'dribbling' | 'passing' | 'aerial' | 'pressing' | 'defending' | 'keeping'

export interface PlayerForm {
  minutes: number
  /** Percentile (0-100) dans chaque domaine face aux joueurs du même groupe de postes. */
  levels: Partial<Record<Need, number>>
  /** Danger devant le but et création face aux joueurs offensifs, quel que soit son poste (comparable d'un poste à l'autre). */
  threat: number | null
  creation: number | null
  /** Buts attendus hors penalties par 90 minutes (à défaut buts attendus, puis buts). */
  threat90: { value: number; label: 'npxG' | 'xG' | 'goals' } | null
}

export type SquadForm = ReadonlyMap<number, PlayerForm>
export const NO_FORM: SquadForm = new Map()

/** En dessous, les stats ne disent rien. */
export const FORM_MIN_MINUTES = 450
/** Minutes auxquelles les stats comptent pour moitié. */
const FORM_PRIOR_MINUTES = 900
/** Écart de note maximal dû aux stats du domaine, et à la note moyenne en match. */
const FORM_POINTS = 4
const RATING_POINTS = 2
/** Note moyenne ordinaire dans FM, écart qui vaut tous les points, et matchs auxquels elle compte pour moitié. */
const RATING_NEUTRAL = 6.9
const RATING_SPAN = 0.6
const RATING_PRIOR_MATCHES = 8

const NEEDS: Record<Need, { stats: [SeasonStat, number][]; attrs: AttributeKey[]; phases: Phase[] }> = {
  finishing: { stats: [['npXg90', 5], ['goals90', 3], ['shotsOnTarget90', 2]], attrs: ['finishing'], phases: ['ip'] },
  creation: { stats: [['xa90', 5], ['keyPasses90', 3], ['assists90', 2]], attrs: ['vision'], phases: ['ip'] },
  crossing: { stats: [['crosses90', 1], ['crossPct', 1]], attrs: ['crossing'], phases: ['ip'] },
  dribbling: { stats: [['dribbles90', 1]], attrs: ['dribbling'], phases: ['ip'] },
  passing: { stats: [['passPct', 1]], attrs: ['passing'], phases: ['ip'] },
  aerial: { stats: [['aerialWinPct', 3], ['aerialsWon90', 2]], attrs: ['heading', 'jumpingReach'], phases: ['ip', 'oop'] },
  pressing: { stats: [['pressuresCompleted90', 1]], attrs: ['workRate', 'aggression'], phases: ['oop'] },
  defending: { stats: [['tacklesWon90', 1], ['tackleWinPct', 1]], attrs: ['tackling', 'marking'], phases: ['oop'] },
  keeping: { stats: [['savePct', 1]], attrs: ['reflexes'], phases: ['ip', 'oop'] },
}
const NEED_LIST = Object.entries(NEEDS) as [Need, (typeof NEEDS)[Need]][]

/** Part de confiance (0-1) accordée aux stats selon le temps de jeu. */
export function formConfidence(form: PlayerForm | undefined): number {
  return form && form.minutes >= FORM_MIN_MINUTES ? form.minutes / (form.minutes + FORM_PRIOR_MINUTES) : 0
}

function weighted(stats: [SeasonStat, number][], percentile: (stat: SeasonStat) => number | null): number | null {
  let sum = 0
  let weight = 0
  for (const [stat, w] of stats) {
    const v = percentile(stat)
    if (v === null) continue
    sum += v * w
    weight += w
  }
  return weight ? sum / weight : null
}

/** Stats d'un joueur de la base ; null sans minute jouée. */
export function playerForm(db: ScoutDb, p: ScoutPlayer): PlayerForm | null {
  if (!p.stats?.minutes) return null
  const levels: PlayerForm['levels'] = {}
  for (const [need, def] of NEED_LIST) {
    const v = weighted(def.stats, (stat) => statPercentile(db, p, stat))
    if (v !== null) levels[need] = v
  }
  const against = (group: OutputGroup) => (stat: SeasonStat) => {
    const sample = statSample(db, stat, group)
    return sample ? compareValues(sample, seasonStat(p, stat), STAT_DEFS[stat].lowerBetter)?.percentile ?? null : null
  }
  const keeper = statGroupOf(p) === 'gk'
  const threat90 = ([['npXg90', 'npxG'], ['xg90', 'xG'], ['goals90', 'goals']] as const)
    .map(([stat, label]) => ({ value: seasonStat(p, stat), label }))
    .find((x): x is { value: number; label: typeof x.label } => x.value !== null) ?? null
  return {
    minutes: p.stats.minutes,
    levels,
    threat: keeper ? null : weighted(NEEDS.finishing.stats, against('att')),
    creation: keeper ? null : weighted(NEEDS.creation.stats, against('att')),
    threat90,
  }
}

/** Stats de tout l'effectif : joueurs retrouvés par leur identité d'historique, sinon par nom, nationalité et âge. */
export function squadForm(db: ScoutDb, players: Player[], history: HistoryEntry[]): SquadForm {
  const bySubject = new Map<string, number>()
  for (const p of players) for (const e of historyOf(history, { playerId: p.id })) bySubject.set(e.subject, p.id)
  const found = new Map<number, ScoutPlayer>()
  if (bySubject.size) {
    for (const s of db.players) {
      const id = bySubject.get(scoutKey(s))
      if (id !== undefined && !found.has(id)) found.set(id, s)
    }
  }
  const today = scoutToday(db)
  const out = new Map<number, PlayerForm>()
  for (const p of players) {
    const scout = found.get(p.id) ?? findScoutPlayer(db, p, new Set(), today)
    const form = scout && playerForm(db, scout)
    if (form) out.set(p.id, form)
  }
  return out
}

/**
 * Points ajoutés ou retirés à la note d'un rôle d'après la saison du joueur : ses stats dans ce que le rôle demande
 * (poids des attributs du rôle), et sa note moyenne en match. Peu de temps de jeu = peu d'effet ; 0 sans stats.
 */
export function formBonus(player: Player, role: RoleDefinition, phase: Phase, form: PlayerForm | undefined): number {
  let bonus = 0
  const confidence = formConfidence(form)
  if (form && confidence) {
    let sum = 0
    let weight = 0
    for (const [need, def] of NEED_LIST) {
      const level = form.levels[need]
      if (level === undefined || !def.phases.includes(phase)) continue
      const w = Math.min(3, Math.max(...def.attrs.map((a) => role.weights[a] ?? 0)))
      sum += w * (level - 50)
      weight += w
    }
    if (weight) bonus += (FORM_POINTS * confidence * sum) / weight / 50
  }
  const matches = player.ratedMatches ?? 0
  if (player.avgRating && matches) {
    const gap = Math.max(-1, Math.min(1, (player.avgRating - RATING_NEUTRAL) / RATING_SPAN))
    bonus += (RATING_POINTS * gap * matches) / (matches + RATING_PRIOR_MATCHES)
  }
  return bonus
}
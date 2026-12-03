import { isoDate, type GameDate } from './fmSave'
import { clearEleven, computeLineup, rateAtSlot } from './lineup'
import type { Position } from './positions'
import type { Player, RoleDefinition, TacticSlot } from './types'

/**
 * Planification de l'effectif : pour chaque poste d'une tactique, qui pourra encore le tenir lors des
 * prochaines saisons (contrats qui se terminent, âge), afin de voir venir les trous avant qu'ils n'arrivent.
 */

export interface PlanOptions {
  /** Saisons après la saison en cours. */
  seasons: number
  /** Âge à partir duquel un joueur risque de décliner (compté comme une couverture fragile). */
  declineAge: number
  /** Écart de note globale toléré sous le titulaire actuel pour couvrir un poste. */
  coverMargin: number
}

export const DEFAULT_PLAN: PlanOptions = { seasons: 3, declineAge: 32, coverMargin: 8 }

export interface SeasonRef {
  /** 0 = saison en cours. */
  index: number
  /** « 2026/27 ». */
  label: string
  /** Premier jour de la saison (1er juillet), AAAA-MM-JJ. */
  start: string
}

/** Date ISO (AAAA-MM-JJ) → date du jeu. */
export function gameDateOf(iso: string): GameDate {
  const d = new Date(`${iso}T00:00:00Z`)
  const year = d.getUTCFullYear()
  return { year, day: Math.round((d.getTime() - Date.UTC(year, 0, 0)) / 86400000) }
}

/** Première année de la saison en cours (la saison change au 1er juillet). */
export function seasonYear(today: GameDate): number {
  const month = Number(isoDate(today).slice(5, 7))
  return month >= 7 ? today.year : today.year - 1
}

/** Saison en cours puis les `count` suivantes. */
export function seasonsFrom(today: GameDate, count: number): SeasonRef[] {
  const first = seasonYear(today)
  return Array.from({ length: count + 1 }, (_, index) => {
    const y = first + index
    return { index, label: `${y}/${String((y + 1) % 100).padStart(2, '0')}`, start: `${y}-07-01` }
  })
}

/** Le contrat se termine-t-il avant le début de cette saison ? (Sans date de fin : inconnu, le joueur reste.) */
export function leavesBefore(p: Pick<Player, 'contractEnd'>, season: SeasonRef): boolean {
  return season.index > 0 && p.contractEnd !== null && p.contractEnd < season.start
}

export type Risk = 'ok' | 'thin' | 'gap'

export interface CoverPlayer {
  player: Player
  /** Note globale sur le poste (moyenne avec et sans ballon). */
  overall: number
  /** Âge pendant cette saison. */
  age: number
  /** Âge de déclin atteint. */
  old: boolean
  /** Dernière saison de son contrat. */
  lastYear: boolean
}

export interface PlanSlot {
  slotId: string
  position: Position
  ipRole: RoleDefinition
  oopRole: RoleDefinition
  /** Note globale du titulaire actuel du meilleur XI (0 = poste vide). */
  target: number
  starter: Player | null
  /** Par saison : joueurs encore là et au niveau, du meilleur au moins bon, et niveau de risque. */
  seasons: { players: CoverPlayer[]; risk: Risk }[]
}

/**
 * Couverture de chaque poste de la tactique, saison par saison. Un joueur couvre un poste s'il est encore sous
 * contrat, pas prêté (les prêtés reviennent la saison suivante) et à moins de `coverMargin` du titulaire actuel.
 * Risque : aucun joueur solide (hors âge de déclin) = trou, un seul = fragile. Un joueur peut couvrir plusieurs postes.
 */
export function squadPlan(slots: TacticSlot[], players: Player[], roles: RoleDefinition[], today: GameDate, opts: PlanOptions = DEFAULT_PLAN): PlanSlot[] {
  const free = clearEleven(slots)
  const ip = computeLineup(free, players, roles, [], 'ip')
  const oop = computeLineup(free, players, roles, [], 'oop')
  const seasons = seasonsFrom(today, opts.seasons)
  return ip.slots.map((s, i) => {
    const o = oop.slots[i]
    const rated = players.map((player) => ({ player, overall: rateAtSlot(player, s, o).overall })).sort((a, b) => b.overall - a.overall)
    const target = s.starter?.overall ?? 0
    const threshold = target - opts.coverMargin
    return {
      slotId: s.tacticSlot.slotId,
      position: s.slot.position,
      ipRole: s.role,
      oopRole: o.role,
      target,
      starter: s.starter?.player ?? null,
      seasons: seasons.map((season) => {
        const next = seasons[season.index + 1] ?? { ...season, index: season.index + 1, start: `${Number(season.start.slice(0, 4)) + 1}-07-01` }
        const list: CoverPlayer[] = rated
          .filter(({ player, overall }) => overall > 0 && overall >= threshold && !leavesBefore(player, season) && (season.index > 0 || !player.onLoan))
          .map(({ player, overall }) => {
            const age = player.age + season.index
            return { player, overall, age, old: age >= opts.declineAge, lastYear: leavesBefore(player, next) }
          })
        const solid = list.filter((c) => !c.old && !c.lastYear).length
        return { players: list, risk: solid === 0 ? 'gap' : solid === 1 ? 'thin' : 'ok' }
      }),
    }
  })
}

export interface ContractRow {
  player: Player
  /** Dernière saison sous contrat (index dans `seasonsFrom`), null si son contrat dure au-delà de l'horizon ou est inconnu. */
  leaves: number | null
  /** Postes de la tactique dont il est titulaire. */
  starts: string[]
}

/** Contrats de l'effectif, du plus court au plus long (date inconnue en dernier). */
export function contractTable(players: Player[], plan: PlanSlot[], today: GameDate, horizon = DEFAULT_PLAN.seasons): ContractRow[] {
  const seasons = seasonsFrom(today, horizon + 1)
  return players
    .map((player) => {
      const left = seasons.find((s) => leavesBefore(player, s))
      return { player, leaves: left ? left.index - 1 : null, starts: plan.filter((s) => s.starter?.id === player.id).map((s) => s.slotId) }
    })
    .sort((a, b) => (a.player.contractEnd ?? '9999').localeCompare(b.player.contractEnd ?? '9999') || a.player.name.localeCompare(b.player.name))
}

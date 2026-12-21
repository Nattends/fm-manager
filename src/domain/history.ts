import { ALL_ATTRIBUTES, type AttributeKey } from './attributes'
import { ageAt, FM_NATIONS, isoDate, saveFields, type GameDate, type SavePlayer } from './fmSave'
import { bestRole } from './rating'
import { findExisting } from './screen/squadImport'
import { clubName, scoutKey, scoutPlayerAt, type ScoutDb, type ScoutPlayer, type SeasonStats } from './scouting'
import type { Attributes, Player, PositionFamiliarity, RoleDefinition } from './types'

/**
 * Historique : un instantané par joueur et par date de jeu, pris à chaque lecture d'une sauvegarde
 * (effectif et joueurs de la shortlist). Sert à suivre la progression d'une sauvegarde à l'autre.
 */

export interface Snapshot {
  age: number
  attributes: Attributes
  positions: PositionFamiliarity
  ca: number | null
  pa: number | null
  /** Valeur de transfert et salaire hebdomadaire en euros. */
  value: number | null
  wage: number | null
  avgRating: number | null
  ratedMatches: number | null
  /** Club du joueur à cette date ('' = inconnu ou sans club). */
  club: string
  minutes: number | null
  goals: number | null
  assists: number | null
  /** Stats détaillées de la saison à cette date (base de scouting FMS5+) ; absentes des instantanés lus dans la sauvegarde. */
  stats?: SeasonStats | null
}

export interface HistoryEntry {
  /** Identité du joueur d'une sauvegarde à l'autre (`scoutKey`). */
  subject: string
  /** Joueur de l'effectif au moment de l'instantané, null pour un joueur suivi depuis la shortlist. */
  playerId: number | null
  /** Date du jeu (AAAA-MM-JJ). */
  gameDate: string
  data: Snapshot
}

/** Identité d'un joueur lu dans une sauvegarde, la même que celle de la base de scouting. */
export function saveSubject(p: Pick<SavePlayer, 'name' | 'birth' | 'nation'>): string {
  return scoutKey({ name: p.name, birth: p.birth, nationality: FM_NATIONS[p.nation] ?? '' })
}

/** Instantané d'un joueur de l'effectif lu dans la sauvegarde. */
export function snapshotFromSave(p: SavePlayer, today: GameDate, club = ''): Snapshot {
  const f = saveFields(p, today)
  return {
    age: f.age, attributes: f.attributes, positions: f.positions, ca: f.ca, pa: f.pa, value: f.value, wage: f.wage,
    avgRating: f.avgRating, ratedMatches: f.ratedMatches, club: f.onLoan ? f.club : club, minutes: f.minutes, goals: null, assists: null,
  }
}

/** Instantané d'un joueur de la base de scouting. */
export function snapshotFromScout(p: ScoutPlayer, db: ScoutDb, today: GameDate): Snapshot {
  return scoutSnapshot(p, clubName(db, p.club), today)
}

/** Instantané d'un joueur de la base de scouting dont le club est déjà connu (base archivée). */
export function scoutSnapshot(p: ScoutPlayer, club: string, today: GameDate): Snapshot {
  const player = scoutPlayerAt(p, club, today)
  return {
    age: ageAt(p.birth, today), attributes: player.attributes, positions: player.positions, ca: p.ca, pa: p.pa,
    value: p.value, wage: p.wage, avgRating: p.avgRating, ratedMatches: p.avgRating === null ? null : p.ratedMatches,
    club: player.club, minutes: p.stats?.minutes ?? null, goals: p.stats?.goals ?? null, assists: p.stats?.assists ?? null,
    stats: p.stats ?? null,
  }
}

/**
 * Instantanés de l'effectif d'une ancienne sauvegarde (même carrière), sans toucher à l'effectif : chaque joueur est relié
 * au joueur de l'application qui a déjà la même identité dans l'historique, sinon au joueur du même nom (l'âge a pu changer
 * de plusieurs années, il n'est pas comparé), sinon à aucun (joueur parti depuis, suivi par son identité seule).
 */
export function oldSaveEntries(players: SavePlayer[], existing: Player[], history: HistoryEntry[], today: GameDate, club: string): HistoryEntry[] {
  const known = new Map<string, number>()
  for (const e of history) if (e.playerId !== null) known.set(e.subject, e.playerId)
  const ids = new Set(existing.map((p) => p.id))
  const taken = new Set<number>()
  const subjects = players.map(saveSubject)
  const matched = subjects.map((s) => {
    const id = known.get(s)
    if (id === undefined || !ids.has(id) || taken.has(id)) return null
    taken.add(id)
    return id
  })
  return players.map((p, i) => {
    let playerId = matched[i]
    if (playerId === null) {
      const found = findExisting(p.name, null, existing, taken)
      if (found) { taken.add(found.id); playerId = found.id }
    }
    return { subject: subjects[i], playerId, gameDate: historyDate(today), data: snapshotFromSave(p, today, club) }
  })
}

/**
 * Fusionne deux instantanés de même date et de même identité : l'entrée enregistrée (effectif ou shortlist) fait foi,
 * l'archive comble les champs qu'elle ne connaît pas (stats détaillées de la base de scouting, buts, passes décisives).
 */
function mergeSnapshotData(stored: Snapshot, archived: Snapshot): Snapshot {
  return {
    age: stored.age || archived.age,
    attributes: stored.attributes,
    positions: stored.positions,
    ca: stored.ca ?? archived.ca,
    pa: stored.pa ?? archived.pa,
    value: stored.value ?? archived.value,
    wage: stored.wage ?? archived.wage,
    avgRating: stored.avgRating ?? archived.avgRating,
    ratedMatches: stored.ratedMatches ?? archived.ratedMatches,
    club: stored.club || archived.club,
    minutes: stored.minutes ?? archived.minutes,
    goals: stored.goals ?? archived.goals,
    assists: stored.assists ?? archived.assists,
    stats: stored.stats ?? archived.stats,
  }
}

/**
 * Ajoute les instantanés tirés des archives de la base de scouting (tous les joueurs de chaque sauvegarde lue) aux entrées
 * enregistrées : à une date déjà présente pour la même identité, l'entrée enregistrée garde son identité et ses champs,
 * l'archive ne fait que combler ses trous.
 */
export function mergeArchived(entries: HistoryEntry[], archived: HistoryEntry[]): HistoryEntry[] {
  const out = [...entries]
  const index = new Map<string, number>(out.map((e, i) => [`${e.subject}#${e.gameDate}`, i]))
  for (const a of archived) {
    const key = `${a.subject}#${a.gameDate}`
    const i = index.get(key)
    if (i === undefined) {
      index.set(key, out.length)
      out.push(a)
    } else {
      out[i] = { ...out[i], data: mergeSnapshotData(out[i].data, a.data) }
    }
  }
  return out
}

/** Entrées de l'historique pour une date de jeu. */
export function historyDate(today: GameDate): string {
  return isoDate(today)
}

/** Historique d'un joueur de l'effectif (par id ou par identité), du plus ancien au plus récent, une entrée par date. */
export function historyOf(entries: HistoryEntry[], match: { playerId?: number | null; subject?: string | null }): HistoryEntry[] {
  const subjects = new Set<string>()
  if (match.subject) subjects.add(match.subject)
  // un joueur de l'effectif peut avoir été suivi avant (shortlist) : on relie ses identités
  if (match.playerId != null) for (const e of entries) if (e.playerId === match.playerId) subjects.add(e.subject)
  const byDate = new Map<string, HistoryEntry>()
  for (const e of entries) {
    if (!subjects.has(e.subject) && !(match.playerId != null && e.playerId === match.playerId)) continue
    const prev = byDate.get(e.gameDate)
    // à une même date, l'instantané de l'effectif (plus complet) l'emporte
    if (!prev || (prev.playerId === null && e.playerId !== null)) byDate.set(e.gameDate, e)
  }
  return [...byDate.values()].sort((a, b) => a.gameDate.localeCompare(b.gameDate))
}

export interface AttributeChange {
  attr: AttributeKey
  from: number
  to: number
}

/** Attributs qui ont changé entre deux instantanés, les plus grandes variations d'abord. */
export function attributeChanges(from: Snapshot, to: Snapshot): AttributeChange[] {
  const out: AttributeChange[] = []
  for (const attr of ALL_ATTRIBUTES) {
    const a = from.attributes[attr]
    const b = to.attributes[attr]
    if (a !== undefined && b !== undefined && a !== b) out.push({ attr, from: a, to: b })
  }
  return out.sort((x, y) => Math.abs(y.to - y.from) - Math.abs(x.to - x.from) || x.attr.localeCompare(y.attr))
}

/** Meilleure note d'un instantané (mêmes rôles que l'effectif), 0 si aucun rôle ne lui va. */
export function snapshotRating(s: Snapshot, roles: RoleDefinition[]): number {
  const player = { attributes: s.attributes, positions: s.positions } as Player
  return bestRole(player, roles)?.rating.score ?? 0
}

export interface Progress {
  first: HistoryEntry
  last: HistoryEntry
  /** Variation de CA (null si l'un des deux est inconnu). */
  ca: number | null
  /** Variation de la meilleure note. */
  rating: number
  /** Somme des variations d'attributs. */
  attributes: number
  changes: AttributeChange[]
}

/** Progression entre le premier et le dernier instantané (null avec moins de deux dates). */
export function progressOf(history: HistoryEntry[], roles: RoleDefinition[]): Progress | null {
  if (history.length < 2) return null
  const first = history[0]
  const last = history[history.length - 1]
  const changes = attributeChanges(first.data, last.data)
  return {
    first, last, changes,
    ca: first.data.ca !== null && last.data.ca !== null ? last.data.ca - first.data.ca : null,
    rating: Math.round((snapshotRating(last.data, roles) - snapshotRating(first.data, roles)) * 10) / 10,
    attributes: changes.reduce((s, c) => s + c.to - c.from, 0),
  }
}

/** Point de comparaison : premier instantané, avant-dernier, ou dernier à une date donnée (AAAA-MM-JJ) ou avant. */
export type ProgressFrom = 'first' | 'previous' | string

export interface SquadProgressRow {
  player: Player
  base: HistoryEntry | null
  last: HistoryEntry | null
  snapshots: number
  rating: number
  /** Variations depuis `base` ; null sans point de comparaison (ou valeur inconnue). */
  ca: number | null
  pa: number | null
  ratingDelta: number | null
  attributes: number | null
  value: number | null
  changes: AttributeChange[]
}

/** Progression de chaque joueur de l'effectif depuis le point choisi. */
export function squadProgress(entries: HistoryEntry[], players: Player[], roles: RoleDefinition[], from: ProgressFrom): SquadProgressRow[] {
  return players.map((player) => {
    const h = historyOf(entries, { playerId: player.id })
    const last = h.at(-1) ?? null
    let base: HistoryEntry | null = null
    if (h.length > 1) {
      if (from === 'first') base = h[0]
      else if (from === 'previous') base = h[h.length - 2]
      else base = h.filter((e) => e.gameDate <= from).at(-1) ?? h[0]
      if (base === last) base = null
    }
    const rating = last ? snapshotRating(last.data, roles) : 0
    const diff = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? null : b - a)
    const changes = base && last ? attributeChanges(base.data, last.data) : []
    return {
      player, base, last, snapshots: h.length, rating,
      ca: base && diff(base.data.ca, last!.data.ca),
      pa: base && diff(base.data.pa, last!.data.pa),
      ratingDelta: base ? Math.round((rating - snapshotRating(base.data, roles)) * 10) / 10 : null,
      attributes: base ? changes.reduce((s, c) => s + c.to - c.from, 0) : null,
      value: base && diff(base.data.value, last!.data.value),
      changes,
    }
  })
}

/** Dates des instantanés de l'effectif, de la plus ancienne à la plus récente. */
export function historyDates(entries: HistoryEntry[]): string[] {
  return [...new Set(entries.filter((e) => e.playerId !== null).map((e) => e.gameDate))].sort()
}

/** Lit un instantané enregistré (champs manquants remplacés : format plus ancien ou abîmé). */
export function parseSnapshot(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<Snapshot>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const rawStats = o.stats
  const stats = rawStats && typeof rawStats === 'object' && typeof rawStats.minutes === 'number' ? rawStats : undefined
  return {
    age: num(o.age) ?? 0,
    attributes: o.attributes && typeof o.attributes === 'object' ? o.attributes : {},
    positions: o.positions && typeof o.positions === 'object' ? o.positions : {},
    ca: num(o.ca), pa: num(o.pa), value: num(o.value), wage: num(o.wage),
    avgRating: num(o.avgRating), ratedMatches: num(o.ratedMatches),
    club: typeof o.club === 'string' ? o.club : '',
    minutes: num(o.minutes), goals: num(o.goals), assists: num(o.assists),
    ...(stats ? { stats } : {}),
  }
}

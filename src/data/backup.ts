/**
 * Import d'une sauvegarde JSON : vérification complète avant toute écriture, puis instructions qui remplacent
 * toutes les données dans une seule transaction. Fonctions pures, sans Tauri.
 */
import { isRoleList } from '../domain/defaultRoles'
import { parseSnapshot } from '../domain/history'
import { narrowHalfSpaceGrid, normalizeTacticSlots } from '../domain/lineup'
import { HALF_SPACE_GRID, PITCH_COLS } from '../domain/pitch'
import { normalizeTacticInstructions } from '../domain/tacticInstructions'
import type { Club, TacticSlot } from '../domain/types'
import type { Backup } from './dataSource'
import { historyStatements, insertAttributes, insertPlayer, placeholders, shortlistStatements, type Statement } from './statements'

/** Message d'erreur (traduit par l'interface) quand un fichier importé n'est pas une sauvegarde. */
export const INVALID_BACKUP = 'INVALID_BACKUP'
/** Nom du club créé pour les données d'une sauvegarde version 1 (un seul club). */
const IMPORTED_CLUB = 'My club'

/** Slots enregistrés avec la grille à demi-espaces (9 colonnes) : ramenés sur les 5 couloirs. */
export function slotsOnGrid(slots: Partial<TacticSlot>[], grid: number): Partial<TacticSlot>[] {
  return grid === HALF_SPACE_GRID ? narrowHalfSpaceGrid(slots) : slots
}

type Check = (v: unknown) => boolean

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str: Check = (v) => typeof v === 'string'
const num: Check = (v) => typeof v === 'number' && Number.isFinite(v)
const id: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0
const bool: Check = (v) => typeof v === 'boolean'
/** Champ facultatif : absent ou null accepté. */
const opt = (check: Check): Check => (v) => v === undefined || v === null || check(v)
const arrayOf = (check: Check): Check => (v) => Array.isArray(v) && v.every(check)
const shape = (fields: Record<string, Check>): Check => (v) => isObject(v) && Object.entries(fields).every(([k, check]) => check(v[k]))
/** Identifiants tous différents. */
const unique: Check = (v) => Array.isArray(v) && new Set(v.map((x: { id: number }) => x.id)).size === v.length

const isPlayer = shape({
  id, name: str, age: num, nationality: str, foot: str, status: str, notes: str, caStars: num, paStars: num,
  positions: (v) => isObject(v) && Object.values(v).every(num),
  // même contrainte que la base : 1 à 20
  attributes: (v) => isObject(v) && Object.values(v).every((x) => num(x) && (x as number) >= 1 && (x as number) <= 20),
  clubId: opt(id), club: opt(str), onLoan: opt(bool), contractOwner: opt(str), contractEnd: opt(str),
  wage: opt(num), value: opt(num), avgRating: opt(num), ratedMatches: opt(num), ca: opt(num), pa: opt(num),
  photo: opt(str), photoLookup: opt(str),
})

const isCell = shape({ row: num, col: num, roleId: str })
const isSlot = shape({
  slotId: str, row: opt(num), col: opt(num), roleId: opt(str), oop: opt(isCell), lockedPlayerId: opt(id),
  instructions: opt(arrayOf(str)),
})
const isTactic = shape({
  name: str, formation: str, notes: str, clubId: opt(id), slots: arrayOf(isSlot), excludedPlayerIds: opt(arrayOf(id)),
})

const isClub = shape({ id, name: str, saveId: opt(id), saveClubId: opt(id) })
const isSave = shape({ id, name: str, path: str })
const isHistory = shape({ clubId: opt(id), subject: str, gameDate: str, playerId: opt(id), data: isObject })
const isShortlisted = shape({ clubId: opt(id), key: str })

/** Vérifie toute la sauvegarde (versions 1 à 6) ; lève `INVALID_BACKUP`. */
export function validateBackup(raw: unknown): asserts raw is Backup {
  const fail = () => { throw new Error(INVALID_BACKUP) }
  if (!isObject(raw) || raw.app !== 'fm27-manager' || ![1, 2, 3, 4, 5, 6].includes(raw.version as number)) return fail()
  const version = raw.version as number
  /** Liste présente dans toute sauvegarde à partir de la version `since`, facultative avant. */
  const list = (value: unknown, check: Check, since: number) =>
    value === undefined ? version < since : arrayOf(check)(value)
  const valid = list(raw.players, isPlayer, 1) && unique(raw.players)
    && list(raw.tactics, isTactic, 1)
    && list(raw.clubs, isClub, 2) && (raw.clubs === undefined || unique(raw.clubs))
    && list(raw.history, isHistory, 5)
    && list(raw.shortlist, isShortlisted, 5)
    && list(raw.saves, isSave, 6) && (raw.saves === undefined || unique(raw.saves))
    && opt(Array.isArray)(raw.roles)
  if (!valid) fail()
}

/** Derniers identifiants déjà attribués (table `sqlite_sequence`). */
export interface LastIds {
  saves: number
  clubs: number
  players: number
}

/**
 * Instructions qui remplacent toutes les données par celles de la sauvegarde. Les identifiants sont attribués
 * à l'avance, à la suite des derniers : jamais ceux d'anciennes données encore cités dans localStorage.
 */
export function importStatements(backup: Backup, last: LastIds): Statement[] {
  validateBackup(backup)
  try {
    return buildImport(backup, last)
  } catch {
    throw new Error(INVALID_BACKUP)
  }
}

function buildImport(backup: Backup, last: LastIds): Statement[] {
  const statements: Statement[] = ['player_attributes', 'players', 'tactics', 'player_history', 'shortlist', 'clubs', 'saves']
    .map((table) => ({ sql: `DELETE FROM ${table}` }))
  const insert = (table: string, row: Record<string, string | number | null>) => {
    const columns = Object.keys(row)
    statements.push({ sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders(columns.length)})`, params: Object.values(row) })
  }

  const saveMap = new Map<number, number>()
  for (const s of backup.saves ?? []) {
    const newId = last.saves + saveMap.size + 1
    saveMap.set(s.id, newId)
    insert('saves', { id: newId, name: s.name, path: s.path })
  }

  // Version 1 : un seul club. Les identifiants changent : on remappe sauvegardes, clubs, joueurs et verrous.
  const clubs: Club[] = backup.clubs?.length ? backup.clubs : [{ id: 0, name: IMPORTED_CLUB, saveId: null, saveClubId: null }]
  const clubMap = new Map<number, number>()
  for (const c of clubs) {
    const newId = last.clubs + clubMap.size + 1
    clubMap.set(c.id, newId)
    const saveId = c.saveId != null ? (saveMap.get(c.saveId) ?? null) : null
    insert('clubs', { id: newId, name: c.name, save_id: saveId, save_club_id: saveId !== null ? (c.saveClubId ?? null) : null })
  }
  const clubOf = (old: number | undefined) => clubMap.get(old ?? clubs[0].id) ?? clubMap.get(clubs[0].id)!

  const idMap = new Map<number, number>()
  for (const p of backup.players) {
    const newId = last.players + idMap.size + 1
    idMap.set(p.id, newId)
    statements.push(
      insertPlayer(p, {
        id: newId,
        club_id: clubOf(p.clubId),
        // une photo sans nom cherché n'est pas reprise : elle sera cherchée à nouveau
        photo: p.photoLookup ? (p.photo ?? null) : null,
        photo_lookup: p.photoLookup || null,
      }),
      ...insertAttributes(newId, p.attributes),
    )
  }

  for (const t of backup.tactics) {
    // Sauvegardes version 3 : grille à demi-espaces ; les autres : 5 couloirs.
    const slots = normalizeTacticSlots(slotsOnGrid(t.slots, backup.version === 3 ? HALF_SPACE_GRID : PITCH_COLS), t.formation)
      .map((s) => ({ ...s, lockedPlayerId: s.lockedPlayerId !== null ? (idMap.get(s.lockedPlayerId) ?? null) : null }))
    insert('tactics', {
      name: t.name,
      formation: t.formation,
      slots: JSON.stringify(slots),
      excluded: JSON.stringify((t.excludedPlayerIds ?? []).flatMap((old) => idMap.get(old) ?? [])),
      notes: t.notes,
      instructions: JSON.stringify(normalizeTacticInstructions(t.instructions)),
      club_id: clubOf(t.clubId),
      grid: PITCH_COLS,
    })
  }

  for (const e of backup.history ?? []) {
    const data = parseSnapshot(e.data)
    if (!data) continue
    const playerId = e.playerId == null ? null : (idMap.get(e.playerId) ?? null)
    statements.push(...historyStatements(clubOf(e.clubId), [{ ...e, data, playerId }]))
  }
  for (const s of backup.shortlist ?? []) statements.push(...shortlistStatements(clubOf(s.clubId), [s.key], true))

  statements.push({ sql: "DELETE FROM settings WHERE key = 'roles'" })
  if (isRoleList(backup.roles)) insert('settings', { key: 'roles', value: JSON.stringify(backup.roles) })
  return statements
}

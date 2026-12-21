import { invoke } from '@tauri-apps/api/core'
import Database from '@tauri-apps/plugin-sql'
import { isAttributeKey } from '../domain/attributes'
import { isRoleList } from '../domain/defaultRoles'
import { parseSnapshot, type HistoryEntry, type Snapshot } from '../domain/history'
import { normalizeTacticSlots } from '../domain/lineup'
import { PITCH_COLS } from '../domain/pitch'
import { defaultTacticInstructions, normalizeTacticInstructions } from '../domain/tacticInstructions'
import type { Attributes, Club, NewPlayer, NewTactic, Player, RoleDefinition, SaveFile, Tactic } from '../domain/types'
import { importStatements, slotsOnGrid, validateBackup, type LastIds } from './backup'
import type { Backup, DataSource } from './dataSource'
import {
  cachePhotosStatements, chunks, deleteClubStatements, deletePlayersStatements, deleteSaveStatements, historyStatements,
  placeholders, savePlayersStatements, shortlistStatements, type Statement, type StatementResult,
} from './statements'

export { INVALID_BACKUP } from './backup'

const DB_URL = 'sqlite:fm27.db'

/** Accès à la base : le plugin SQL dans l'application, `node:sqlite` dans les tests. */
export interface SqlDb {
  select<T>(sql: string, params?: unknown[]): Promise<T>
  execute(sql: string, params?: unknown[]): Promise<{ lastInsertId?: number; rowsAffected: number }>
  /** Toutes les instructions dans une transaction : tout ou rien. */
  transaction(statements: Statement[]): Promise<StatementResult[]>
}

interface PlayerRow {
  id: number
  club_id: number
  name: string
  age: number
  nationality: string
  club: string
  on_loan: number
  contract_owner: string | null
  foot: Player['foot']
  positions: string
  ca_stars: number
  pa_stars: number
  contract_end: string | null
  wage: number | null
  value: number | null
  avg_rating: number | null
  rated_matches: number | null
  ca: number | null
  pa: number | null
  status: Player['status']
  notes: string
  photo: string | null
  photo_lookup: string | null
}

interface AttributeRow {
  player_id: number
  attr: string
  value: number
}

interface TacticRow {
  id: number
  club_id: number
  name: string
  formation: string
  slots: string
  excluded: string
  notes: string
  instructions: string
  /** Nombre de colonnes de la grille des slots enregistrés : 5 couloirs, ou 9 avec les demi-espaces. */
  grid: number
}

function parseInstructions(raw: string | undefined) {
  if (!raw) return defaultTacticInstructions()
  try { return normalizeTacticInstructions(JSON.parse(raw)) } catch { return defaultTacticInstructions() }
}

let dbPromise: Promise<SqlDb> | null = null
function tauriDb(): Promise<SqlDb> {
  dbPromise ??= Database.load(DB_URL).then((d) => ({
    select: <T,>(sql: string, params?: unknown[]) => d.select<T>(sql, params),
    execute: (sql: string, params?: unknown[]) => d.execute(sql, params),
    // Côté Rust (db.rs) : le plugin ne garantit pas qu'un BEGIN envoyé d'ici reste sur la même connexion.
    transaction: (statements: Statement[]) => invoke<StatementResult[]>('db_transaction', { statements }),
  }))
  return dbPromise
}

function rowToPlayer(row: PlayerRow, attributes: Attributes): Player {
  return {
    id: row.id,
    clubId: row.club_id,
    name: row.name,
    age: row.age,
    nationality: row.nationality,
    club: row.club,
    onLoan: row.on_loan === 1,
    contractOwner: row.contract_owner ?? undefined,
    foot: row.foot,
    positions: JSON.parse(row.positions),
    caStars: row.ca_stars,
    paStars: row.pa_stars,
    contractEnd: row.contract_end,
    wage: row.wage,
    value: row.value,
    avgRating: row.avg_rating,
    ratedMatches: row.rated_matches,
    ca: row.ca,
    pa: row.pa,
    status: row.status,
    notes: row.notes,
    attributes,
    photo: row.photo,
    photoLookup: row.photo_lookup,
  }
}

interface ClubRow {
  id: number
  name: string
  save_id: number | null
  save_club_id: number | null
}

interface SaveRow {
  id: number
  name: string
  path: string
}

export class ManualSource implements DataSource {
  private readonly db: () => Promise<SqlDb>

  constructor(db: () => Promise<SqlDb> = tauriDb) {
    this.db = db
  }

  private async transaction(statements: Statement[]): Promise<StatementResult[]> {
    if (!statements.length) return []
    return (await this.db()).transaction(statements)
  }

  async listSaves(): Promise<SaveFile[]> {
    const d = await this.db()
    const rows = await d.select<SaveRow[]>('SELECT id, name, path FROM saves ORDER BY id')
    return rows.map((r) => ({ id: r.id, name: r.name, path: r.path }))
  }

  async saveSaveFile(save: Omit<SaveFile, 'id'> & { id?: number }): Promise<SaveFile> {
    const d = await this.db()
    if (save.id === undefined) {
      const res = await d.execute('INSERT INTO saves (name, path) VALUES ($1, $2)', [save.name, save.path])
      return { id: res.lastInsertId as number, name: save.name, path: save.path }
    }
    await d.execute('UPDATE saves SET name = $1, path = $2 WHERE id = $3', [save.name, save.path, save.id])
    return { id: save.id, name: save.name, path: save.path }
  }

  async deleteSaveFile(id: number): Promise<void> {
    await this.transaction(deleteSaveStatements(id))
  }

  async listClubs(): Promise<Club[]> {
    const d = await this.db()
    const rows = await d.select<ClubRow[]>('SELECT id, name, save_id, save_club_id FROM clubs ORDER BY id')
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      saveId: r.save_id ?? null,
      saveClubId: r.save_club_id ?? null,
    }))
  }

  async saveClub(club: Omit<Club, 'id'> & { id?: number }): Promise<Club> {
    const d = await this.db()
    const saveId = club.saveId ?? null
    const saveClubId = saveId === null ? null : (club.saveClubId ?? null)
    if (club.id === undefined) {
      const res = await d.execute('INSERT INTO clubs (name, save_id, save_club_id) VALUES ($1, $2, $3)', [club.name, saveId, saveClubId])
      return { id: res.lastInsertId as number, name: club.name, saveId, saveClubId }
    }
    await d.execute('UPDATE clubs SET name = $1, save_id = $2, save_club_id = $3 WHERE id = $4', [club.name, saveId, saveClubId, club.id])
    return { id: club.id, name: club.name, saveId, saveClubId }
  }

  async deleteClub(id: number): Promise<void> {
    await this.transaction(deleteClubStatements(id))
  }

  async listClubLogoIndex(): Promise<Map<string, boolean>> {
    const d = await this.db()
    const rows = await d.select<{ key: string; found: number | boolean }[]>('SELECT key, logo IS NOT NULL AS found FROM club_logo_cache')
    return new Map(rows.map((r) => [r.key, Boolean(r.found)]))
  }

  async getClubLogos(keys: string[]): Promise<Map<string, string>> {
    const d = await this.db()
    const out = new Map<string, string>()
    // par paquets : limite du nombre de paramètres d'une requête SQLite
    for (let i = 0; i < keys.length; i += 200) {
      const chunk = keys.slice(i, i + 200)
      const rows = await d.select<{ key: string; logo: string | null }[]>(
        `SELECT key, logo FROM club_logo_cache WHERE key IN (${chunk.map((_, j) => `$${j + 1}`).join(', ')})`, chunk)
      for (const r of rows) if (r.logo) out.set(r.key, r.logo)
    }
    return out
  }

  async clearClubLogos(): Promise<void> {
    const d = await this.db()
    await d.execute('DELETE FROM club_logo_cache')
  }

  async cacheClubLogo(key: string, logo: string | null): Promise<void> {
    const d = await this.db()
    await d.execute(
      `INSERT INTO club_logo_cache (key, logo) VALUES ($1, $2)
       ON CONFLICT(key) DO UPDATE SET logo = excluded.logo, fetched_at = datetime('now')`,
      [key, logo],
    )
  }

  async listPlayers(): Promise<Player[]> {
    const d = await this.db()
    const rows = await d.select<PlayerRow[]>('SELECT * FROM players ORDER BY name COLLATE NOCASE')
    const attrRows = await d.select<AttributeRow[]>('SELECT player_id, attr, value FROM player_attributes')
    const attrs = new Map<number, Attributes>()
    for (const a of attrRows) {
      if (!isAttributeKey(a.attr)) continue
      const m = attrs.get(a.player_id) ?? {}
      m[a.attr] = a.value
      attrs.set(a.player_id, m)
    }
    return rows.map((r) => rowToPlayer(r, attrs.get(r.id) ?? {}))
  }

  async savePlayer(p: NewPlayer): Promise<Player> {
    return (await this.savePlayers([p]))[0]
  }

  async savePlayers(players: NewPlayer[]): Promise<Player[]> {
    const { statements, ids } = savePlayersStatements(players)
    const results = await this.transaction(statements)
    const saved = ids.map((id) => (typeof id === 'number' ? id : results[id.$ref].lastInsertId))
    // La photo et le club ne sont jamais modifiés ici : on relit l'état en base.
    const d = await this.db()
    const rows = new Map<number, Pick<PlayerRow, 'id' | 'photo' | 'photo_lookup' | 'club_id'>>()
    for (const chunk of chunks(saved)) {
      const found = await d.select<Pick<PlayerRow, 'id' | 'photo' | 'photo_lookup' | 'club_id'>[]>(
        `SELECT id, photo, photo_lookup, club_id FROM players WHERE id IN (${placeholders(chunk.length)})`, chunk)
      for (const row of found) rows.set(row.id, row)
    }
    return players.map((p, i) => {
      const row = rows.get(saved[i])
      return {
        ...p, id: saved[i], clubId: row?.club_id ?? p.clubId!, club: p.club ?? '', onLoan: !!p.onLoan,
        photo: row?.photo ?? null, photoLookup: row?.photo_lookup ?? null,
      }
    })
  }

  async setPlayerPhoto(id: number, photo: string | null, lookup: string | null): Promise<void> {
    const d = await this.db()
    await d.execute('UPDATE players SET photo = $1, photo_lookup = $2 WHERE id = $3', [photo, lookup, id])
  }

  async getCachedPhoto(key: string): Promise<string | null | undefined> {
    const d = await this.db()
    const rows = await d.select<{ photo: string | null }[]>('SELECT photo FROM photo_cache WHERE key = $1', [key])
    return rows.length ? rows[0].photo : undefined
  }

  async cachePhoto(key: string, photo: string | null, overwrite = true): Promise<void> {
    const d = await this.db()
    await d.execute(
      overwrite
        ? `INSERT INTO photo_cache (key, photo) VALUES ($1, $2)
           ON CONFLICT(key) DO UPDATE SET photo = excluded.photo, fetched_at = datetime('now')`
        : 'INSERT OR IGNORE INTO photo_cache (key, photo) VALUES ($1, $2)',
      [key, photo],
    )
  }

  async cachePhotos(entries: { key: string; photo: string | null }[]): Promise<void> {
    if (!entries.length) return
    const d = await this.db()
    // seules les photos absentes du cache sont envoyées à la base
    const known = new Set((await d.select<{ key: string }[]>('SELECT key FROM photo_cache')).map((r) => r.key))
    await this.transaction(cachePhotosStatements(entries.filter((e) => !known.has(e.key))))
  }

  async uncachePhoto(key: string): Promise<void> {
    const d = await this.db()
    await d.execute('DELETE FROM photo_cache WHERE key = $1', [key])
  }

  async deletePlayer(id: number): Promise<void> {
    await this.deletePlayers([id])
  }

  async deletePlayers(ids: number[]): Promise<void> {
    await this.transaction(deletePlayersStatements(ids))
  }

  async listTactics(): Promise<Tactic[]> {
    const d = await this.db()
    const rows = await d.select<TacticRow[]>('SELECT id, club_id, name, formation, slots, excluded, notes, instructions, grid FROM tactics ORDER BY id')
    return rows.map(({ excluded, club_id, grid, instructions, ...r }) => ({
      ...r,
      clubId: club_id,
      slots: normalizeTacticSlots(slotsOnGrid(JSON.parse(r.slots), grid), r.formation),
      excludedPlayerIds: JSON.parse(excluded),
      instructions: parseInstructions(instructions),
    }))
  }

  async saveTactic(t: NewTactic): Promise<Tactic> {
    const d = await this.db()
    const instructions = normalizeTacticInstructions(t.instructions)
    const params = [t.name, t.formation, JSON.stringify(t.slots), JSON.stringify(t.excludedPlayerIds), t.notes, JSON.stringify(instructions)]
    if (t.id === undefined) {
      if (t.clubId === undefined) throw new Error('clubId manquant pour une nouvelle tactique')
      const res = await d.execute(
        'INSERT INTO tactics (name, formation, slots, excluded, notes, instructions, club_id, grid) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [...params, t.clubId, PITCH_COLS],
      )
      return { ...t, instructions, id: res.lastInsertId as number, clubId: t.clubId }
    }
    await d.execute(
      `UPDATE tactics SET name = $1, formation = $2, slots = $3, excluded = $4, notes = $5, instructions = $6,
         grid = $8, updated_at = datetime('now')
       WHERE id = $7`,
      [...params, t.id, PITCH_COLS],
    )
    const [row] = await d.select<{ club_id: number }[]>('SELECT club_id FROM tactics WHERE id = $1', [t.id])
    return { ...t, instructions, id: t.id, clubId: row?.club_id ?? t.clubId! }
  }

  async deleteTactic(id: number): Promise<void> {
    const d = await this.db()
    await d.execute('DELETE FROM tactics WHERE id = $1', [id])
  }

  async listHistory(clubId: number): Promise<HistoryEntry[]> {
    const d = await this.db()
    const rows = await d.select<{ subject: string; player_id: number | null; game_date: string; data: string }[]>(
      'SELECT subject, player_id, game_date, data FROM player_history WHERE club_id = $1 ORDER BY game_date', [clubId],
    )
    return rows.flatMap((r) => {
      let data: Snapshot | null = null
      try { data = parseSnapshot(JSON.parse(r.data)) } catch { /* instantané illisible : ignoré */ }
      return data ? [{ subject: r.subject, playerId: r.player_id, gameDate: r.game_date, data }] : []
    })
  }

  async saveHistory(clubId: number, entries: HistoryEntry[]): Promise<void> {
    await this.transaction(historyStatements(clubId, entries))
  }

  async listShortlist(clubId: number): Promise<string[]> {
    const d = await this.db()
    const rows = await d.select<{ scout_key: string }[]>('SELECT scout_key FROM shortlist WHERE club_id = $1 ORDER BY added_at', [clubId])
    return rows.map((r) => r.scout_key)
  }

  async setShortlisted(clubId: number, keys: string[], on: boolean): Promise<void> {
    await this.transaction(shortlistStatements(clubId, keys, on))
  }

  async getRoles(): Promise<RoleDefinition[] | null> {
    const d = await this.db()
    const rows = await d.select<{ value: string }[]>("SELECT value FROM settings WHERE key = 'roles'")
    if (!rows.length) return null
    // Les rôles enregistrés à l'ancien format (attributs clés / secondaires) sont ignorés :
    // les profils par défaut (poids par attribut) s'appliquent jusqu'au prochain enregistrement.
    const stored: unknown = JSON.parse(rows[0].value)
    return isRoleList(stored) ? stored : null
  }

  async saveRoles(roles: RoleDefinition[] | null): Promise<void> {
    const d = await this.db()
    if (roles === null) {
      await d.execute("DELETE FROM settings WHERE key = 'roles'")
    } else {
      await d.execute(
        "INSERT INTO settings (key, value) VALUES ('roles', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [JSON.stringify(roles)],
      )
    }
  }

  async exportAll(): Promise<Backup> {
    const [saves, clubs] = await Promise.all([this.listSaves(), this.listClubs()])
    const history: NonNullable<Backup['history']> = []
    const shortlist: NonNullable<Backup['shortlist']> = []
    for (const c of clubs) {
      for (const e of await this.listHistory(c.id)) history.push({ ...e, clubId: c.id })
      for (const key of await this.listShortlist(c.id)) shortlist.push({ clubId: c.id, key })
    }
    return {
      app: 'fm27-manager',
      version: 6,
      exportedAt: new Date().toISOString(),
      saves,
      clubs,
      players: await this.listPlayers(),
      tactics: await this.listTactics(),
      roles: await this.getRoles(),
      history,
      shortlist,
    }
  }

  async importAll(backup: Backup): Promise<void> {
    // tout est vérifié avant la moindre écriture, puis remplacé en une transaction
    validateBackup(backup)
    const d = await this.db()
    const last: LastIds = { saves: 0, clubs: 0, players: 0 }
    for (const r of await d.select<{ name: string; seq: number }[]>('SELECT name, seq FROM sqlite_sequence')) {
      if (r.name in last) last[r.name as keyof LastIds] = r.seq
    }
    await this.transaction(importStatements(backup, last))
  }
}

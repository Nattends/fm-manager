/**
 * Instructions SQL des écritures groupées, exécutées dans une transaction (commande Rust `db_transaction`).
 * Fonctions pures, sans Tauri.
 */
import type { HistoryEntry } from '../domain/history'
import type { NewPlayer } from '../domain/types'

/** Paramètre lié à l'identifiant inséré par l'instruction n° `$ref` de la même transaction. */
export interface InsertedId {
  $ref: number
}

export type SqlParam = string | number | null | InsertedId

export interface Statement {
  sql: string
  params?: SqlParam[]
}

export interface StatementResult {
  lastInsertId: number
  rowsAffected: number
}

/** Nombre d'identifiants par requête `IN (…)` : loin de la limite de paramètres de SQLite. */
const CHUNK = 500

export function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** `$1, $2, …` pour `count` paramètres. */
export function placeholders(count: number): string {
  return Array.from({ length: count }, (_, i) => `$${i + 1}`).join(', ')
}

/** Colonnes écrites à l'enregistrement d'un joueur (la photo et le club géré n'en font pas partie). */
const PLAYER_COLUMNS = [
  'name', 'age', 'nationality', 'foot', 'positions', 'ca_stars', 'pa_stars', 'contract_end', 'wage', 'value', 'status', 'notes',
  'club', 'on_loan', 'avg_rating', 'rated_matches', 'ca', 'pa', 'contract_owner',
]

function playerParams(p: NewPlayer): SqlParam[] {
  return [
    p.name, p.age, p.nationality, p.foot, JSON.stringify(p.positions), p.caStars, p.paStars,
    p.contractEnd ?? null, p.wage ?? null, p.value ?? null, p.status, p.notes,
    // Absents des sauvegardes antérieures à la version 0.2.
    p.club ?? '', p.onLoan ? 1 : 0,
    // Absents avant la version 0.16 (note moyenne lue dans la sauvegarde FM).
    p.avgRating ?? null, p.ratedMatches ?? null,
    // Absents avant la version 0.26 (CA / PA lus dans la sauvegarde FM).
    p.ca ?? null, p.pa ?? null,
    // Propriétaire du contrat pour les prêts entrants ; NULL = information non relue.
    p.contractOwner ?? null,
  ]
}

export function insertPlayer(p: NewPlayer, extra: Record<string, SqlParam>): Statement {
  const columns = [...PLAYER_COLUMNS, ...Object.keys(extra)]
  return {
    sql: `INSERT INTO players (${columns.join(', ')}) VALUES (${placeholders(columns.length)})`,
    params: [...playerParams(p), ...Object.values(extra)],
  }
}

/** Une seule insertion pour tous les attributs d'un joueur ; aucune s'il n'en a pas. */
export function insertAttributes(playerId: SqlParam, attributes: object): Statement[] {
  const entries = Object.entries(attributes as Record<string, number | undefined>)
    .filter((e): e is [string, number] => e[1] !== undefined)
  if (!entries.length) return []
  return [{
    sql: `INSERT INTO player_attributes (player_id, attr, value) VALUES ${entries.map((_, i) => `($1, $${2 * i + 2}, $${2 * i + 3})`).join(', ')}`,
    params: [playerId, ...entries.flat()],
  }]
}

/**
 * Enregistrement de plusieurs joueurs. `ids` donne l'identifiant de chacun, dans l'ordre : connu pour une mise à jour,
 * sinon le numéro de l'instruction d'insertion dont le résultat le porte.
 */
export function savePlayersStatements(players: NewPlayer[]): { statements: Statement[]; ids: (number | InsertedId)[] } {
  const statements: Statement[] = []
  const ids = players.map((p) => {
    if (p.id === undefined) {
      if (p.clubId === undefined) throw new Error('clubId manquant pour un nouveau joueur')
      const ref: InsertedId = { $ref: statements.length }
      statements.push(insertPlayer(p, { club_id: p.clubId }), ...insertAttributes(ref, p.attributes))
      return ref
    }
    const params = playerParams(p)
    statements.push(
      {
        sql: `UPDATE players SET ${PLAYER_COLUMNS.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = datetime('now')
              WHERE id = $${params.length + 1}`,
        params: [...params, p.id],
      },
      { sql: 'DELETE FROM player_attributes WHERE player_id = $1', params: [p.id] },
      ...insertAttributes(p.id, p.attributes),
    )
    return p.id
  })
  return { statements, ids }
}

export function deletePlayersStatements(ids: number[]): Statement[] {
  return chunks(ids).flatMap((chunk) => [
    { sql: `DELETE FROM player_attributes WHERE player_id IN (${placeholders(chunk.length)})`, params: chunk },
    { sql: `DELETE FROM players WHERE id IN (${placeholders(chunk.length)})`, params: chunk },
  ])
}

export function deleteClubStatements(id: number): Statement[] {
  return [
    'DELETE FROM player_attributes WHERE player_id IN (SELECT id FROM players WHERE club_id = $1)',
    'DELETE FROM players WHERE club_id = $1',
    'DELETE FROM tactics WHERE club_id = $1',
    'DELETE FROM player_history WHERE club_id = $1',
    'DELETE FROM shortlist WHERE club_id = $1',
    'DELETE FROM clubs WHERE id = $1',
  ].map((sql) => ({ sql, params: [id] }))
}

export function deleteSaveStatements(id: number): Statement[] {
  return [
    { sql: 'UPDATE clubs SET save_id = NULL, save_club_id = NULL WHERE save_id = $1', params: [id] },
    { sql: 'DELETE FROM saves WHERE id = $1', params: [id] },
  ]
}

export function historyStatements(clubId: number, entries: HistoryEntry[]): Statement[] {
  return entries.map((e) => ({
    sql: `INSERT INTO player_history (club_id, subject, game_date, player_id, data) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT(club_id, subject, game_date) DO UPDATE SET player_id = COALESCE(excluded.player_id, player_id),
            data = excluded.data, taken_at = datetime('now')`,
    params: [clubId, e.subject, e.gameDate, e.playerId, JSON.stringify(e.data)],
  }))
}

export function shortlistStatements(clubId: number, keys: string[], on: boolean): Statement[] {
  const sql = on
    ? 'INSERT OR IGNORE INTO shortlist (club_id, scout_key) VALUES ($1, $2)'
    : 'DELETE FROM shortlist WHERE club_id = $1 AND scout_key = $2'
  return keys.map((key) => ({ sql, params: [clubId, key] }))
}

/** Range des photos dans le cache sans écraser celles qui y sont. */
export function cachePhotosStatements(entries: { key: string; photo: string | null }[]): Statement[] {
  return entries.map((e) => ({ sql: 'INSERT OR IGNORE INTO photo_cache (key, photo) VALUES ($1, $2)', params: [e.key, e.photo] }))
}

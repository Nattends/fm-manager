import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { NewPlayer } from '../domain/types'
import type { Backup } from './dataSource'
import { INVALID_BACKUP } from './manualSource'
import { memoryDb } from './memoryDb'

const player = (name: string, extra: Partial<NewPlayer> = {}): NewPlayer => ({
  name, age: 24, nationality: 'fr', club: '', onLoan: false, foot: 'right', positions: { DC: 20 }, caStars: 3, paStars: 3.5,
  contractEnd: '2029-06-30', wage: 1000, value: null, avgRating: 7.12, ratedMatches: 12, minutes: null, ca: 120, pa: 150,
  status: 'rotation', notes: '', attributes: { pace: 14, passing: 11 }, ...extra,
})

/** Données de départ : deux clubs, une sauvegarde, des joueurs, une tactique, l'historique et la shortlist. */
async function filled() {
  const env = memoryDb()
  const { source } = env
  const save = await source.saveSaveFile({ name: 'Career', path: 'C:/a.fm' })
  const club = await source.saveClub({ name: 'Second', saveId: save.id, saveClubId: 77 })
  const [a, b] = await source.savePlayers([player('Alpha', { clubId: 1 }), player('Bravo', { clubId: club.id, contractOwner: '' })])
  await source.setPlayerPhoto(a.id, 'data:image/png;base64,AAAA', 'Alpha')
  const tactic = await source.saveTactic({
    clubId: club.id, name: 'T', formation: '4-3-3', notes: 'n', excludedPlayerIds: [a.id],
    slots: [{ slotId: 'gk', row: 5, col: 2, roleId: 'r', oop: { row: 5, col: 2, roleId: 'r' }, lockedPlayerId: b.id }],
  })
  await source.saveHistory(club.id, [{ subject: 's', playerId: b.id, gameDate: '2027-01-01', data: snapshot }])
  await source.setShortlisted(club.id, ['x|2000', 'y|2001'], true)
  await source.saveRoles([{ id: 'custom', name: 'Custom', positions: ['DC'], weights: { pace: 3 } }])
  return { ...env, a, b, tactic }
}

const snapshot = {
  age: 20, attributes: { pace: 10 }, positions: { DC: 20 }, ca: null, pa: null, value: 5, wage: null,
  avgRating: null, ratedMatches: null, club: '', minutes: null, goals: null, assists: null,
}

const count = (raw: DatabaseSync, table: string) => Number((raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)

/** Export sans la date ni les identifiants (réattribués à l'import). */
function comparable(b: Backup) {
  const player = new Map(b.players.map((p) => [p.id, p.name]))
  const club = new Map((b.clubs ?? []).map((c) => [c.id, c.name]))
  const save = new Map((b.saves ?? []).map((s) => [s.id, s.name]))
  return {
    saves: b.saves?.map((s) => ({ ...s, id: 0 })),
    clubs: b.clubs?.map((c) => ({ ...c, id: 0, saveId: c.saveId == null ? null : save.get(c.saveId) })),
    players: b.players.map((p) => ({ ...p, id: 0, clubId: club.get(p.clubId) })),
    tactics: b.tactics.map((t) => ({
      ...t, id: 0, clubId: club.get(t.clubId), excludedPlayerIds: t.excludedPlayerIds.map((i) => player.get(i)),
      slots: t.slots.map((s) => ({ ...s, lockedPlayerId: s.lockedPlayerId === null ? null : player.get(s.lockedPlayerId) })),
    })),
    history: b.history?.map((h) => ({ ...h, clubId: club.get(h.clubId), playerId: h.playerId === null ? null : player.get(h.playerId) })),
    shortlist: b.shortlist?.map((s) => ({ ...s, clubId: club.get(s.clubId) })),
    roles: b.roles,
  }
}

const roundTrip = async (b: Backup) => JSON.parse(JSON.stringify(b)) as Backup

describe('savePlayers', () => {
  it('insère et met à jour en une transaction, dans l’ordre demandé, sans toucher à la photo ni au club', async () => {
    const { source, a, transactions, raw } = await filled()
    const before = transactions.length
    const saved = await source.savePlayers([
      player('New one', { clubId: 1 }),
      player('Alpha renamed', { id: a.id, clubId: 999, attributes: { pace: 3 } }),
      player('New two', { clubId: 1, attributes: {} }),
    ])
    expect(transactions.length).toBe(before + 1)
    expect(saved.map((p) => p.name)).toEqual(['New one', 'Alpha renamed', 'New two'])
    expect(saved[1]).toMatchObject({ id: a.id, clubId: 1, photo: 'data:image/png;base64,AAAA', photoLookup: 'Alpha' })
    const stored = await source.listPlayers()
    expect(stored.find((p) => p.id === saved[0].id)?.attributes).toEqual({ pace: 14, passing: 11 })
    expect(stored.find((p) => p.id === a.id)?.attributes).toEqual({ pace: 3 })
    expect(stored.find((p) => p.id === saved[2].id)?.attributes).toEqual({})
    expect(raw.prepare('SELECT typeof(wage) AS w, typeof(age) AS a FROM players LIMIT 1').get()).toEqual({ w: 'integer', a: 'integer' })
  })

  it('n’écrit rien si une écriture échoue', async () => {
    const { source, a } = await filled()
    const before = await source.listPlayers()
    await expect(source.savePlayers([
      player('Changed', { id: a.id }),
      player('Added', { clubId: 1 }),
      player('Broken', { clubId: 1, attributes: { pace: 99 } }),
    ])).rejects.toThrow()
    expect(await source.listPlayers()).toEqual(before)
  })
})

describe('suppressions', () => {
  it('supprime plusieurs joueurs avec leurs attributs, puis un club et une sauvegarde', async () => {
    const { source, raw, a, b } = await filled()
    await source.deletePlayers([a.id, b.id])
    expect(count(raw, 'players')).toBe(0)
    expect(count(raw, 'player_attributes')).toBe(0)
    await source.deleteClub(2)
    expect([count(raw, 'clubs'), count(raw, 'tactics'), count(raw, 'player_history'), count(raw, 'shortlist')]).toEqual([1, 0, 0, 0])
    await source.deleteSaveFile(1)
    expect(count(raw, 'saves')).toBe(0)
  })
})

describe('importAll', () => {
  it('restitue une sauvegarde version 6, avec des identifiants neufs', async () => {
    const { source } = await filled()
    const backup = await roundTrip(await source.exportAll())
    await source.importAll(backup)
    const after = await source.exportAll()
    expect(comparable(after)).toEqual(comparable(backup))
    const oldIds = new Set(backup.players.map((p) => p.id))
    expect(after.players.every((p) => !oldIds.has(p.id))).toBe(true)
    expect(after.clubs!.every((c) => c.id > 2)).toBe(true)
    // l'auto-incrément suit les identifiants attribués à l'avance
    const [next] = await source.savePlayers([player('Later', { clubId: after.clubs![0].id })])
    expect(next.id).toBeGreaterThan(Math.max(...after.players.map((p) => p.id)))
  })

  it('accepte une version 1 (un seul club, champs récents absents)', async () => {
    const { source } = await filled()
    const old = {
      app: 'fm27-manager', version: 1, exportedAt: '',
      players: [{
        id: 4, name: 'Old', age: 30, nationality: '', foot: 'left', positions: {}, caStars: 2, paStars: 2,
        contractEnd: null, wage: null, value: null, status: 'key', notes: '', attributes: { pace: 5 },
      }],
      tactics: [{ id: 1, name: 'T', formation: '4-3-3', notes: '', slots: [{ slotId: 'gk', roleId: 'r', lockedPlayerId: 4 }] }],
      roles: null,
    } as unknown as Backup
    await source.importAll(old)
    const after = await source.exportAll()
    expect(after.clubs).toMatchObject([{ name: 'My club', saveId: null }])
    expect(after.players).toMatchObject([{ name: 'Old', club: '', onLoan: false, ca: null, photo: null }])
    expect(after.tactics[0].slots.find((s) => s.slotId === 'gk')?.lockedPlayerId).toBe(after.players[0].id)
    expect(after.roles).toBeNull()
    expect([after.saves, after.history, after.shortlist]).toEqual([[], [], []])
  })

  it('refuse une sauvegarde tronquée ou invalide sans rien écrire', async () => {
    const { source, transactions } = await filled()
    const good = await roundTrip(await source.exportAll())
    const before = comparable(good)
    const [first] = good.players
    const invalid: unknown[] = [
      null,
      { ...good, app: 'other' },
      { ...good, version: 7 },
      { ...good, players: undefined },
      { ...good, tactics: undefined },
      { ...good, clubs: undefined },
      { ...good, history: undefined },
      { ...good, saves: {} },
      { ...good, roles: 'x' },
      { ...good, players: [first, { ...first, id: first.id }] },
      { ...good, players: [...good.players, { id: 50, name: 'No age' }] },
      { ...good, players: [{ ...first, attributes: { pace: 21 } }] },
      { ...good, players: [{ ...first, positions: null }] },
      { ...good, tactics: [{ ...good.tactics[0], slots: 'x' }] },
      { ...good, shortlist: [{ clubId: 1 }] },
    ]
    const count = transactions.length
    for (const b of invalid) await expect(source.importAll(b as Backup)).rejects.toThrow(INVALID_BACKUP)
    expect(transactions.length).toBe(count)
    expect(comparable(await source.exportAll())).toEqual(before)
  })

  it('garde les anciennes données si une écriture échoue au milieu', async () => {
    const { source, raw } = await filled()
    const backup = await roundTrip(await source.exportAll())
    const before = await source.exportAll()
    raw.exec("CREATE TRIGGER fail BEFORE INSERT ON tactics BEGIN SELECT RAISE(ABORT, 'boom'); END")
    await expect(source.importAll(backup)).rejects.toThrow('boom')
    const after = await source.exportAll()
    expect({ ...after, exportedAt: '' }).toEqual({ ...before, exportedAt: '' })
  })
})

describe('cachePhotos', () => {
  it('ajoute les photos absentes sans écraser les autres', async () => {
    const { source } = memoryDb()
    await source.cachePhoto('a', 'kept')
    await source.cachePhotos([{ key: 'a', photo: 'new' }, { key: 'b', photo: null }])
    expect(await source.getCachedPhoto('a')).toBe('kept')
    expect(await source.getCachedPhoto('b')).toBeNull()
  })
})

/** Contenu de toutes les tables, sans les dates d'écriture ; même requête dans le test Rust. */
function dump(raw: DatabaseSync): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]
  for (const { name } of tables) {
    const columns = (raw.prepare(`SELECT name FROM pragma_table_info('${name}') WHERE name NOT LIKE '%\\_at' ESCAPE '\\'`).all() as { name: string }[]).map((c) => c.name)
    const rows = raw.prepare(`SELECT json_array(${columns.join(', ')}) AS r FROM ${name} ORDER BY 1`).all() as { r: string }[]
    out[name] = rows.map((x) => x.r)
  }
  return out
}

/**
 * Écritures réelles de l'application (effectif, tactiques, historique, restauration complète, suppressions) et contenu
 * final attendu, rejoués par `db.rs` (`replays_the_app_writes`) dans une vraie base : TypeScript et Rust sont ainsi
 * testés de bout en bout. Après un changement voulu : `npm run parity:update`.
 */
describe('parité avec Rust', () => {
  const file = join(process.cwd(), 'src-tauri', 'tests', 'fixtures', 'db', 'writes.json')

  it('produit exactement les écritures enregistrées', async () => {
    const { source, raw, writes, a } = await filled()
    await source.importAll(await roundTrip(await source.exportAll()))
    const [first, second] = await source.listPlayers()
    await source.savePlayers([player('Alpha renamed', { ...first, name: 'Alpha renamed', attributes: { pace: 3 } }), player('Third', { clubId: second.clubId, wage: null })])
    await source.deletePlayers([second.id])
    await source.cachePhotos([{ key: 'k', photo: null }, { key: 'l', photo: 'data:,' }])
    expect(first.id).not.toBe(a.id)
    const text = `${JSON.stringify({ writes, expected: dump(raw) }, null, 1)}\n`
    if (import.meta.env.MODE === 'parity-update') {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
    expect(existsSync(file), 'fichier absent : npm run parity:update').toBe(true)
    expect(text === readFileSync(file, 'utf8'), 'écritures différentes : npm run parity:update, puis cargo test').toBe(true)
  })
})

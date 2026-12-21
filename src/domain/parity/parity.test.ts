/**
 * Parité TS / Rust : les demandes et résultats attendus enregistrés dans src-tauri/tests/fixtures/parity doivent être
 * exactement ceux du calcul TypeScript actuel ; `cargo test --lib` vérifie ensuite que Rust donne les mêmes.
 * Après un changement voulu des calculs : `npm run parity:update`, puis reporter le changement en Rust.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_ROLES } from '../defaultRoles'
import { decodeScouting, searchFromRust, searchScouts, type ScoutFilters } from '../scouting'
import { parityFixtures } from './fixtures'
import { GAME_DATE, syntheticScouting } from './syntheticDb'

const DIR = join(process.cwd(), 'src-tauri', 'tests', 'fixtures', 'parity')
const UPDATE = import.meta.env.MODE === 'parity-update'

describe('parité TS / Rust', () => {
  it('produit exactement les fichiers enregistrés', () => {
    const files = parityFixtures()
    if (UPDATE) {
      rmSync(DIR, { recursive: true, force: true })
      mkdirSync(DIR, { recursive: true })
      for (const [name, bytes] of files) writeFileSync(join(DIR, name), bytes)
    }
    expect(existsSync(DIR), 'fichiers absents : npm run parity:update').toBe(true)
    expect(readdirSync(DIR).sort()).toEqual([...files.keys()].sort())
    const changed = [...files].filter(([name, bytes]) => !readFileSync(join(DIR, name)).equals(bytes)).map(([name]) => name)
    expect(changed, 'résultats TypeScript différents : npm run parity:update, puis vérifier avec cargo test').toEqual([])
  }, 60_000)

  it('relit la réponse de la recherche Rust comme la recherche TypeScript', () => {
    const db = decodeScouting(syntheticScouting())!
    const base: ScoutFilters = {
      search: '', positions: [], role: null, roles: DEFAULT_ROLES, minAge: null, maxAge: null, minWage: null, maxWage: null,
      minValue: null, maxValue: null, nationality: null, club: '', clubNation: null, hideLoaned: false, sort: 'rating', limit: 50,
    }
    // demandes de `searchCases` dont les filtres se retrouvent ici
    const cases: [string, Partial<ScoutFilters>][] = [
      ['rating', {}],
      ['ties-ca', { sort: 'ca', limit: 10 }],
      ['sort-name', { sort: 'name', limit: 20 }],
      ['sort-avgRating', { sort: 'avgRating', limit: 20 }],
      ['sort-league', { sort: 'league', limit: 20 }],
    ]
    for (const [name, change] of cases) {
      const f = { ...base, ...change }
      const wire = readFileSync(join(DIR, `search-${name}.bin`))
      const got = searchFromRust(db, f, GAME_DATE, new Uint8Array(wire).buffer)
      const expected = searchScouts(db, f, GAME_DATE)
      expect(got.total, name).toBe(expected.total)
      expect(got.rows, name).toEqual(expected.rows)
    }
  }, 30_000)
})

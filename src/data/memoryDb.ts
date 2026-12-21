/** Base SQLite en mémoire pour les tests (`node:sqlite`), jamais importée par l'application. */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { ManualSource, type SqlDb } from './manualSource'
import type { SqlParam, Statement, StatementResult } from './statements'

const MIGRATIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src-tauri/migrations')

/** Base en mémoire avec les vraies migrations ; même liaison des paramètres et même transaction que `db.rs`. */
export function memoryDb() {
  const raw = new DatabaseSync(':memory:')
  for (const file of fs.readdirSync(MIGRATIONS).sort()) raw.exec(fs.readFileSync(path.join(MIGRATIONS, file), 'utf8'))
  raw.exec('PRAGMA foreign_keys = ON')

  const bind = (v: unknown): SQLInputValue => (Number.isInteger(v) ? BigInt(v as number) : (v as SQLInputValue))
  const run = (sql: string, params: unknown[], results: StatementResult[] = []) => {
    const values = params.map((v) => bind(typeof v === 'object' && v !== null ? results[(v as { $ref: number }).$ref].lastInsertId : v))
    const statement = raw.prepare(sql)
    const done = values.length ? statement.run(Object.fromEntries(values.map((v, i) => [`$${i + 1}`, v]))) : statement.run()
    return { lastInsertId: Number(done.lastInsertRowid), rowsAffected: Number(done.changes) }
  }
  const transactions: Statement[][] = []
  /** Toutes les écritures, dans l'ordre : une transaction ou une instruction seule. */
  const writes: Statement[][] = []
  const db: SqlDb = {
    async select<T>(sql: string, params: unknown[] = []) {
      const statement = raw.prepare(sql)
      const rows = params.length
        ? statement.all(Object.fromEntries(params.map((v, i) => [`$${i + 1}`, bind(v)])))
        : statement.all()
      return rows as T
    },
    execute: async (sql, params: unknown[] = []) => {
      writes.push([{ sql, params: params as SqlParam[] }])
      return run(sql, params)
    },
    async transaction(statements) {
      transactions.push(statements)
      writes.push(statements)
      raw.exec('BEGIN IMMEDIATE')
      try {
        const results: StatementResult[] = []
        for (const s of statements) results.push(run(s.sql, (s.params ?? []) as SqlParam[], results))
        raw.exec('COMMIT')
        return results
      } catch (e) {
        raw.exec('ROLLBACK')
        throw e
      }
    },
  }
  return { raw, db, transactions, writes, source: new ManualSource(async () => db) }
}

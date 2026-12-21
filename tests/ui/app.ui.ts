import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Backup } from '../../src/data/dataSource'
import { SECTIONS, NAV } from '../../src/domain/navigation'
import { filledDb, SCOUTING } from './data'
import { base64, defaultHandlers, Harness, settled } from './harness'

let harness: Harness
beforeAll(async () => { harness = await Harness.start() })
afterAll(async () => { await harness?.stop() })

const PAGES = SECTIONS.flatMap((s) => NAV[s].map((sub) => `${s}/${sub}`))

async function app() {
  const env = await filledDb()
  return { env, handlers: { ...defaultHandlers(env), fm_scout_data: () => base64(SCOUTING) } as ReturnType<typeof defaultHandlers> }
}

describe('affichage des pages', () => {
  // du plus étroit (moitié d'un écran vertical) au plus large
  for (const width of [760, 1200, 1920]) {
    it.each(PAGES)(`%s (${width} px)`, async (name) => {
      const { handlers } = await app()
      if (name === 'squad/youth') {
        const game = { day: 200, year: 2027 }
        handlers.fm_save_scan = () => ({ manager: 'M', managedClubId: 1, gameDate: game, totalPlayers: 1, clubs: [{ id: 1, name: 'FC Parité', shortName: 'Parité', nation: 139, players: 20 }] })
        handlers.fm_save_youth = () => []
      }
      const { page, problems, close } = await harness.open(handlers, name, width)
      try {
        await settled(page)
        expect(await page.locator('[role=alert]').count(), 'écran d’erreur affiché').toBe(0)
        expect(problems).toEqual([])
        // rien ne dépasse de la fenêtre
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      } finally {
        await close()
      }
    })
  }
})

describe('erreurs', () => {
  it('une page en panne laisse le menu utilisable', async () => {
    const { env, handlers } = await app()
    // attributs illisibles : l'effectif ne peut pas s'afficher
    env.raw.exec("UPDATE players SET positions = 'null'")
    const { page, close } = await harness.open(handlers, 'squad/first')
    try {
      await page.getByText('This page could not be displayed').waitFor()
      await page.getByRole('button', { name: 'General', exact: true }).click()
      await settled(page)
      expect(await page.locator('[role=alert]').count()).toBe(0)
    } finally {
      await close()
    }
  })

  it('une base illisible propose de restaurer une copie', async () => {
    const { handlers } = await app()
    const copy = { name: '1_0.48.0_start.db', at: Date.UTC(2027, 0, 5, 12), version: '0.48.0', reason: 'start', bytes: 2e7 }
    let restored: unknown = null
    handlers['plugin:sql|load'] = () => { throw new Error('database disk image is malformed') }
    handlers.db_copies = () => ({ copies: [copy], error: 'file is not a database' })
    handlers.db_copy_restore = (a) => { restored = a.name; return null }
    const { page, calls, close } = await harness.open(handlers, 'squad/first')
    try {
      await page.getByText('malformed').waitFor()
      await page.getByRole('button', { name: 'Restore' }).click()
      await expect.poll(() => calls.includes('plugin:process|restart')).toBe(true)
      expect(restored).toBe(copy.name)
      // l'appli relancée confirme, une seule fois
      delete handlers['plugin:sql|load']
      handlers['plugin:sql|load'] = () => 'sqlite:fm27.db'
      await page.reload()
      await page.getByText(/^Copy from .* restored\.$/).waitFor()
    } finally {
      await close()
    }
  })
})

describe('données, de l’interface à la base', () => {
  it('exporte puis restaure toutes les données', async () => {
    const { env, handlers } = await app()
    let file = ''
    handlers['plugin:dialog|save'] = () => 'C:/backup.json'
    handlers['plugin:dialog|open'] = () => 'C:/backup.json'
    handlers['plugin:fs|write_text_file'] = (a) => { file = a.text as string; return null }
    handlers['plugin:fs|read_text_file'] = () => [...Buffer.from(file, 'utf8')]
    const { page, problems, calls, close } = await harness.open(handlers, 'settings/data')
    try {
      await page.getByRole('button', { name: 'Export (JSON)' }).click()
      await expect.poll(() => file.length).toBeGreaterThan(1000)
      const before = JSON.parse(file) as Backup
      const names = before.players.map((p) => p.name).sort()
      expect(names.length).toBe(28)
      await env.source.deletePlayers(before.players.slice(0, 10).map((p) => p.id))

      await page.getByRole('button', { name: 'Import…' }).click()
      await page.getByText(/^Import complete/).waitFor()
      expect(calls.indexOf('db_copy_before_import')).toBeGreaterThan(0)
      const after = await env.source.exportAll()
      expect(after.players.map((p) => p.name).sort()).toEqual(names)
      expect(after.tactics.map((t) => t.name)).toEqual(before.tactics.map((t) => t.name))
      expect(after.shortlist?.length).toBe(3)
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })

  it('refuse un fichier invalide sans toucher aux données', async () => {
    const { env, handlers } = await app()
    handlers['plugin:dialog|open'] = () => 'C:/other.json'
    handlers['plugin:fs|read_text_file'] = () => [...Buffer.from('{"players":[]}')]
    const before = await env.source.listPlayers()
    const { page, calls, close } = await harness.open(handlers, 'settings/data')
    try {
      await page.getByRole('button', { name: 'Import…' }).click()
      await page.getByText(/not a valid FM27 Manager backup/).waitFor()
      expect(calls).not.toContain('db_copy_before_import')
      expect(await env.source.listPlayers()).toEqual(before)
    } finally {
      await close()
    }
  })
})

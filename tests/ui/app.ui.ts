import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Backup } from '../../src/data/dataSource'
import { SECTIONS, NAV } from '../../src/domain/navigation'
import { DEFAULT_ROLES } from '../../src/domain/defaultRoles'
import { encodeFmTactic } from '../../src/domain/fmTactic'
import { getFormation } from '../../src/domain/formations'
import { defaultTacticSlots, patchShape } from '../../src/domain/lineup'
import { syntheticScouting } from '../../src/domain/parity/syntheticDb'
import { filledDb, SAVE_PATH, SCOUTING } from './data'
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

describe('relecture de la sauvegarde', () => {
  /** Appli dont le bouton « Refresh » relit la sauvegarde, avec la base de scouting donnée. */
  async function refreshable() {
    const { env, handlers } = await app()
    let scouting = SCOUTING
    Object.assign(handlers, {
      fm_save_stamp: () => ({ size: 1, modified: 1 }),
      fm_save_scan: () => ({
        manager: 'M', managedClubId: 1, gameDate: { day: 200, year: 2027 }, totalPlayers: 2000,
        clubs: [{ id: 1, name: 'FC Parité', shortName: 'Parité', nation: 139, players: 28 }],
      }),
      fm_save_players: () => [],
      fm_save_youth: () => [],
      fm_scout_refresh: (a: Record<string, unknown>) => { expect(a.path).toBe(SAVE_PATH); return 2000 },
      fm_scout_data: () => base64(scouting),
      // les joueurs absents de cette sauvegarde simulée sont gardés
      'plugin:dialog|message': () => 'Cancel',
    })
    return { env, handlers, use: (bytes: Uint8Array) => { scouting = bytes } }
  }
  const refresh = async (page: import('playwright-core').Page, calls: string[]) => {
    const loads = () => calls.filter((c) => c === 'fm_scout_data').length
    const before = loads()
    await page.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect.poll(loads, { timeout: 20_000 }).toBeGreaterThan(before)
    await page.getByText(/scouting/i).first().waitFor()
    await page.waitForTimeout(500)
    await settled(page)
  }
  /** Zone défilante du tableau, marquée pour vérifier qu'elle n'a pas été recréée. */
  const mark = (page: import('playwright-core').Page) => page.evaluate(() => {
    const box = document.querySelector('main table')!.closest('.overflow-auto, .overflow-y-auto') as HTMLElement & { marked?: boolean }
    box.marked = true
    box.scrollTop = 300
    return box.scrollTop
  })
  const marked = (page: import('playwright-core').Page) => page.evaluate(() => {
    const box = document.querySelector('main table')!.closest('.overflow-auto, .overflow-y-auto') as HTMLElement & { marked?: boolean }
    return box.marked ? box.scrollTop : 'recréé'
  })

  it.each(['recruit/scouting', 'recruit/moneyball'])('%s : tableau, défilement et fiche restent en place', async (name) => {
    const { handlers, use } = await refreshable()
    const { page, problems, calls, close } = await harness.open(handlers, name, 1920)
    try {
      await settled(page)
      if (name === 'recruit/moneyball') {
        // assez de lignes pour défiler
        await page.getByText('Only gains', { exact: false }).or(page.getByRole('switch').nth(1)).first().click()
        await page.waitForTimeout(500)
        await settled(page)
      }
      await page.locator('main tbody tr').nth(2).click()
      const player = (await page.locator('main tbody tr').nth(2).locator('td').first().innerText()).trim()
      const top = await mark(page)
      expect(top).toBeGreaterThan(0)
      await refresh(page, calls)
      expect(await marked(page)).toBe(top)
      expect(await page.locator('main').getByText(player).count(), 'fiche toujours ouverte').toBeGreaterThan(1)
      // autre contenu : tous les index changent, le joueur choisi n'existe plus
      use(syntheticScouting(42))
      await refresh(page, calls)
      expect(await page.locator('main tbody tr').count()).toBeGreaterThan(5)
      // hors du tableau, qui peut contenir un homonyme
      expect(await page.locator('main').getByText(player, { exact: true }).evaluateAll((e) => e.filter((x) => !x.closest('tr')).length)).toBe(0)
      expect(await page.locator('[role=alert]').count()).toBe(0)
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })

  it.each(['recruit/leagues', 'recruit/clubs', 'squad/youth', 'squad/first', 'squad/planning'])('%s : la page supporte une base entièrement différente', async (name) => {
    const { handlers, use } = await refreshable()
    const { page, problems, calls, close } = await harness.open(handlers, name, 1920)
    try {
      await settled(page)
      if (name === 'recruit/leagues') {
        await page.locator('main tbody tr').first().click()
        await page.locator('main tbody tr').nth(1).click()
      }
      use(syntheticScouting(42))
      await refresh(page, calls)
      expect(await page.locator('[role=alert]').count()).toBe(0)
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })

  it('une tactique non enregistrée n’est pas perdue', async () => {
    const { handlers } = await refreshable()
    const { page, calls, close } = await harness.open(handlers, 'tactic/lineup', 1920)
    try {
      await settled(page)
      const name = page.locator('main input').first()
      await name.fill('Unsaved tactic')
      await refresh(page, calls)
      expect(await name.inputValue()).toBe('Unsaved tactic')
    } finally {
      await close()
    }
  })
})

describe('équilibre de la tactique', () => {
  it('un défaut grave fait baisser la note et se corrige d’un clic', async () => {
    const { env, handlers } = await app()
    const [tactic] = await env.source.listTactics()
    const role: Record<string, string> = {
      aml: 'fm-winger', amr: 'fm-winger', mcl: 'fm-central-midfielder', mcr: 'fm-midfield-playmaker', st: 'fm-channel-forward',
    }
    const slots = defaultTacticSlots(getFormation('4-3-3')).map((s) => ({ ...s, roleId: role[s.slotId] ?? s.roleId }))
    await env.source.saveTactic({ ...tactic, formation: '4-3-3', slots })
    const { page, problems, close } = await harness.open(handlers, 'tactic/lineup', 1920)
    try {
      await settled(page)
      await page.getByRole('tab', { name: 'Instructions' }).click()
      await page.getByRole('button', { name: /^Report/ }).click()
      const issue = page.getByText('Too few players attacking the penalty box')
      await issue.waitFor()
      const score = async () => Number((await page.getByText(/^\d+ \/ 100$/).innerText()).split(' ')[0])
      const before = await score()
      expect(before).toBeLessThan(80)
      await page.getByRole('button', { name: 'Apply', exact: true }).click()
      await issue.waitFor({ state: 'detached' })
      expect(await score()).toBeGreaterThan(before)
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })
})

describe('rôles que FM27 ne propose pas', () => {
  it('sont signalés sur le terrain, grisés dans la liste et remplacés d’un clic', async () => {
    const { env, handlers } = await app()
    const [tactic] = await env.source.listTactics()
    const slots = patchShape(defaultTacticSlots(getFormation('4-3-3')), 'oop', 'dm', { roleId: 'fm-pressing-defensive-midfielder' })
    await env.source.saveTactic({ ...tactic, formation: '4-3-3', slots })
    const { page, problems, close } = await harness.open(handlers, 'tactic/lineup', 1920)
    try {
      await settled(page)
      await page.getByRole('radio', { name: 'Without ball', exact: true }).click()
      const picker = page.locator('[data-slot="oop:dm"] button[title^="Pressing Defensive Midfielder"]')
      expect(await picker.getAttribute('title')).toContain('Needs two defensive midfielders')
      await picker.click()
      const option = page.getByRole('option', { name: /Pressing Defensive Midfielder/ })
      expect(await option.getAttribute('aria-disabled')).toBe('true')
      expect(await page.getByRole('option', { name: /Dropping Defensive Midfielder/ }).getAttribute('aria-disabled')).not.toBe('true')
      await page.keyboard.press('Escape')
      const fix = page.getByRole('button', { name: 'Fix 1 role' })
      await fix.click()
      await fix.waitFor({ state: 'detached' })
      expect(await picker.count()).toBe(0)
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })
})

describe('export vers FM27', () => {
  it('écrit la tactique affichée et signale ce que le jeu ne peut pas reprendre', async () => {
    const { env, handlers } = await app()
    const [tactic] = await env.source.listTactics()
    const slots = defaultTacticSlots(getFormation('4-3-3'))
    await env.source.saveTactic({ ...tactic, name: 'Plan A', formation: '4-3-3', slots })
    const sent: { name: string; body: number[] }[] = []
    handlers.fm_tactic_export = (a) => { sent.push(a as (typeof sent)[number]); return 'C:\\tactics\\Plan A.fmf' }
    const { page, problems, close } = await harness.open(handlers, 'tactic/lineup', 1920)
    try {
      await settled(page)
      const button = page.getByRole('button', { name: 'Export to FM27' })
      await button.click()
      await page.getByText('“Plan A.fmf” exported').waitFor()
      expect(sent[0].name).toBe('Plan A')
      expect(sent[0].body).toEqual([...encodeFmTactic(slots, DEFAULT_ROLES, tactic.instructions).body])
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })

  it('prévient quand un rôle n’est pas proposé par FM27 dans cette forme', async () => {
    const { env, handlers } = await app()
    const [tactic] = await env.source.listTactics()
    const slots = patchShape(defaultTacticSlots(getFormation('4-3-3')), 'oop', 'dm', { roleId: 'fm-pressing-defensive-midfielder' })
    await env.source.saveTactic({ ...tactic, formation: '4-3-3', slots })
    handlers.fm_tactic_export = () => 'C:\\tactics\\x.fmf'
    const { page, problems, close } = await harness.open(handlers, 'tactic/lineup', 1920)
    try {
      await settled(page)
      await page.getByRole('button', { name: 'Export to FM27' }).click()
      await page.getByText(/FM27 does not offer Pressing Defensive Midfielder in this shape/).waitFor()
      expect(problems).toEqual([])
    } finally {
      await close()
    }
  })
})

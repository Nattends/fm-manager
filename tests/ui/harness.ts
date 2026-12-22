/**
 * Appli de production (`dist`) ouverte dans un navigateur sans fenêtre, avec la politique de sécurité de
 * `tauri.conf.json`. Les commandes Tauri sont simulées ici : la base est une vraie base SQLite en mémoire (vraies
 * migrations), la base de scouting est la base synthétique des tests de parité ; les calculs Rust sont refusés, l'appli
 * utilise alors ses calculs TypeScript.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { preview, type PreviewServer } from 'vite'
import { memoryDb } from '../../src/data/memoryDb'
import type { Statement } from '../../src/data/statements'

type Args = Record<string, unknown>
export type Handler = (args: Args) => unknown

/** Commandes Rust volontairement refusées : l'appli doit se rabattre sur ses calculs TypeScript. */
const FALLBACK = ['fm_scout_best', 'fm_scout_rate', 'fm_scout_search', 'fm_moneyball_model', 'fm_moneyball_eval', 'fm_moneyball_rank', 'transfermarkt_get']

const base64 = (bytes: Uint8Array) => ({ $binary: Buffer.from(bytes).toString('base64') })

export function defaultHandlers(env: ReturnType<typeof memoryDb>): Record<string, Handler> {
  return {
    'plugin:sql|load': () => 'sqlite:fm27.db',
    'plugin:sql|select': (a) => env.db.select(a.query as string, a.values as unknown[]),
    'plugin:sql|execute': async (a) => {
      const r = await env.db.execute(a.query as string, a.values as unknown[])
      return [r.rowsAffected, r.lastInsertId]
    },
    db_transaction: (a) => env.db.transaction(a.statements as Statement[]),
    db_copies: () => ({ copies: [], error: null }),
    db_copy_before_import: () => null,
    'plugin:app|version': () => '0.0.0',
    'plugin:updater|check': () => null,
    'plugin:event|listen': () => 1,
    'plugin:event|unlisten': () => null,
    'plugin:dialog|message': () => 'Ok',
    'plugin:process|restart': () => null,
    fm_save_stamp: () => null,
    fm_watch_save: () => null,
    fm_unwatch_save: () => null,
    fm_scout_data: () => base64(new Uint8Array()),
    fm_scout_history: () => [],
    fm_scout_archive_info: () => ({ count: 2, bytes: 5e6 }),
    fm_scout_migrate: () => null,
    fm_tactic_export: () => null,
  }
}

export interface OpenApp {
  page: Page
  /** Erreurs de la page : exceptions, console, politique de sécurité, commandes inconnues. */
  problems: string[]
  /** Commandes reçues, dans l'ordre. */
  calls: string[]
  close(): Promise<void>
}

export class Harness {
  private readonly server: PreviewServer
  private readonly browser: Browser
  private readonly url: string

  private constructor(server: PreviewServer, browser: Browser, url: string) {
    this.server = server
    this.browser = browser
    this.url = url
  }

  static async start(): Promise<Harness> {
    const root = process.cwd()
    const conf = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')) as { app: { security: { csp: string } } }
    const server = await preview({
      root, logLevel: 'error', preview: { port: 0, host: '127.0.0.1', headers: { 'Content-Security-Policy': conf.app.security.csp } },
    })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('serveur sans port')
    const browser = await chromium.launch({ channel: 'chrome', headless: true })
    return new Harness(server, browser, `http://127.0.0.1:${address.port}/`)
  }

  async stop() {
    await this.browser.close()
    await this.server.close()
  }

  /** Ouvre l'appli sur une page (« section/sous-page »). */
  async open(handlers: Record<string, Handler>, start: string, width = 1500, height = 950): Promise<OpenApp> {
    const context: BrowserContext = await this.browser.newContext({ viewport: { width, height }, locale: 'en-GB' })
    const page = await context.newPage()
    const problems: string[] = []
    const calls: string[] = []
    page.on('pageerror', (e) => problems.push(`exception : ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`console : ${m.text()}`) })
    await page.exposeFunction('__ipc', async (cmd: string, args: Args) => {
      calls.push(cmd)
      const handler = handlers[cmd]
      if (!handler) {
        if (!FALLBACK.includes(cmd)) problems.push(`commande non simulée : ${cmd}`)
        return { error: `non simulé : ${cmd}` }
      }
      try {
        return { value: await handler(args) }
      } catch (e) {
        return { error: String(e) }
      }
    })
    await page.addInitScript((first) => {
      const w = window as unknown as Record<string, unknown> & { __ipc(cmd: string, args: unknown): Promise<{ value?: unknown; error?: string }> }
      const callbacks = new Map<number, (v: unknown) => void>()
      const listeners: { event: string; handler: number }[] = []
      let next = 1
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback: (cb: (v: unknown) => void) => { callbacks.set(next, cb); return next++ },
        unregisterCallback: (id: number) => callbacks.delete(id),
        convertFileSrc: (p: string) => p,
        invoke: async (cmd: string, args: unknown = {}) => {
          if (cmd === 'plugin:event|listen') listeners.push(args as { event: string; handler: number })
          const plain = args instanceof Uint8Array ? { text: new TextDecoder().decode(args) } : args
          const r = await w.__ipc(cmd, plain)
          if (r.error !== undefined) throw r.error
          const binary = (r.value as { $binary?: string } | null)?.$binary
          return binary === undefined ? r.value : Uint8Array.from(atob(binary), (c) => c.charCodeAt(0)).buffer
        },
      }
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined }
      w.__emit = (event: string, payload: unknown) => {
        for (const l of listeners) if (l.event === event) callbacks.get(l.handler)?.({ event, id: 1, payload })
      }
      if (!localStorage.getItem('app.page')) localStorage.setItem('app.page', first)
    }, start)
    await page.goto(this.url)
    return { page, problems, calls, close: () => context.close() }
  }
}

/** Attend que la page ait fini de charger : contenu présent, plus aucun indicateur de chargement. */
export async function settled(page: Page) {
  await page.waitForFunction(() => {
    const main = document.querySelector('main')
    return !!main && (main.textContent ?? '').trim().length > 20 && !main.querySelector('.animate-spin')
  }, undefined, { timeout: 30_000 })
}

export { base64 }

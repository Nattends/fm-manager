import { useEffect, useSyncExternalStore } from 'react'
import { ManualSource } from '@/data/manualSource'
import { findClubLogo } from '@/data/transfermarkt'
import { clubLogoKey } from '@/domain/clubMatch'
import { nextLogoJob, type LogoDemand } from '@/domain/logoQueue'

/**
 * Logos des clubs, partagés par toute l'application et gardés hors du store React (des milliers de clubs) :
 * - cache permanent en SQLite (`club_logo_cache`) : un logo n'est téléchargé qu'une fois, « introuvable » aussi ;
 * - au démarrage, seul l'index des clés est lu ; l'image d'un logo est lue en base quand il s'affiche, puis gardée en mémoire ;
 * - un logo affiché qui n'est pas en cache est cherché sur Transfermarkt (un à la fois, avec une pause), avant le
 *   téléchargement de tous les clubs de la base lancé depuis Settings.
 */

/** Pause entre deux recherches sur Transfermarkt. */
const PAUSE_MS = 1000
/** Taille maximale enregistrée (les logos s'affichent en 16-40 px). */
const LOGO_MAX = 96
/** Échecs réseau d'affilée qui arrêtent le téléchargement complet (site injoignable ou qui bloque). */
const MAX_FAILURES = 5

const source = new ManualSource()

/** Clé → logo trouvé (vrai) ou introuvable (faux) ; null tant que l'index n'est pas lu. */
let index: Map<string, boolean> | null = null
let indexPromise: Promise<void> | null = null
/** Images lues en base ou téléchargées. */
const images = new Map<string, string>()
/** Clés à lire en base au prochain passage. */
const toRead = new Set<string>()
let readScheduled = false

const demands = new Map<string, LogoDemand>()
let seq = 0
let batchOpen = false
/** Clés tentées pendant la session (échec réseau : nouvel essai au prochain lancement). */
const attempted = new Set<string>()
/** Clés dont la recherche a échoué pendant la session. */
const failed = new Set<string>()
let busy = false

let bulk: { key: string; name: string }[] = []
let bulkKeys = new Set<string>()

export interface LogoStatus {
  /** Recherche en cours sur Transfermarkt. */
  searching: boolean
  /** Logos en cache (trouvés) et clubs sans logo connu. */
  cached: number
  missing: number
  /** Téléchargement de tous les clubs : null s'il n'a pas été lancé. */
  bulk: { running: boolean; total: number; done: number; error: boolean } | null
}

let status: LogoStatus = { searching: false, cached: 0, missing: 0, bulk: null }
let bulkError = false
let bulkRunning = false
let failures = 0

const listeners = new Set<() => void>()
function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => { listeners.delete(onChange) }
}

/** Recalcule l'état exposé et prévient les composants. */
function notify(searching = status.searching) {
  let cached = 0
  let missing = 0
  if (index) for (const found of index.values()) { if (found) cached++; else missing++ }
  let done = 0
  for (const k of bulkKeys) if (index?.has(k) || attempted.has(k)) done++
  status = {
    searching, cached, missing,
    bulk: bulkKeys.size ? { running: bulkRunning, total: bulkKeys.size, done, error: bulkError } : null,
  }
  for (const l of listeners) l()
}

function ensureIndex(): Promise<void> {
  indexPromise ??= source.listClubLogoIndex()
    .then((m) => { index = m })
    .catch((e) => { console.warn('Cache des logos illisible', e); index = new Map() })
    .then(() => notify())
  return indexPromise
}

/** Lit en base, par paquets, les images demandées depuis le dernier passage. */
function scheduleRead(key: string) {
  toRead.add(key)
  if (readScheduled) return
  readScheduled = true
  setTimeout(() => {
    readScheduled = false
    const keys = [...toRead].filter((k) => !images.has(k))
    toRead.clear()
    if (!keys.length) return
    source.getClubLogos(keys)
      .then((found) => {
        for (const [k, logo] of found) images.set(k, logo)
        // ligne disparue entre-temps : le logo sera cherché à nouveau
        for (const k of keys) if (!found.has(k) && index?.get(k)) index.delete(k)
        notify()
        pump()
      })
      .catch((e) => console.warn('Logos illisibles', e))
  }, 0)
}

/** Réduit un logo à `LOGO_MAX` px (WebP) pour garder le cache léger ; le logo d'origine en cas d'échec. */
async function shrinkLogo(dataUrl: string): Promise<string> {
  try {
    const img = new Image()
    img.src = dataUrl
    await img.decode()
    const scale = Math.min(1, LOGO_MAX / Math.max(img.naturalWidth, img.naturalHeight))
    if (!(scale < 1)) return dataUrl
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const out = canvas.toDataURL('image/webp', 0.9)
    return out.startsWith('data:image/webp') && out.length < dataUrl.length ? out : dataUrl
  } catch {
    return dataUrl
  }
}

/** Cherche le prochain logo de la file (un seul à la fois). */
function pump() {
  if (busy || !index) return
  const known = index
  const job = nextLogoJob(demands, bulk, (k) => known.has(k), attempted)
  if (!job) {
    if (bulkRunning) { bulkRunning = false; notify() }
    return
  }
  busy = true
  attempted.add(job.key)
  notify(true)
  void (async () => {
    try {
      const raw = await findClubLogo(job.name)
      const logo = raw ? await shrinkLogo(raw) : null
      await source.cacheClubLogo(job.key, logo)
      index?.set(job.key, logo !== null)
      if (logo) images.set(job.key, logo)
      failures = 0
    } catch (e) {
      console.warn('Recherche de logo impossible', job.name, e)
      failed.add(job.key)
      if (++failures >= MAX_FAILURES && bulkRunning) { bulkRunning = false; bulkError = true; bulk = [] }
    } finally {
      notify(false)
      await new Promise((r) => setTimeout(r, PAUSE_MS))
      busy = false
      pump()
    }
  })()
}

/** Un composant affiche le logo de `name` : lu en cache, sinon cherché. Renvoie la fonction qui libère la demande. */
function want(key: string, name: string): () => void {
  // les logos montés ensemble (une page, un tableau) forment un lot : le dernier lot passe devant, dans l'ordre d'affichage
  if (!batchOpen) {
    seq++
    batchOpen = true
    setTimeout(() => { batchOpen = false }, 0)
  }
  const d = demands.get(key)
  if (d) demands.delete(key) // réinséré en fin de file : ordre d'affichage du lot
  demands.set(key, { name, count: (d?.count ?? 0) + 1, at: seq })
  void ensureIndex().then(() => {
    if (index?.get(key) && !images.has(key)) scheduleRead(key)
    else pump()
  })
  return () => {
    const cur = demands.get(key)
    if (!cur) return
    if (cur.count <= 1) demands.delete(key)
    else demands.set(key, { ...cur, count: cur.count - 1 })
  }
}

/** Logo d'une clé : undefined = pas encore connu (lecture ou recherche en cours), null = introuvable. */
function logoOf(key: string): string | null | undefined {
  if (!key) return null
  const image = images.get(key)
  if (image) return image
  if (!index) return undefined
  const found = index.get(key)
  return found === false || (found === undefined && failed.has(key)) ? null : undefined
}

/** Logo d'un club d'après son nom : undefined = en cours, null = introuvable. */
export function useClubLogo(name: string): string | null | undefined {
  const trimmed = name.trim()
  const key = trimmed ? clubLogoKey(trimmed) : ''
  useEffect(() => (key ? want(key, trimmed) : undefined), [key, trimmed])
  return useSyncExternalStore(subscribe, () => logoOf(key))
}

/** État du cache et des recherches (indicateur de l'en-tête, Settings). */
export function useLogoStatus(): LogoStatus {
  useEffect(() => { void ensureIndex() }, [])
  return useSyncExternalStore(subscribe, () => status)
}

/** Relance la recherche du logo d'un club (le logo en cache est remplacé). */
export function refreshClubLogo(name: string) {
  const key = clubLogoKey(name.trim())
  if (!key) return
  index?.delete(key)
  images.delete(key)
  attempted.delete(key)
  failed.delete(key)
  // passe devant les autres logos affichés (le club actif est toujours affiché dans l'en-tête)
  const d = demands.get(key)
  if (d) demands.set(key, { ...d, at: ++seq })
  notify()
  void ensureIndex().then(pump)
}

/** Télécharge en arrière-plan le logo de tous ces clubs (ceux déjà en cache sont sautés). */
export function prefetchClubLogos(clubs: { key: string; name: string }[]) {
  bulk = clubs
  bulkKeys = new Set(clubs.map((c) => c.key))
  bulkRunning = clubs.length > 0
  bulkError = false
  failures = 0
  // un échec réseau d'une session précédente du téléchargement est retenté
  for (const c of clubs) if (!index?.has(c.key)) { attempted.delete(c.key); failed.delete(c.key) }
  notify()
  void ensureIndex().then(pump)
}

export function stopPrefetch() {
  bulk = []
  bulkRunning = false
  notify()
}

/** Vide le cache : les logos affichés sont cherchés à nouveau. */
export async function clearLogoCache() {
  await source.clearClubLogos()
  stopPrefetch()
  bulkKeys = new Set()
  index = new Map()
  images.clear()
  attempted.clear()
  failed.clear()
  notify()
  pump()
}

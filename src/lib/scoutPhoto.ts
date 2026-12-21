import { useEffect, useSyncExternalStore } from 'react'
import { ManualSource } from '@/data/manualSource'
import { findTransfermarktPhoto } from '@/data/transfermarkt'
import { photoCacheKey } from '@/domain/photoMatch'
import type { Player } from '@/domain/types'

/**
 * Photos des joueurs hors effectif (scouting, moneyball, équipes de jeunes), résolues à la demande
 * quand leur fiche s'ouvre : le cache SQLite est consulté d'abord (clé nom + nationalité, partagé avec
 * la file des photos de l'effectif) ; sinon Transfermarkt est interrogé, un joueur à la fois avec une
 * pause, et le résultat est gardé en cache. L'état est porté par le module (hors store React), comme
 * les logos de club : les fiches ouvertes défilent sans bloquer l'interface.
 */

/** Pause entre deux recherches sur Transfermarkt (comme la file des photos de l'effectif). */
const PAUSE_MS = 800

const source = new ManualSource()

/** Clé → photo trouvée, ou null si le joueur n'a pas de photo. */
const photos = new Map<string, string | null>()
/** Clés en cours de résolution (lecture en base, file d'attente ou recherche réseau). */
const inflight = new Set<string>()
/** Recherches réseau échouées pendant la session : nouvel essai au prochain lancement. */
const failed = new Set<string>()
/** File des recherches réseau, dans l'ordre des fiches ouvertes. */
const queue: { key: string; player: Pick<Player, 'name' | 'age' | 'nationality'> }[] = []
let busy = false

const listeners = new Set<() => void>()
function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => { listeners.delete(onChange) }
}
function notify() {
  for (const l of listeners) l()
}

/** Cherche la prochaine photo de la file (une seule à la fois). */
function pump() {
  if (busy) return
  const job = queue.shift()
  if (!job) return
  busy = true
  void (async () => {
    try {
      const photo = await findTransfermarktPhoto(job.player)
      await source.cachePhoto(job.key, photo)
      photos.set(job.key, photo)
    } catch (e) {
      // Site injoignable ou bloqué : rien mis en cache, nouvel essai au prochain lancement.
      console.warn('Recherche de photo impossible', job.player.name, e)
      failed.add(job.key)
    } finally {
      inflight.delete(job.key)
      notify()
      await new Promise((r) => setTimeout(r, PAUSE_MS))
      busy = false
      pump()
    }
  })()
}

/** Résout la photo d'une clé : cache en base d'abord, recherche réseau sinon. */
function resolve(key: string, player: Pick<Player, 'name' | 'age' | 'nationality'>) {
  if (photos.has(key) || inflight.has(key) || failed.has(key)) return
  inflight.add(key)
  void source.getCachedPhoto(key).then((cached) => {
    if (cached !== undefined) {
      // Déjà connue (cache partagé avec l'effectif) : rien à chercher.
      photos.set(key, cached)
      inflight.delete(key)
      notify()
      return
    }
    queue.push({ key, player })
    pump()
  }).catch((e) => {
    console.warn('Cache des photos illisible', e)
    inflight.delete(key)
    failed.add(key)
    notify()
  })
}

/**
 * Photo d'un joueur hors effectif : celle de la fiche si elle en a déjà une, sinon celle du cache
 * partagé (nom + nationalité), cherchée sur Transfermarkt à la demande. Renvoie `undefined` tant que
 * la résolution est en cours, `null` si aucune photo n'existe.
 */
export function useScoutPhoto(player: Pick<Player, 'name' | 'age' | 'nationality' | 'photo'>): string | null | undefined {
  const { name, age, nationality, photo } = player
  const key = photo || !name.trim() ? '' : photoCacheKey({ name, nationality })
  useEffect(() => {
    if (key) resolve(key, { name, age, nationality })
  }, [key, name, age, nationality])
  return useSyncExternalStore(subscribe, () => {
    if (photo) return photo
    if (!key) return null
    if (photos.has(key)) return photos.get(key) ?? null
    return failed.has(key) ? null : undefined
  })
}

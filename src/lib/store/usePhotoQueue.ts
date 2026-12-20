import { useEffect, useRef, useState } from 'react'
import type { DataSource } from '@/data/dataSource'
import { findTransfermarktPhoto } from '@/data/transfermarkt'
import { photoCacheKey } from '@/domain/photoMatch'
import type { Player } from '@/domain/types'
import { findNextPhotoCandidate, photoAttemptKey } from './photoQueueLogic'

/**
 * File de recherche automatique des photos Transfermarkt, un joueur à la fois.
 * Le cache (nom + nationalité) est consulté d'abord ; sinon Transfermarkt est interrogé,
 * avec une pause entre deux requêtes. Un joueur est cherché quand son nom diffère de la dernière recherche.
 * La logique de sélection du joueur suivant est dans `photoQueueLogic` (fonction pure testable).
 */
export function usePhotoQueue(
  players: Player[],
  loading: boolean,
  source: DataSource,
  onPhotoFound: (playerId: number, playerName: string, photo: string | null) => void,
) {
  const attempted = useRef(new Set<string>())
  const searching = useRef(false)
  const [photoTick, setPhotoTick] = useState(0)
  const [photoSearching, setPhotoSearching] = useState(false)

  useEffect(() => {
    if (loading || searching.current) return
    const next = findNextPhotoCandidate(players, attempted.current)
    if (!next) return
    searching.current = true
    attempted.current.add(photoAttemptKey(next.id, next.name))
    void (async () => {
      let fromNetwork = false
      try {
        const key = photoCacheKey(next)
        let photo = await source.getCachedPhoto(key)
        if (photo === undefined) {
          fromNetwork = true
          setPhotoSearching(true)
          photo = await findTransfermarktPhoto(next)
          await source.cachePhoto(key, photo)
        }
        await source.setPlayerPhoto(next.id, photo, next.name)
        onPhotoFound(next.id, next.name, photo)
      } catch (e) {
        // Site injoignable ou bloqué : nouvel essai au prochain lancement.
        console.warn('Recherche de photo impossible', next.name, e)
      } finally {
        setPhotoSearching(false)
        if (fromNetwork) await new Promise((r) => setTimeout(r, 800))
        searching.current = false
        setPhotoTick((n) => n + 1)
      }
    })()
  }, [players, loading, photoTick, source, onPhotoFound])

  /** Réinitialise la recherche pour un joueur (nouvelle tentative). */
  const resetAttempt = (playerId: number, playerName: string) => {
    attempted.current.delete(photoAttemptKey(playerId, playerName))
  }

  return { photoSearching, resetAttempt }
}

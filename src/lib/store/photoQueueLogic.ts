import type { Player } from '@/domain/types'

/** Clé d'identification d'une tentative de recherche de photo (id + nom). */
export function photoAttemptKey(playerId: number, playerName: string): string {
  return `${playerId}:${playerName}`
}

/**
 * Trouve le prochain joueur dont la photo doit être cherchée.
 * Un joueur est éligible si son `photoLookup` diffère de son nom (jamais cherché ou nom changé)
 * et s'il n'a pas déjà été tenté pendant la session.
 *
 * Fonction pure extraite de `usePhotoQueue` pour permettre les tests unitaires.
 */
export function findNextPhotoCandidate(
  players: Player[],
  attempted: ReadonlySet<string>,
): Player | undefined {
  return players.find((p) =>
    p.photoLookup !== p.name && !attempted.has(photoAttemptKey(p.id, p.name)),
  )
}

/**
 * Surveillance de la sauvegarde liée au club : l'appli relit le fichier quand FM l'a réécrit.
 * FM écrit la sauvegarde en plusieurs secondes : on attend que sa taille et sa date ne bougent plus pendant
 * `SAVE_STABLE_MS` avant de la relire.
 */

/** Taille et date de modification (ms) du fichier. */
export interface FileStamp {
  size: number
  modified: number
}

/** Intervalle entre deux lectures de l'état du fichier. */
export const SAVE_POLL_MS = 3000
/** Durée pendant laquelle le fichier modifié doit rester identique avant d'être relu. */
export const SAVE_STABLE_MS = 5000

export interface WatchState {
  /** État du fichier lors de la dernière lecture par l'appli (null = inconnu). */
  baseline: FileStamp | null
  /** Nouvel état observé, en attente de stabilité, et depuis quand. */
  pending: FileStamp | null
  since: number
}

export const sameStamp = (a: FileStamp | null, b: FileStamp | null) =>
  a === b || (!!a && !!b && a.size === b.size && a.modified === b.modified)

export const initialWatch = (baseline: FileStamp | null): WatchState => ({ baseline, pending: null, since: 0 })

/**
 * Étape de la surveillance avec l'état du fichier observé à `now` (null = fichier absent, en cours de remplacement).
 * `refresh` vrai : le fichier a changé depuis la dernière lecture et n'a plus bougé depuis `stableMs`. Le nouvel état
 * devient alors la référence, même si la relecture échoue (pas de relectures en boucle).
 * Sans référence (première observation, aucune lecture connue), l'état observé devient la référence.
 */
export function watchStep(state: WatchState, stamp: FileStamp | null, now: number, stableMs = SAVE_STABLE_MS): { state: WatchState, refresh: boolean } {
  if (!stamp) return { state: { ...state, pending: null }, refresh: false }
  if (!state.baseline) return { state: initialWatch(stamp), refresh: false }
  if (sameStamp(stamp, state.baseline)) return { state: { ...state, pending: null }, refresh: false }
  if (!sameStamp(stamp, state.pending)) return { state: { ...state, pending: stamp, since: now }, refresh: false }
  if (now - state.since < stableMs) return { state, refresh: false }
  return { state: initialWatch(stamp), refresh: true }
}

import { useStore } from '@/store'

/**
 * Shortlist du scouting du club actif : clés de joueurs (`scoutKey`), enregistrées en base (table `shortlist`).
 * Les joueurs arrivés dans l'effectif en sont retirés à la lecture de la sauvegarde (`recordSaveImport`).
 */
export function useShortlist() {
  const { shortlist, toggleShortlist } = useStore()
  return { keys: shortlist, toggle: toggleShortlist }
}

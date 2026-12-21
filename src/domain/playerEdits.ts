import type { NewPlayer, Player } from './types'

/**
 * Joueur à enregistrer depuis un formulaire ouvert sur `initial` : les champs modifiés viennent du formulaire, les
 * autres de la fiche actuelle, que la sauvegarde a pu mettre à jour entre-temps.
 */
export function mergeEdits(initial: Player, draft: NewPlayer, current: Player): NewPlayer {
  const changed = Object.entries(draft).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(initial[k as keyof Player]))
  return { ...current, ...Object.fromEntries(changed) }
}

import { invoke } from '@tauri-apps/api/core'

/**
 * Demande où enregistrer une tactique FM27 (`.fmf`) et l'écrit ; `body` vient de `encodeFmTactic`.
 * Renvoie le chemin du fichier, null si l'utilisateur annule.
 */
export function exportFmTactic(name: string, body: Uint8Array): Promise<string | null> {
  return invoke<string | null>('fm_tactic_export', { name, body: [...body] })
}

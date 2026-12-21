import { invoke } from '@tauri-apps/api/core'
import { relaunch } from '@tauri-apps/plugin-process'

/** Copie automatique de la base (`src-tauri/src/db_copies.rs`). */
export interface DbCopy {
  name: string
  /** Date de la copie (ms). */
  at: number
  version: string
  reason: 'start' | 'update' | 'restore' | 'import'
  bytes: number
}

/** Copies, de la plus récente à la plus ancienne, et échec éventuel de la copie de démarrage. */
export function listDbCopies(): Promise<{ copies: DbCopy[]; error: string | null }> {
  return invoke('db_copies')
}

/** Copie de sécurité avant un import JSON. */
export function copyDbBeforeImport(): Promise<void> {
  return invoke('db_copy_before_import')
}

const RESTORED_KEY = 'db.restored'

/** Remplace la base par une copie (la base actuelle est copiée avant), puis relance l'appli. */
export async function restoreDbCopy(copy: DbCopy): Promise<void> {
  await invoke('db_copy_restore', { name: copy.name })
  try { localStorage.setItem(RESTORED_KEY, String(copy.at)) } catch { /* ignoré */ }
  await relaunch()
}

/** Date de la copie qui vient d'être restaurée, une seule fois après la relance. */
export function takeRestored(): number | null {
  try {
    const at = Number(localStorage.getItem(RESTORED_KEY))
    localStorage.removeItem(RESTORED_KEY)
    return at > 0 ? at : null
  } catch { return null }
}

export const formatDateTime = (at: number, lang: string): string =>
  new Date(at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })

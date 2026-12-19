import type { FileStamp } from '@/domain/saveWatch'

/**
 * Préférences locales liées aux sauvegardes FM27 : dernier dossier choisi, empreinte du fichier lors de la dernière
 * lecture (pour la relecture automatique) et option d'activation. Les associations club ↔ sauvegarde vivent en SQLite
 * (`saves` / `clubs.save_id`) ; les fonctions `Legacy` ne servent qu'à migrer l'ancien stockage localStorage.
 */

export interface LegacySaveLink {
  path: string
  /** Club dans la sauvegarde (null = club géré par le joueur). */
  saveClubId: number | null
}

const LAST_PATH_KEY = 'fmSave.path'
const legacyLinkKey = (clubId: number) => `fmSave.link.${clubId}`
const legacyStampKey = (clubId: number) => `fmSave.stamp.${clubId}`
const saveStampKey = (saveId: number) => `fmSave.stamp.save.${saveId}`

/** Dernière sauvegarde choisie, tous clubs confondus (dossier par défaut du sélecteur de fichier). */
export function lastSavePath(): string | undefined {
  try {
    return localStorage.getItem(LAST_PATH_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function setLastSavePath(path: string): void {
  try {
    localStorage.setItem(LAST_PATH_KEY, path)
  } catch { /* stockage indisponible */ }
}

/** Ancien lien club ↔ sauvegarde stocké dans localStorage (avant la table `saves`). */
export function readLegacySaveLink(clubId: number): LegacySaveLink | null {
  try {
    const raw = localStorage.getItem(legacyLinkKey(clubId))
    const link = raw ? (JSON.parse(raw) as LegacySaveLink) : null
    return link && typeof link.path === 'string' && link.path.trim() ? link : null
  } catch {
    return null
  }
}

export function clearLegacySaveLink(clubId: number): void {
  try {
    localStorage.removeItem(legacyLinkKey(clubId))
  } catch { /* ignoré */ }
}

export function readLegacySaveStamp(clubId: number, path: string): FileStamp | null {
  try {
    const raw = localStorage.getItem(legacyStampKey(clubId))
    const s = raw ? (JSON.parse(raw) as FileStamp & { path?: string }) : null
    return s && s.path === path && typeof s.size === 'number' && typeof s.modified === 'number'
      ? { size: s.size, modified: s.modified }
      : null
  } catch {
    return null
  }
}

export function clearLegacySaveStamp(clubId: number): void {
  try {
    localStorage.removeItem(legacyStampKey(clubId))
  } catch { /* ignoré */ }
}

/** État du fichier (taille, date) lors de la dernière lecture de la sauvegarde, null si inconnu. */
export function getSaveStamp(saveId: number, path: string): FileStamp | null {
  try {
    const raw = localStorage.getItem(saveStampKey(saveId))
    const s = raw ? (JSON.parse(raw) as FileStamp & { path?: string }) : null
    return s && s.path === path && typeof s.size === 'number' && typeof s.modified === 'number'
      ? { size: s.size, modified: s.modified }
      : null
  } catch {
    return null
  }
}

export function setSaveStamp(saveId: number, path: string, stamp: FileStamp): void {
  try {
    localStorage.setItem(saveStampKey(saveId), JSON.stringify({ ...stamp, path }))
  } catch { /* ignoré : la surveillance repartira de l'état observé */ }
}

export function clearSaveStamp(saveId: number): void {
  try {
    localStorage.removeItem(saveStampKey(saveId))
  } catch { /* ignoré */ }
}

const AUTO_KEY = 'fmSave.autoRefresh'
/** Évènement émis quand l'option change. */
export const AUTO_EVENT = 'fmsave-autorefresh'

/** Relecture automatique de la sauvegarde quand FM la réécrit (activée par défaut). */
export function autoRefreshEnabled(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setAutoRefresh(on: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, on ? 'on' : 'off')
  } catch { /* ignoré */ }
  window.dispatchEvent(new Event(AUTO_EVENT))
}

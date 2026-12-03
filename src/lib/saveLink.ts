import type { FileStamp } from '@/domain/saveWatch'

/**
 * Sauvegarde FM27 associée à chaque club de l'application (chemin du fichier et club dans la sauvegarde),
 * retenue lors d'un import pour que « Rafraîchir les données » relise le bon fichier.
 */
export interface SaveLink {
  path: string
  /** Club dans la sauvegarde (null = club géré par le joueur). */
  saveClubId: number | null
}

const LAST_PATH_KEY = 'fmSave.path'
const linkKey = (clubId: number) => `fmSave.link.${clubId}`

/** Dernière sauvegarde choisie, tous clubs confondus. */
export function lastSavePath(): string | undefined {
  try {
    return localStorage.getItem(LAST_PATH_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function getSaveLink(clubId: number): SaveLink | null {
  try {
    const raw = localStorage.getItem(linkKey(clubId))
    const link = raw ? (JSON.parse(raw) as SaveLink) : null
    return link && typeof link.path === 'string' ? link : null
  } catch {
    return null
  }
}

export function setSaveLink(clubId: number, link: SaveLink): void {
  try {
    localStorage.setItem(linkKey(clubId), JSON.stringify(link))
    localStorage.setItem(LAST_PATH_KEY, link.path)
  } catch { /* stockage indisponible : il faudra rechoisir le fichier */ }
}

const stampKey = (clubId: number) => `fmSave.stamp.${clubId}`

/** État du fichier (taille, date) lors de la dernière lecture de la sauvegarde du club, null si inconnu. */
export function getSaveStamp(clubId: number, path: string): FileStamp | null {
  try {
    const raw = localStorage.getItem(stampKey(clubId))
    const s = raw ? (JSON.parse(raw) as FileStamp & { path?: string }) : null
    return s && s.path === path && typeof s.size === 'number' && typeof s.modified === 'number' ? { size: s.size, modified: s.modified } : null
  } catch {
    return null
  }
}

export function setSaveStamp(clubId: number, path: string, stamp: FileStamp): void {
  try {
    localStorage.setItem(stampKey(clubId), JSON.stringify({ ...stamp, path }))
  } catch { /* ignoré : la surveillance repartira de l'état observé */ }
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

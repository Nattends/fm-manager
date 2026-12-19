import type { Club, SaveFile } from './types'

/**
 * Organisation des clubs par fichier de sauvegarde FM27 : une même sauvegarde (.fm) peut regrouper
 * plusieurs clubs (par exemple après un transfert en cours de carrière), tandis que deux sauvegardes
 * distinctes gardent leurs clubs, leur base de scouting et leurs archives séparés.
 */

export interface SaveGroup {
  /** Sauvegarde du groupe, ou null pour les clubs qui ne sont reliés à aucune sauvegarde. */
  save: SaveFile | null
  clubs: Club[]
}

/** Chemin normalisé pour comparer deux chemins de sauvegarde (séparateurs et casse sous Windows). */
export function normalizeSavePath(path: string): string {
  return path.trim().replaceAll('\\', '/').toLowerCase()
}

/** Nom de fichier (sans dossier) d'un chemin de sauvegarde. */
export function saveFileName(path: string): string {
  const clean = path.trim().replace(/[\\/]+$/, '')
  const parts = clean.split(/[\\/]/)
  return parts[parts.length - 1] || clean
}

/** Nom proposé par défaut pour une sauvegarde (nom du fichier sans l'extension .fm). */
export function defaultSaveName(path: string): string {
  const file = saveFileName(path)
  return file.replace(/\.fm$/i, '') || file
}

/** Sauvegarde existante qui pointe déjà sur ce fichier .fm, s'il y en a une. */
export function findSaveByPath(saves: readonly SaveFile[], path: string): SaveFile | undefined {
  const target = normalizeSavePath(path)
  if (!target) return undefined
  return saves.find((s) => normalizeSavePath(s.path) === target)
}

/** Sauvegarde associée à un club, ou null s'il n'est relié à aucune. */
export function saveForClub(club: Pick<Club, 'saveId'> | null | undefined, saves: readonly SaveFile[]): SaveFile | null {
  if (!club?.saveId) return null
  return saves.find((s) => s.id === club.saveId) ?? null
}

/** Clubs reliés à une sauvegarde donnée. */
export function clubsInSave(clubs: readonly Club[], saveId: number): Club[] {
  return clubs.filter((c) => c.saveId === saveId)
}

/**
 * Regroupe les clubs par sauvegarde (dans l'ordre des sauvegardes), suivis des clubs non reliés s'il y en a.
 * Par défaut les sauvegardes sans club sont incluses (visible pour y ajouter un club ou les gérer) ;
 * passer `includeEmpty = false` pour n'afficher que les sauvegardes ayant au moins un club.
 */
export function groupClubsBySave(
  clubs: readonly Club[],
  saves: readonly SaveFile[],
  includeEmpty = true,
): SaveGroup[] {
  const bySave = new Map<number, Club[]>()
  const saveIds = new Set(saves.map((s) => s.id))
  const unlinked: Club[] = []

  for (const c of clubs) {
    if (c.saveId != null && saveIds.has(c.saveId)) {
      let list = bySave.get(c.saveId)
      if (!list) {
        list = []
        bySave.set(c.saveId, list)
      }
      list.push(c)
    } else {
      unlinked.push(c)
    }
  }

  const groups: SaveGroup[] = []
  for (const save of saves) {
    const list = bySave.get(save.id) ?? []
    if (list.length > 0 || includeEmpty) groups.push({ save, clubs: list })
  }
  if (unlinked.length > 0) groups.push({ save: null, clubs: unlinked })
  return groups
}

/** Clé de portée des archives et caches : partagée entre tous les clubs d'une même sauvegarde. */
export function archiveScopeKey(saveId: number | null | undefined, clubId: number): string {
  return saveId != null ? `save:${saveId}` : `club:${clubId}`
}

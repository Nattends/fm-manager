import type { HistoryEntry } from '../domain/history'
import type { Club, NewPlayer, NewTactic, Player, RoleDefinition, SaveFile, Tactic } from '../domain/types'

/** Contenu complet d'une sauvegarde (export / import JSON). */
export interface Backup {
  app: 'fm27-manager'
  /**
   * 1 : un seul club (avant la v0.2), 2 : plusieurs clubs, 3 : grille avec demi-espaces (9 colonnes),
   * 4 : retour aux 5 couloirs de FM (même grille que les versions 1 et 2), 5 : historique et shortlist,
   * 6 : sauvegardes FM27 reliées aux clubs.
   */
  version: 1 | 2 | 3 | 4 | 5 | 6
  exportedAt: string
  /** Absentes avant la version 6. */
  saves?: SaveFile[]
  /** Absent des sauvegardes version 1. */
  clubs?: Club[]
  /** Absents avant la version 5 (identifiants de club et de joueur de la sauvegarde exportée). */
  history?: (HistoryEntry & { clubId: number })[]
  shortlist?: { clubId: number; key: string }[]
  players: Player[]
  tactics: Tactic[]
  roles: RoleDefinition[] | null
}

/**
 * Source de données de l'application. La v1 utilise une saisie manuelle stockée en SQLite
 * (`ManualSource`). Une future `MemorySource` (lecture mémoire de FM27) pourra alimenter
 * les joueurs via la même interface.
 */
export interface DataSource {
  listSaves(): Promise<SaveFile[]>
  saveSaveFile(save: Omit<SaveFile, 'id'> & { id?: number }): Promise<SaveFile>
  /** Supprime la sauvegarde et détache les clubs qui y étaient reliés (sans supprimer leurs données). */
  deleteSaveFile(id: number): Promise<void>
  listClubs(): Promise<Club[]>
  saveClub(club: Omit<Club, 'id'> & { id?: number }): Promise<Club>
  /** Supprime le club avec ses joueurs et ses tactiques. */
  deleteClub(id: number): Promise<void>
  /** Clés du cache des logos de club : vrai = logo trouvé, faux = aucun logo ; absente = jamais cherché. */
  listClubLogoIndex(): Promise<Map<string, boolean>>
  /** Logos (data URL) des clés demandées ; une clé absente ou sans logo n'est pas dans le résultat. */
  getClubLogos(keys: string[]): Promise<Map<string, string>>
  cacheClubLogo(key: string, logo: string | null): Promise<void>
  /** Vide le cache des logos. */
  clearClubLogos(): Promise<void>

  /** Joueurs de tous les clubs. */
  listPlayers(): Promise<Player[]>
  /** `clubId` est obligatoire pour un nouveau joueur. */
  savePlayer(player: NewPlayer): Promise<Player>
  /** Enregistre plusieurs joueurs en une transaction ; résultats dans l'ordre demandé. */
  savePlayers(players: NewPlayer[]): Promise<Player[]>
  deletePlayer(id: number): Promise<void>
  deletePlayers(ids: number[]): Promise<void>
  /** Enregistre la photo (null = avatar inconnu) et le nom pour lequel elle a été cherchée. */
  setPlayerPhoto(id: number, photo: string | null, lookup: string | null): Promise<void>
  /** Cache des photos : undefined = jamais cherchée, null = aucune photo trouvée. */
  getCachedPhoto(key: string): Promise<string | null | undefined>
  cachePhoto(key: string, photo: string | null, overwrite?: boolean): Promise<void>
  /** Range plusieurs photos sans écraser celles déjà en cache. */
  cachePhotos(entries: { key: string; photo: string | null }[]): Promise<void>
  uncachePhoto(key: string): Promise<void>

  /** Tactiques de tous les clubs. */
  listTactics(): Promise<Tactic[]>
  saveTactic(tactic: NewTactic): Promise<Tactic>
  deleteTactic(id: number): Promise<void>

  /** Historique des joueurs d'un club (instantanés pris à chaque lecture de sauvegarde). */
  listHistory(clubId: number): Promise<HistoryEntry[]>
  /** Ajoute ou remplace des instantanés (un par joueur et par date de jeu). */
  saveHistory(clubId: number, entries: HistoryEntry[]): Promise<void>

  /** Shortlist du scouting d'un club (clés `scoutKey`). */
  listShortlist(clubId: number): Promise<string[]>
  setShortlisted(clubId: number, keys: string[], on: boolean): Promise<void>

  /** Rôles personnalisés (communs à tous les clubs), ou null pour les rôles par défaut. */
  getRoles(): Promise<RoleDefinition[] | null>
  saveRoles(roles: RoleDefinition[] | null): Promise<void>

  exportAll(): Promise<Backup>
  /** Remplace toutes les données par celles de la sauvegarde. */
  importAll(backup: Backup): Promise<void>
}

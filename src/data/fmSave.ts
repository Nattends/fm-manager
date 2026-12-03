import { invoke } from '@tauri-apps/api/core'
import { clearMoneyballCache } from '../lib/moneyballCache'
import { clearArchiveCache } from '../lib/scoutArchive'
import type { SavePlayer, SaveSummary, YouthPlayer } from '../domain/fmSave'
import type { FileStamp } from '../domain/saveWatch'
import { decodeScouting, type ScoutDb } from '../domain/scouting'

/** Lit une sauvegarde FM27 (quelques secondes) : manager, club géré, date du jeu et liste des clubs. */
export function scanSave(path: string): Promise<SaveSummary> {
  return invoke<SaveSummary>('fm_save_scan', { path })
}

/** Équipe première et joueurs prêtés d'un club de la sauvegarde (relue depuis la mémoire si possible). */
/** Taille et date de modification du fichier, null s'il n'existe pas. */
export function saveStamp(path: string): Promise<FileStamp | null> {
  return invoke<FileStamp | null>('fm_save_stamp', { path })
}

export function savePlayers(path: string, clubId: number): Promise<SavePlayer[]> {
  return invoke<SavePlayer[]>('fm_save_players', { path, clubId })
}

/** Joueurs des équipes de jeunes et affiliées (U19, B, C…) d'un club de la sauvegarde. */
export function saveYouth(path: string, clubId: number): Promise<YouthPlayer[]> {
  return invoke<YouthPlayer[]>('fm_save_youth', { path, clubId })
}

let scouting: Promise<ScoutDb | null> | null = null
let scoutingResolved: ScoutDb | null | undefined = undefined
/** Octets bruts de chaque base décodée (le calcul Moneyball les décode à nouveau dans un worker). */
const scoutingBytes = new WeakMap<ScoutDb, Uint8Array>()

/** Octets bruts d'une base chargée par `loadScouting`. */
export function rawScouting(db: ScoutDb): Uint8Array | undefined {
  return scoutingBytes.get(db)
}

/**
 * Enregistre tous les joueurs de la sauvegarde comme base de scouting, et les archive pour l'historique du club de
 * l'application `clubId` (voir `lib/scoutArchive.ts`) ; renvoie leur nombre.
 */
export async function refreshScouting(path: string, clubId: number | null): Promise<number> {
  const n = await invoke<number>('fm_scout_refresh', { path, clubId })
  if (clubId !== null) clearArchiveCache()
  scouting = null
  scoutingResolved = undefined
  clearMoneyballCache()
  return n
}

/** Renvoie la base de scouting si elle est déjà chargée en mémoire (évite un écran d'attente au retour sur la page). */
export function peekScouting(): ScoutDb | null | undefined {
  return scoutingResolved
}

/** Base de scouting enregistrée (null si elle n'a jamais été créée), gardée en mémoire entre les pages. */
export function loadScouting(): Promise<ScoutDb | null> {
  scouting ??= invoke<ArrayBuffer>('fm_scout_data')
    .then((buf) => {
      const bytes = new Uint8Array(buf)
      const db = decodeScouting(bytes)
      if (db) scoutingBytes.set(db, bytes)
      return db
    })
    .then((db) => {
      scoutingResolved = db
      return db
    })
  scouting.catch(() => {
    scouting = null
    scoutingResolved = undefined
  })
  return scouting
}

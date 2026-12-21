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

/** Taille et date de modification du fichier, null s'il n'existe pas. */
export function saveStamp(path: string): Promise<FileStamp | null> {
  return invoke<FileStamp | null>('fm_save_stamp', { path })
}

/** Équipe première et joueurs prêtés d'un club de la sauvegarde (relue depuis la mémoire si possible). */
export function savePlayers(path: string, clubId: number): Promise<SavePlayer[]> {
  return invoke<SavePlayer[]>('fm_save_players', { path, clubId })
}

/** Joueurs des équipes de jeunes et affiliées (U19, B, C…) d'un club de la sauvegarde. */
export function saveYouth(path: string, clubId: number): Promise<YouthPlayer[]> {
  return invoke<YouthPlayer[]>('fm_save_youth', { path, clubId })
}

/** Sauvegarde (`saveId`, null = hors sauvegarde) dont la base de scouting est actuellement en mémoire. */
let scoutingScope: number | null | undefined = undefined
let scouting: Promise<ScoutDb | null> | null = null
let scoutingResolved: ScoutDb | null | undefined = undefined
/** Prévenus quand la base d'une sauvegarde vient d'être relue. */
const listeners = new Set<(saveId: number | null) => void>()

/** S'abonne aux relectures de la base de scouting ; renvoie la fonction de désabonnement. */
export function onScoutingChange(listener: (saveId: number | null) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Octets bruts de chaque base décodée (le calcul Moneyball les décode à nouveau dans un worker). */
const scoutingBytes = new WeakMap<ScoutDb, Uint8Array>()

/** Octets bruts d'une base chargée par `loadScouting`. */
export function rawScouting(db: ScoutDb): Uint8Array | undefined {
  return scoutingBytes.get(db)
}

/** Change la sauvegarde active pour la base de scouting ; si elle reste identique (ex. deux clubs de la même partie), rien n'est vidé. */
export function setScoutingScope(saveId: number | null): void {
  if (scoutingScope === saveId) return
  scoutingScope = saveId
  scouting = null
  scoutingResolved = undefined
  clearMoneyballCache()
}

/**
 * Enregistre tous les joueurs de la sauvegarde comme base de scouting (isolée par `saveId`), et les archive pour
 * l'historique (partagé entre tous les clubs d'une même sauvegarde). Renvoie leur nombre.
 */
export async function refreshScouting(
  path: string,
  scope: { saveId: number | null; clubId: number | null },
): Promise<number> {
  const n = await invoke<number>('fm_scout_refresh', { path, saveId: scope.saveId, clubId: scope.clubId })
  if (scope.saveId !== null || scope.clubId !== null) clearArchiveCache()
  scoutingScope = scope.saveId
  scouting = null
  scoutingResolved = undefined
  clearMoneyballCache()
  for (const l of listeners) l(scope.saveId)
  return n
}

/** Renvoie la base de scouting si elle est déjà chargée en mémoire pour cette sauvegarde. */
export function peekScouting(saveId: number | null = scoutingScope ?? null): ScoutDb | null | undefined {
  return scoutingScope === saveId ? scoutingResolved : undefined
}

/** Base de scouting enregistrée pour cette sauvegarde (null si jamais créée), gardée en mémoire entre les pages. */
export function loadScouting(saveId: number | null = scoutingScope ?? null): Promise<ScoutDb | null> {
  setScoutingScope(saveId)
  if (!scouting) {
    const scope = saveId
    const req = invoke<ArrayBuffer>('fm_scout_data', { saveId: scope })
      .then((buf) => {
        const bytes = new Uint8Array(buf)
        const db = decodeScouting(bytes)
        if (db) scoutingBytes.set(db, bytes)
        return db
      })
      .then((db) => {
        if (scoutingScope === scope && scouting === req) scoutingResolved = db
        return db
      })
    req.catch(() => {
      if (scoutingScope === scope && scouting === req) {
        scouting = null
        scoutingResolved = undefined
      }
    })
    scouting = req
  }
  return scouting
}

/** Migre la base `scouting.bin` historique et les archives d'anciens clubs vers une sauvegarde (sans rien écraser). */
export function migrateSaveData(saveId: number, savePath: string, clubIds: number[]): Promise<void> {
  return invoke<void>('fm_scout_migrate', { saveId, savePath, clubIds })
}

/** Supprime la base de scouting et les archives associées à une sauvegarde supprimée. */
export async function deleteSaveData(saveId: number): Promise<void> {
  await invoke<void>('fm_save_delete_data', { saveId })
  clearArchiveCache()
  if (scoutingScope === saveId) {
    scouting = null
    scoutingResolved = undefined
    clearMoneyballCache()
  }
}

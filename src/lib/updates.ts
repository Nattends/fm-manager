import { getVersion } from '@tauri-apps/api/app'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { useSyncExternalStore } from 'react'

export type { Update }

/** Version installée (celle de tauri.conf.json). */
export const appVersion = (): Promise<string> => getVersion()

/**
 * Cherche une nouvelle version dans les releases GitHub (latest.json, signé).
 * Renvoie null si l'appli est à jour.
 */
export function checkForUpdate(): Promise<Update | null> {
  return check()
}

/**
 * Télécharge et installe la mise à jour, puis relance l'appli. Sur Windows, l'installateur
 * (mode « passive » : barre de progression seule) ferme l'appli pendant l'installation.
 * `proceed` est consulté une fois le téléchargement fini : faux = installation abandonnée (renvoie false).
 */
export async function installUpdate(update: Update, onProgress?: (percent: number | null) => void, proceed?: () => boolean): Promise<boolean> {
  let total = 0
  let received = 0
  await update.download((e) => {
    if (e.event === 'Started') total = e.data.contentLength ?? 0
    if (e.event === 'Progress') {
      received += e.data.chunkLength
      onProgress?.(total ? Math.round((received / total) * 100) : null)
    }
  })
  if (proceed && !proceed()) return false
  await update.install()
  await relaunch()
  return true
}

const AUTO_KEY = 'updates.auto'
const listeners = new Set<() => void>()

function loadAuto(): boolean {
  try { return localStorage.getItem(AUTO_KEY) !== 'off' } catch { return true }
}

let auto = loadAuto()

/** Installation automatique des mises à jour au lancement (activée par défaut). */
export function autoUpdateEnabled(): boolean {
  return auto
}

export function setAutoUpdate(on: boolean) {
  auto = on
  try { localStorage.setItem(AUTO_KEY, on ? 'on' : 'off') } catch { /* ignoré */ }
  for (const l of listeners) l()
}

export function useAutoUpdate(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange)
      return () => { listeners.delete(onChange) }
    },
    () => auto,
  )
}

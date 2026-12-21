import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Backup, DataSource } from './data/dataSource'
import { deleteSaveData, setScoutingScope } from './data/fmSave'
import { ManualSource } from './data/manualSource'
import { cleanStoredRoles, DEFAULT_ROLES } from './domain/defaultRoles'
import type { HistoryEntry } from './domain/history'
import { photoCacheKey } from './domain/photoMatch'
import { defaultSaveName, findSaveByPath, saveForClub } from './domain/saves'
import type { Club, NewPlayer, NewTactic, Player, RoleDefinition, SaveFile, Tactic } from './domain/types'
import { clearSaveStamp, setLastSavePath } from './lib/saveLink'
import { migrateLegacyLinks } from './lib/store/migrateLegacy'
import { useClubData } from './lib/store/useClubData'
import { usePhotoQueue } from './lib/store/usePhotoQueue'

export interface ClubUpdate {
  name?: string
  saveId?: number | null
  saveClubId?: number | null
}

interface Store {
  loading: boolean
  error: string | null
  /** Sauvegardes FM27 (.fm) connues, regroupant chacune un ou plusieurs clubs. */
  saves: SaveFile[]
  /** Sauvegarde associée au club actif (null si le club n'est relié à aucune sauvegarde). */
  activeSave: SaveFile | null
  createSave(name: string, path: string): Promise<SaveFile>
  /** Retourne la sauvegarde existante pour ce fichier .fm, ou la crée si elle n'existe pas encore. */
  ensureSaveForPath(path: string, name?: string): Promise<SaveFile>
  updateSave(id: number, patch: { name?: string; path?: string }): Promise<SaveFile>
  /** Supprime la sauvegarde, détache ses clubs (leurs données sont conservées) et nettoie son cache de scouting. */
  deleteSave(id: number): Promise<void>
  /** Clubs gérés (un ou plusieurs par sauvegarde). */
  clubs: Club[]
  activeClub: Club
  setActiveClub(id: number): void
  createClub(name: string, link?: { saveId?: number | null; saveClubId?: number | null }): Promise<Club>
  renameClub(id: number, name: string): Promise<void>
  updateClub(id: number, patch: ClubUpdate): Promise<Club>
  /** Relie un club à un fichier .fm (crée ou réutilise la sauvegarde correspondante). */
  linkClubToSave(clubId: number, path: string, saveClubId: number | null, saveName?: string): Promise<SaveFile>
  /** Supprime le club avec ses joueurs et ses tactiques (impossible pour le dernier club). */
  deleteClub(id: number): Promise<void>
  /** Joueurs du club actif. */
  players: Player[]
  /** Tactiques du club actif. */
  tactics: Tactic[]
  roles: RoleDefinition[]
  customRoles: boolean
  /** Vrai pendant une recherche de photo sur Transfermarkt. */
  photoSearching: boolean
  savePlayer(p: NewPlayer): Promise<Player>
  /** Plusieurs joueurs d'un coup (une transaction, un seul rafraîchissement) ; résultats dans l'ordre demandé. */
  savePlayers(players: NewPlayer[]): Promise<Player[]>
  deletePlayer(id: number): Promise<void>
  deletePlayers(ids: number[]): Promise<void>
  /** Relance la recherche de photo ("wrong" : la photo trouvée n'est pas la bonne → avatar inconnu). */
  resetPhoto(id: number, mode: 'search' | 'wrong'): Promise<void>
  saveTactic(t: NewTactic): Promise<Tactic>
  deleteTactic(id: number): Promise<void>
  saveRoles(roles: RoleDefinition[] | null): Promise<void>
  /** Shortlist du scouting du club actif (clés `scoutKey`). */
  shortlist: ReadonlySet<string>
  toggleShortlist(key: string): void
  /** Retire des joueurs de la shortlist (par exemple après leur arrivée dans l'effectif). */
  unshortlist(keys: string[]): Promise<void>
  /** Historique des joueurs du club actif (vide tant qu'il n'est pas chargé). */
  history: HistoryEntry[]
  /** Enregistre des instantanés pour un club (celui d'une sauvegarde lue). */
  recordHistory(clubId: number, entries: HistoryEntry[]): Promise<void>
  exportAll(): Promise<Backup>
  importAll(b: Backup): Promise<void>
}

const StoreContext = createContext<Store | null>(null)

const source: DataSource = new ManualSource()
const ACTIVE_CLUB_KEY = 'app.club'

function loadActiveClub(): number | null {
  try {
    const v = Number(localStorage.getItem(ACTIVE_CLUB_KEY))
    return Number.isInteger(v) && v > 0 ? v : null
  } catch { return null }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saves, setSaves] = useState<SaveFile[]>([])
  const [clubs, setClubs] = useState<Club[]>([])
  const [activeClubId, setActiveClubId] = useState<number | null>(loadActiveClub)
  const [allPlayers, setPlayers] = useState<Player[]>([])
  const [allTactics, setTactics] = useState<Tactic[]>([])
  const [custom, setCustom] = useState<RoleDefinition[] | null>(null)

  const savesRef = useRef(saves)
  const clubsRef = useRef(clubs)
  useEffect(() => { savesRef.current = saves }, [saves])
  useEffect(() => { clubsRef.current = clubs }, [clubs])

  const reload = useCallback(async () => {
    try {
      const [s, c, p, t, r] = await Promise.all([
        source.listSaves(), source.listClubs(), source.listPlayers(), source.listTactics(), source.getRoles(),
      ])
      const migrated = await migrateLegacyLinks(source, s, c)
      savesRef.current = migrated.saves
      clubsRef.current = migrated.clubs
      setSaves(migrated.saves)
      setClubs(migrated.clubs)
      setPlayers(p)
      setTactics(t)
      // Photos déjà trouvées avant l'arrivée du cache : on les y range (sans écraser).
      try {
        await source.cachePhotos(p.filter((player) => player.photoLookup === player.name)
          .map((player) => ({ key: photoCacheKey(player), photo: player.photo })))
      } catch (e) {
        console.warn('Remplissage du cache de photos impossible', e)
      }
      // Rôles disparus (profils du notebook, rôles FM24) retirés de la liste enregistrée ; vide → rôles par défaut.
      const cleaned = r && cleanStoredRoles(r)
      if (r && cleaned !== r) await source.saveRoles(cleaned)
      setCustom(cleaned)
      setError(null)
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  // Recherche automatique des photos (file extraite dans usePhotoQueue).
  const handlePhotoFound = useCallback((playerId: number, playerName: string, photo: string | null) => {
    setPlayers((list) =>
      list.map((x) => (x.id === playerId && x.name === playerName ? { ...x, photo, photoLookup: playerName } : x)),
    )
  }, [])
  const { photoSearching, resetAttempt } = usePhotoQueue(allPlayers, loading, source, handlePhotoFound)

  // Club actif : celui mémorisé s'il existe encore, sinon le premier.
  const activeClub = useMemo<Club>(
    () => clubs.find((c) => c.id === activeClubId) ?? clubs[0] ?? { id: 0, name: '', saveId: null, saveClubId: null },
    [clubs, activeClubId],
  )
  const activeSave = useMemo(() => saveForClub(activeClub, saves), [activeClub, saves])

  useEffect(() => {
    if (!loading) setScoutingScope(activeClub.saveId ?? null)
  }, [loading, activeClub.saveId])

  // shortlist et historique du club actif (chargement extrait dans useClubData)
  const [clubDataTick, setClubDataTick] = useState(0)
  const [clubData, setClubData] = useClubData(source, activeClub.id, loading, clubDataTick)
  const shortlist = useMemo(() => clubData?.shortlist ?? new Set<string>(), [clubData])
  const history = useMemo(() => clubData?.history ?? [], [clubData])

  const players = useMemo(() => allPlayers.filter((p) => p.clubId === activeClub.id), [allPlayers, activeClub.id])
  const tactics = useMemo(() => allTactics.filter((t) => t.clubId === activeClub.id), [allTactics, activeClub.id])

  const createSave = useCallback(async (name: string, path: string): Promise<SaveFile> => {
    const saved = await source.saveSaveFile({ name: name.trim() || defaultSaveName(path), path })
    setLastSavePath(path)
    savesRef.current = [...savesRef.current, saved]
    setSaves((list) => [...list, saved])
    return saved
  }, [])

  const ensureSaveForPath = useCallback(async (path: string, name?: string): Promise<SaveFile> => {
    const existing = findSaveByPath(savesRef.current, path)
    if (existing) {
      setLastSavePath(path)
      return existing
    }
    return createSave(name?.trim() || defaultSaveName(path), path)
  }, [createSave])

  const updateSave = useCallback(async (id: number, patch: { name?: string; path?: string }): Promise<SaveFile> => {
    const prev = savesRef.current.find((s) => s.id === id)
    if (!prev) throw new Error('Sauvegarde introuvable')
    const nextPath = patch.path ?? prev.path
    const nextName = (patch.name ?? prev.name).trim() || defaultSaveName(nextPath)
    const saved = await source.saveSaveFile({ id, name: nextName, path: nextPath })
    if (patch.path && patch.path !== prev.path) {
      setLastSavePath(patch.path)
      clearSaveStamp(id)
    }
    savesRef.current = savesRef.current.map((s) => (s.id === id ? saved : s))
    setSaves((list) => list.map((s) => (s.id === id ? saved : s)))
    return saved
  }, [])

  const deleteSave = useCallback(async (id: number): Promise<void> => {
    await source.deleteSaveFile(id)
    clearSaveStamp(id)
    await deleteSaveData(id).catch((e) => console.warn('Nettoyage des fichiers de sauvegarde', e))
    savesRef.current = savesRef.current.filter((s) => s.id !== id)
    clubsRef.current = clubsRef.current.map((c) => (c.saveId === id ? { ...c, saveId: null, saveClubId: null } : c))
    setSaves((list) => list.filter((s) => s.id !== id))
    setClubs((list) => list.map((c) => (c.saveId === id ? { ...c, saveId: null, saveClubId: null } : c)))
  }, [])

  const updateClub = useCallback(async (id: number, patch: ClubUpdate): Promise<Club> => {
    const prev = clubsRef.current.find((c) => c.id === id)
    if (!prev) throw new Error('Club introuvable')
    const nextSaveId = patch.saveId !== undefined ? patch.saveId : (prev.saveId ?? null)
    // Si le club change de sauvegarde, son identifiant interne dans l'ancienne sauvegarde n'est plus valable.
    const nextSaveClubId =
      patch.saveClubId !== undefined
        ? patch.saveClubId
        : nextSaveId !== (prev.saveId ?? null)
          ? null
          : (prev.saveClubId ?? null)
    const saved = await source.saveClub({
      id,
      name: patch.name ?? prev.name,
      saveId: nextSaveId,
      saveClubId: nextSaveClubId,
    })
    clubsRef.current = clubsRef.current.map((c) => (c.id === id ? saved : c))
    setClubs((list) => list.map((c) => (c.id === id ? saved : c)))
    return saved
  }, [])

  const linkClubToSave = useCallback(
    async (clubId: number, path: string, saveClubId: number | null, saveName?: string): Promise<SaveFile> => {
      const save = await ensureSaveForPath(path, saveName)
      await updateClub(clubId, { saveId: save.id, saveClubId })
      return save
    },
    [ensureSaveForPath, updateClub],
  )

  const savePlayers = useCallback(async (list: NewPlayer[]): Promise<Player[]> => {
    const saved = await source.savePlayers(list.map((p) => ({ ...p, clubId: p.clubId ?? activeClub.id })))
    const byId = new Map(saved.map((p) => [p.id, p]))
    setPlayers((all) => [...all.filter((x) => !byId.has(x.id)), ...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr')))
    return saved
  }, [activeClub.id])

  const deletePlayers = useCallback(async (ids: number[]): Promise<void> => {
    await source.deletePlayers(ids)
    const gone = new Set(ids)
    setPlayers((list) => list.filter((x) => !gone.has(x.id)))
  }, [])

  const store = useMemo<Store>(
    () => ({
      loading,
      error,
      saves,
      activeSave,
      createSave,
      ensureSaveForPath,
      updateSave,
      deleteSave,
      clubs,
      activeClub,
      setActiveClub(id) {
        const next = clubsRef.current.find((c) => c.id === id)
        if (next) setScoutingScope(next.saveId ?? null)
        setActiveClubId(id)
        try { localStorage.setItem(ACTIVE_CLUB_KEY, String(id)) } catch { /* ignoré */ }
      },
      async createClub(name, link) {
        const club = await source.saveClub({ name, saveId: link?.saveId ?? null, saveClubId: link?.saveClubId ?? null })
        clubsRef.current = [...clubsRef.current, club]
        setClubs((list) => [...list, club])
        return club
      },
      async renameClub(id, name) {
        await updateClub(id, { name })
      },
      updateClub,
      linkClubToSave,
      async deleteClub(id) {
        if (clubs.length <= 1) return
        await source.deleteClub(id)
        clubsRef.current = clubsRef.current.filter((c) => c.id !== id)
        setClubs((list) => list.filter((c) => c.id !== id))
        setPlayers((list) => list.filter((p) => p.clubId !== id))
        setTactics((list) => list.filter((t) => t.clubId !== id))
      },
      players,
      tactics,
      roles: custom ?? DEFAULT_ROLES,
      customRoles: custom !== null,
      photoSearching,
      savePlayer: async (p) => (await savePlayers([p]))[0],
      savePlayers,
      deletePlayer: (id) => deletePlayers([id]),
      deletePlayers,
      async resetPhoto(id, mode) {
        const player = allPlayers.find((x) => x.id === id)
        if (!player) return
        const lookup = mode === 'wrong' ? player.name : null
        // « Rechercher à nouveau » ignore le cache ; « Mauvaise photo » y mémorise l'absence de photo.
        if (mode === 'search') await source.uncachePhoto(photoCacheKey(player))
        else await source.cachePhoto(photoCacheKey(player), null)
        await source.setPlayerPhoto(id, null, lookup)
        resetAttempt(id, player.name)
        setPlayers((list) => list.map((x) => (x.id === id ? { ...x, photo: null, photoLookup: lookup } : x)))
      },
      async saveTactic(t) {
        const saved = await source.saveTactic({ ...t, clubId: t.clubId ?? activeClub.id })
        setTactics((list) => {
          const i = list.findIndex((x) => x.id === saved.id)
          return i === -1 ? [...list, saved] : list.map((x) => (x.id === saved.id ? saved : x))
        })
        return saved
      },
      async deleteTactic(id) {
        await source.deleteTactic(id)
        setTactics((list) => list.filter((x) => x.id !== id))
      },
      async saveRoles(roles) {
        await source.saveRoles(roles)
        setCustom(roles)
      },
      shortlist,
      toggleShortlist(key) {
        const clubId = activeClub.id
        const on = !shortlist.has(key)
        setClubData((d) => {
          if (d?.clubId !== clubId) return d
          const next = new Set(d.shortlist)
          if (on) next.add(key)
          else next.delete(key)
          return { ...d, shortlist: next }
        })
        source.setShortlisted(clubId, [key], on).catch((e) => console.warn('Shortlist non enregistrée', e))
      },
      async unshortlist(keys) {
        if (!keys.length) return
        const clubId = activeClub.id
        await source.setShortlisted(clubId, keys, false)
        setClubData((d) => {
          if (d?.clubId !== clubId) return d
          const next = new Set(d.shortlist)
          for (const k of keys) next.delete(k)
          return { ...d, shortlist: next }
        })
      },
      history,
      async recordHistory(clubId, entries) {
        if (!entries.length) return
        await source.saveHistory(clubId, entries)
        if (clubId === activeClub.id) setClubDataTick((n) => n + 1)
      },
      exportAll: () => source.exportAll(),
      async importAll(b) {
        await source.importAll(b)
        await reload()
        setClubDataTick((n) => n + 1)
      },
    }),
    [
      loading, error, saves, activeSave, createSave, ensureSaveForPath, updateSave, deleteSave,
      clubs, activeClub, updateClub, linkClubToSave, players, tactics, allPlayers, custom, reload,
      photoSearching, shortlist, history, resetAttempt, setClubData, savePlayers, deletePlayers,
    ],
  )

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}

// oxlint-disable-next-line react/only-export-components
export function useStore(): Store {
  const s = useContext(StoreContext)
  if (!s) throw new Error('useStore doit être utilisé dans <StoreProvider>')
  return s
}

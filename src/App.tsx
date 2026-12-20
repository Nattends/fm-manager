import { Loader2Icon, MenuIcon, RefreshCwIcon } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppNavigationContext, type AppNavigation } from '@/lib/appNavigation'
import { useLogoStatus } from '@/lib/clubLogos'
import { useSaveRefresh } from '@/lib/useSaveRefresh'
import { useSaveWatch } from '@/lib/useSaveWatch'
import { cn } from '@/lib/utils'
import { autoUpdateEnabled, checkForUpdate } from '@/lib/updates'
import { restoreWindow, trackWindow, useSidebarMode } from '@/lib/windowMode'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppSidebar } from '@/components/AppSidebar'
import { ClubSwitcher } from '@/components/ClubSwitcher'
import { autoInstallUpdate, offerUpdate } from '@/components/updateToast'
import { NAV, pageKey, parsePage, type PageRef, type Section, type SubPage } from './domain/navigation'
import { useI18n } from './i18n'
import { ChangelogPage } from './pages/ChangelogPage'
import { ClubComparePage } from './pages/ClubComparePage'
import { LeaguesPage } from './pages/LeaguesPage'
import { MoneyballPage } from './pages/MoneyballPage'
import { RolesPage } from './pages/RolesPage'
import { PlanningPage } from './pages/PlanningPage'
import { ProgressPage } from './pages/ProgressPage'
import { ScoutingPage } from './pages/ScoutingPage'
import { SettingsPage } from './pages/SettingsPage'
import { SquadPage } from './pages/SquadPage'
import { TacticPage } from './pages/TacticPage'
import { YouthPage } from './pages/YouthPage'
import { useStore } from './store'

/** Contenu de chaque sous-onglet. */
const PAGES: Record<SubPage, () => ReactNode> = {
  first: () => <SquadPage view="squad" />,
  loaned: () => <SquadPage view="loaned" />,
  youth: () => <YouthPage />,
  progress: () => <ProgressPage />,
  planning: () => <PlanningPage />,
  lineup: () => <TacticPage />,
  roles: () => <RolesPage />,
  scouting: () => <ScoutingPage />,
  moneyball: () => <MoneyballPage />,
  clubs: () => <ClubComparePage />,
  leagues: () => <LeaguesPage />,
  general: () => <SettingsPage section="general" />,
  data: () => <SettingsPage section="data" />,
  rating: () => <SettingsPage section="rating" />,
  versions: () => <ChangelogPage />,
}

const PAGE_KEY = 'app.page'
const SIDEBAR_COLLAPSED_KEY = 'ui.sidebarCollapsed'
/** Dernier sous-onglet ouvert de chaque onglet. */
const subKey = (s: Section) => `app.sub.${s}`

function loadPage(): PageRef {
  try { return parsePage(localStorage.getItem(PAGE_KEY)) } catch { return parsePage(null) }
}

function loadSidebarCollapsed(): boolean {
  try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true' } catch { return false }
}

export default function App() {
  const { loading, error, photoSearching, activeClub, activeSave } = useStore()
  const logos = useLogoStatus()
  const logoBulk = logos.bulk?.running ? logos.bulk : null
  const { t } = useI18n()
  const [page, setPageState] = useState<PageRef>(loadPage)
  const [pendingClubSquad, setPendingClubSquad] = useState<string | null>(null)
  const sidebarMode = useSidebarMode()
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(loadSidebarCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Au démarrage, la fenêtre reprend sa place et sa taille de la dernière session, puis les retient.
  useEffect(() => {
    let stop: (() => void) | undefined
    let cancelled = false
    restoreWindow()
      .catch((e) => console.warn('Position de la fenêtre', e))
      .then(() => trackWindow())
      .then((s) => { if (cancelled) s?.(); else stop = s })
      .catch((e) => console.warn('Suivi de la fenêtre', e))
    return () => { cancelled = true; stop?.() }
  }, [])

  // Au démarrage de l'appli installée, recherche d'une nouvelle version sur GitHub (pas en mode dev).
  const updateChecked = useRef(false)
  useEffect(() => {
    if (import.meta.env.DEV || updateChecked.current) return
    updateChecked.current = true
    checkForUpdate()
      .then((u) => {
        if (!u) return
        if (autoUpdateEnabled()) autoInstallUpdate(u, t)
        else offerUpdate(u, t)
      })
      .catch((e) => console.warn('Recherche de mise à jour impossible', e))
  }, [t])

  // Rafraîchissement rapide : la page est remontée ensuite (scouting et jeunes relisent leurs données).
  const { refreshing, refresh } = useSaveRefresh()
  const [refreshCount, setRefreshCount] = useState(0)
  const quickRefresh = async (auto = false) => {
    if (await refresh(false, auto)) setRefreshCount((n) => n + 1)
  }
  // relecture automatique quand le jeu réécrit la sauvegarde liée au club
  useSaveWatch(loading || error ? null : activeSave, () => quickRefresh(true))

  const toggleSidebarCollapse = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next)) } catch { /* ignoré */ }
      return next
    })
  }

  const setPage = useCallback((next: PageRef) => {
    if (next.section !== 'recruit' || next.sub !== 'leagues') setPendingClubSquad(null)
    setPageState(next)
    try {
      localStorage.setItem(PAGE_KEY, pageKey(next))
      localStorage.setItem(subKey(next.section), next.sub)
    } catch { /* ignoré */ }
  }, [])
  /** Ouvre un onglet sur son dernier sous-onglet. */
  const openSection = (section: Section) => {
    let stored: string | null = null
    try { stored = localStorage.getItem(subKey(section)) } catch { /* ignoré */ }
    setPage(parsePage(stored ? `${section}/${stored}` : section))
  }
  const requestClubSquad = useCallback((name: string) => {
    setPendingClubSquad(name)
    setPage({ section: 'recruit', sub: 'leagues' })
  }, [setPage])
  const clearClubSquadRequest = useCallback(() => setPendingClubSquad(null), [])
  const navigation = useMemo<AppNavigation>(() => ({
    navigate: setPage,
    pendingClubSquad,
    requestClubSquad,
    clearClubSquadRequest,
  }), [setPage, pendingClubSquad, requestClubSquad, clearClubSquadRequest])

  const ready = !loading && !error
  const isDockedExpanded = sidebarMode === 'full' && !sidebarCollapsed

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen w-screen overflow-hidden bg-background text-foreground">
        <AppSidebar
          mode={sidebarMode}
          collapsed={sidebarCollapsed}
          onToggleCollapse={toggleSidebarCollapse}
          drawerOpen={drawerOpen}
          onOpenDrawer={() => setDrawerOpen(true)}
          onCloseDrawer={() => setDrawerOpen(false)}
          page={page}
          onSelectPage={setPage}
          onOpenSection={openSection}
          ready={ready}
          refreshing={refreshing}
          onQuickRefresh={() => void quickRefresh()}
          logoBulk={logoBulk}
          logoSearching={logos.searching}
          photoSearching={photoSearching}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!isDockedExpanded && (
            <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-card px-3">
              {sidebarMode === 'drawer' && (
                <>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(true)}
                    title={t.nav.openMenu}
                    aria-label={t.nav.openMenu}
                    className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/60 text-[#9FADBC] transition-colors hover:bg-secondary hover:text-[#DEE4EA]"
                  >
                    <MenuIcon className="size-4" />
                  </button>
                  {ready && <ClubSwitcher variant="compact" />}
                  <div className="h-5 w-px shrink-0 bg-border" />
                </>
              )}

              <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {NAV[page.section].map((sub) => {
                  const active = page.sub === sub
                  return (
                    <button
                      key={sub}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setPage({ section: page.section, sub })}
                      className={cn(
                        'shrink-0 rounded-md px-2.5 py-1 text-xs whitespace-nowrap transition-colors',
                        active
                          ? 'bg-[#1C2B41] font-semibold text-[#85B8FF]'
                          : 'font-medium text-[#9FADBC] hover:bg-[#2C333A]/60 hover:text-[#DEE4EA]',
                      )}
                    >
                      {t.nav.sub[sub]}
                    </button>
                  )
                })}
              </nav>

              {sidebarMode === 'drawer' && (
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {logoBulk ? (
                    <span
                      className="flex size-7 items-center justify-center text-[#579DFF]"
                      title={t.clubs.logoProgress(logoBulk.done, logoBulk.total)}
                    >
                      <Loader2Icon className="size-3.5 animate-spin" />
                    </span>
                  ) : logos.searching && !photoSearching ? (
                    <span className="flex size-7 items-center justify-center text-[#579DFF]" title={t.clubs.searchingLogo}>
                      <Loader2Icon className="size-3.5 animate-spin" />
                    </span>
                  ) : photoSearching && (
                    <span className="flex size-7 items-center justify-center text-[#579DFF]" title={t.photo.searching}>
                      <Loader2Icon className="size-3.5 animate-spin" />
                    </span>
                  )}
                  {ready && (
                    <button
                      type="button"
                      onClick={() => void quickRefresh()}
                      disabled={refreshing}
                      title={t.nav.quickRefreshTitle}
                      aria-label={t.nav.quickRefreshTitle}
                      className="relative flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/60 text-[#9FADBC] transition-colors hover:bg-secondary hover:text-[#DEE4EA] disabled:opacity-60"
                    >
                      <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin text-[#579DFF]')} />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute top-1 right-1 size-1.5 rounded-full',
                          refreshing ? 'animate-pulse bg-[#579DFF]' : 'bg-[#4BCE97]',
                        )}
                      />
                    </button>
                  )}
                </div>
              )}
            </header>
          )}

          <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
            {error ? (
              <div className="p-6 text-rose-400">{t.common.loadError(error)}</div>
            ) : loading ? (
              <div className="flex items-center gap-2 p-6 text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" /> {t.common.loading}
              </div>
            ) : (
              // Changer de club ou de sauvegarde liée remonte la page (tactiques, scouting et jeunes suivent).
              <AppNavigationContext.Provider value={navigation}>
                <Fragment key={`${pageKey(page)}:${activeClub.id}:${activeClub.saveId ?? 'none'}:${refreshCount}`}>{PAGES[page.sub]()}</Fragment>
              </AppNavigationContext.Provider>
            )}
          </main>
        </div>
        <Toaster position="bottom-right" richColors />
      </div>
    </TooltipProvider>
  )
}

import { Loader2Icon, MenuIcon, RefreshCwIcon } from 'lucide-react'
import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AppNavigationContext, type AppNavigation } from '@/lib/appNavigation'
import { useLogoStatus } from '@/lib/clubLogos'
import { formatDateTime, takeRestored } from '@/lib/dbCopies'
import { useSaveRefresh } from '@/lib/useSaveRefresh'
import { useSaveWatch } from '@/lib/useSaveWatch'
import { useNavigationHistory } from '@/lib/useNavigationHistory'
import { cn } from '@/lib/utils'
import { autoUpdateEnabled, checkForUpdate } from '@/lib/updates'
import { restoreWindow, trackWindow, useSidebarMode } from '@/lib/windowMode'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { DbCopiesPanel } from '@/components/DbCopiesPanel'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { AppSidebar } from '@/components/AppSidebar'
import { ClubSwitcher } from '@/components/ClubSwitcher'
import { autoInstallUpdate, offerUpdate } from '@/components/updateToast'
import { NAV, pageKey, parsePage, type PageRef, type Section, type SubPage } from './domain/navigation'
import { useI18n } from './i18n'
import { useStore } from './store'

// Pages chargées à la demande (React.lazy) : chaque page est un chunk séparé,
// téléchargé uniquement quand l'utilisateur y navigue.
const ChangelogPage = lazy(() => import('./pages/ChangelogPage').then((m) => ({ default: m.ChangelogPage })))
const ClubComparePage = lazy(() => import('./pages/ClubComparePage').then((m) => ({ default: m.ClubComparePage })))
const LeaguesPage = lazy(() => import('./pages/LeaguesPage').then((m) => ({ default: m.LeaguesPage })))
const MoneyballPage = lazy(() => import('./pages/MoneyballPage').then((m) => ({ default: m.MoneyballPage })))
const RolesPage = lazy(() => import('./pages/RolesPage').then((m) => ({ default: m.RolesPage })))
const PlanningPage = lazy(() => import('./pages/PlanningPage').then((m) => ({ default: m.PlanningPage })))
const ProgressPage = lazy(() => import('./pages/ProgressPage').then((m) => ({ default: m.ProgressPage })))
const ScoutingPage = lazy(() => import('./pages/ScoutingPage').then((m) => ({ default: m.ScoutingPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const SquadPage = lazy(() => import('./pages/SquadPage').then((m) => ({ default: m.SquadPage })))
const TacticPage = lazy(() => import('./pages/TacticPage').then((m) => ({ default: m.TacticPage })))
const YouthPage = lazy(() => import('./pages/YouthPage').then((m) => ({ default: m.YouthPage })))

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
  const { t, lang } = useI18n()
  const { page, pendingClubSquad, navigate: setPage, requestClubSquad, clearClubSquadRequest } = useNavigationHistory(loadPage)
  const sidebarMode = useSidebarMode()
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(loadSidebarCollapsed)
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Conserve la page courante pour la prochaine ouverture, y compris après un retour/avance natif.
  useEffect(() => {
    try {
      localStorage.setItem(PAGE_KEY, pageKey(page))
      localStorage.setItem(subKey(page.section), page.sub)
    } catch { /* ignoré */ }
  }, [page])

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

  // Après la restauration d'une copie, l'appli a été relancée : confirmation.
  useEffect(() => {
    const at = takeRestored()
    if (at !== null) toast.success(t.dbCopies.restored(formatDateTime(at, lang)))
  }, [t, lang])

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

  /** Ouvre un onglet sur son dernier sous-onglet. */
  const openSection = (section: Section) => {
    let stored: string | null = null
    try { stored = localStorage.getItem(subKey(section)) } catch { /* ignoré */ }
    setPage(parsePage(stored ? `${section}/${stored}` : section))
  }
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
                    className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/60 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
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
                          ? 'bg-info-soft font-semibold text-info-text'
                          : 'font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground',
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
                      className="flex size-7 items-center justify-center text-primary"
                      title={t.clubs.logoProgress(logoBulk.done, logoBulk.total)}
                    >
                      <Loader2Icon className="size-3.5 animate-spin" />
                    </span>
                  ) : logos.searching && !photoSearching ? (
                    <span className="flex size-7 items-center justify-center text-primary" title={t.clubs.searchingLogo}>
                      <Loader2Icon className="size-3.5 animate-spin" />
                    </span>
                  ) : photoSearching && (
                    <span className="flex size-7 items-center justify-center text-primary" title={t.photo.searching}>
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
                      className="relative flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-background/60 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-60"
                    >
                      <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin text-primary')} />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute top-1 right-1 size-1.5 rounded-full',
                          refreshing ? 'animate-pulse bg-primary' : 'bg-success',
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
              <div className="mx-auto h-full max-w-3xl space-y-4 overflow-y-auto p-6">
                <p className="text-danger-text">{t.common.loadError(error)}</p>
                {/* base illisible : les réglages sont inaccessibles, la restauration se fait d'ici */}
                <DbCopiesPanel busy={false} />
              </div>
            ) : loading ? (
              <div className="flex items-center gap-2 p-6 text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" /> {t.common.loading}
              </div>
            ) : (
              // Changer de club ou de sauvegarde liée remonte la page (tactiques, scouting et jeunes suivent).
              <AppNavigationContext.Provider value={navigation}>
                <Suspense fallback={
                  <div className="flex items-center gap-2 p-6 text-muted-foreground">
                    <Loader2Icon className="size-4 animate-spin" /> {t.common.loading}
                  </div>
                }>
                  <ErrorBoundary key={`${pageKey(page)}:${activeClub.id}:${activeClub.saveId ?? 'none'}:${refreshCount}`}>{PAGES[page.sub]()}</ErrorBoundary>
                </Suspense>
              </AppNavigationContext.Provider>
            )}
          </main>
        </div>
        <Toaster position="bottom-right" richColors />
      </div>
    </TooltipProvider>
  )
}

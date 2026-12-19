import { LayoutGridIcon, Loader2Icon, RadarIcon, RefreshCwIcon, SettingsIcon, UsersIcon } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLogoStatus } from '@/lib/clubLogos'
import { useSaveRefresh } from '@/lib/useSaveRefresh'
import { useSaveWatch } from '@/lib/useSaveWatch'
import { cn } from '@/lib/utils'
import { autoUpdateEnabled, checkForUpdate } from '@/lib/updates'
import { restoreWindow, trackWindow } from '@/lib/windowMode'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ClubSwitcher } from '@/components/ClubSwitcher'
import { autoInstallUpdate, offerUpdate } from '@/components/updateToast'
import { NAV, pageKey, parsePage, SECTIONS, type PageRef, type Section, type SubPage } from './domain/navigation'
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

const SECTION_ICONS: Record<Section, typeof UsersIcon> = {
  squad: UsersIcon,
  tactic: LayoutGridIcon,
  recruit: RadarIcon,
  settings: SettingsIcon,
}

const PAGE_KEY = 'app.page'
/** Dernier sous-onglet ouvert de chaque onglet. */
const subKey = (s: Section) => `app.sub.${s}`

function loadPage(): PageRef {
  try { return parsePage(localStorage.getItem(PAGE_KEY)) } catch { return parsePage(null) }
}

export default function App() {
  const { loading, error, photoSearching, activeClub, activeSave } = useStore()
  const logos = useLogoStatus()
  const logoBulk = logos.bulk?.running ? logos.bulk : null
  const { t } = useI18n()
  const [page, setPageState] = useState<PageRef>(loadPage)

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
  const setPage = (next: PageRef) => {
    setPageState(next)
    try {
      localStorage.setItem(PAGE_KEY, pageKey(next))
      localStorage.setItem(subKey(next.section), next.sub)
    } catch { /* ignoré */ }
  }
  /** Ouvre un onglet sur son dernier sous-onglet. */
  const openSection = (section: Section) => {
    let stored: string | null = null
    try { stored = localStorage.getItem(subKey(section)) } catch { /* ignoré */ }
    setPage(parsePage(stored ? `${section}/${stored}` : section))
  }
  const sectionButton = (active: boolean) => cn(
    'inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-all lg:text-[13px]',
    active
      ? 'bg-secondary text-slate-50 shadow-xs shadow-black/30 ring-1 ring-slate-700/90'
      : 'text-muted-foreground hover:bg-secondary/50 hover:text-slate-200',
  )
  const subButton = (active: boolean) => cn(
    'shrink-0 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-all',
    active
      ? 'bg-emerald-500/15 text-emerald-300 shadow-xs shadow-black/20 ring-1 ring-emerald-500/40'
      : 'text-muted-foreground hover:text-slate-200',
  )

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
        {/* Barre unifiée compacte (48 px) : marque, club, sections avec icônes, sous-onglets en pilule et actions. */}
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-card/95 px-3 shadow-[0_1px_0_0_rgba(255,255,255,0.03)] backdrop-blur-md lg:gap-3 lg:px-4">
          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-2 py-1 text-xs font-bold tracking-tight whitespace-nowrap text-emerald-300 ring-1 ring-emerald-500/40">
              FM27<span className="max-2xl:hidden"> Manager</span>
            </span>
          </div>

          {!loading && !error && <ClubSwitcher />}

          <div className="h-5 w-px shrink-0 bg-border/80" />

          <nav className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {SECTIONS.map((s) => {
              const Icon = SECTION_ICONS[s]
              const active = page.section === s
              return (
                <button key={s} onClick={() => openSection(s)} className={sectionButton(active)}>
                  <Icon className={cn('size-3.5 shrink-0', active ? 'text-emerald-400' : 'opacity-70')} />
                  {t.nav.section[s]}
                </button>
              )
            })}

            <div className="mx-1.5 h-4 w-px shrink-0 bg-border/80" />

            <div className="flex shrink-0 items-center gap-0.5 rounded-md border border-border/90 bg-background/80 p-0.5 shadow-inner shadow-black/20">
              {NAV[page.section].map((sub) => (
                <button key={sub} onClick={() => setPage({ section: page.section, sub })} className={subButton(page.sub === sub)}>
                  {t.nav.sub[sub]}
                </button>
              ))}
            </div>
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            {logoBulk ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums" title={t.clubs.logoProgress(logoBulk.done, logoBulk.total)}>
                <Loader2Icon className="size-3.5 animate-spin" />
                <span className="max-xl:hidden">{t.clubs.logoProgress(logoBulk.done, logoBulk.total)}</span>
              </span>
            ) : logos.searching && !photoSearching && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={t.clubs.searchingLogo}>
                <Loader2Icon className="size-3.5 animate-spin" />
                <span className="max-xl:hidden">{t.clubs.searchingLogo}</span>
              </span>
            )}
            {photoSearching && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={t.photo.searching}>
                <Loader2Icon className="size-3.5 animate-spin" />
                <span className="max-xl:hidden">{t.photo.searching}</span>
              </span>
            )}
            {!loading && !error && (
              <button onClick={() => void quickRefresh()} disabled={refreshing} title={t.nav.quickRefreshTitle}
                className="flex items-center gap-1.5 rounded-md border border-border bg-secondary/50 px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-slate-100 disabled:opacity-60">
                <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin')} />
                <span className="max-xl:hidden">{refreshing ? t.settings.refreshing : t.nav.quickRefresh}</span>
              </button>
            )}
          </div>
        </header>

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {error ? (
            <div className="p-6 text-rose-400">{t.common.loadError(error)}</div>
          ) : loading ? (
            <div className="flex items-center gap-2 p-6 text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> {t.common.loading}
            </div>
          ) : (
            // Changer de club ou de sauvegarde liée remonte la page (tactiques, scouting et jeunes suivent).
            <Fragment key={`${pageKey(page)}:${activeClub.id}:${activeClub.saveId ?? 'none'}:${refreshCount}`}>{PAGES[page.sub]()}</Fragment>
          )}
        </main>
        <Toaster position="bottom-right" richColors />
      </div>
    </TooltipProvider>
  )
}

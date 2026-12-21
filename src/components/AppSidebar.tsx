import {
  ChevronsRightIcon, LayoutGridIcon, Loader2Icon, PanelLeftCloseIcon, RadarIcon, RefreshCwIcon, SettingsIcon, UsersIcon, XIcon,
} from 'lucide-react'
import { useEffect } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NAV, SECTIONS, type PageRef, type Section } from '@/domain/navigation'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import type { SidebarMode } from '@/lib/windowMode'
import { ClubSwitcher } from './ClubSwitcher'

const SECTION_ICONS: Record<Section, typeof UsersIcon> = {
  squad: UsersIcon,
  tactic: LayoutGridIcon,
  recruit: RadarIcon,
  settings: SettingsIcon,
}

export interface AppSidebarProps {
  mode: SidebarMode
  collapsed: boolean
  onToggleCollapse: () => void
  drawerOpen: boolean
  onOpenDrawer: () => void
  onCloseDrawer: () => void
  page: PageRef
  onSelectPage: (next: PageRef) => void
  onOpenSection: (section: Section) => void
  ready: boolean
  refreshing: boolean
  onQuickRefresh: () => void
  logoBulk: { done: number; total: number } | null
  logoSearching: boolean
  photoSearching: boolean
}

/**
 * Barre latérale adaptative (style Atlassian Dark) :
 * - 'full' (≥ 1440 px) : déployée (232 px) ou repliée en rail (56 px) au choix de l'utilisateur
 * - 'rail' (900–1439 px) : rail fixe (56 px) + tiroir superposé (264 px)
 * - 'drawer' (< 900 px) : aucun rail permanent, tiroir superposé (264 px) depuis la barre du haut
 */
export function AppSidebar({
  mode,
  collapsed,
  onToggleCollapse,
  drawerOpen,
  onOpenDrawer,
  onCloseDrawer,
  page,
  onSelectPage,
  onOpenSection,
  ready,
  refreshing,
  onQuickRefresh,
  logoBulk,
  logoSearching,
  photoSearching,
}: AppSidebarProps) {
  const { t } = useI18n()

  const isExpandedDocked = mode === 'full' && !collapsed
  const isRailDocked = (mode === 'full' && collapsed) || mode === 'rail'
  const showDrawer = drawerOpen && mode !== 'full'

  // Fermeture du tiroir avec la touche Échap (sans fermer sous un dialogue ou menu Radix ouvert).
  useEffect(() => {
    if (!showDrawer) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('[data-slot="dialog-content"], [data-slot="dropdown-menu-content"]')) return
      onCloseDrawer()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showDrawer, onCloseDrawer])

  const backgroundStatus = logoBulk
    ? t.clubs.logoProgress(logoBulk.done, logoBulk.total)
    : logoSearching && !photoSearching
      ? t.clubs.searchingLogo
      : photoSearching
        ? t.photo.searching
        : null

  const handleSelectNav = (next: PageRef, inDrawer: boolean) => {
    onSelectPage(next)
    if (inDrawer) onCloseDrawer()
  }

  /** Contenu déployé partagé entre la barre latérale fixe (232 px) et le tiroir (264 px). */
  const renderExpanded = (inDrawer: boolean) => (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-primary/30 bg-info-soft text-[10px] font-bold tracking-tight text-info-text">
            FM
          </span>
          <span className="truncate text-[13px] font-semibold tracking-tight text-foreground">
            FM27 Manager
          </span>
        </div>
        <button
          type="button"
          onClick={inDrawer ? onCloseDrawer : onToggleCollapse}
          title={inDrawer ? t.nav.closeMenu : t.nav.collapseSidebar}
          aria-label={inDrawer ? t.nav.closeMenu : t.nav.collapseSidebar}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
        >
          {inDrawer ? <XIcon className="size-4" /> : <PanelLeftCloseIcon className="size-4" />}
        </button>
      </div>

      {ready && (
        <div className="shrink-0 px-2.5 pb-3">
          <ClubSwitcher variant="sidebar" />
        </div>
      )}

      <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3">
        {SECTIONS.map((s) => {
          const Icon = SECTION_ICONS[s]
          return (
            <div key={s} className="space-y-0.5">
              <div className="flex items-center gap-1.5 px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-subtlest">
                <Icon className="size-3 shrink-0 opacity-80" />
                <span className="truncate">{t.nav.section[s]}</span>
              </div>
              {NAV[s].map((sub) => {
                const active = page.section === s && page.sub === sub
                return (
                  <button
                    key={sub}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => handleSelectNav({ section: s, sub }, inDrawer)}
                    className={cn(
                      'relative flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors',
                      active
                        ? 'bg-info-soft font-semibold text-info-text'
                        : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
                    )}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1 bottom-1 left-0 w-[3px] rounded-r bg-primary"
                      />
                    )}
                    <span className="truncate">{t.nav.sub[sub]}</span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </nav>

      {ready && (
        <div className="shrink-0 border-t border-border p-2.5">
          <button
            type="button"
            onClick={onQuickRefresh}
            disabled={refreshing}
            title={t.nav.quickRefreshTitle}
            className="flex w-full flex-col gap-1.5 rounded-lg border border-border bg-card px-2.5 py-2 text-left transition-colors hover:bg-secondary disabled:opacity-60"
          >
            <div className="flex w-full items-center gap-2">
              {refreshing ? (
                <Loader2Icon className="size-3.5 shrink-0 animate-spin text-primary" />
              ) : (
                <span className="size-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                {refreshing ? t.settings.refreshing : t.nav.quickRefresh}
              </span>
              {!refreshing && <RefreshCwIcon className="size-3.5 shrink-0 text-subtlest" />}
            </div>
            {backgroundStatus && (
              <div className="flex w-full items-center gap-1.5 text-[10.5px] text-muted-foreground tabular-nums">
                <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
                <span className="min-w-0 truncate">{backgroundStatus}</span>
              </div>
            )}
          </button>
        </div>
      )}
    </>
  )

  return (
    <>
      {isExpandedDocked && (
        <aside className="flex h-full w-[232px] shrink-0 flex-col border-r border-border bg-surface-sunken">
          {renderExpanded(false)}
        </aside>
      )}

      {isRailDocked && (
        <aside className="flex h-full w-14 shrink-0 flex-col items-center border-r border-border bg-surface-sunken py-2.5">
          <div className="flex shrink-0 flex-col items-center gap-2">
            {ready && <ClubSwitcher variant="rail" />}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={mode === 'full' ? onToggleCollapse : onOpenDrawer}
                  aria-label={t.nav.expandSidebar}
                  className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
                >
                  <ChevronsRightIcon className="size-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{t.nav.expandSidebar}</TooltipContent>
            </Tooltip>
          </div>

          <div className="my-2 h-px w-7 shrink-0 bg-border" />

          <nav className="flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto">
            {SECTIONS.map((s) => {
              const Icon = SECTION_ICONS[s]
              const active = page.section === s
              return (
                <Tooltip key={s}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => onOpenSection(s)}
                      aria-label={t.nav.section[s]}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'relative flex size-10 items-center justify-center rounded-md transition-colors',
                        active
                          ? 'bg-info-soft text-info-text'
                          : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
                      )}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-r bg-primary"
                        />
                      )}
                      <Icon className="size-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{t.nav.section[s]}</TooltipContent>
                </Tooltip>
              )
            })}
          </nav>

          {ready && (
            <div className="mt-2 shrink-0 border-t border-border pt-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onQuickRefresh}
                    disabled={refreshing}
                    aria-label={t.nav.quickRefreshTitle}
                    className="relative flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-60"
                  >
                    {refreshing ? (
                      <RefreshCwIcon className="size-4 animate-spin text-primary" />
                    ) : (
                      <RefreshCwIcon className="size-4" />
                    )}
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute top-1 right-1 size-1.5 rounded-full',
                        refreshing || backgroundStatus ? 'animate-pulse bg-primary' : 'bg-success',
                      )}
                    />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {backgroundStatus
                    ? `${refreshing ? t.settings.refreshing : t.nav.quickRefresh} · ${backgroundStatus}`
                    : refreshing
                      ? t.settings.refreshing
                      : t.nav.quickRefreshTitle}
                </TooltipContent>
              </Tooltip>
            </div>
          )}
        </aside>
      )}

      {showDrawer && (
        <div className="fixed inset-0 z-50 flex">
          <div
            aria-hidden="true"
            onClick={onCloseDrawer}
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px] animate-in fade-in-0 duration-150"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={t.nav.subtitle}
            className="relative z-10 flex h-full w-[264px] max-w-[85vw] flex-col border-r border-border bg-surface-sunken shadow-2xl shadow-black/60 animate-in slide-in-from-left-4 duration-150"
          >
            {renderExpanded(true)}
          </aside>
        </div>
      )}
    </>
  )
}

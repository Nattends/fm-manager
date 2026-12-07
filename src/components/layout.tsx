import { ChevronDownIcon, ChevronUpIcon, FilterIcon, XIcon } from 'lucide-react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useIsCompactWidth, useVerticalSplit } from '@/lib/windowMode'
import { Button } from '@/components/ui/button'

/** En-tête de page : titre, compteur facultatif, contenu libre (filtres principaux) et actions à droite. */
export function PageHeader({ title, count, children, actions, className }: {
  title: string
  count?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('flex min-h-12 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-2 border-b border-border bg-card/30 px-3 py-2 lg:px-5', className)}>
      <h1 className="mr-1 flex items-center gap-2 text-base font-semibold tracking-tight text-slate-100 lg:text-[17px]">
        {title}
        {count !== undefined && (
          <span className="rounded-full bg-secondary/80 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-300 ring-1 ring-border">
            {count}
          </span>
        )}
      </h1>
      {children}
      {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Bouton d'ouverture/fermeture de la `FilterBar`, avec compteur de filtres actifs. */
export function FilterToggleButton({ open, onToggle, activeCount, label, title }: {
  open: boolean
  onToggle: () => void
  activeCount: number
  label: string
  title?: string
}) {
  const active = activeCount > 0
  return (
    <Button variant={active ? 'secondary' : 'outline'} size="sm" onClick={onToggle} title={title} aria-expanded={open}
      className={cn('h-8 gap-1.5', active && 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20')}>
      <FilterIcon className="size-3.5" />
      <span>{label}</span>
      {open ? <ChevronUpIcon className="size-3.5 opacity-70" /> : <ChevronDownIcon className="size-3.5 opacity-70" />}
    </Button>
  )
}

/** Barre secondaire repliable pour les filtres avancés (évite de surcharger `PageHeader` en 1080p vertical). */
export function FilterBar({ open, children, onReset, resetLabel, meta, className }: {
  open: boolean
  children: ReactNode
  onReset?: () => void
  resetLabel?: string
  meta?: ReactNode
  className?: string
}) {
  if (!open) return null
  return (
    <div className={cn('shrink-0 border-b border-border bg-card/50 px-3 py-2 lg:px-5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        {(meta || onReset) && (
          <div className="ml-auto flex items-center gap-3">
            {meta}
            {onReset && resetLabel && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-rose-300 hover:text-rose-200" onClick={onReset}>
                <XIcon className="size-3.5" />{resetLabel}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Bloc titré (carte) utilisé dans tous les écrans. */
export function Panel({ title, actions, children, className, bodyClassName }: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cn('min-w-0 overflow-hidden rounded-lg border border-border bg-card shadow-sm shadow-black/20', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/20 px-3.5 py-2">
          {title && <h2 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h2>}
          {actions}
        </div>
      )}
      <div className={cn('p-3.5', bodyClassName)}>{children}</div>
    </section>
  )
}

/** Petite statistique : libellé en petites capitales, valeur dessous. */
export function StatTile({ label, value, title, valueClassName, className }: {
  label: string
  value: ReactNode
  title?: string
  valueClassName?: string
  className?: string
}) {
  return (
    <div className={cn('min-w-0 rounded-md border border-border/60 bg-secondary/45 px-2 py-1.5 text-center', className)} title={title}>
      <div className="truncate text-[10px] font-medium tracking-wider text-muted-foreground uppercase">{label}</div>
      <div className={cn('text-sm font-semibold tabular-nums text-slate-100', valueClassName)}>{value}</div>
    </div>
  )
}

/** Libellé de section dans un formulaire ou une fiche. */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase', className)}>{children}</h3>
}

/** Barre de poignée visuelle pour redimensionner un panneau empilé verticalement. */
export function ResizeHandle({ onPointerDown, title, children }: {
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void
  title?: string
  /** Bouton posé sur la barre, à droite (fermeture du volet) : la barre est alors plus haute. */
  children?: ReactNode
}) {
  return (
    <div onPointerDown={onPointerDown} title={title} role="separator" aria-orientation="horizontal"
      className={cn('group relative flex shrink-0 cursor-row-resize items-center justify-center border-t border-border bg-card/90 transition-colors hover:bg-secondary/70',
        children ? 'h-8 border-b border-b-border/60' : 'h-3')}>
      <span className="h-1 w-12 rounded-full bg-slate-600 transition-colors group-hover:bg-emerald-400" />
      {children}
    </div>
  )
}

/**
 * Fiche détaillée liée à une liste, affichée seulement quand `open` (un joueur choisi), avec bouton de fermeture.
 * - Fenêtre large (`≥ xl` / 1280 px, ex. 1440p horizontal) : colonne fixe à droite (`26rem`).
 * - Fenêtre compacte / verticale (`< xl`, ex. 1080×1920 ou 1080×940) : volet inférieur pleine largeur, redimensionnable à la souris.
 * Le parent doit utiliser `flex flex-col xl:flex-row`.
 */
export function DetailPane({ open, onClose, closeLabel, resizeLabel, closeButton = true, widthClass = 'w-[26rem]', children }: {
  open: boolean
  onClose: () => void
  closeLabel: string
  resizeLabel?: string
  /** false quand le contenu a déjà son propre bouton de fermeture. */
  closeButton?: boolean
  /** Largeur de la colonne de droite (≥ xl), pour un contenu plus large qu'une fiche (tableau). */
  widthClass?: string
  children: ReactNode
}) {
  const compact = useIsCompactWidth()
  const { ratio, startResize } = useVerticalSplit('detailPane.height', 0.44, 0.24, 0.72)

  if (!open) return null

  if (compact) {
    return (
      <aside style={{ height: `${Math.round(ratio * 100)}%` }}
        className="@container flex min-h-[210px] w-full shrink-0 flex-col bg-card/85 shadow-[0_-8px_24px_-8px_rgba(0,0,0,0.6)]">
        {/* poignée et fermeture sur la même barre : le contenu garde toute la largeur (un bouton flottant la rognait) */}
        <ResizeHandle onPointerDown={startResize} title={resizeLabel}>
          {closeButton && (
            <button onClick={onClose} onPointerDown={(e) => e.stopPropagation()} title={closeLabel} aria-label={closeLabel}
              className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-slate-100">
              <XIcon className="size-4" />
            </button>
          )}
        </ResizeHandle>
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {children}
        </div>
      </aside>
    )
  }

  return (
    <aside className={cn('@container shrink-0 overflow-y-auto border-l border-border bg-card/40', widthClass)}>
      {closeButton && <div className="sticky top-0 z-10 flex justify-end p-1.5 pb-0">
        <button onClick={onClose} title={closeLabel} aria-label={closeLabel}
          className="rounded-md bg-card/90 p-1.5 text-muted-foreground hover:bg-secondary hover:text-slate-200">
          <XIcon className="size-4" />
        </button>
      </div>}
      {children}
    </aside>
  )
}

export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center text-sm text-muted-foreground">
      <p>{message}</p>
      {action}
    </div>
  )
}

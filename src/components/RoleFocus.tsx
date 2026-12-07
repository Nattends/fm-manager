import { PinIcon, XIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { RoleFocus } from '@/lib/useRoleFocus'
import { SectionTitle } from '@/components/layout'
import { RatingBadge, StatBar } from '@/components/ui'
import { attrColor } from '@/components/styles'
import { attributesOf, FIRST_SET_PIECE, type AttributeGroup } from '@/domain/attributes'
import type { BestRole } from '@/domain/rating'
import type { Attributes } from '@/domain/types'
import { useI18n } from '@/i18n'

/** Poids à partir duquel un attribut est « clé » pour un rôle (3 = clé, 5 = physique de la ligne, 1 = préférable). */
const KEY_WEIGHT = 3

/** Meilleurs rôles d'un joueur ; survol ou clic = attributs du rôle mis en évidence (et ses postes sur le mini-terrain). */
export function BestRoleList({ items, focus, title }: { items: BestRole[]; focus: RoleFocus; title?: string }) {
  const { t, roleName } = useI18n()
  return (
    <div className="min-w-0">
      <SectionTitle>{title ?? t.scouting.bestRoles}</SectionTitle>
      <div className="space-y-0.5" onPointerLeave={() => focus.hover(null)}>
        {items.map((b) => {
          const pinned = focus.pinned?.id === b.role.id
          return (
            <button key={b.role.id} type="button" title={t.player.focusRole}
              onPointerEnter={() => focus.hover(b.role)} onClick={() => focus.toggle(b.role)}
              className={cn('flex w-full items-center justify-between gap-2 rounded px-1.5 py-0.5 text-left text-[13px] transition-colors hover:bg-secondary/60',
                pinned && 'bg-emerald-500/10 ring-1 ring-emerald-500/40')}>
              <span className="flex min-w-0 items-center gap-1">
                {pinned && <PinIcon className="size-3 shrink-0 text-emerald-300" />}
                <span className={cn('truncate', pinned ? 'text-emerald-100' : 'text-slate-300')}>{roleName(b.role)}</span>
              </span>
              <RatingBadge rating={b.rating} size="sm" />
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** Grille des attributs par groupe ; avec un rôle mis en évidence, ses attributs clés ressortent et les autres s'estompent. */
export function AttributeGrid({ attributes, groups, focus, className }: {
  attributes: Attributes
  groups: AttributeGroup[]
  focus: RoleFocus
  className?: string
}) {
  const { t, roleName } = useI18n()
  const role = focus.focus
  return (
    <div className="space-y-2">
      {role && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 py-0.5 pr-1 pl-2 text-emerald-200 ring-1 ring-emerald-500/30">
            {roleName(role)}
            {focus.pinned?.id === role.id && (
              <button type="button" onClick={focus.clear} title={t.common.close} aria-label={t.common.close}
                className="rounded-full p-0.5 hover:bg-emerald-500/20"><XIcon className="size-3" /></button>
            )}
          </span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-emerald-400/70" />{t.player.keyAttribute}</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-emerald-400/25" />{t.player.preferredAttribute}</span>
        </div>
      )}
      <div className={className}>
        {groups.map((g) => (
          <div key={g}>
            <SectionTitle>{t.attributeGroups[g]}</SectionTitle>
            <div className="space-y-0.5">
              {attributesOf(g).map((a) => {
                const w = role ? (role.weights[a] ?? 0) : null
                return (
                  <div key={a} className={cn('grid grid-cols-[minmax(0,1fr)_3.25rem_1.5rem] items-center gap-2 rounded px-1.5 py-0.5 text-[13px] transition-[opacity,background-color]',
                    w === null && 'odd:bg-secondary/30',
                    w !== null && w >= KEY_WEIGHT && 'bg-emerald-500/20 ring-1 ring-emerald-500/40',
                    w !== null && w > 0 && w < KEY_WEIGHT && 'bg-emerald-500/[0.07]',
                    w === 0 && 'opacity-35',
                    // trait au-dessus des coups de pied arrêtés (sans élément en plus, pour garder l'alternance des lignes)
                    a === FIRST_SET_PIECE && 'relative mt-3 before:absolute before:inset-x-1.5 before:-top-[7px] before:border-t before:border-border')}>
                    <span className={cn('truncate', w !== null && w >= KEY_WEIGHT ? 'font-medium text-slate-50' : 'text-slate-300')}>{t.attributes[a]}</span>
                    <StatBar value={attributes[a]} max={20} kind="attr" className="h-1" />
                    <span className={cn('text-right font-semibold tabular-nums', attrColor(attributes[a]))}>{attributes[a] ?? '–'}</span>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

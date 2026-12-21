import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { FamiliarityTag, PositionChip } from '@/components/chips'
import { attrColor } from '@/components/styles'
import { keyAttributesAt, rateAtSlot, type LineupSlot } from '@/domain/lineup'
import type { RoleRating } from '@/domain/rating'
import type { Phase, Player } from '@/domain/types'
import { CompareRow } from './CompareRow'

/**
 * Comparaison affichée à côté du poste survolé par le joueur glissé quand il est occupé :
 * notes avec et sans ballon, note globale et attributs clés du poste, titulaire contre arrivant.
 */
export function ReplaceCompare({ phase, shown, ip, oop, incoming, swap }: {
  phase: Phase
  /** Poste dans la phase survolée. */
  shown: LineupSlot
  ip: LineupSlot
  oop: LineupSlot
  incoming: Player
  /** L'arrivant est titulaire ailleurs : les deux joueurs échangent leur place. */
  swap: boolean
}) {
  const { t, roleName } = useI18n()
  const current = shown.starter!.player
  const a = rateAtSlot(current, ip, oop)
  const b = rateAtSlot(incoming, ip, oop)
  const delta = Math.round((b.overall - a.overall) * 10) / 10
  const position = shown.slot.position
  const phases: Phase[] = [phase, phase === 'ip' ? 'oop' : 'ip']
  const score = (r: RoleRating) => (r.rated ? r.score.toFixed(0) : '—')
  const better = (x: number, y: number) => (x > y ? 'font-bold text-success-text' : x < y ? 'text-subtlest' : 'text-foreground')

  return (
    <div className="w-[22rem] overflow-hidden rounded-xl border border-border-strong bg-popover text-[12px] shadow-2xl">
      <div className="flex items-center gap-2 border-b border-border-strong bg-card px-3 py-2">
        <PositionChip position={position} />
        <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{roleName(shown.role)}</span>
        <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold', swap ? 'bg-info-soft text-info-text' : 'bg-warning-faint text-warning')}>
          {swap ? t.tactic.swap : t.tactic.compareReplace}
        </span>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 px-3 pt-3">
        {[current, null, incoming].map((p, i) => p === null ? (
          <span key={i} className="self-center text-[11px] text-subtlest">{t.tactic.versus}</span>
        ) : (
          <div key={p.id} className={cn('flex min-w-0 flex-col items-center gap-1 text-center text-foreground', i === 2 && 'text-warning')}>
            <span className="line-clamp-2 w-full font-semibold">{p.name}</span>
            <FamiliarityTag value={p.positions[position]} className="text-[11px]" />
          </div>
        ))}
      </div>

      <div className="mt-2 space-y-0.5 px-3">
        {phases.map((ph) => (
          <CompareRow key={ph} label={t.tactic.phase[ph]} left={score(a[ph])} right={score(b[ph])}
            leftClass={better(a[ph].score, b[ph].score)} rightClass={better(b[ph].score, a[ph].score)} />
        ))}
        <CompareRow label={t.tactic.compareOverall} left={a.overall.toFixed(0)} right={b.overall.toFixed(0)} strong
          leftClass={better(a.overall, b.overall)} rightClass={better(b.overall, a.overall)} />
      </div>

      <div className="mt-2 border-t border-border-strong px-3 pt-2 pb-1">
        <div className="mb-1 text-[10px] font-semibold tracking-wide text-subtlest uppercase">{t.tactic.compareAttributes}</div>
        {keyAttributesAt(ip, oop).map((attr) => {
          const x = current.attributes[attr]
          const y = incoming.attributes[attr]
          return (
            <CompareRow key={attr} label={t.attributes[attr]} left={x ?? '–'} right={y ?? '–'}
              leftClass={cn(attrColor(x), x !== undefined && y !== undefined && x > y && 'font-bold')}
              rightClass={cn(attrColor(y), x !== undefined && y !== undefined && y > x && 'font-bold')} />
          )
        })}
      </div>

      <div className={cn('px-3 py-2 text-center text-[12px] font-semibold',
        delta > 0 ? 'bg-success-soft/70 text-success-text' : delta < 0 ? 'bg-danger-faint/70 text-danger-text' : 'bg-card text-muted-foreground')}>
        {t.tactic.compareDelta(delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1))}
      </div>
    </div>
  )
}

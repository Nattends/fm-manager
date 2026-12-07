import { StarIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

/** Étoile d'ajout à la shortlist (ne déclenche pas la sélection de la ligne). */
export function ShortlistStar({ on, onToggle, className }: { on: boolean; onToggle: () => void; className?: string }) {
  const { t } = useI18n()
  const label = on ? t.scouting.shortlistRemove : t.scouting.shortlistAdd
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={on}
      onClick={(e) => { e.stopPropagation(); onToggle() }}
      className={cn('shrink-0 rounded p-0.5 text-slate-500 hover:text-amber-300', on && 'text-amber-300', className)}>
      <StarIcon className={cn('size-4', on && 'fill-current')} />
    </button>
  )
}

import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

/** Barre centrée sur la moyenne du poste : vers la droite (vert) quand le joueur fait mieux, vers la gauche (rouge) sinon. */
export function VersusMean({ value, mean, lowerBetter }: { value: number | null | undefined; mean: number | undefined; lowerBetter: boolean }) {
  const { t } = useI18n()
  if (value === null || value === undefined || !mean) return null
  const ratio = value / mean
  // écart relatif, borné à ±100 % (demi-barre)
  const gap = Math.max(-1, Math.min(1, (lowerBetter ? -1 : 1) * (ratio - 1)))
  const pct = Math.round((ratio - 1) * 100)
  return (
    <span className="relative block h-1.5 rounded-full bg-[#2C333A]" title={t.moneyball.versusMean(`${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct)} %`)}>
      <span className="absolute inset-y-[-2px] left-1/2 w-px bg-[#738496]" />
      <span className={cn('absolute inset-y-0 rounded-full', gap >= 0 ? 'left-1/2 bg-emerald-400' : 'right-1/2 bg-rose-400')}
        style={{ width: `${Math.abs(gap) * 50}%` }} />
    </span>
  )
}

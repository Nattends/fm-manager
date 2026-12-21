import { cn } from '@/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { RoleRating } from '@/domain/rating'
import type { Player } from '@/domain/types'
import { useI18n } from '@/i18n'
import { abilityColor, attrBarColor, matchRatingColor, scoreBarColor, scoreColor, scoreSolid } from './styles'

export function Stars({ value, className }: { value: number; className?: string }) {
  const full = Math.floor(value)
  const half = value - full >= 0.5
  return (
    <span className={cn('whitespace-nowrap text-warning', className)} title={`${value} / 5`}>
      {'★'.repeat(full)}
      {half && <span className="opacity-60">★</span>}
      <span className="text-border-strong">{'★'.repeat(5 - full - (half ? 1 : 0))}</span>
    </span>
  )
}

const RATING_SIZES = {
  sm: 'h-5 min-w-8 px-1 text-[11px]',
  md: 'h-6 min-w-10 px-1.5 text-xs',
  lg: 'h-8 min-w-12 px-2 text-base',
} as const

/** Note sur 100 d'un joueur dans un rôle : « — » si aucun attribut, « ~ » si partielle. */
export function RatingBadge({ rating, size = 'md', solid, className }: {
  rating: RoleRating
  size?: keyof typeof RATING_SIZES
  /** Fond plein (cartes du terrain) au lieu du fond translucide. */
  solid?: boolean
  className?: string
}) {
  const { t } = useI18n()
  const base = cn('inline-flex shrink-0 items-center justify-center rounded-[4px] font-semibold tabular-nums ring-1', RATING_SIZES[size], className)
  if (!rating.rated) {
    return <span title={t.rating.noData} className={cn(base, 'bg-surface-sunken/60 text-subtlest ring-border-strong')}>—</span>
  }
  const title = rating.estimated
    ? t.rating.estimated(Math.round(rating.coverage * 100), rating.average)
    : t.rating.detail(rating.average, rating.familiarityFactor.toFixed(2))
  return (
    <span title={title} className={cn(base, solid ? scoreSolid(rating.score) : scoreColor(rating.score), solid && 'font-bold shadow-md')}>
      {rating.score.toFixed(0)}
      {rating.estimated && <span className="ml-0.5 opacity-70">~</span>}
    </span>
  )
}

/** Note moyenne en match de la saison (lue dans la sauvegarde FM), « – » sans match noté. */
export function AvgRating({ value, matches, className }: { value: number | null | undefined; matches?: number | null; className?: string }) {
  const { t, lang } = useI18n()
  if (value === null || value === undefined) {
    return <span className={cn('text-subtlest tabular-nums', className)} title={t.rating.avgNone}>–</span>
  }
  return (
    <span title={t.rating.avgTitle(matches ?? 0)}
      className={cn('inline-flex shrink-0 items-center justify-center rounded-[4px] px-1 font-semibold tabular-nums ring-1', matchRatingColor(value), className)}>
      {value.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
    </span>
  )
}

/** Capacité actuelle ou potentielle (1-200) lue dans la sauvegarde ; « – » si inconnue. */
export function Ability({ value, kind, className }: { value: number | null | undefined; kind: 'ca' | 'pa'; className?: string }) {
  const { t } = useI18n()
  if (value === null || value === undefined) {
    return <span className={cn('text-subtlest tabular-nums', className)} title={t.player.abilityNone}>–</span>
  }
  return (
    <span title={kind === 'ca' ? t.player.caTitle : t.player.paTitle}
      className={cn('inline-flex shrink-0 items-center justify-center rounded-[4px] px-1 font-semibold tabular-nums ring-1', abilityColor(value), className)}>
      {value}
    </span>
  )
}

const ABILITY_FLOORS = [60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190] as const
const ALL_CAP = 'all'

/** Sélecteur de minimum CA / PA par tranches de 10 (≥ 60 … ≥ 190). */
export function AbilityMinSelect({ label, title, value, onChange, className }: {
  label: string
  title?: string
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <Select value={value || ALL_CAP} onValueChange={(v) => onChange(v === ALL_CAP ? '' : v)}>
      <SelectTrigger size="sm" className={cn('h-8 w-28', className)} title={title}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_CAP}>{label}: All</SelectItem>
        {ABILITY_FLOORS.map((floor) => (
          <SelectItem key={floor} value={String(floor)}>{label} ≥ {floor}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Mini barre de progression visuelle (style Data / Analytics) pour un attribut (1-20) ou une note (0-100). */
export function StatBar({ value, max = 20, kind = 'attr', className }: {
  value: number | undefined | null
  max?: number
  kind?: 'attr' | 'score'
  className?: string
}) {
  const pct = value == null ? 0 : Math.max(0, Math.min(100, (value / max) * 100))
  const fill = kind === 'score'
    ? (value == null ? 'bg-border-strong' : scoreBarColor(value))
    : attrBarColor(value ?? undefined)
  return (
    <span className={cn('block h-1.5 overflow-hidden rounded-full bg-surface-sunken', className)} aria-hidden>
      <span className={cn('block h-full rounded-full transition-[width]', fill)} style={{ width: `${pct}%` }} />
    </span>
  )
}

/** Photo du joueur, ou silhouette « joueur inconnu » s'il n'en a pas (joueur généré, introuvable…). */
export function PlayerAvatar({ player, size = 32, className }: {
  player: Pick<Player, 'name' | 'photo' | 'photoLookup'>
  size?: number
  className?: string
}) {
  const { t } = useI18n()
  const pending = !player.photo && player.photoLookup !== player.name
  const style = { width: size, height: size }
  if (player.photo) {
    return (
      <img src={player.photo} alt={player.name} style={style} draggable={false}
        className={cn('shrink-0 rounded-full bg-popover object-cover object-top ring-1 ring-border-strong', className)} />
    )
  }
  return (
    <span style={style} title={pending ? t.photo.searching : t.photo.unknown}
      className={cn('inline-flex shrink-0 items-end justify-center overflow-hidden rounded-full bg-popover ring-1 ring-border-strong', pending && 'animate-pulse', className)}>
      <svg viewBox="0 0 24 24" className="h-[85%] w-[85%] text-subtlest" fill="currentColor" aria-hidden>
        <circle cx="12" cy="9" r="4.5" />
        <path d="M3 24c0-5 4-8.5 9-8.5s9 3.5 9 8.5z" />
      </svg>
    </span>
  )
}

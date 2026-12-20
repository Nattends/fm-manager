import { ArrowRightIcon, ShieldIcon } from 'lucide-react'
import { useClubLogo } from '@/lib/clubLogos'
import { useLogoStyle, type LogoStyle } from '@/lib/logoStyle'
import { cn } from '@/lib/utils'
import type { Player } from '@/domain/types'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

/** Traitement qui garde les écussons sombres (Tottenham…) lisibles sur le fond sombre. */
const LOGO_FILTERS: Partial<Record<LogoStyle, string>> = {
  halo: 'drop-shadow(0 0 1.5px rgba(255,255,255,.75)) drop-shadow(0 0 4px rgba(255,255,255,.35))',
  outline: 'drop-shadow(1px 0 0 #cbd5e1) drop-shadow(-1px 0 0 #cbd5e1) drop-shadow(0 1px 0 #cbd5e1) drop-shadow(0 -1px 0 #cbd5e1)',
}

/** Logo d'un club (cherché sur Transfermarkt d'après son nom, puis gardé en cache), écusson neutre sinon. */
export function ClubLogo({ name, size = 18, className, variant }: {
  name: string
  size?: number
  className?: string
  /** Style imposé (aperçu des réglages) ; sinon celui choisi dans Settings. */
  variant?: LogoStyle
}) {
  const chosen = useLogoStyle()
  const style = variant ?? chosen
  const logo = useClubLogo(name)
  if (logo && style === 'chip') {
    return (
      <span title={name} className={cn('inline-flex shrink-0 items-center justify-center rounded-md bg-slate-100 shadow-sm ring-1 ring-black/10', className)}
        style={{ width: size, height: size, padding: Math.max(1, Math.round(size * 0.1)) }}>
        <img src={logo} alt="" className="h-full w-full object-contain" />
      </span>
    )
  }
  if (logo) {
    return (
      <img src={logo} alt="" title={name} className={cn('shrink-0 object-contain', className)}
        style={{ width: size, height: size, filter: LOGO_FILTERS[style] }} />
    )
  }
  return (
    <ShieldIcon className={cn('shrink-0 text-slate-600', logo === undefined && name.trim() && 'animate-pulse', className)}
      style={{ width: size, height: size }} aria-label={name} />
  )
}

/**
 * Club d'un joueur : logo et nom de son club ; pour un joueur prêté, logo de son club
 * puis logo et nom du club qui l'accueille.
 */
export function PlayerClub({ player, size = 18, className, onOwnerClick, onDestinationClick }: {
  player: Player
  size?: number
  className?: string
  /** Ouvre l'effectif du club propriétaire suivi. */
  onOwnerClick?: () => void
  /** Ouvre l'effectif FM du club qui accueille le joueur prêté. */
  onDestinationClick?: () => void
}) {
  const { clubs } = useStore()
  const { t } = useI18n()
  const owner = clubs.find((c) => c.id === player.clubId)?.name ?? ''
  const destination = player.club || t.player.onLoan
  const ownerLabel = `${owner} — ${t.leagues.showSquad}`
  const destinationLabel = `${destination} — ${t.leagues.showSquad}`
  const linkClass = 'rounded text-left transition-colors hover:text-[#85B8FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#579DFF]'
  if (player.onLoan) {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={`${owner} → ${t.player.loanedTo(player.club)}`}>
        {onOwnerClick ? (
          <button type="button" onClick={onOwnerClick} title={ownerLabel} aria-label={ownerLabel}
            className={cn('inline-flex shrink-0 items-center', linkClass)}>
            <ClubLogo name={owner} size={size} />
          </button>
        ) : <ClubLogo name={owner} size={size} />}
        <ArrowRightIcon className="size-3 shrink-0 text-cyan-400" />
        {onDestinationClick && player.club.trim() ? (
          <button type="button" onClick={onDestinationClick} title={destinationLabel} aria-label={destinationLabel}
            className={cn('group inline-flex min-w-0 items-center gap-1.5', linkClass)}>
            <ClubLogo name={player.club} size={size} />
            <span className="truncate text-cyan-200 transition-colors group-hover:text-[#85B8FF]">{destination}</span>
          </button>
        ) : (
          <>
            <ClubLogo name={player.club} size={size} />
            <span className="truncate text-cyan-200">{destination}</span>
          </>
        )}
      </span>
    )
  }
  const content = (
    <>
      <ClubLogo name={owner} size={size} />
      <span className="truncate">{owner}</span>
    </>
  )
  if (onOwnerClick) {
    return (
      <button type="button" onClick={onOwnerClick} title={ownerLabel} aria-label={ownerLabel}
        className={cn('inline-flex min-w-0 items-center gap-1.5', linkClass, className)}>
        {content}
      </button>
    )
  }
  return <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)}>{content}</span>
}

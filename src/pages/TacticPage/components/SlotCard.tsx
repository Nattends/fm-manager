import { useDraggable, useDroppable } from '@dnd-kit/core'
import { GripVerticalIcon, LockIcon, LockOpenIcon, XIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FamiliarityTag } from '@/components/chips'
import { Nationality } from '@/components/Nationality'
import { RolePicker } from '@/components/RolePicker'
import { AvgRating, StatBar } from '@/components/ui'
import { LINE_COLORS, lineColorOf, scoreText } from '@/components/styles'
import type { LineupSlot } from '@/domain/lineup'
import type { Cell } from '@/domain/pitch'
import type { Phase, RoleDefinition } from '@/domain/types'
import { LINE_TOP_ACCENT, SLOT_PREFIX, pitchPoint, type DragData } from '../types'
import { DraggablePlayer } from './DraggablePlayer'

/**
 * Carte de poste de moins de 10rem de large (écran vertical, surtout avec les deux terrains côte à côte) :
 * le rôle passe sur sa propre ligne pour garder toute la largeur.
 */
const NARROW = {
  bar: '@max-[10rem]:flex-wrap @max-[10rem]:gap-y-0.5',
  role: '@max-[10rem]:order-last @max-[10rem]:basis-full',
}

/**
 * Taille du texte d'une carte, proportionnelle au terrain (cqh / cqw : zone du terrain) : l'écart entre deux lignes
 * du terrain vaut 16 % de sa hauteur et une carte fait environ 8 lignes de texte, elle tient donc toujours
 * dans sa ligne, en paysage comme en portrait ; la largeur (19 % du terrain) la limite aussi.
 * Tout le contenu de la carte est en em.
 */
function cardFont(big: boolean): string {
  return `clamp(9px, min(1.75cqh, 2.3cqw), ${big ? 17 : 14}px)`
}

export function SlotCard({ phase, slot, cells, oopRole, roles, starterIds, big, acceptsPlayers, onRole, onPin, onRemove, onInstructions, onOpen }: {
  phase: Phase
  slot: LineupSlot
  /** Cases de toute l'équipe dans cette phase. */
  cells: readonly Cell[]
  /** Vue combinée : rôle sans ballon du poste (affiché s'il diffère du rôle avec ballon). */
  oopRole?: RoleDefinition
  roles: RoleDefinition[]
  starterIds: Set<number>
  /** Grande vue : cartes agrandies. */
  big: boolean
  /** Faux pendant le déplacement d'une carte : seules les cases de la grille sont des cibles. */
  acceptsPlayers: boolean
  onRole: (id: string) => void
  /** Verrouille / déverrouille le poste (même case avec et sans ballon). */
  onPin: () => void
  /** Retire le titulaire du poste (sans l'écarter). */
  onRemove: () => void
  /** Ouvre l'édition des consignes individuelles du poste. */
  onInstructions: () => void
  onOpen: (playerId: number) => void
}) {
  const { t, roleName } = useI18n()
  const { setNodeRef, isOver, active } = useDroppable({ id: `${SLOT_PREFIX}${phase}:${slot.slot.id}`, disabled: !acceptsPlayers })
  const position = slot.slot.position
  const isGk = position === 'GK'
  const {
    setNodeRef: setHandleRef, listeners: handleListeners, attributes: handleAttributes, isDragging: cardDragging,
  } = useDraggable({ id: `card-${phase}-${slot.slot.id}`, data: { kind: 'card', slotId: slot.slot.id, phase } satisfies DragData, disabled: isGk })

  const starter = slot.starter
  // Survol par un joueur : échange s'il est titulaire, sinon il remplace le titulaire (qui sort du XI).
  const hovering = isOver ? (active?.data.current as DragData | undefined) : undefined
  const dropHint = hovering?.kind === 'player' && starter && hovering.playerId !== starter.player.id
    ? (starterIds.has(hovering.playerId) ? t.tactic.swap : t.tactic.replace(starter.player.name))
    : null
  const fam = starter?.player.positions[position]
  const backup = slot.backups[0]
  const lineKey = lineColorOf(position)
  const line = LINE_COLORS[lineKey]
  const piList = slot.tacticSlot.instructions ?? []
  const hasFooter = Boolean(backup) || piList.length > 0
  // Pas de photo dans l'écran Tactique : la note précède le nom, qui prend toute la largeur de la carte.
  const s = { bar: 'text-[0.82em]', name: 'text-[0.98em]', meta: 'text-[0.79em]', body: 'px-[0.45em] py-[0.25em]' }

  return (
    <div ref={setNodeRef} data-slot={`${phase}:${slot.slot.id}`} style={{ ...pitchPoint(slot.slot.x, slot.slot.y), fontSize: cardFont(big) }}
      className={cn(
        // 19 % de large : 5 cartes tiennent côte à côte sur une ligne ; carte Atlassian Dark surélevée
        '@container absolute z-10 w-[19%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border bg-card/95 shadow-lg shadow-black/40 backdrop-blur-sm transition',
        isOver ? 'scale-105 border-warning ring-2 ring-warning/40' : 'border-border-strong hover:border-subtlest',
        cardDragging && 'opacity-30',
      )}>
      {/* Barre d'accent supérieure 3px selon la ligne (GK / DEF / MID / ATT) */}
      <div className={cn('h-[3px] w-full', LINE_TOP_ACCENT[lineKey])} />

      {/* En-tête sombre épuré : lozenge de poste (poignée de déplacement), sélecteur de rôle, verrou */}
      <div className={cn('flex items-center gap-[0.3em] px-[0.4em] pt-[0.35em] pb-[0.15em]', NARROW.bar, s.bar)}>
        <span ref={setHandleRef} {...handleListeners} {...handleAttributes}
          title={isGk ? undefined : t.tactic.dragCard}
          className={cn(
            'flex h-[1.65em] shrink-0 touch-none items-center rounded-[4px] px-[0.35em] font-bold',
            line.soft,
            !isGk && 'cursor-grab hover:brightness-115',
          )}>
          {!isGk && <GripVerticalIcon className="-ml-0.5 size-[1.05em] opacity-75" />}
          {t.positions[position]}
        </span>
        <RolePicker roles={roles} value={slot.shape.roleId} current={slot.role} position={position} phase={phase} cell={slot.shape} cells={cells} player={slot.starter?.player} onChange={onRole}
          className={cn('h-[1.65em] flex-1 font-medium text-muted-foreground hover:bg-secondary hover:text-foreground', NARROW.role)} />
        <button onClick={onPin} onPointerDown={(e) => e.stopPropagation()}
          title={slot.tacticSlot.pinned ? t.tactic.unpinTitle : t.tactic.pinTitle}
          aria-label={slot.tacticSlot.pinned ? t.tactic.unpinTitle : t.tactic.pinTitle}
          className={cn(
            'flex h-[1.65em] shrink-0 items-center rounded px-[0.28em] transition-opacity hover:bg-secondary',
            slot.tacticSlot.pinned ? 'bg-info-soft text-info-text opacity-100' : 'text-muted-foreground opacity-45 hover:opacity-100',
          )}>
          {slot.tacticSlot.pinned ? <LockIcon className="size-[1.05em]" /> : <LockOpenIcon className="size-[1.05em]" />}
        </button>
      </div>

      {starter ? (
        <DraggablePlayer id={`xi-${phase}-${slot.slot.id}`} playerId={starter.player.id}>
          <div className={cn('group/body relative cursor-grab', s.body)} onClick={() => onOpen(starter.player.id)}
            role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(starter.player.id) } }}>
            <div className="flex items-start gap-[0.35em]">
              <div className={cn('line-clamp-2 min-w-0 leading-tight font-semibold [overflow-wrap:anywhere] text-foreground hover:underline', s.name)} title={starter.player.name}>
                {starter.player.name}
              </div>
            </div>
            <div className={cn('mt-[0.2em] truncate text-muted-foreground', s.meta)} title={t.tactic.familiarityAt(t.positions[position])}>
              {/* note moyenne en match de la saison, en tête : visible même quand la ligne est tronquée */}
              {starter.player.avgRating != null && (
                <><AvgRating value={starter.player.avgRating} matches={starter.player.ratedMatches} className="px-[0.25em] text-[0.95em]" />{' · '}</>
              )}
              {t.player.ageValue(starter.player.age)}
              {starter.player.nationality.trim() && <> · <Nationality value={starter.player.nationality} flagOnly /></>}
              {' · '}<FamiliarityTag value={fam} />
            </div>
            {starter.rating.rated && (
              <StatBar value={starter.rating.score} max={100} kind="score" className="mt-[0.28em] h-[0.22em]" />
            )}
            {/* « retirer du XI » au survol, pour laisser toute la place au nom */}
            <Tooltip>
              <TooltipTrigger asChild>
                <button onClick={(e) => { e.stopPropagation(); onRemove() }} onPointerDown={(e) => e.stopPropagation()}
                  aria-label={t.tactic.removeFromXi}
                  className="absolute top-0.5 right-0.5 rounded bg-card/95 p-0.5 text-subtlest opacity-0 transition group-hover/body:opacity-100 hover:bg-danger-faint hover:text-danger-text focus-visible:opacity-100">
                  <XIcon className="size-[1.05em]" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t.tactic.removeFromXi}</TooltipContent>
            </Tooltip>
          </div>
        </DraggablePlayer>
      ) : (
        <div className={cn('text-subtlest', s.body, s.meta)}>{t.tactic.dropHere}</div>
      )}

      {dropHint && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 truncate bg-warning px-[0.5em] py-[0.15em] text-center text-[0.85em] font-semibold text-background">
          {dropHint}
        </div>
      )}

      {/* Vue combinée : rôle sans ballon quand il change */}
      {oopRole && oopRole.id !== slot.role.id && (
        <div className={cn('truncate border-t border-teal/20 bg-teal-soft/75 px-[0.45em] py-[0.15em] text-teal-text', s.meta)}
          title={`${t.tactic.phase.oop} : ${roleName(oopRole)}`}>
          <span className="opacity-75">{t.tactic.oopShort}</span> {roleName(oopRole)}
        </div>
      )}

      {/* Pied unifié : doublure à gauche + pastille compacte « N PI » cliquable à droite */}
      {hasFooter && (
        <div className={cn('flex items-center gap-[0.35em] border-t border-border bg-surface-sunken/65 px-[0.45em] py-[0.18em] text-muted-foreground', s.meta)}>
          {backup ? (
            <div className="flex min-w-0 flex-1 items-center gap-[0.3em]" title={`${backup.player.name} — ${t.tactic.nextBackup}`}>
              <span className="text-subtlest">↳</span>
              <span className="min-w-0 flex-1 truncate">{backup.player.name}</span>
              <span className={cn('shrink-0 font-semibold tabular-nums', backup.rating.rated ? scoreText(backup.rating.score) : 'text-subtlest')}>
                {backup.rating.rated ? backup.rating.score.toFixed(0) : '—'}
              </span>
            </div>
          ) : (
            <span className="flex-1" />
          )}
          {piList.length > 0 && (
            <button type="button" onClick={onInstructions} onPointerDown={(e) => e.stopPropagation()}
              title={`${piList.map((k) => t.tactic.playerInstructions[k]).join(' · ')} — ${t.tactic.piClickHint}`}
              className="shrink-0 rounded-[3px] bg-success-soft px-[0.35em] py-[0.05em] text-[0.92em] font-semibold text-success-text transition-colors hover:bg-success-soft/80">
              {t.tactic.piBadge(piList.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

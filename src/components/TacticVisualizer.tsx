import { Grid3x3Icon, MoveUpRightIcon, RulerIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { LINE_COLORS, lineColorOf, scoreText, type LineColorKey } from '@/components/styles'

/** Couleur d'accent de 2.5px par ligne sur les jetons du visualiseur (Atlassian Dark). */
const TOKEN_TOP_ACCENT: Record<LineColorKey, string> = {
  goalkeeper: 'bg-warning',
  defence: 'bg-primary',
  midfield: 'bg-success',
  attack: 'bg-destructive',
}
import type { Lineup } from '@/domain/lineup'
import {
  PITCH_ZONES,
  clampBall,
  computeDynamicPositions,
  type BallPosition,
  type PitchZone,
} from '@/domain/pitchVisualizer'
import { DEFAULT_TEAM_INSTRUCTIONS, normalizeTacticInstructions, type TacticInstructions } from '@/domain/tacticInstructions'
import type { Phase, TacticSlot } from '@/domain/types'
import { useI18n } from '@/i18n'
import { roleInitials, useRoleAbbrevs } from '@/lib/roleAbbrev'
import { cn } from '@/lib/utils'

/** Largeur / hauteur maximale du terrain, identique à `TacticPage`. */
const PITCH_RATIO = 1.25

/** Seuil de déplacement (px) en dessous duquel un appui sur une zone est traité comme un clic de centrage. */
const CLICK_THRESHOLD_PX = 6

/** Dernier mot du nom pour garder des repères compacts sur le terrain. */
function lastName(name: string): string {
  const parts = name.trim().split(/\s+/)
  return parts[parts.length - 1] ?? name
}

/** Position d'un point du terrain en % CSS. */
function pitchPoint(x: number, y: number): { left: string; top: string } {
  return { left: `${x}%`, top: `${y}%` }
}

/** Description qualitative de la hauteur d'une ligne horizontale (0 = haut adverse, 100 = propre but). */
function lineHeightKind(y: number): 'high' | 'mid' | 'deep' {
  if (y < 46) return 'high'
  if (y > 68) return 'deep'
  return 'mid'
}

export interface TacticVisualizerProps {
  slots: TacticSlot[]
  lineups: Record<Phase, Lineup>
  instructions?: TacticInstructions
  phase: Phase
  onPhaseChange: (phase: Phase) => void
  big: boolean
  onOpen: (playerId: number) => void
}

/**
 * Visualiseur tactique dynamique : déplace les joueurs en temps réel selon la phase (avec / sans ballon),
 * la position du ballon (clic sur une zone 3×3 ou glisser libre), les rôles FM26/27 et les consignes.
 */
export function TacticVisualizer({
  slots,
  lineups,
  instructions,
  phase,
  onPhaseChange,
  big,
  onOpen,
}: TacticVisualizerProps) {
  const { t, roleName } = useI18n()
  const abbrevs = useRoleAbbrevs()
  const vt = t.tactic.visualizerOverlay

  const [ball, setBall] = useState<BallPosition>({ x: 50, y: 50 })
  const [dragging, setDragging] = useState(false)
  const [showZones, setShowZones] = useState(true)
  const [showVectors, setShowVectors] = useState(true)
  const [showLines, setShowLines] = useState(true)
  const [hoverZoneId, setHoverZoneId] = useState<string | null>(null)

  const areaRef = useRef<HTMLDivElement>(null)
  const pitchRef = useRef<HTMLDivElement>(null)
  const dragStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setArea({ w: entry.contentRect.width, h: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const ratio = area && area.h > 0 ? Math.min(PITCH_RATIO, area.w / area.h) : PITCH_RATIO

  const normalized = useMemo(
    () => (instructions ? normalizeTacticInstructions(instructions) : undefined),
    [instructions],
  )
  const team = normalized?.team ?? DEFAULT_TEAM_INSTRUCTIONS

  const snapshot = useMemo(
    () => computeDynamicPositions(slots, phase, ball, normalized),
    [slots, phase, ball, normalized],
  )

  const activeLineup = lineups[phase]
  const otherPhase: Phase = phase === 'ip' ? 'oop' : 'ip'
  const otherLineup = lineups[otherPhase]
  const lineupBySlot = useMemo(
    () => new Map(activeLineup.slots.map((s) => [s.slot.id, s])),
    [activeLineup],
  )
  const otherBySlot = useMemo(
    () => new Map(otherLineup.slots.map((s) => [s.slot.id, s])),
    [otherLineup],
  )

  const isIp = phase === 'ip'
  const thirdLabels = isIp ? vt.thirdsIp : vt.thirdsOop
  const activeZoneLabel = `${thirdLabels[snapshot.metrics.third]} · ${vt.lanes[snapshot.metrics.lane]}`
  const activeZoneId = `${snapshot.metrics.third}-${snapshot.metrics.lane}`

  const ballFromEvent = (clientX: number, clientY: number): BallPosition | null => {
    const el = pitchRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return clampBall({
      x: ((clientX - rect.left) / rect.width) * 100,
      y: ((clientY - rect.top) / rect.height) * 100,
    })
  }

  const onPitchPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStartRef.current = { x: e.clientX, y: e.clientY, moved: false }
    setDragging(true)
    const next = ballFromEvent(e.clientX, e.clientY)
    if (next) setBall(next)
  }

  const onPitchPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) {
      if (showZones) {
        const pt = ballFromEvent(e.clientX, e.clientY)
        if (pt) {
          const z = PITCH_ZONES.find((zone) => {
            const left = zone.lane === 'left' ? 0 : zone.lane === 'centre' ? 33.33 : 66.67
            const right = zone.lane === 'left' ? 33.33 : zone.lane === 'centre' ? 66.67 : 100
            const top = zone.third === 'attacking' ? 0 : zone.third === 'middle' ? 33.33 : 66.67
            const bottom = zone.third === 'attacking' ? 33.33 : zone.third === 'middle' ? 66.67 : 100
            return pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom
          })
          setHoverZoneId(z?.id ?? null)
        }
      }
      return
    }
    const dist = Math.hypot(e.clientX - dragStartRef.current.x, e.clientY - dragStartRef.current.y)
    if (dist >= CLICK_THRESHOLD_PX) dragStartRef.current.moved = true
    const next = ballFromEvent(e.clientX, e.clientY)
    if (next) setBall(next)
  }

  const endPitchPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return
    const { moved } = dragStartRef.current
    dragStartRef.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    // Simple clic avec la grille active : aimante proprement le ballon au centre de la zone cliquée.
    if (!moved && showZones) {
      const pt = ballFromEvent(e.clientX, e.clientY)
      if (pt) {
        const zone = findZoneAt(pt)
        if (zone) setBall({ x: zone.x, y: zone.y })
      }
    }
  }

  const defHeightLabel = lineHeightKind(snapshot.metrics.defensiveLineY)
  const heightText = {
    high: vt.heightHigh,
    mid: vt.heightMid,
    deep: vt.heightDeep,
  }
  const tokenSize = big ? 'clamp(9.5px, min(1.55cqh, 2.05cqw), 14px)' : 'clamp(8.5px, min(1.4cqh, 1.9cqw), 12.5px)'
  const moveClass = dragging ? 'transition-none' : 'transition-[left,top] duration-200 ease-out'
  const lineMoveClass = dragging ? 'transition-none' : 'transition-[top] duration-200 ease-out'

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {/* Bandeau compact de contrôles au-dessus du terrain */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-surface-sunken px-2.5 py-1.5">
        {/* Sélecteur segmenté IP / OOP */}
        <div className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-background p-0.5">
          <button
            type="button"
            onClick={() => onPhaseChange('ip')}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
              isIp ? 'bg-success-soft text-success-text ring-1 ring-success-line' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
            )}>
            {t.tactic.phase.ip}
          </button>
          <button
            type="button"
            onClick={() => onPhaseChange('oop')}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
              !isIp ? 'bg-teal-soft text-teal-text ring-1 ring-teal-line' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
            )}>
            {t.tactic.phase.oop}
          </button>
        </div>

        {/* Badge de la zone active */}
        <span className={cn(
          'inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1',
          isIp
            ? 'bg-success-soft text-success-text ring-success-line'
            : 'bg-teal-soft text-teal-text ring-teal-line',
        )}>
          {activeZoneLabel}
        </span>

        {/* Calques visuels */}
        <div className="inline-flex items-center gap-1">
          <OverlayToggle
            active={showZones}
            phase={phase}
            title={vt.zonesTitle}
            onClick={() => setShowZones((v) => !v)}>
            <Grid3x3Icon className="size-3.5" />
            <span>{vt.zones}</span>
          </OverlayToggle>
          <OverlayToggle
            active={showVectors}
            phase={phase}
            title={vt.vectorsTitle}
            onClick={() => setShowVectors((v) => !v)}>
            <MoveUpRightIcon className="size-3.5" />
            <span>{vt.vectors}</span>
          </OverlayToggle>
          <OverlayToggle
            active={showLines}
            phase={phase}
            title={vt.linesTitle}
            onClick={() => setShowLines((v) => !v)}>
            <RulerIcon className="size-3.5" />
            <span>{vt.lines}</span>
          </OverlayToggle>
        </div>
      </div>

      {/* Zone de terrain vertical pleine hauteur */}
      <div ref={areaRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center" style={{ containerType: 'size' }}>
        <div
          ref={pitchRef}
          onPointerDown={onPitchPointerDown}
          onPointerMove={onPitchPointerMove}
          onPointerUp={endPitchPointer}
          onPointerCancel={endPitchPointer}
          onPointerLeave={() => setHoverZoneId(null)}
          aria-label={vt.hint}
          className={cn(
            'relative touch-none overflow-hidden rounded-xl shadow-2xl shadow-black/50 ring-1 select-none',
            isIp ? 'ring-success-line' : 'ring-teal-line',
            dragging ? 'cursor-grabbing' : 'cursor-crosshair',
          )}
          style={{
            height: '100cqh',
            width: `min(100cqw, ${PITCH_RATIO * 100}cqh)`,
            background: isIp
              ? 'radial-gradient(ellipse at center, rgba(126, 226, 184, 0.05) 0%, rgba(0, 0, 0, 0.38) 100%), repeating-linear-gradient(180deg, #163529 0 10%, #193C2E 10% 20%)'
              : 'radial-gradient(ellipse at center, rgba(157, 217, 238, 0.05) 0%, rgba(0, 0, 0, 0.40) 100%), repeating-linear-gradient(180deg, #152E38 0 10%, #183642 10% 20%)',
          }}>
          <PitchLines ratio={ratio} />

          {/* Grille cliquable 3×3 des zones tactiques */}
          {showZones && (
            <div className="pointer-events-none absolute inset-0 z-[2] grid grid-cols-3 grid-rows-3">
              {PITCH_ZONES.map((zone) => {
                const isActive = zone.id === activeZoneId
                const isHovered = !dragging && hoverZoneId === zone.id
                return (
                  <div
                    key={zone.id}
                    aria-label={vt.zoneAria(thirdLabels[zone.third], vt.lanes[zone.lane])}
                    className={cn(
                      'flex flex-col items-start justify-start border border-white/8 p-1.5 transition-colors',
                      isActive && (isIp ? 'bg-success/12 border-success/35' : 'bg-teal/12 border-teal/35'),
                      !isActive && isHovered && 'bg-white/5',
                    )}>
                    <span className={cn(
                      'rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-wide uppercase backdrop-blur-[2px]',
                      isActive
                        ? (isIp ? 'bg-success-soft/90 text-success-text ring-1 ring-success/40' : 'bg-teal-soft/90 text-teal-text ring-1 ring-teal/40')
                        : 'bg-black/25 text-muted-foreground/70',
                    )}>
                      {thirdLabels[zone.third]} · {vt.lanes[zone.lane]}
                    </span>
                  </div>
                )
              })}
            </div>
          )}

          {/* Lignes horizontales du bloc (défensive & engagement) */}
          {showLines && (
            <>
              <div
                style={{ top: `${snapshot.metrics.engagementLineY}%` }}
                className={cn('pointer-events-none absolute inset-x-0 z-[3] border-t border-dashed', lineMoveClass, isIp ? 'border-success/65' : 'border-warning/70')}>
                <span className={cn(
                  'absolute top-0.5 right-1.5 rounded px-1 py-0 text-[9px] font-bold tracking-wider uppercase',
                  isIp ? 'bg-success-soft/90 text-success-text' : 'bg-warning-faint/95 text-warning',
                )}>
                  {vt.lineLabelEng}
                </span>
              </div>
              <div
                style={{ top: `${snapshot.metrics.defensiveLineY}%` }}
                className={cn('pointer-events-none absolute inset-x-0 z-[3] border-t border-dashed', lineMoveClass, isIp ? 'border-teal/70' : 'border-teal-text/80')}>
                <span className="absolute right-1.5 bottom-0.5 rounded bg-teal-soft/92 px-1 py-0 text-[9px] font-bold tracking-wider text-teal-text uppercase">
                  {vt.lineLabelDef}
                </span>
              </div>
            </>
          )}

          {/* Flèches de déplacement et positions de base (fantômes) */}
          {showVectors && (
            <>
              <svg className="pointer-events-none absolute inset-0 z-[4] h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                <defs>
                  <marker
                    id={`viz-arrow-${phase}`}
                    viewBox="0 0 6 6"
                    refX="5"
                    refY="3"
                    markerWidth="4.5"
                    markerHeight="4.5"
                    orient="auto-start-reverse">
                    <path
                      d="M 0 0 L 6 3 L 0 6 z"
                      fill={isIp ? 'rgba(126, 226, 184, 0.78)' : 'rgba(157, 217, 238, 0.8)'}
                    />
                  </marker>
                </defs>
                {snapshot.players.map((p) => {
                  if (p.shiftDistance < 1.8) return null
                  return (
                    <line
                      key={p.slotId}
                      x1={p.baseX}
                      y1={p.baseY}
                      x2={p.x}
                      y2={p.y}
                      stroke={isIp ? 'rgba(126, 226, 184, 0.65)' : 'rgba(157, 217, 238, 0.68)'}
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                      vectorEffect="non-scaling-stroke"
                      markerEnd={`url(#viz-arrow-${phase})`}
                    />
                  )
                })}
              </svg>
              {snapshot.players.map((p) => {
                if (p.shiftDistance < 1.8) return null
                return (
                  <div
                    key={`ghost-${p.slotId}`}
                    style={pitchPoint(p.baseX, p.baseY)}
                    className={cn(
                      'pointer-events-none absolute z-[4] size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed',
                      isIp ? 'border-success-text/55 bg-success/10' : 'border-teal-text/55 bg-teal/10',
                    )}
                  />
                )
              })}
            </>
          )}

          {/* Jetons des joueurs (sans photo, couleur de ligne, poste/note, nom & abréviation du rôle) */}
          {snapshot.players.map((p) => {
            const slotInfo = lineupBySlot.get(p.slotId)
            const otherInfo = otherBySlot.get(p.slotId)
            const starter = slotInfo?.starter
            const lineKey = lineColorOf(p.position)
            const line = LINE_COLORS[lineKey]
            const roleLabel = slotInfo ? roleName(slotInfo.role) : p.roleId
            const roleShort = abbrevs[p.roleId] ?? roleInitials(roleLabel)
            const activePi = slotInfo?.tacticSlot.instructions ?? []
            const ratingScore = starter?.rating.rated ? starter.rating.score : null

            const badge = (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  if (starter) onOpen(starter.player.id)
                }}
                style={{ ...pitchPoint(p.x, p.y), fontSize: tokenSize }}
                className={cn(
                  'group absolute z-[10] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center focus:outline-none',
                  moveClass,
                  starter ? 'cursor-pointer' : 'cursor-default opacity-75',
                )}>
                <span className={cn(
                  'relative flex w-[7.8em] flex-col overflow-hidden rounded-md border bg-card/96 shadow-lg shadow-black/45 transition-transform group-hover:scale-105',
                  p.isPressing
                    ? 'border-warning ring-2 ring-warning/70'
                    : p.isBallHolder
                      ? 'border-success ring-2 ring-success/75'
                      : 'border-border-strong group-hover:border-subtlest',
                )}>
                  {/* Anneau d'animation sur le presseur OOP */}
                  {p.isPressing && (
                    <span className="pointer-events-none absolute inset-0 animate-pulse rounded-md ring-2 ring-warning/50" />
                  )}
                  <span className={cn('h-[2.5px] w-full shrink-0', TOKEN_TOP_ACCENT[lineKey])} />
                  <span className="flex items-center justify-between gap-[0.25em] px-[0.35em] pt-[0.2em]">
                    <span className={cn('rounded-[3px] px-[0.3em] py-[0.05em] text-[0.72em] leading-tight font-bold', line.soft)}>
                      {t.positions[p.position]}
                    </span>
                    {ratingScore !== null && (
                      <span className={cn('text-[0.78em] leading-none font-bold tabular-nums', scoreText(ratingScore))}>
                        {ratingScore.toFixed(0)}
                      </span>
                    )}
                  </span>
                  <span className="flex flex-col items-center px-[0.35em] pt-[0.12em] pb-[0.22em] text-center leading-tight">
                    <span className="max-w-full truncate text-[0.8em] font-semibold text-foreground">
                      {starter ? lastName(starter.player.name) : vt.emptySlot}
                    </span>
                    <span className={cn(
                      'max-w-full truncate text-[0.68em] font-medium',
                      p.isPressing ? 'text-warning' : p.isBallHolder ? 'text-success-text' : 'text-muted-foreground',
                    )}>
                      {roleShort}
                    </span>
                  </span>
                </span>
              </button>
            )

            return (
              <Tooltip key={p.slotId}>
                <TooltipTrigger asChild>{badge}</TooltipTrigger>
                <TooltipContent side="top" className="max-w-64 space-y-1 border-border-strong bg-popover text-xs text-foreground">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-foreground">
                      {starter ? starter.player.name : `${t.positions[p.position]} · ${vt.emptySlot}`}
                    </span>
                    <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold', line.soft)}>{t.positions[p.position]}</span>
                  </div>
                  <div className="text-muted-foreground">{roleLabel}</div>
                  {starter && (
                    <div className="flex items-center gap-2 text-[11px] tabular-nums">
                      <span className={cn('font-semibold', starter.rating.rated ? scoreText(starter.rating.score) : 'text-subtlest')}>
                        {isIp ? t.tactic.phase.ip : t.tactic.phase.oop}: {starter.rating.rated ? starter.rating.score.toFixed(0) : '—'}
                      </span>
                      {otherInfo?.starter?.rating.rated && (
                        <span className="text-muted-foreground">
                          {otherPhase === 'ip' ? t.tactic.phase.ip : t.tactic.phase.oop}: {otherInfo.starter.rating.score.toFixed(0)}
                        </span>
                      )}
                    </div>
                  )}
                  {(p.isPressing || p.isBallHolder) && (
                    <div className={cn('font-semibold', p.isPressing ? 'text-warning' : 'text-success-text')}>
                      {p.isPressing ? vt.pressing : vt.ballHolder}
                    </div>
                  )}
                  {p.shiftDistance >= 1 && (
                    <div className="text-[11px] text-muted-foreground tabular-nums">
                      {vt.moved(vt.units(p.shiftDistance.toFixed(1)))}
                    </div>
                  )}
                  {activePi.length > 0 && (
                    <div className="border-t border-border-strong pt-1 text-[11px] text-success-text">
                      {activePi.map((k) => t.tactic.playerInstructions[k]).join(' · ')}
                    </div>
                  )}
                </TooltipContent>
              </Tooltip>
            )
          })}

          {/* Marqueur interactif du ballon */}
          <div
            role="slider"
            aria-label={vt.ballAria}
            aria-valuemin={5}
            aria-valuemax={95}
            aria-valuenow={Math.round(snapshot.ball.y)}
            style={pitchPoint(snapshot.ball.x, snapshot.ball.y)}
            className={cn(
              'pointer-events-none absolute z-[20] -translate-x-1/2 -translate-y-1/2',
              moveClass,
            )}>
            <span className={cn(
              'absolute -inset-2.5 rounded-full opacity-60 blur-[1px]',
              isIp ? 'bg-success/35 ring-2 ring-success/70' : 'bg-teal/35 ring-2 ring-warning/75',
              !dragging && 'animate-pulse',
            )} />
            <div className={cn(
              'relative flex size-6 items-center justify-center rounded-full bg-white shadow-xl ring-2',
              isIp ? 'ring-success' : 'ring-warning',
            )}>
              <FootballSvg />
            </div>
          </div>
        </div>
      </div>

      {/* Pied compact d'indicateurs tactiques en direct */}
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-1.5 rounded-lg border border-border bg-surface-sunken px-2.5 py-1.5 text-[11px]">
        <MetricChip
          label={vt.defLine}
          value={`${heightText[defHeightLabel]} · ${vt.units(snapshot.metrics.defensiveLineY.toFixed(0))}`}
          tone="sky"
        />
        <MetricChip
          label={vt.width}
          value={vt.units(snapshot.metrics.width.toFixed(0))}
          tone={isIp ? 'emerald' : 'sky'}
        />
        <MetricChip
          label={vt.depth}
          value={vt.units(snapshot.metrics.depth.toFixed(0))}
          tone="slate"
        />
        <span className="mx-0.5 hidden h-3.5 w-px bg-border-strong sm:inline-block" />
        <span className="rounded-md border border-border-strong bg-card px-2 py-0.5 text-foreground">
          {t.tactic.mentality[team.mentality]}
        </span>
        <span className="rounded-md border border-border-strong bg-card px-2 py-0.5 text-foreground">
          {isIp
            ? t.tactic.teamValues[team.attackingWidth]
            : t.tactic.teamValues[team.lineOfEngagement]}
        </span>
        {!isIp && (
          <span className="rounded-md border border-border-strong bg-card px-2 py-0.5 text-foreground">
            {t.tactic.teamValues[team.defensiveLine]}
          </span>
        )}
        <span className="hidden text-muted-foreground xl:inline">{vt.hint}</span>
      </div>
    </div>
  )
}

function findZoneAt(pt: BallPosition): PitchZone | undefined {
  return PITCH_ZONES.find((zone) => {
    const left = zone.lane === 'left' ? 0 : zone.lane === 'centre' ? 33.33 : 66.67
    const right = zone.lane === 'left' ? 33.33 : zone.lane === 'centre' ? 66.67 : 100
    const top = zone.third === 'attacking' ? 0 : zone.third === 'middle' ? 33.33 : 66.67
    const bottom = zone.third === 'attacking' ? 33.33 : zone.third === 'middle' ? 66.67 : 100
    return pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom
  })
}

function OverlayToggle({ active, phase, title, onClick, children }: {
  active: boolean
  phase: Phase
  title: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors',
        active
          ? (phase === 'ip'
            ? 'border-success-line bg-success-soft text-success-text'
            : 'border-teal-line bg-teal-soft text-teal-text')
          : 'border-border-strong bg-card text-muted-foreground hover:bg-secondary hover:text-foreground',
      )}>
      {children}
    </button>
  )
}

function MetricChip({ label, value, tone }: {
  label: string
  value: string
  tone: 'emerald' | 'sky' | 'slate'
}) {
  return (
    <span className={cn(
      'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 tabular-nums',
      tone === 'emerald' && 'border-success-line bg-success-soft text-success-text',
      tone === 'sky' && 'border-teal-line bg-teal-soft text-teal-text',
      tone === 'slate' && 'border-border-strong bg-card text-foreground',
    )}>
      <span className="opacity-75">{label}</span>
      <span className="font-semibold">{value}</span>
    </span>
  )
}

/** Icône SVG nette d'un ballon de football. */
function FootballSvg() {
  return (
    <svg viewBox="0 0 24 24" className="size-4.5" aria-hidden="true">
      <circle cx="12" cy="12" r="10.5" fill="#ffffff" stroke="#0f172a" strokeWidth="1.4" />
      <polygon points="12,7 16.2,10.1 14.6,15.1 9.4,15.1 7.8,10.1" fill="#0f172a" />
      <line x1="12" y1="7" x2="12" y2="2" stroke="#0f172a" strokeWidth="1.3" />
      <line x1="16.2" y1="10.1" x2="21.2" y2="8.4" stroke="#0f172a" strokeWidth="1.3" />
      <line x1="14.6" y1="15.1" x2="18.2" y2="19.6" stroke="#0f172a" strokeWidth="1.3" />
      <line x1="9.4" y1="15.1" x2="5.8" y2="19.6" stroke="#0f172a" strokeWidth="1.3" />
      <line x1="7.8" y1="10.1" x2="2.8" y2="8.4" stroke="#0f172a" strokeWidth="1.3" />
    </svg>
  )
}

/** Marquages du terrain vertical, identiques à ceux de `TacticPage`. */
function PitchLines({ ratio }: { ratio: number }) {
  const w = ratio * 100
  const mid = w / 2
  const innerW = w - 4
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${w} 100`}>
      {/* 5 couloirs verticaux discrets (demi-espaces tactiques) */}
      <g fill="none" stroke="rgba(143,191,171,0.09)" strokeWidth="0.3" strokeDasharray="1.8 1.8">
        {[1, 2, 3, 4].map((lane) => {
          const x = 2 + (innerW * lane) / 5
          return <line key={lane} x1={x} y1="2" x2={x} y2="98" />
        })}
      </g>
      <g fill="none" stroke="rgba(143,191,171,0.34)" strokeWidth="0.35">
        <rect x="2" y="2" width={innerW} height="96" />
        <line x1="2" y1="50" x2={w - 2} y2="50" />
        <circle cx={mid} cy="50" r="9" />
        <rect x={mid - 22} y="2" width="44" height="15" />
        <rect x={mid - 10} y="2" width="20" height="5.5" />
        <path d={`M ${mid - 7.5} 17 A 9 9 0 0 0 ${mid + 7.5} 17`} />
        <rect x={mid - 22} y="83" width="44" height="15" />
        <rect x={mid - 10} y="92.5" width="20" height="5.5" />
        <path d={`M ${mid - 7.5} 83 A 9 9 0 0 1 ${mid + 7.5} 83`} />
      </g>
      <g fill="rgba(143,191,171,0.38)">
        <circle cx={mid} cy="50" r="0.6" />
        <circle cx={mid} cy="12" r="0.5" />
        <circle cx={mid} cy="88" r="0.5" />
      </g>
    </svg>
  )
}

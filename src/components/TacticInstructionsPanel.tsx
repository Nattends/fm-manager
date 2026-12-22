import {
  AlertTriangleIcon, CheckCircle2Icon, ChevronDownIcon, ChevronRightIcon, ClipboardCopyIcon,
  RotateCcwIcon, SparklesIcon, XCircleIcon,
} from 'lucide-react'
import { useMemo } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { PositionChip } from '@/components/chips'
import { StatTile } from '@/components/layout'
import { scoreColor, scoreText } from '@/components/styles'
import { resolveRole } from '@/domain/lineup'
import { positionAt } from '@/domain/pitch'
import {
  ATTACKING_TRANSITION_OPTIONS, BUILDUP_STRATEGY_OPTIONS, CREATIVE_FREEDOM_OPTIONS, CROSSING_OPTIONS,
  DEFAULT_TEAM_INSTRUCTIONS, DEFENSIVE_LINE_ACTIONS, DEFENSIVE_LINES, DRIBBLING_OPTIONS, ENGAGEMENT_LINES,
  GK_DISTRIBUTIONS, GK_SPEEDS, GOAL_KICKS_OPTIONS, MENTALITIES, PASS_RECEPTION_OPTIONS, PASSING_LEVELS,
  PATIENCE_OPTIONS, PRESSING_TRAP_OPTIONS, PROGRESS_THROUGH_OPTIONS, SET_PIECES_OPTIONS,
  SHOTS_FROM_DISTANCE_OPTIONS, STOP_CROSSES_OPTIONS, SUPPORTING_RUNS_OPTIONS, TACKLING_OPTIONS, TEMPO_LEVELS,
  TIME_WASTING_LEVELS, TRANSITION_LOST_OPTIONS, TRIGGER_PRESS_LEVELS, WIDTH_LEVELS,
  availablePlayerInstructions, countActiveTeamInstructions, normalizeTacticInstructions, sanitizePlayerInstructions,
  type Mentality, type PlayerInstructionKey, type SquadProfile, type TacticInstructions, type TeamInstructions,
} from '@/domain/tacticInstructions'
import type { SquadForm } from '@/domain/squadForm'
import { analyzeTacticBalance, improveRoles } from '@/domain/tacticBalance'
import { formatTacticSummary } from '@/domain/tacticOptimizer'
import type { Player, RoleDefinition, TacticSlot } from '@/domain/types'
import { useI18n } from '@/i18n'

export type InstructionsSubTab = 'team' | 'players' | 'report'

const MENTALITY_BADGE: Record<Mentality, string> = {
  very_defensive: 'border-teal-line bg-teal-soft text-teal-text',
  defensive: 'border-teal-line bg-teal-soft/75 text-teal-text',
  cautious: 'border-teal-line bg-info-soft text-info-text',
  balanced: 'border-border-strong bg-card text-foreground',
  positive: 'border-success-line bg-success-soft text-success-text',
  attacking: 'border-warning-line bg-warning-faint text-warning',
  very_attacking: 'border-danger-line bg-danger-faint text-danger-text',
}

const PROFILE_AXES: (keyof SquadProfile)[] = [
  'pressing', 'possession', 'paceCounter', 'aerial', 'crossing', 'defenceLine', 'attackThreat',
]

export function TacticInstructionsPanel({
  tacticName,
  slots,
  players,
  roles,
  form,
  instructions: rawInstructions,
  notes,
  subTab,
  onSubTab,
  selectedSlotId,
  onSelectSlot,
  onChangeTeam,
  onResetTeam,
  onToggleSlotInstruction,
  onChangeNotes,
  onImproveRoles,
}: {
  tacticName: string
  slots: TacticSlot[]
  players: Player[]
  roles: RoleDefinition[]
  /** Stats de saison de l'effectif, vide si inconnues. */
  form: SquadForm
  instructions?: TacticInstructions
  notes: string
  subTab: InstructionsSubTab
  onSubTab: (tab: InstructionsSubTab) => void
  selectedSlotId: string | null
  onSelectSlot: (slotId: string | null) => void
  onChangeTeam: (patch: Partial<TeamInstructions>) => void
  onResetTeam: () => void
  onToggleSlotInstruction: (slotId: string, key: PlayerInstructionKey) => void
  onChangeNotes: (notes: string) => void
  onImproveRoles: (slots: TacticSlot[]) => void
}) {
  const { t, roleName } = useI18n()
  const instructions = useMemo(() => normalizeTacticInstructions(rawInstructions), [rawInstructions])
  const team = instructions.team
  const analysis = instructions.analysis

  const activeTeamCount = useMemo(() => countActiveTeamInstructions(team), [team])
  const totalPiCount = useMemo(
    () => slots.reduce((acc, s) => {
      const ipPos = positionAt(s.row, s.col) ?? 'MC'
      const oopPos = positionAt(s.oop.row, s.oop.col) ?? ipPos
      const ipRole = resolveRole(s.roleId, roles, ipPos, 'ip')
      const oopRole = resolveRole(s.oop.roleId, roles, oopPos, 'oop')
      return acc + sanitizePlayerInstructions(s.instructions, {
        ipPosition: ipPos, oopPosition: oopPos, ipRoleId: ipRole.id, oopRoleId: oopRole.id, team,
      }).length
    }, 0),
    [slots, roles, team],
  )
  const liveBalance = useMemo(() => analyzeTacticBalance(slots, players, roles, form), [slots, players, roles, form])
  const improvement = useMemo(
    () => (subTab === 'report' && liveBalance.score < 100 ? improveRoles(slots, players, roles, form) : null),
    [subTab, liveBalance, slots, players, roles, form],
  )
  const withStats = players.filter((p) => form.has(p.id)).length
  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players])

  const copySummary = async () => {
    const text = formatTacticSummary(tacticName, slots, players, roles, instructions, {
      mentality: t.tactic.mentality,
      style: t.tactic.styles,
      teamValues: t.tactic.teamValues,
      playerInstructions: t.tactic.playerInstructions,
      positions: t.positions,
      roleName,
    })
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t.tactic.copiedSummary)
    } catch (e) {
      toast.error(String(e))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Barre supérieure : sous-onglets + copier résumé FM27 */}
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border bg-surface-sunken px-2 py-1.5">
        {(['team', 'players', 'report'] as InstructionsSubTab[]).map((id) => {
          const active = subTab === id
          const badge =
            id === 'team' ? (activeTeamCount > 0 ? String(activeTeamCount) : null)
              : id === 'players' ? (totalPiCount > 0 ? String(totalPiCount) : null)
                : String(liveBalance.score)
          return (
            <button key={id} type="button" onClick={() => onSubTab(id)}
              className={cn(
                'inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors',
                active ? 'bg-card text-foreground ring-1 ring-border-strong' : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
              )}>
              <span>{t.tactic.instructionsSub[id]}</span>
              {badge !== null && (
                <span className={cn(
                  'rounded px-1 text-[10px] font-semibold tabular-nums',
                  id === 'report'
                    ? liveBalance.score >= 80 ? 'bg-success-soft text-success-text' : liveBalance.score >= 65 ? 'bg-warning-faint text-warning' : 'bg-danger-faint text-danger-text'
                    : 'bg-surface-sunken text-muted-foreground',
                )}>
                  {badge}
                </span>
              )}
            </button>
          )
        })}
        <div className="ml-auto flex items-center gap-1">
          {subTab === 'team' && activeTeamCount > 0 && (
            <Button variant="ghost" size="icon-xs" onClick={onResetTeam} title={t.tactic.resetInstructionsTitle} aria-label={t.tactic.resetInstructions}>
              <RotateCcwIcon className="size-3.5 text-muted-foreground" />
            </Button>
          )}
          <Button variant="outline" size="xs" className="h-6 gap-1 px-2 text-[11px]" onClick={copySummary} title={t.tactic.copySummaryTitle}>
            <ClipboardCopyIcon className="size-3" />
            <span>{t.tactic.copySummary}</span>
          </Button>
        </div>
      </div>

      {/* Contenu défilant */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        {subTab === 'team' && (
          <div className="space-y-3">
            {/* Mentalité */}
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-sunken/70 px-2.5 py-2">
              <span className="text-xs font-semibold text-foreground">{t.tactic.mentalityLabel}</span>
              <Select value={team.mentality} onValueChange={(v) => onChangeTeam({ mentality: v as Mentality })}>
                <SelectTrigger size="sm" className={cn('h-7 w-40 text-xs font-semibold', MENTALITY_BADGE[team.mentality])}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MENTALITIES.map((m) => (
                    <SelectItem key={m} value={m}>{t.tactic.mentality[m]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Avec ballon — Overview */}
            <Section title={t.tactic.sections.ipOverview} accent="ip">
              <SelectField label={t.tactic.fields.passingDirectness} value={team.passingDirectness} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.passingDirectness}
                options={PASSING_LEVELS} accent="ip" onChange={(v) => onChangeTeam({ passingDirectness: v })} />
              <SelectField label={t.tactic.fields.tempo} value={team.tempo} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.tempo}
                options={TEMPO_LEVELS} accent="ip" onChange={(v) => onChangeTeam({ tempo: v })} />
              <SelectField label={t.tactic.fields.attackingWidth} value={team.attackingWidth} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.attackingWidth}
                options={WIDTH_LEVELS} accent="ip" onChange={(v) => onChangeTeam({ attackingWidth: v })} />
              <SelectField label={t.tactic.fields.attackingTransition} value={team.attackingTransition} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.attackingTransition}
                options={ATTACKING_TRANSITION_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ attackingTransition: v })} />
              <SelectField label={t.tactic.fields.creativeFreedom} value={team.creativeFreedom} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.creativeFreedom}
                options={CREATIVE_FREEDOM_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ creativeFreedom: v })} />
              <SelectField label={t.tactic.fields.timeWasting} value={team.timeWasting} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.timeWasting}
                options={TIME_WASTING_LEVELS} accent="ip" onChange={(v) => onChangeTeam({ timeWasting: v })} />
              <SelectField label={t.tactic.fields.playForSetPieces} value={team.playForSetPieces} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.playForSetPieces}
                options={SET_PIECES_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ playForSetPieces: v })} />
            </Section>

            {/* Avec ballon — Final Third */}
            <Section title={t.tactic.sections.ipFinalThird} accent="ip">
              <SelectField label={t.tactic.fields.patience} value={team.patience} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.patience}
                options={PATIENCE_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ patience: v })} />
              <SelectField label={t.tactic.fields.shotsFromDistance} value={team.shotsFromDistance} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.shotsFromDistance}
                options={SHOTS_FROM_DISTANCE_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ shotsFromDistance: v })} />
              <SelectField label={t.tactic.fields.crossing} value={team.crossing} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.crossing}
                options={CROSSING_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ crossing: v })} />
              <SelectField label={t.tactic.fields.dribbling} value={team.finalThirdDribbling} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.finalThirdDribbling}
                options={DRIBBLING_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ finalThirdDribbling: v })} />
            </Section>

            {/* Avec ballon — Progression */}
            <Section title={t.tactic.sections.ipProgression} accent="ip">
              <SelectField label={t.tactic.fields.supportingRuns} value={team.supportingRuns} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.supportingRuns}
                options={SUPPORTING_RUNS_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ supportingRuns: v })} />
              <SelectField label={t.tactic.fields.dribbling} value={team.progressionDribbling} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.progressionDribbling}
                options={DRIBBLING_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ progressionDribbling: v })} />
              <SelectField label={t.tactic.fields.progressThrough} value={team.progressThrough} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.progressThrough}
                options={PROGRESS_THROUGH_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ progressThrough: v })} />
              <SelectField label={t.tactic.fields.passReception} value={team.passReception} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.passReception}
                options={PASS_RECEPTION_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ passReception: v })} />
            </Section>

            {/* Avec ballon — Buildup */}
            <Section title={t.tactic.sections.ipBuildUp} accent="ip">
              <SelectField label={t.tactic.fields.buildUpStrategy} value={team.buildUpStrategy} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.buildUpStrategy}
                options={BUILDUP_STRATEGY_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ buildUpStrategy: v })} />
              <SelectField label={t.tactic.fields.goalKicks} value={team.goalKicks} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.goalKicks}
                options={GOAL_KICKS_OPTIONS} accent="ip" onChange={(v) => onChangeTeam({ goalKicks: v })} />
              <SelectField label={t.tactic.fields.gkSpeed} value={team.gkSpeed} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.gkSpeed}
                options={GK_SPEEDS} accent="ip" onChange={(v) => onChangeTeam({ gkSpeed: v })} />
              <SelectField label={t.tactic.fields.gkDistribution} value={team.gkDistribution} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.gkDistribution}
                options={GK_DISTRIBUTIONS} accent="ip" onChange={(v) => onChangeTeam({ gkDistribution: v })} />
            </Section>

            {/* Sans ballon — Overview */}
            <Section title={t.tactic.sections.oopOverview} accent="oop">
              <SelectField label={t.tactic.fields.lineOfEngagement} value={team.lineOfEngagement} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.lineOfEngagement}
                options={ENGAGEMENT_LINES} accent="oop" onChange={(v) => onChangeTeam({ lineOfEngagement: v })} />
              <SelectField label={t.tactic.fields.defensiveLine} value={team.defensiveLine} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.defensiveLine}
                options={DEFENSIVE_LINES} accent="oop" onChange={(v) => onChangeTeam({ defensiveLine: v })} />
              <SelectField label={t.tactic.fields.defensiveLineAction} value={team.defensiveLineAction} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.defensiveLineAction}
                options={DEFENSIVE_LINE_ACTIONS} accent="oop" onChange={(v) => onChangeTeam({ defensiveLineAction: v })} />
              <SelectField label={t.tactic.fields.triggerPress} value={team.triggerPress} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.triggerPress}
                options={TRIGGER_PRESS_LEVELS} accent="oop" onChange={(v) => onChangeTeam({ triggerPress: v })} />
              <SelectField label={t.tactic.fields.inTransitionLost} value={team.inTransitionLost} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.inTransitionLost}
                options={TRANSITION_LOST_OPTIONS} accent="oop" onChange={(v) => onChangeTeam({ inTransitionLost: v })} />
              <SelectField label={t.tactic.fields.tackling} value={team.tackling} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.tackling}
                options={TACKLING_OPTIONS} accent="oop" onChange={(v) => onChangeTeam({ tackling: v })} />
            </Section>

            {/* Sans ballon — High Press */}
            <Section title={t.tactic.sections.oopHighPress} accent="oop">
              <SwitchField label={t.tactic.fields.preventShortGk} checked={team.preventShortGk} accent="oop"
                onChange={(v) => onChangeTeam({ preventShortGk: v })} />
              <SelectField label={t.tactic.fields.pressingTrap} value={team.highPressTrap} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.highPressTrap}
                options={PRESSING_TRAP_OPTIONS} accent="oop" onChange={(v) => onChangeTeam({ highPressTrap: v })} />
            </Section>

            {/* Sans ballon — Mid Block */}
            <Section title={t.tactic.sections.oopMidBlock} accent="oop">
              <SelectField label={t.tactic.fields.pressingTrap} value={team.midBlockTrap} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.midBlockTrap}
                options={PRESSING_TRAP_OPTIONS} accent="oop" onChange={(v) => onChangeTeam({ midBlockTrap: v })} />
            </Section>

            {/* Sans ballon — Low Block */}
            <Section title={t.tactic.sections.oopLowBlock} accent="oop">
              <SelectField label={t.tactic.fields.stopCrosses} value={team.stopCrosses} defaultValue={DEFAULT_TEAM_INSTRUCTIONS.stopCrosses}
                options={STOP_CROSSES_OPTIONS} accent="oop" onChange={(v) => onChangeTeam({ stopCrosses: v })} />
            </Section>

            {/* Notes libres */}
            <div className="space-y-1 pt-1">
              <label className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{t.tactic.notesLabel}</label>
              <Textarea rows={3} className="border-border-strong bg-surface-sunken text-xs text-foreground" placeholder={t.tactic.instructionsPlaceholder} value={notes}
                onChange={(e) => onChangeNotes(e.target.value)} />
            </div>
          </div>
        )}

        {subTab === 'players' && (
          <div className="space-y-1.5">
            <p className="px-0.5 text-[11px] text-muted-foreground">{t.tactic.piSelectSlot}</p>
            {slots.map((slot) => {
              const ipPos = positionAt(slot.row, slot.col) ?? 'MC'
              const oopPos = positionAt(slot.oop.row, slot.oop.col) ?? ipPos
              const ipRole = resolveRole(slot.roleId, roles, ipPos, 'ip')
              const oopRole = resolveRole(slot.oop.roleId, roles, oopPos, 'oop')
              const starter = slot.lockedPlayerId !== null ? playersById.get(slot.lockedPlayerId) : undefined
              const expanded = selectedSlotId === slot.slotId
              const ipDefs = availablePlayerInstructions(ipPos, 'ip', ipRole.id, team)
              const oopDefs = availablePlayerInstructions(oopPos, 'oop', oopRole.id, team)
              const allowedKeys = new Set([...ipDefs, ...oopDefs].map((d) => d.key))
              const visibleInstructions = (slot.instructions ?? []).filter((k) => allowedKeys.has(k))
              const visibleSet = new Set(visibleInstructions)

              return (
                <div key={slot.slotId} className={cn(
                  'rounded-lg border transition-colors',
                  expanded ? 'border-success-line bg-card' : 'border-border bg-surface-sunken/70 hover:border-border-strong',
                )}>
                  <button type="button" onClick={() => onSelectSlot(expanded ? null : slot.slotId)}
                    className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left">
                    {expanded ? <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />}
                    <PositionChip position={ipPos} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-foreground">
                        {starter?.name ?? '—'}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {roleName(ipRole)}{oopRole.id !== ipRole.id ? ` · ${roleName(oopRole)}` : ''}
                      </span>
                    </span>
                    {visibleSet.size > 0 && (
                      <span className="shrink-0 rounded-[3px] bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success-text tabular-nums">
                        {t.tactic.piBadge(visibleSet.size)}
                      </span>
                    )}
                  </button>

                  {!expanded && visibleSet.size > 0 && (
                    <div className="flex flex-wrap gap-1 border-t border-border/70 px-2 py-1.5">
                      {visibleInstructions.map((k) => {
                        const isOop = oopDefs.some((d) => d.key === k)
                        return (
                          <span key={k} className={cn(
                            'rounded-[3px] px-1.5 py-0.5 text-[10px] font-medium',
                            isOop ? 'bg-teal-soft text-teal-text' : 'bg-success-soft text-success-text',
                          )}>
                            {t.tactic.playerInstructions[k]}
                          </span>
                        )
                      })}
                    </div>
                  )}

                  {expanded && (
                    <div className="space-y-2 border-t border-border px-2.5 py-2">
                      {ipDefs.length > 0 && (
                        <div>
                          <div className="mb-1 text-[10px] font-semibold tracking-wide text-success-text uppercase">{t.tactic.phase.ip}</div>
                          <div className="flex flex-wrap gap-1">
                            {ipDefs.map((d) => {
                              const on = visibleSet.has(d.key)
                              return (
                                <button key={d.key} type="button" onClick={() => onToggleSlotInstruction(slot.slotId, d.key)}
                                  className={cn(
                                    'rounded-md border px-1.5 py-0.5 text-[11px] transition-colors',
                                    on
                                      ? 'border-success/70 bg-success-soft font-medium text-success-text'
                                      : 'border-border-strong bg-surface-sunken text-muted-foreground hover:border-subtlest hover:text-foreground',
                                  )}>
                                  {t.tactic.playerInstructions[d.key]}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                      {oopDefs.length > 0 && (
                        <div>
                          <div className="mb-1 text-[10px] font-semibold tracking-wide text-teal-text uppercase">{t.tactic.phase.oop}</div>
                          <div className="flex flex-wrap gap-1">
                            {oopDefs.map((d) => {
                              const on = visibleSet.has(d.key)
                              return (
                                <button key={d.key} type="button" onClick={() => onToggleSlotInstruction(slot.slotId, d.key)}
                                  className={cn(
                                    'rounded-md border px-1.5 py-0.5 text-[11px] transition-colors',
                                    on
                                      ? 'border-teal/70 bg-teal-soft font-medium text-teal-text'
                                      : 'border-border-strong bg-surface-sunken text-muted-foreground hover:border-subtlest hover:text-foreground',
                                  )}>
                                  {t.tactic.playerInstructions[d.key]}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {subTab === 'report' && (
          <div className="space-y-3">
            {analysis ? (
              <>
                <div className="rounded-lg border border-success-line bg-success-soft/20 p-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SparklesIcon className="size-3.5 text-success-text" />
                    <span className="text-xs font-bold text-foreground">{t.tactic.styles[analysis.styleId]}</span>
                    <span className="rounded bg-card px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                      {analysis.ipShape === analysis.oopShape ? analysis.ipShape : `${analysis.ipShape} → ${analysis.oopShape}`}
                    </span>
                    {analysis.leagueContext && (
                      <span className="ml-auto rounded bg-teal-soft px-1.5 py-0.5 text-[10px] font-semibold text-teal-text">
                        {t.tactic.leagueTier[analysis.leagueContext.tier]} ({analysis.leagueContext.delta >= 0 ? '+' : ''}{analysis.leagueContext.delta.toFixed(1)})
                      </span>
                    )}
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-1.5">
                    <StatTile label={t.tactic.report.xiScore} value={analysis.scores.xi.toFixed(0)} className="border-border/70 bg-surface-sunken" valueClassName={scoreText(analysis.scores.xi)} />
                    <StatTile label={t.tactic.report.depthScore} value={analysis.scores.depth.toFixed(0)} className="border-border/70 bg-surface-sunken" valueClassName={scoreText(analysis.scores.depth)} />
                    <StatTile label={t.tactic.report.balanceScore} value={liveBalance.score} className="border-border/70 bg-surface-sunken" valueClassName={scoreText(liveBalance.score)} />
                    <StatTile label={t.tactic.report.styleFit} value={analysis.scores.styleFit} className="border-border/70 bg-surface-sunken" valueClassName={scoreText(analysis.scores.styleFit)} />
                  </div>
                </div>

                {/* Profil athlétique / technique du XI */}
                <div className="space-y-1.5 rounded-lg border border-border bg-surface-sunken/70 p-2.5">
                  <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{t.tactic.report.squadProfile}</div>
                  {PROFILE_AXES.map((axis) => {
                    const val = analysis.squadProfile[axis]
                    const pct = Math.max(0, Math.min(100, (val / 20) * 100))
                    return (
                      <div key={axis} className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.2rem] items-center gap-2 text-[11px]">
                        <span className="truncate text-muted-foreground">{t.tactic.report.profileAxes[axis]}</span>
                        <div className="h-1.5 overflow-hidden rounded-full bg-card">
                          <div className={cn('h-full rounded-full', val >= 14 ? 'bg-success' : val >= 12 ? 'bg-primary' : 'bg-warning')}
                            style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-right font-semibold tabular-nums text-foreground">{val.toFixed(1)}</span>
                      </div>
                    )
                  })}
                </div>

                {/* Explications détaillées */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{t.tactic.report.whyThisTactic}</div>
                  {/* « roles » : équilibre au moment du calcul (anciennes tactiques), remplacé par le bilan en direct */}
                  {analysis.reasons.filter((r) => r.category !== 'roles').map((r, i) => (
                    <div key={`${r.category}-${i}`} className="rounded-lg border border-border bg-surface-sunken/70 px-2.5 py-2">
                      <div className="text-xs font-semibold text-foreground">{r.title}</div>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{r.detail.replace(/, balance \(\d+\/100\)/, '')}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-border-strong bg-surface-sunken/50 px-3 py-2.5 text-xs text-muted-foreground">
                {t.tactic.report.noAnalysisYet}
              </div>
            )}

            {/* Équilibre tactique en direct (Section Messages Atlassian à bordure gauche 3px) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">{t.tactic.report.liveBalance}</span>
                <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-bold tabular-nums ring-1', scoreColor(liveBalance.score))}>
                  {liveBalance.score} / 100
                </span>
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground">
                {withStats > 0 ? t.tactic.report.statsUsed(withStats, players.length) : t.tactic.report.statsMissing}
              </p>
              {improvement && improvement.changes.length > 0 && (
                <div className="space-y-1.5 rounded-lg border border-border-strong bg-surface-sunken p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-foreground">
                      {t.tactic.report.suggestedRoles(liveBalance.score, improvement.score)}
                    </span>
                    <Button size="xs" className="h-6 px-2 text-[11px]" onClick={() => onImproveRoles(improvement.slots)}>
                      {t.tactic.report.applyRoles}
                    </Button>
                  </div>
                  {improvement.changes.map((c) => (
                    <div key={`${c.phase}-${c.slotId}`} className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                      <PositionChip position={c.position} className="shrink-0" />
                      <span className="min-w-0">
                        {c.player && <span className="font-medium text-foreground">{c.player.name} · </span>}
                        {roleName(c.from)} → <span className="font-medium text-foreground">{roleName(c.to)}</span>
                        {' '}({t.tactic.phase[c.phase]})
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {liveBalance.checks.map((c) => (
                <div key={c.id} className={cn(
                  'flex items-start gap-2 rounded-md border border-l-[3px] px-2.5 py-2',
                  c.status === 'good' && 'border-success-line/60 border-l-success bg-success-soft/28',
                  c.status === 'warn' && 'border-warning-line/60 border-l-warning bg-warning-faint/45',
                  c.status === 'issue' && 'border-danger-line/60 border-l-destructive bg-danger-faint/45',
                )}>
                  {c.status === 'good' && <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />}
                  {c.status === 'warn' && <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                  {c.status === 'issue' && <XCircleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-foreground">{c.title}</div>
                    <div className="text-[11px] leading-snug text-muted-foreground">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Section({ title, accent, children }: { title: string; accent: 'ip' | 'oop'; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5 rounded-lg border border-border bg-surface-sunken/70 p-2.5">
      <div className={cn(
        'text-[10px] font-semibold tracking-wide uppercase',
        accent === 'ip' ? 'text-success-text' : 'text-teal-text',
      )}>
        {title}
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  )
}

function SelectField<T extends string>({
  label, value, defaultValue, options, accent, onChange,
}: {
  label: string
  value: T
  defaultValue: T
  options: readonly T[]
  accent: 'ip' | 'oop'
  onChange: (v: T) => void
}) {
  const { t } = useI18n()
  const active = value !== defaultValue
  const valueLabel = (v: string) => (t.tactic.teamValues as Record<string, string>)[v] ?? v
  return (
    <div className="flex items-center justify-between gap-2">
      <span className={cn('min-w-0 truncate text-xs', active ? 'font-medium text-foreground' : 'text-muted-foreground')}>{label}</span>
      <Select value={value} onValueChange={(v) => onChange(v as T)}>
        <SelectTrigger size="sm" className={cn(
          'h-7 w-44 shrink-0 overflow-hidden text-[11px] *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate',
          active
            ? (accent === 'ip' ? 'border-success-line bg-success-soft text-success-text' : 'border-teal-line bg-teal-soft text-teal-text')
            : 'border-border-strong bg-card text-foreground',
        )}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((opt) => (
            <SelectItem key={opt} value={opt}>{valueLabel(opt)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function SwitchField({ label, checked, accent, onChange }: {
  label: string
  checked: boolean
  accent: 'ip' | 'oop'
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-2 py-0.5">
      <span className={cn('min-w-0 truncate text-xs', checked ? (accent === 'ip' ? 'font-medium text-success-text' : 'font-medium text-teal-text') : 'text-muted-foreground')}>
        {label}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  )
}

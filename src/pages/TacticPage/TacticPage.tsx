import {
  DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core'
import {
  CheckIcon, ColumnsIcon, CopyIcon, DownloadIcon, EraserIcon, LayersIcon, Maximize2Icon, Minimize2Icon,
  PanelBottomCloseIcon, PanelBottomOpenIcon, PanelRightCloseIcon, PanelRightOpenIcon,
  Loader2Icon, LockIcon, LockOpenIcon, RadarIcon, SlidersHorizontalIcon, SparklesIcon, Trash2Icon, TriangleAlertIcon, TrophyIcon, WandIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { askConfirm } from '@/lib/confirm'
import { cn } from '@/lib/utils'
import { useIsCompactWidth, useIsPortrait, useVerticalSplit } from '@/lib/windowMode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { PageHeader, ResizeHandle } from '@/components/layout'
import { PositionChip } from '@/components/chips'
import { TacticInstructionsPanel, type InstructionsSubTab } from '@/components/TacticInstructionsPanel'
import { TacticVisualizer } from '@/components/TacticVisualizer'
import { scoreColor } from '@/components/styles'
import { exportFmTactic } from '@/data/fmTactic'
import { encodeFmTactic, type FmTacticNotice } from '@/domain/fmTactic'
import { CUSTOM_FORMATION_ID, FORMATIONS, getFormation, type Formation } from '@/domain/formations'
import {
  bestEleven, benchPlayer, clearEleven, computeLineup, fillEmptySlots, copyInPossession, defaultTacticSlots, layoutName, mergePhase, moveSlot,
  patchShape, phaseSlots, placePlayer, setAllPinned, setPinned, summarizeLineup,
  type Assignment,
} from '@/domain/lineup'
import { bestRole } from '@/domain/rating'
import {
  DEFAULT_TEAM_INSTRUCTIONS, defaultTacticInstructions, normalizeTacticInstructions, sanitizePlayerInstructions,
  toggleInstructionOnSlots, type PlayerInstructionKey, type TeamInstructions,
} from '@/domain/tacticInstructions'
import { fixRoles, roleIssues } from '@/domain/roleIssues'
import { roleRule } from '@/domain/roleRules'
import { DEFAULT_ROLES, defaultRoleFor } from '@/domain/defaultRoles'
import { roleRuleText } from '@/lib/roleRuleText'
import { optimizeTactic } from '@/domain/tacticOptimizer'
import type { NewTactic, Phase, RoleDefinition, TacticSlot } from '@/domain/types'
import { useI18n } from '@/i18n'
import { resolveLeagueContext } from '@/lib/leagueContext'
import { loadSquadForm, useSquadForm } from '@/lib/useSquadForm'
import { useStore } from '@/store'
import { PlayerSheet } from '../PlayerSheet'
import {
  BENCH_ID, CELL_PREFIX, NEW_TACTIC, PHASES, SLOT_PREFIX, TOOL_LABEL,
  loadBigView, loadPanelShown,
  type DragData, type Dragged, type PanelTab, type PhaseView,
} from './types'
import { BackupsList } from './components/BackupsList'
import { FloatingNextTo } from './components/FloatingNextTo'
import { PitchView } from './components/PitchView'
import { ReplaceCompare } from './components/ReplaceCompare'
import { SquadList } from './components/SquadList'
import { SummaryPanel } from './components/SummaryPanel'
import { UnusedList } from './components/UnusedList'

function newTactic(name: string, formationId = '4-2-3-1'): NewTactic {
  const f = getFormation(formationId)
  return { name, formation: f.id, slots: defaultTacticSlots(f), excludedPlayerIds: [], notes: '', instructions: defaultTacticInstructions() }
}

/** Applique une formation prédéfinie en gardant rôles, devoirs, verrous et consignes compatibles des postes communs. */
function remapSlots(prev: TacticSlot[], formation: Formation, roles: RoleDefinition[], phase: Phase): TacticSlot[] {
  const cells = formation.slots
  return defaultTacticSlots(formation).map((slot, i) => {
    // la vue sans ballon prend les rôles sans ballon par défaut
    const fresh = phase === 'ip' ? slot : { ...slot, roleId: defaultRoleFor(cells[i].position, 'oop') }
    const old = prev.find((p) => p.slotId === fresh.slotId)
    if (!old) return fresh
    const pos = formation.slots[i].position
    const role = roles.find((r) => r.id === old.roleId)
    const keepRole = role?.positions.includes(pos) && !roleRule(role, cells[i], cells, phase)
    const nextIpRoleId = keepRole ? old.roleId : fresh.roleId
    const instructions = old.instructions
      ? sanitizePlayerInstructions(old.instructions, {
        ipPosition: pos,
        oopPosition: pos,
        ipRoleId: nextIpRoleId,
        oopRoleId: fresh.oop.roleId,
      })
      : []
    return {
      ...fresh,
      lockedPlayerId: old.lockedPlayerId,
      ...(keepRole ? { roleId: old.roleId } : {}),
      ...(instructions.length ? { instructions } : {}),
    }
  })
}

export function TacticPage() {
  const { players: allPlayers, roles, tactics, history, activeClub, saveTactic, deleteTactic } = useStore()
  const { t, roleName } = useI18n()
  // Les joueurs prêtés ne font pas partie de l'effectif : ni titulaires, ni doublures, ni liste.
  const players = useMemo(() => allPlayers.filter((p) => !p.onLoan), [allPlayers])
  const [draft, setDraft] = useState<NewTactic>(() => tactics[0] ?? newTactic(t.tactic.defaultName))
  const [dirty, setDirty] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [dragged, setDragged] = useState<Dragged | null>(null)
  /** Poste survolé par le joueur glissé (comparaison avec le titulaire). */
  const [overSlot, setOverSlot] = useState<{ phase: Phase; slotId: string } | null>(null)
  const [tab, setTab] = useState<PanelTab>('squad')
  const form = useSquadForm(players, tab === 'instructions')
  const [instSubTab, setInstSubTab] = useState<InstructionsSubTab>('team')
  const [selectedPiSlot, setSelectedPiSlot] = useState<string | null>(null)
  const [optimizing, setOptimizing] = useState(false)
  const [big, setBigState] = useState(loadBigView)
  /** Panneau de l'effectif par-dessus le terrain (grande vue ou fenêtre étroite), fermé par défaut. */
  const [panelOpen, setPanelOpen] = useState(false)
  /** Panneau de l'effectif hors grande vue, à côté ou sous le terrain : masquable, retenu d'une session à l'autre. */
  const [panelShown, setPanelShownState] = useState(loadPanelShown)
  const setPanelShown = (value: boolean) => {
    setPanelShownState(value)
    try { localStorage.setItem('tactic.squadPanel', value ? '1' : '0') } catch { /* ignoré */ }
  }
  /** Phase affichée sur le terrain (avec ou sans ballon), les deux côte à côte, combinée ou visualiseur dynamique. */
  const [phaseView, setPhaseView] = useState<PhaseView>('ip')
  /** Phase active à l'intérieur du visualiseur dynamique. */
  const [vizPhase, setVizPhase] = useState<Phase>('ip')
  const both = phaseView === 'both'
  const combined = phaseView === 'combined'
  const visualizer = phaseView === 'visualizer'
  /** Phase des réglages de la barre (formation) et du panneau : suit le visualiseur, ou avec ballon quand les deux sont affichées. */
  const phase: Phase = visualizer ? vizPhase : both || combined ? 'ip' : phaseView
  // Fenêtre en portrait (écran vertical) : panneau sous le terrain, redimensionnable.
  const portrait = useIsPortrait()
  const compact = useIsCompactWidth()
  const stacked = portrait && !big
  // Fenêtre compacte en paysage (demi-écran vertical 1080×940…) : le panneau passe par-dessus le terrain, comme en grande vue.
  const overlay = big || (compact && !portrait)
  // En mode « Les deux », les terrains s'empilent uniquement en portrait (1080×1920) et restent côte à côte sans scroll en demi-écran (1080×940) et en 1440p.
  const stackPitches = both && portrait
  const { ratio: panelRatio, startResize: startPanelResize } = useVerticalSplit('tactic.panelHeight', 0.32, 0.18, 0.56)
  const setBig = (value: boolean) => {
    setBigState(value)
    try { localStorage.setItem('tactic.bigView', value ? '1' : '0') } catch { /* ignoré */ }
  }

  // Échap quitte la grande vue (sauf si une fiche joueur est ouverte : elle se ferme d'abord).
  useEffect(() => {
    if (!big || openId !== null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-state="open"][role="dialog"], [data-radix-popper-content-wrapper]')) {
        setBigState(false)
        try { localStorage.setItem('tactic.bigView', '0') } catch { /* ignoré */ }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [big, openId])

  // Distance minimale : un simple clic ouvre toujours la fiche joueur.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  // Postes vus dans la phase affichée : déplacements et formations s'appliquent à cette phase.
  const views: Record<Phase, TacticSlot[]> = { ip: phaseSlots(draft.slots, 'ip'), oop: phaseSlots(draft.slots, 'oop') }
  const view = views[phase]
  const layout = layoutName(view)
  const lineups = useMemo(() => ({
    // Seuls les joueurs placés sont titulaires : les postes vides se comblent avec les boutons de la barre.
    ip: computeLineup(draft.slots, players, roles, draft.excludedPlayerIds, 'ip', false),
    oop: computeLineup(draft.slots, players, roles, draft.excludedPlayerIds, 'oop', false),
  }), [draft.slots, draft.excludedPlayerIds, players, roles])
  const lineup = lineups[phase]
  const summary = summarizeLineup(lineup)
  const starterIds = new Set(lineup.slots.flatMap((s) => (s.starter ? [s.starter.player.id] : [])))
  // ni titulaires ni premières doublures (celles affichées sur les cartes) ; les doublures de rang suivant gardent leur poste
  const usedIds = new Set([...starterIds, ...lineup.slots.flatMap((s) => (s.backups[0] ? [s.backups[0].player.id] : []))])
  const laterBackupOf = new Map(lineup.slots.flatMap((s) => s.backups.slice(1).map((b) => [b.player.id, s.slot.position] as const)))
  const unused = players
    .filter((p) => !usedIds.has(p.id))
    .map((p) => ({ player: p, best: bestRole(p, roles), backupOf: laterBackupOf.get(p.id) ?? null }))
    .sort((a, b) => (b.best?.rating.score ?? 0) - (a.best?.rating.score ?? 0))

  const update = (patch: Partial<NewTactic>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setDirty(true)
  }
  const apply = (a: Assignment) => update(a)
  const updateSlot = (slotId: string, patch: Partial<TacticSlot>) =>
    update({ slots: draft.slots.map((s) => (s.slotId === slotId ? { ...s, ...patch } : s)) })
  const updateShape = (ph: Phase, slotId: string, patch: { roleId?: string }) =>
    update({ slots: patchShape(draft.slots, ph, slotId, patch) })
  const updateView = (ph: Phase, next: TacticSlot[]) => update({ slots: mergePhase(draft.slots, ph, next, roles) })
  const issues = useMemo(() => roleIssues(draft.slots, roles), [draft.slots, roles])
  const allPinned = draft.slots.every((s) => s.pinned)

  const onDragStart = (e: DragStartEvent) => {
    const data = e.active.data.current as DragData
    if (data.kind === 'player') {
      const player = players.find((p) => p.id === data.playerId)
      setDragged(player ? { kind: 'player', player } : null)
      // Un titulaire glissé peut être déposé dans l'effectif : on affiche cette zone.
      if (player && starterIds.has(player.id)) setTab('squad')
    } else {
      const slot = lineups[data.phase].slots.find((s) => s.slot.id === data.slotId)
      setDragged(slot ? { kind: 'card', slot, phase: data.phase } : null)
    }
  }

  const onDragOver = (e: DragOverEvent) => {
    const id = e.over?.id
    const data = e.active.data.current as DragData
    if (data.kind !== 'player' || typeof id !== 'string' || !id.startsWith(SLOT_PREFIX)) return setOverSlot(null)
    const [ph, slotId] = id.slice(SLOT_PREFIX.length).split(':')
    setOverSlot({ phase: ph as Phase, slotId })
  }

  const endDrag = () => {
    setDragged(null)
    setOverSlot(null)
  }

  const onDragEnd = (e: DragEndEvent) => {
    endDrag()
    const overId = e.over?.id
    if (typeof overId !== 'string') return
    const data = e.active.data.current as DragData
    if (data.kind === 'card') {
      if (!overId.startsWith(CELL_PREFIX)) return
      const [ph, row, col] = overId.slice(CELL_PREFIX.length).split(':')
      if (ph !== data.phase) return
      updateView(data.phase, moveSlot(views[data.phase], data.slotId, Number(row), Number(col), roles, data.phase))
    } else if (overId === BENCH_ID) {
      if (starterIds.has(data.playerId)) apply(benchPlayer(lineup, draft.excludedPlayerIds, data.playerId))
    } else if (overId.startsWith(SLOT_PREFIX)) {
      // Identifiant « slot:<phase>:<poste> » : le poste est le même dans les deux phases.
      apply(placePlayer(lineup, draft.excludedPlayerIds, data.playerId, overId.slice(SLOT_PREFIX.length).split(':')[1]))
    }
  }

  // Sauvegarde automatique : peu après la dernière modification, avant de changer de tactique et en quittant la page.
  // Les écritures passent l'une après l'autre (une nouvelle tactique n'est créée qu'une fois).
  const draftRef = useRef(draft)
  const dirtyRef = useRef(dirty)
  const savedId = useRef(draft.id)
  const queue = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    draftRef.current = draft
    dirtyRef.current = dirty
  })
  const persist = () => {
    queue.current = queue.current.then(async () => {
      const snapshot = draftRef.current
      // La formation enregistrée est celle avec ballon.
      const saved = await saveTactic({ ...snapshot, id: snapshot.id ?? savedId.current, formation: layoutName(snapshot.slots).presetId })
      savedId.current = saved.id
      setDraft((d) => (d === snapshot ? saved : { ...d, id: saved.id }))
      if (draftRef.current === snapshot) setDirty(false)
    }).catch((e) => { toast.error(String(e)) })
    return queue.current
  }
  useEffect(() => {
    if (!dirty) return
    const timer = setTimeout(() => void persist(), 800)
    return () => clearTimeout(timer)
  })
  useEffect(() => () => { if (dirtyRef.current) void persist() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const select = async (value: string) => {
    if (dirty) await persist()
    const next = value === NEW_TACTIC ? newTactic(t.tactic.defaultName, layout.presetId) : tactics.find((tc) => tc.id === Number(value))!
    savedId.current = next.id
    setDirty(value === NEW_TACTIC)
    setDraft(next)
  }

  const remove = async () => {
    if (draft.id === undefined || !(await askConfirm(t.tactic.deleteConfirm(draft.name)))) return
    await queue.current
    await deleteTactic(draft.id)
    const next = tactics.find((tc) => tc.id !== draft.id) ?? newTactic(t.tactic.defaultName)
    savedId.current = next.id
    setDraft(next)
    setDirty(false)
  }

  const noticeText = (n: FmTacticNotice): string => {
    const texts = t.tactic.exportFmNotice
    const role = (id: string) => { const r = roles.find((x) => x.id === id) ?? DEFAULT_ROLES.find((x) => x.id === id); return r ? roleName(r) : id }
    switch (n.kind) {
      case 'role_replaced': return texts.roleReplaced(t.positions[n.position], t.tactic.phase[n.phase], role(n.roleId), role(n.usedId))
      case 'role_rule': return texts.roleRule(t.positions[n.position], t.tactic.phase[n.phase], role(n.roleId))
      case 'gk_short': return texts.gkShort
      case 'single_setting': return texts.singleSetting(t.tactic.fields[n.field], t.tactic.teamValues[n.used])
    }
  }

  /** Enregistre la tactique affichée dans un fichier que FM27 sait charger, et signale ce qu'il ne peut pas reprendre. */
  const exportToFm = async () => {
    try {
      const { body, notices } = encodeFmTactic(draft.slots, roles, draft.instructions)
      const path = await exportFmTactic(draft.name || t.tactic.defaultName, body)
      if (!path) return
      const done = t.tactic.exportFmDone(path.split(/[\\/]/).pop() ?? path)
      if (notices.length === 0) toast.success(done, { description: t.tactic.exportFmHint })
      else {
        toast.warning(done, {
          duration: 20_000,
          description: <ul className="list-disc pl-4">{notices.map(noticeText).map((text) => <li key={text}>{text}</li>)}</ul>,
        })
      }
    } catch (e) {
      toast.error(t.tactic.exportFmFailed(e instanceof Error ? e.message : String(e)))
    }
  }

  /** Nouvelle tactique complète : schémas IP/OOP, rôles équilibrés, consignes d'équipe et individuelles. */
  const createOptimal = async () => {
    if (optimizing) return
    setOptimizing(true)
    try {
      if (dirty) await persist()
      const leagueContext = await resolveLeagueContext(players, roles, activeClub.saveId ?? null)
      const opt = optimizeTactic(players, roles, { leagueContext, form: await loadSquadForm(players, history, activeClub.saveId ?? null) })
      const shapeTag = opt.ipShape === opt.oopShape ? opt.ipShape : `${opt.ipShape} / ${opt.oopShape}`
      const name = t.tactic.optimalName(shapeTag)
      savedId.current = undefined
      setDraft({
        name,
        formation: opt.formationId,
        slots: opt.slots,
        excludedPlayerIds: [],
        notes: '',
        instructions: opt.instructions,
      })
      setDirty(true)
      // Affiche immédiatement le rapport et la vue combinée si les formes IP/OOP diffèrent.
      setTab('instructions')
      setInstSubTab('report')
      if (overlay) setPanelOpen(true)
      else if (!panelShown) setPanelShown(true)
      if (opt.ipShape !== opt.oopShape && phaseView === 'ip') setPhaseView('combined')
      toast.success(t.tactic.optimalCreatedFull(name, t.tactic.styles[opt.analysis.styleId], opt.analysis.scores.xi.toFixed(0)))
    } finally {
      setOptimizing(false)
    }
  }

  const updateTeamInstructions = (patch: Partial<TeamInstructions>) => {
    const cur = normalizeTacticInstructions(draft.instructions)
    update({ instructions: { ...cur, team: { ...cur.team, ...patch } } })
  }

  const resetTeamInstructions = () => {
    const cur = normalizeTacticInstructions(draft.instructions)
    update({ instructions: { ...cur, team: { ...DEFAULT_TEAM_INSTRUCTIONS } } })
  }

  const toggleSlotInstruction = (slotId: string, key: PlayerInstructionKey) => {
    update({ slots: toggleInstructionOnSlots(draft.slots, slotId, key) })
  }

  const openSlotInstructions = (slotId: string) => {
    setSelectedPiSlot(slotId)
    setTab('instructions')
    setInstSubTab('players')
    if (overlay) setPanelOpen(true)
    else if (!panelShown) setPanelShown(true)
  }

  const clearXi = () => update({ slots: clearEleven(draft.slots), excludedPlayerIds: [] })
  const fillXi = () => update({ slots: fillEmptySlots(draft.slots, players, roles, draft.excludedPlayerIds) })
  const bestXi = () => update(bestEleven(draft.slots, players, roles))
  const emptySlots = lineup.slots.filter((s) => !s.starter).length
  const showPanel = overlay ? panelOpen : panelShown
  const togglePanel = () => (overlay ? setPanelOpen((v) => !v) : setPanelShown(!panelShown))

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={endDrag}>
      <div className={big ? 'fixed inset-0 z-40 flex flex-col bg-background' : 'flex h-full flex-col'}>
        <PageHeader title={t.tactic.title}
          className="border-b border-border bg-card py-1.5"
          actions={
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {/* CTA principal : Tactique optimale en bleu Atlassian */}
              <Button size="sm"
                className="h-8 border-transparent bg-primary px-2.5 text-xs font-semibold text-background hover:bg-info-text"
                onClick={createOptimal} disabled={optimizing} title={t.tactic.optimalTitle}>
                {optimizing ? <Loader2Icon className="size-3.5 animate-spin" /> : <TrophyIcon className="size-3.5" />}
                <span className="max-xl:sr-only">{optimizing ? t.tactic.optimalComputing : t.tactic.optimal}</span>
              </Button>
              <Button variant="secondary" size="sm" className="h-8 px-2.5 text-xs" onClick={bestXi} title={t.tactic.bestTitle}>
                <SparklesIcon className="size-3.5 text-warning" />
                <span className={TOOL_LABEL}>{t.tactic.best}</span>
              </Button>
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={fillXi} disabled={emptySlots === 0} title={t.tactic.fillTitle}>
                <WandIcon className="size-3.5 text-success-text" />
                <span className={TOOL_LABEL}>{t.tactic.fill}</span>
              </Button>
              {/* panneau masqué : la note du XI reste visible dans la barre */}
              {!showPanel && (
                <span className={cn('inline-flex h-8 items-center rounded-md px-2.5 text-xs font-semibold tabular-nums ring-1', scoreColor(summary.average))}>
                  {t.tactic.xiRating} {summary.average.toFixed(0)}
                </span>
              )}
              {/* afficher / masquer l'effectif : dans toutes les vues (normale, grande, portrait) */}
              <Button variant="outline" size="sm" className="h-8" onClick={togglePanel} title={showPanel ? t.tactic.hideSquad : t.tactic.showSquad}>
                {showPanel ? (stacked ? <PanelBottomCloseIcon /> : <PanelRightCloseIcon />) : (stacked ? <PanelBottomOpenIcon /> : <PanelRightOpenIcon />)}
                <span className={TOOL_LABEL}>{showPanel ? t.tactic.hideSquad : t.tactic.showSquad}</span>
              </Button>
              <Button variant="outline" size="sm" className="h-8" onClick={() => setBig(!big)} title={big ? t.tactic.exitBigViewTitle : t.tactic.bigViewTitle}>
                {big ? <Minimize2Icon /> : <Maximize2Icon />}
                <span className={TOOL_LABEL}>{big ? t.tactic.exitBigView : t.tactic.bigView}</span>
              </Button>
              <Button variant="outline" size="sm" className="h-8" onClick={exportToFm} title={t.tactic.exportFmTitle}>
                <DownloadIcon />
                <span className={TOOL_LABEL}>{t.tactic.exportFm}</span>
              </Button>
              {draft.id !== undefined && (
                <Button variant="destructive" size="icon" className="size-8" onClick={remove} title={t.common.delete} aria-label={t.common.delete}>
                  <Trash2Icon className="size-3.5" />
                </Button>
              )}
              <span className="inline-flex h-8 items-center gap-1 px-1 text-xs text-muted-foreground" title={t.tactic.autoSaveTitle}>
                {dirty ? <Loader2Icon className="size-3.5 animate-spin text-info-text" /> : <CheckIcon className="size-3.5 text-success-text" />}
                <span className={TOOL_LABEL}>{dirty ? t.tactic.autoSaving : t.common.saved}</span>
              </span>
            </div>
          }>
          <Select value={draft.id !== undefined ? String(draft.id) : NEW_TACTIC} onValueChange={select}>
            <SelectTrigger size="sm" className="h-8 w-36 border-border-strong bg-surface-sunken text-foreground sm:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              {tactics.map((tc) => <SelectItem key={tc.id} value={String(tc.id)}>{tc.name}</SelectItem>)}
              {draft.id === undefined && <SelectItem value={NEW_TACTIC}>{draft.name || t.tactic.defaultName}</SelectItem>}
              {draft.id !== undefined && <SelectItem value={NEW_TACTIC}>{t.tactic.newTactic}</SelectItem>}
            </SelectContent>
          </Select>
          <Input className="h-8 w-32 border-border-strong bg-surface-sunken text-foreground sm:w-40" value={draft.name} aria-label={t.tactic.name} onChange={(e) => update({ name: e.target.value })} />
          <Select value={layout.presetId} onValueChange={(v) => updateView(phase, remapSlots(view, getFormation(v), roles, phase))}>
            <SelectTrigger size="sm" className="h-8 w-32 border-border-strong bg-surface-sunken text-foreground sm:w-36" title={both ? t.tactic.formationBothTitle : t.tactic.formationTitle}><SelectValue /></SelectTrigger>
            <SelectContent>
              {layout.presetId === CUSTOM_FORMATION_ID && (
                <SelectItem value={CUSTOM_FORMATION_ID} disabled>{t.customFormation(layout.shape)}</SelectItem>
              )}
              {FORMATIONS.map((f) => <SelectItem key={f.id} value={f.id}>{t.formations[f.id] ?? f.id}</SelectItem>)}
            </SelectContent>
          </Select>
          <ToggleGroup type="single" size="sm" value={phaseView} title={t.tactic.phaseTitle}
            className="gap-0.5 rounded-lg border border-border bg-surface-sunken p-0.5"
            onValueChange={(v) => v && setPhaseView(v as PhaseView)}>
            <ToggleGroupItem value="ip" className="h-6.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[state=on]:bg-success-soft data-[state=on]:text-success-text data-[state=on]:shadow-xs sm:px-2.5">
              {t.tactic.phase.ip}
            </ToggleGroupItem>
            <ToggleGroupItem value="oop" className="h-6.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[state=on]:bg-teal-soft data-[state=on]:text-teal-text data-[state=on]:shadow-xs sm:px-2.5">
              {t.tactic.phase.oop}
            </ToggleGroupItem>
            <ToggleGroupItem value="both" className="h-6.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[state=on]:bg-secondary data-[state=on]:text-foreground sm:px-2.5" title={t.tactic.bothPhasesTitle}>
              <ColumnsIcon />{t.tactic.bothPhases}
            </ToggleGroupItem>
            <ToggleGroupItem value="combined" className="h-6.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[state=on]:bg-secondary data-[state=on]:text-foreground sm:px-2.5" title={t.tactic.combinedTitle}>
              <LayersIcon />{t.tactic.combined}
            </ToggleGroupItem>
            <ToggleGroupItem value="visualizer" className="h-6.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground data-[state=on]:bg-info-soft data-[state=on]:text-info-text sm:px-2.5" title={t.tactic.visualizerTitle}>
              <RadarIcon />{t.tactic.visualizer}
            </ToggleGroupItem>
          </ToggleGroup>
        </PageHeader>

        <div className={cn('relative flex min-h-0 flex-1 overflow-hidden', stacked ? 'flex-col' : cn('gap-3', big ? 'p-2.5' : 'p-3'))}>
          {/* Les deux phases : empilées en portrait (1080×1920), côte à côte en demi-écran (1080×940) et 1440p — jamais de scroll. */}
          <div className={cn(
            'relative flex min-h-0 min-w-0 flex-1 gap-2.5',
            stacked && (big ? 'p-2.5' : 'p-3 pb-2'),
            stackPitches && 'flex-col',
          )}>
            {visualizer ? (
              <div className="flex min-h-0 min-w-0 flex-1">
                <TacticVisualizer
                  slots={draft.slots}
                  lineups={lineups}
                  instructions={draft.instructions}
                  phase={vizPhase}
                  onPhaseChange={setVizPhase}
                  big={big}
                  onOpen={setOpenId}
                />
              </div>
            ) : (both ? PHASES : [phase]).map((ph) => (
              <div key={ph} className="flex min-h-0 min-w-0 flex-1">
                <PitchView phase={ph} lineup={lineups[ph]} view={views[ph]} roles={roles} starterIds={starterIds}
                  big={big}
                  label={both ? `${t.tactic.phase[ph]} · ${summarizeLineup(lineups[ph]).phases[ph].toFixed(0)}` : null}
                  oop={combined ? lineups.oop : null}
                  movingId={dragged?.kind === 'card' && dragged.phase === ph ? dragged.slot.slot.id : null}
                  acceptsPlayers={dragged?.kind !== 'card'}
                  onRole={(slotId, roleId) => updateShape(ph, slotId, { roleId })}
                  onPin={(slotId, pinned) => update({ slots: setPinned(draft.slots, slotId, pinned, roles) })}
                  onRemove={(s) => updateSlot(s.slot.id, { lockedPlayerId: null })}
                  onInstructions={openSlotInstructions}
                  onOpen={setOpenId} />
              </div>
            ))}

            {/* HUD flottant d'utilitaires en bas à gauche du terrain (à l'écart de la carte GK centrée) */}
            {!visualizer && (
              <div className="pointer-events-auto absolute bottom-2.5 left-2.5 z-20 flex max-w-[calc(100%-1.25rem)] flex-wrap items-center gap-0.5 rounded-md border border-border-strong bg-popover/92 px-1.5 py-1 shadow-lg backdrop-blur-md">
                <Button variant={allPinned ? 'secondary' : 'ghost'} size="sm"
                  className={cn('h-6 gap-1 rounded px-2 text-[11px]', allPinned ? 'bg-info-soft text-info-text hover:bg-info-soft/80' : 'text-muted-foreground hover:bg-border-strong/60 hover:text-foreground')}
                  onClick={() => update({ slots: setAllPinned(draft.slots, !allPinned, roles) })}
                  title={allPinned ? t.tactic.unpinAllTitle : t.tactic.pinAllTitle}>
                  {allPinned ? <LockIcon className="size-3" /> : <LockOpenIcon className="size-3" />}
                  <span>{allPinned ? t.tactic.unpinAll : t.tactic.pinAll}</span>
                </Button>
                {phaseView !== 'ip' && (
                  <Button variant="ghost" size="sm"
                    className="h-6 gap-1 rounded px-2 text-[11px] text-muted-foreground hover:bg-border-strong/60 hover:text-foreground"
                    onClick={() => update({ slots: copyInPossession(draft.slots) })} title={t.tactic.copyFromIpTitle}>
                    <CopyIcon className="size-3" />
                    <span>{t.tactic.copyFromIp}</span>
                  </Button>
                )}
                <Button variant={showPanel && tab === 'instructions' ? 'secondary' : 'ghost'} size="sm"
                  className={cn('h-6 gap-1 rounded px-2 text-[11px]', showPanel && tab === 'instructions' ? 'bg-success-soft text-success-text hover:bg-success-soft/80' : 'text-muted-foreground hover:bg-border-strong/60 hover:text-foreground')}
                  onClick={() => {
                    setTab('instructions')
                    if (overlay) setPanelOpen(true)
                    else if (!panelShown) setPanelShown(true)
                  }}>
                  <SlidersHorizontalIcon className="size-3" />
                  <span>{t.tactic.instructions}</span>
                </Button>
                {issues.length > 0 && (
                  <Button variant="ghost" size="sm"
                    className="h-6 gap-1 rounded bg-danger-faint px-2 text-[11px] text-danger-text hover:bg-danger-soft hover:text-danger-text"
                    onClick={() => update({ slots: fixRoles(draft.slots, players, roles) })}
                    title={[t.tactic.fixRolesTitle, ...issues.map((i) => `${t.positions[i.position]} · ${roleName(i.role)}: ${roleRuleText(t, i.role, i.rule, i.phase)}`)].join('\n')}>
                    <TriangleAlertIcon className="size-3" />
                    <span>{t.tactic.fixRoles(issues.length)}</span>
                  </Button>
                )}
                <div className="mx-0.5 h-3.5 w-px bg-border-strong" />
                <Button variant="ghost" size="sm"
                  className="h-6 gap-1 rounded px-2 text-[11px] text-muted-foreground hover:bg-danger-faint hover:text-danger-text"
                  onClick={clearXi} title={t.tactic.resetTitle}>
                  <EraserIcon className="size-3" />
                  <span>{t.tactic.reset}</span>
                </Button>
              </div>
            )}
          </div>

          {showPanel && (
            <aside style={stacked ? { height: `${Math.round(panelRatio * 100)}%` } : undefined}
              className={cn(
                'flex min-h-0 shrink-0 flex-col',
                // écran vertical : volet inférieur redimensionnable ; 1440p : colonne fixe à droite
                stacked ? 'min-h-[180px] w-full bg-background/95' : 'w-[370px] gap-3',
                overlay && 'absolute top-3 right-3 bottom-3 z-30 max-w-[calc(100%-1.5rem)] rounded-xl border border-border-strong bg-card/96 p-3 shadow-2xl backdrop-blur animate-in slide-in-from-right-8 fade-in-0',
              )}>
              {stacked && <ResizeHandle onPointerDown={startPanelResize} title={t.common.resizePane} />}
              <div className={cn('flex min-h-0 flex-1 flex-col gap-2.5', stacked && 'p-3 pt-2')}>
                <SummaryPanel summary={summary} compact={stacked} />
                <Tabs value={tab} onValueChange={(v) => setTab(v as PanelTab)} className="min-h-0 flex-1 gap-0 overflow-hidden rounded-lg border border-border bg-card">
                  <TabsList variant="line" className="w-full shrink-0 justify-start overflow-x-auto border-b border-border bg-surface-sunken/70 px-1.5">
                    <TabsTrigger value="squad" className="flex-none px-2 text-xs">{t.tactic.squad}</TabsTrigger>
                    <TabsTrigger value="backups" className="flex-none px-2 text-xs" title={t.tactic.backupsTitle}>{t.tactic.backups}</TabsTrigger>
                    <TabsTrigger value="unused" className="flex-none px-2 text-xs">{t.tactic.unused(unused.length)}</TabsTrigger>
                    <TabsTrigger value="instructions" className="flex-none px-2 text-xs">{t.tactic.instructions}</TabsTrigger>
                  </TabsList>
                  {/* forceMount : la zone « effectif » reste une cible de dépôt même quand l'onglet est caché. */}
                  <TabsContent value="squad" forceMount className="min-h-0 overflow-y-auto data-[state=inactive]:hidden">
                    <SquadList players={players} roles={roles} excludedIds={draft.excludedPlayerIds}
                      starterIds={starterIds} dropActive={dragged?.kind === 'player' && starterIds.has(dragged.player.id)}
                      twoColumns={stacked}
                      onOpen={setOpenId}
                      onRestore={(id) => update({ excludedPlayerIds: draft.excludedPlayerIds.filter((x) => x !== id) })} />
                  </TabsContent>
                  <TabsContent value="backups" className="min-h-0 overflow-y-auto p-2">
                    <BackupsList lineup={lineup} twoColumns={stacked} onOpen={setOpenId} />
                  </TabsContent>
                  <TabsContent value="unused" className="min-h-0 overflow-y-auto p-2">
                    <UnusedList unused={unused} excludedIds={draft.excludedPlayerIds} twoColumns={stacked} onOpen={setOpenId} />
                  </TabsContent>
                  <TabsContent value="instructions" className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <TacticInstructionsPanel
                      tacticName={draft.name}
                      slots={draft.slots}
                      players={players}
                      roles={roles}
                      form={form}
                      instructions={draft.instructions}
                      notes={draft.notes}
                      subTab={instSubTab}
                      onSubTab={setInstSubTab}
                      selectedSlotId={selectedPiSlot}
                      onSelectSlot={setSelectedPiSlot}
                      onChangeTeam={updateTeamInstructions}
                      onResetTeam={resetTeamInstructions}
                      onToggleSlotInstruction={toggleSlotInstruction}
                      onChangeNotes={(notes) => update({ notes })}
                      onImproveRoles={(slots) => update({ slots })}
                    />
                  </TabsContent>
                </Tabs>
              </div>
            </aside>
          )}
        </div>

        {openId !== null && <PlayerSheet playerId={openId} onClose={() => setOpenId(null)} />}
      </div>

      <DragOverlay dropAnimation={null}>
        {dragged?.kind === 'player' && (
          <div className="pointer-events-none flex w-max items-center gap-2 rounded-lg border border-warning bg-popover px-2.5 py-1.5 text-sm font-semibold text-foreground shadow-2xl">
            {dragged.player.name}
          </div>
        )}
        {dragged?.kind === 'card' && (
          <div className="pointer-events-none flex items-center gap-2 rounded-lg border border-primary bg-popover px-2.5 py-1.5 text-sm text-foreground shadow-2xl">
            <PositionChip position={dragged.slot.slot.position} />
            <span>{roleName(dragged.slot.role)}</span>
            {dragged.slot.starter && (
              <span className="text-muted-foreground">· {dragged.slot.starter.player.name}</span>
            )}
          </div>
        )}
      </DragOverlay>

      {/* Comparaison à côté de la carte survolée, toujours entièrement dans la fenêtre. */}
      {dragged?.kind === 'player' && overSlot && (() => {
        const shown = lineups[overSlot.phase].slots.find((s) => s.slot.id === overSlot.slotId)
        const ip = lineups.ip.slots.find((s) => s.slot.id === overSlot.slotId)
        const oop = lineups.oop.slots.find((s) => s.slot.id === overSlot.slotId)
        if (!shown?.starter || !ip || !oop || shown.starter.player.id === dragged.player.id) return null
        return (
          <FloatingNextTo anchor={`${overSlot.phase}:${overSlot.slotId}`}>
            <ReplaceCompare phase={overSlot.phase} shown={shown} ip={ip} oop={oop} incoming={dragged.player}
              swap={starterIds.has(dragged.player.id)} />
          </FloatingNextTo>
        )
      })()}
    </DndContext>
  )
}

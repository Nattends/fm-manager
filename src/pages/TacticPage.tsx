import {
  DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core'
import {
  CheckIcon, ColumnsIcon, CopyIcon, EraserIcon, GripVerticalIcon, LayersIcon, Maximize2Icon, Minimize2Icon,
  PanelBottomCloseIcon, PanelBottomOpenIcon, PanelRightCloseIcon, PanelRightOpenIcon,
  Loader2Icon, LockIcon, LockOpenIcon, RadarIcon, SlidersHorizontalIcon, SparklesIcon, Trash2Icon, TrophyIcon, Undo2Icon, WandIcon, XIcon,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { askConfirm } from '@/lib/confirm'
import { cn } from '@/lib/utils'
import { useIsCompactWidth, useIsPortrait, useVerticalSplit } from '@/lib/windowMode'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { FamiliarityTag, PositionChip } from '@/components/chips'
import { PageHeader, ResizeHandle, StatTile } from '@/components/layout'
import { Nationality } from '@/components/Nationality'
import { RolePicker } from '@/components/RolePicker'
import {
  TacticInstructionsPanel, type InstructionsSubTab,
} from '@/components/TacticInstructionsPanel'
import { TacticVisualizer } from '@/components/TacticVisualizer'
import { AvgRating, RatingBadge, StatBar } from '@/components/ui'
import { LINE_COLORS, attrColor, lineColorOf, scoreColor, scoreText, type LineColorKey } from '@/components/styles'
import { CUSTOM_FORMATION_ID, FORMATIONS, getFormation, type Formation } from '@/domain/formations'
import {
  bestEleven, benchPlayer, canPlace, clearEleven, computeLineup, fillEmptySlots, copyInPossession, keyAttributesAt, rateAtSlot, defaultTacticSlots, isAvailable, layoutName, mergePhase, moveSlot,
  patchShape, phaseSlots, placePlayer, setAllPinned, setPinned, summarizeLineup,
  type Assignment, type Lineup, type LineupSlot, type LineupSummary, type PitchLine,
} from '@/domain/lineup'
import { PITCH_COLS, PITCH_ROWS, cellCenter, positionAt } from '@/domain/pitch'
import { POSITIONS } from '@/domain/positions'
import { bestRole, type RoleRating } from '@/domain/rating'
import {
  DEFAULT_TEAM_INSTRUCTIONS, defaultTacticInstructions, normalizeTacticInstructions, sanitizePlayerInstructions,
  toggleInstructionOnSlots, type PlayerInstructionKey, type TeamInstructions,
} from '@/domain/tacticInstructions'
import { optimizeTactic } from '@/domain/tacticOptimizer'
import type { NewTactic, Phase, Player, RoleDefinition, TacticSlot } from '@/domain/types'
import type { Position } from '@/domain/positions'
import { useI18n } from '@/i18n'
import { resolveLeagueContext } from '@/lib/leagueContext'
import { useStore } from '@/store'
import { PlayerSheet } from './PlayerSheet'

const BENCH_ID = 'bench'
const SLOT_PREFIX = 'slot:'
const CELL_PREFIX = 'cell:'
const NEW_TACTIC = 'new'

/** Ce qui est glissé : un joueur, ou une carte de poste (changement de formation). */
type DragData = { kind: 'player'; playerId: number } | { kind: 'card'; slotId: string; phase: Phase }

type Dragged = { kind: 'player'; player: Player } | { kind: 'card'; slot: LineupSlot; phase: Phase }

/** Terrain affiché : une phase, les deux côte à côte, superposées, ou visualiseur dynamique. */
type PhaseView = Phase | 'both' | 'combined' | 'visualizer'
const PHASES: Phase[] = ['ip', 'oop']

type PanelTab = 'backups' | 'unused' | 'squad' | 'instructions'


/**
 * Largeur / hauteur maximale du terrain (plus large que réel, pour des cartes lisibles). Le terrain est
 * toujours vertical (but adverse en haut) et prend toute la hauteur disponible ; il n'est moins large
 * que si sa zone l'est.
 */
const PITCH_RATIO = 1.25
const BIG_VIEW_KEY = 'tactic.bigView'

/**
 * Libellé d'un bouton de la barre d'outils : masqué (icône seule, détail au survol) sous 1536 px de large,
 * pour que la barre tienne sur une ligne et laisse la hauteur au terrain.
 */
const TOOL_LABEL = 'max-2xl:sr-only'

/** Position d'un point du terrain (en %) à l'écran. */
function pitchPoint(x: number, y: number): { left: string; top: string } {
  return { left: `${x}%`, top: `${y}%` }
}

const PANEL_KEY = 'tactic.squadPanel'

function loadPanelShown(): boolean {
  try { return localStorage.getItem(PANEL_KEY) !== '0' } catch { return true }
}

function loadBigView(): boolean {
  try { return localStorage.getItem(BIG_VIEW_KEY) === '1' } catch { return false }
}

function newTactic(name: string, formationId = '4-2-3-1'): NewTactic {
  const f = getFormation(formationId)
  return { name, formation: f.id, slots: defaultTacticSlots(f), excludedPlayerIds: [], notes: '', instructions: defaultTacticInstructions() }
}

/** Applique une formation prédéfinie en gardant rôles, devoirs, verrous et consignes compatibles des postes communs. */
function remapSlots(prev: TacticSlot[], formation: Formation, roles: RoleDefinition[]): TacticSlot[] {
  return defaultTacticSlots(formation).map((fresh, i) => {
    const old = prev.find((p) => p.slotId === fresh.slotId)
    if (!old) return fresh
    const pos = formation.slots[i].position
    const role = roles.find((r) => r.id === old.roleId)
    const keepRole = role?.positions.includes(pos)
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
  const { players: allPlayers, roles, tactics, activeClub, saveTactic, deleteTactic } = useStore()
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
    try { localStorage.setItem(PANEL_KEY, value ? '1' : '0') } catch { /* ignoré */ }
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
    try { localStorage.setItem(BIG_VIEW_KEY, value ? '1' : '0') } catch { /* ignoré */ }
  }

  // Échap quitte la grande vue (sauf si une fiche joueur est ouverte : elle se ferme d'abord).
  useEffect(() => {
    if (!big || openId !== null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[data-state="open"][role="dialog"], [data-radix-popper-content-wrapper]')) {
        setBigState(false)
        try { localStorage.setItem(BIG_VIEW_KEY, '0') } catch { /* ignoré */ }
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
      updateView(data.phase, moveSlot(views[data.phase], data.slotId, Number(row), Number(col), roles))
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

  /** Nouvelle tactique complète : schémas IP/OOP, rôles équilibrés, consignes d'équipe et individuelles. */
  const createOptimal = async () => {
    if (optimizing) return
    setOptimizing(true)
    try {
      if (dirty) await persist()
      const leagueContext = await resolveLeagueContext(players, roles, activeClub.saveId ?? null)
      const opt = optimizeTactic(players, roles, { leagueContext })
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
                className="h-8 border-transparent bg-[#579DFF] px-2.5 text-xs font-semibold text-[#1D2125] hover:bg-[#85B8FF]"
                onClick={createOptimal} disabled={optimizing} title={t.tactic.optimalTitle}>
                {optimizing ? <Loader2Icon className="size-3.5 animate-spin" /> : <TrophyIcon className="size-3.5" />}
                <span className="max-xl:sr-only">{optimizing ? t.tactic.optimalComputing : t.tactic.optimal}</span>
              </Button>
              <Button variant="secondary" size="sm" className="h-8 px-2.5 text-xs" onClick={bestXi} title={t.tactic.bestTitle}>
                <SparklesIcon className="size-3.5 text-[#F5CD47]" />
                <span className={TOOL_LABEL}>{t.tactic.best}</span>
              </Button>
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={fillXi} disabled={emptySlots === 0} title={t.tactic.fillTitle}>
                <WandIcon className="size-3.5 text-[#7EE2B8]" />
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
              {draft.id !== undefined && (
                <Button variant="destructive" size="icon" className="size-8" onClick={remove} title={t.common.delete} aria-label={t.common.delete}>
                  <Trash2Icon className="size-3.5" />
                </Button>
              )}
              <span className="inline-flex h-8 items-center gap-1 px-1 text-xs text-[#9FADBC]" title={t.tactic.autoSaveTitle}>
                {dirty ? <Loader2Icon className="size-3.5 animate-spin text-[#85B8FF]" /> : <CheckIcon className="size-3.5 text-[#7EE2B8]" />}
                <span className={TOOL_LABEL}>{dirty ? t.tactic.autoSaving : t.common.saved}</span>
              </span>
            </div>
          }>
          <Select value={draft.id !== undefined ? String(draft.id) : NEW_TACTIC} onValueChange={select}>
            <SelectTrigger size="sm" className="h-8 w-36 border-[#38414A] bg-[#161A1D] text-[#DEE4EA] sm:w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              {tactics.map((tc) => <SelectItem key={tc.id} value={String(tc.id)}>{tc.name}</SelectItem>)}
              {draft.id === undefined && <SelectItem value={NEW_TACTIC}>{draft.name || t.tactic.defaultName}</SelectItem>}
              {draft.id !== undefined && <SelectItem value={NEW_TACTIC}>{t.tactic.newTactic}</SelectItem>}
            </SelectContent>
          </Select>
          <Input className="h-8 w-32 border-[#38414A] bg-[#161A1D] text-[#DEE4EA] sm:w-40" value={draft.name} aria-label={t.tactic.name} onChange={(e) => update({ name: e.target.value })} />
          <Select value={layout.presetId} onValueChange={(v) => updateView(phase, remapSlots(view, getFormation(v), roles))}>
            <SelectTrigger size="sm" className="h-8 w-32 border-[#38414A] bg-[#161A1D] text-[#DEE4EA] sm:w-36" title={both ? t.tactic.formationBothTitle : t.tactic.formationTitle}><SelectValue /></SelectTrigger>
            <SelectContent>
              {layout.presetId === CUSTOM_FORMATION_ID && (
                <SelectItem value={CUSTOM_FORMATION_ID} disabled>{t.customFormation(layout.shape)}</SelectItem>
              )}
              {FORMATIONS.map((f) => <SelectItem key={f.id} value={f.id}>{t.formations[f.id] ?? f.id}</SelectItem>)}
            </SelectContent>
          </Select>
          <ToggleGroup type="single" size="sm" value={phaseView} title={t.tactic.phaseTitle}
            className="gap-0.5 rounded-lg border border-border bg-[#161A1D] p-0.5"
            onValueChange={(v) => v && setPhaseView(v as PhaseView)}>
            <ToggleGroupItem value="ip" className="h-6.5 rounded-md px-2 text-xs text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA] data-[state=on]:bg-[#164B35] data-[state=on]:text-[#7EE2B8] data-[state=on]:shadow-xs sm:px-2.5">
              {t.tactic.phase.ip}
            </ToggleGroupItem>
            <ToggleGroupItem value="oop" className="h-6.5 rounded-md px-2 text-xs text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA] data-[state=on]:bg-[#164555] data-[state=on]:text-[#9DD9EE] data-[state=on]:shadow-xs sm:px-2.5">
              {t.tactic.phase.oop}
            </ToggleGroupItem>
            <ToggleGroupItem value="both" className="h-6.5 rounded-md px-2 text-xs text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA] data-[state=on]:bg-[#2C333A] data-[state=on]:text-[#DEE4EA] sm:px-2.5" title={t.tactic.bothPhasesTitle}>
              <ColumnsIcon />{t.tactic.bothPhases}
            </ToggleGroupItem>
            <ToggleGroupItem value="combined" className="h-6.5 rounded-md px-2 text-xs text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA] data-[state=on]:bg-[#2C333A] data-[state=on]:text-[#DEE4EA] sm:px-2.5" title={t.tactic.combinedTitle}>
              <LayersIcon />{t.tactic.combined}
            </ToggleGroupItem>
            <ToggleGroupItem value="visualizer" className="h-6.5 rounded-md px-2 text-xs text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA] data-[state=on]:bg-[#1C2B41] data-[state=on]:text-[#85B8FF] sm:px-2.5" title={t.tactic.visualizerTitle}>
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
              <div className="pointer-events-auto absolute bottom-2.5 left-2.5 z-20 flex max-w-[calc(100%-1.25rem)] flex-wrap items-center gap-0.5 rounded-md border border-[#38414A] bg-[#282E33]/92 px-1.5 py-1 shadow-lg backdrop-blur-md">
                <Button variant={allPinned ? 'secondary' : 'ghost'} size="sm"
                  className={cn('h-6 gap-1 rounded px-2 text-[11px]', allPinned ? 'bg-[#1C2B41] text-[#85B8FF] hover:bg-[#1C2B41]/80' : 'text-[#9FADBC] hover:bg-[#38414A]/60 hover:text-[#DEE4EA]')}
                  onClick={() => update({ slots: setAllPinned(draft.slots, !allPinned, roles) })}
                  title={allPinned ? t.tactic.unpinAllTitle : t.tactic.pinAllTitle}>
                  {allPinned ? <LockIcon className="size-3" /> : <LockOpenIcon className="size-3" />}
                  <span>{allPinned ? t.tactic.unpinAll : t.tactic.pinAll}</span>
                </Button>
                {phaseView !== 'ip' && (
                  <Button variant="ghost" size="sm"
                    className="h-6 gap-1 rounded px-2 text-[11px] text-[#9FADBC] hover:bg-[#38414A]/60 hover:text-[#DEE4EA]"
                    onClick={() => update({ slots: copyInPossession(draft.slots) })} title={t.tactic.copyFromIpTitle}>
                    <CopyIcon className="size-3" />
                    <span>{t.tactic.copyFromIp}</span>
                  </Button>
                )}
                <Button variant={showPanel && tab === 'instructions' ? 'secondary' : 'ghost'} size="sm"
                  className={cn('h-6 gap-1 rounded px-2 text-[11px]', showPanel && tab === 'instructions' ? 'bg-[#164B35] text-[#7EE2B8] hover:bg-[#164B35]/80' : 'text-[#9FADBC] hover:bg-[#38414A]/60 hover:text-[#DEE4EA]')}
                  onClick={() => {
                    setTab('instructions')
                    if (overlay) setPanelOpen(true)
                    else if (!panelShown) setPanelShown(true)
                  }}>
                  <SlidersHorizontalIcon className="size-3" />
                  <span>{t.tactic.instructions}</span>
                </Button>
                <div className="mx-0.5 h-3.5 w-px bg-[#38414A]" />
                <Button variant="ghost" size="sm"
                  className="h-6 gap-1 rounded px-2 text-[11px] text-[#9FADBC] hover:bg-[#42221F] hover:text-[#FD9891]"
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
                overlay && 'absolute top-3 right-3 bottom-3 z-30 max-w-[calc(100%-1.5rem)] rounded-xl border border-[#38414A] bg-[#22272B]/96 p-3 shadow-2xl backdrop-blur animate-in slide-in-from-right-8 fade-in-0',
              )}>
              {stacked && <ResizeHandle onPointerDown={startPanelResize} title={t.common.resizePane} />}
              <div className={cn('flex min-h-0 flex-1 flex-col gap-2.5', stacked && 'p-3 pt-2')}>
                <SummaryPanel summary={summary} compact={stacked} />
                <Tabs value={tab} onValueChange={(v) => setTab(v as PanelTab)} className="min-h-0 flex-1 gap-0 overflow-hidden rounded-lg border border-border bg-card">
                  <TabsList variant="line" className="w-full shrink-0 justify-start overflow-x-auto border-b border-border bg-[#161A1D]/70 px-1.5">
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
          <div className="pointer-events-none flex w-max items-center gap-2 rounded-lg border border-[#F5CD47] bg-[#282E33] px-2.5 py-1.5 text-sm font-semibold text-[#DEE4EA] shadow-2xl">
            {dragged.player.name}
          </div>
        )}
        {dragged?.kind === 'card' && (
          <div className="pointer-events-none flex items-center gap-2 rounded-lg border border-[#579DFF] bg-[#282E33] px-2.5 py-1.5 text-sm text-[#DEE4EA] shadow-2xl">
            <PositionChip position={dragged.slot.slot.position} />
            <span>{roleName(dragged.slot.role)}</span>
            {dragged.slot.starter && (
              <span className="text-[#9FADBC]">· {dragged.slot.starter.player.name}</span>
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

const FLOAT_GAP = 12
const FLOAT_MARGIN = 8

/**
 * Panneau flottant placé à côté de la carte de poste `anchor` (attribut data-slot) :
 * à droite s'il y a la place, sinon à gauche, et décalé pour rester entièrement visible.
 */
function FloatingNextTo({ anchor, children }: { anchor: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const target = document.querySelector(`[data-slot="${anchor}"]`)
    const el = ref.current
    if (!target || !el) return
    const r = target.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const clamp = (v: number, max: number) => Math.max(FLOAT_MARGIN, Math.min(v, max - FLOAT_MARGIN))
    const right = r.right + FLOAT_GAP
    const left = right + w <= vw - FLOAT_MARGIN ? right : r.left - FLOAT_GAP - w
    setPos({ left: clamp(left, vw - w), top: clamp(r.top + r.height / 2 - h / 2, vh - h) })
  }, [anchor])
  return createPortal(
    <div ref={ref} className="pointer-events-none fixed z-[60]"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      {children}
    </div>,
    document.body,
  )
}

/**
 * Comparaison affichée à côté du poste survolé par le joueur glissé quand il est occupé :
 * notes avec et sans ballon, note globale et attributs clés du poste, titulaire contre arrivant.
 */
function ReplaceCompare({ phase, shown, ip, oop, incoming, swap }: {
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
  const better = (x: number, y: number) => (x > y ? 'font-bold text-[#7EE2B8]' : x < y ? 'text-[#738496]' : 'text-[#DEE4EA]')

  return (
    <div className="w-[22rem] overflow-hidden rounded-xl border border-[#38414A] bg-[#282E33] text-[12px] shadow-2xl">
      <div className="flex items-center gap-2 border-b border-[#38414A] bg-[#22272B] px-3 py-2">
        <PositionChip position={position} />
        <span className="min-w-0 flex-1 truncate font-semibold text-[#DEE4EA]">{roleName(shown.role)}</span>
        <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold', swap ? 'bg-[#1C2B41] text-[#85B8FF]' : 'bg-[#332E1B] text-[#F5CD47]')}>
          {swap ? t.tactic.swap : t.tactic.compareReplace}
        </span>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-2 px-3 pt-3">
        {[current, null, incoming].map((p, i) => p === null ? (
          <span key={i} className="self-center text-[11px] text-[#738496]">{t.tactic.versus}</span>
        ) : (
          <div key={p.id} className={cn('flex min-w-0 flex-col items-center gap-1 text-center text-[#DEE4EA]', i === 2 && 'text-[#F5CD47]')}>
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

      <div className="mt-2 border-t border-[#38414A] px-3 pt-2 pb-1">
        <div className="mb-1 text-[10px] font-semibold tracking-wide text-[#738496] uppercase">{t.tactic.compareAttributes}</div>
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
        delta > 0 ? 'bg-[#164B35]/70 text-[#7EE2B8]' : delta < 0 ? 'bg-[#42221F]/70 text-[#FD9891]' : 'bg-[#22272B] text-[#9FADBC]')}>
        {t.tactic.compareDelta(delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1))}
      </div>
    </div>
  )
}

function CompareRow({ label, left, right, leftClass, rightClass, strong }: {
  label: string
  left: ReactNode
  right: ReactNode
  leftClass?: string
  rightClass?: string
  strong?: boolean
}) {
  return (
    <div className={cn('grid grid-cols-[3rem_minmax(0,1fr)_3rem] items-center gap-2 py-0.5 tabular-nums', strong && 'mt-0.5 border-t border-border/60 pt-1 text-[13px]')}>
      <span className={cn('text-left', leftClass)}>{left}</span>
      <span className="truncate text-center text-muted-foreground">{label}</span>
      <span className={cn('text-right', rightClass)}>{right}</span>
    </div>
  )
}

const LINES: PitchLine[] = ['defence', 'midfield', 'attack']
const SUMMARY_BAR_LINES: PitchLine[] = ['attack', 'midfield', 'defence']

/** Accent de bordure gauche Atlassian selon la note moyenne du XI. */
function xiAccentBorder(score: number): string {
  if (score >= 88) return 'border-l-[#6CC3E0]'
  if (score >= 75) return 'border-l-[#4BCE97]'
  if (score >= 60) return 'border-l-[#7EE2B8]'
  if (score >= 45) return 'border-l-[#F5CD47]'
  return 'border-l-[#F87168]'
}

/** Barre horizontale colorée Atlassian pour chaque ligne (ATT / MID / DEF). */
const LINE_BAR_FILL: Record<PitchLine, string> = {
  attack: 'bg-[#F87168]',
  midfield: 'bg-[#4BCE97]',
  defence: 'bg-[#579DFF]',
}

/** Accent supérieur de 3px sur chaque carte de poste (palette Atlassian Dark). */
const LINE_TOP_ACCENT: Record<LineColorKey, string> = {
  goalkeeper: 'bg-[#F5CD47]',
  defence: 'bg-[#579DFF]',
  midfield: 'bg-[#4BCE97]',
  attack: 'bg-[#F87168]',
}

function SummaryPanel({ summary, compact = false }: { summary: LineupSummary; compact?: boolean }) {
  const { t } = useI18n()
  const accentLeft = xiAccentBorder(summary.average)

  if (compact) {
    return (
      <section className="flex shrink-0 items-stretch gap-2 rounded-lg border border-border bg-card p-2">
        <div className={cn(
          'flex shrink-0 items-center justify-center gap-2 rounded-md border border-border border-l-[3px] bg-[#161A1D] px-3 py-1',
          accentLeft,
        )}>
          <span className={cn('text-xl leading-none font-bold tabular-nums', scoreText(summary.average))}>{summary.average.toFixed(0)}</span>
          <span className="flex flex-col">
            <span className="text-[10px] tracking-wide text-[#9FADBC] uppercase">{t.tactic.xiRating.replace(':', '')}</span>
            <span className="text-[9px] leading-tight text-[#738496]">
              {t.tactic.phaseRatings(Math.round(summary.phases.ip), Math.round(summary.phases.oop))}
            </span>
          </span>
        </div>
        <div className="grid flex-1 grid-cols-6 gap-1.5">
          {LINES.map((line) => {
            const v = summary.lines[line]
            return (
              <StatTile key={line} label={t.tactic.lines[line]} value={v === null ? '—' : v.toFixed(0)}
                className={cn('border-border/70 border-t-2 bg-[#161A1D]', LINE_COLORS[line].accent)}
                valueClassName={v === null ? 'text-[#738496]' : scoreText(v)} />
            )
          })}
          <StatTile label={t.tactic.avgAge} value={summary.averageAge === null ? '—' : summary.averageAge.toFixed(1)}
            className="border-border/70 bg-[#161A1D]" />
          <StatTile label={t.tactic.outOfPosition} value={summary.outOfPosition} title={t.tactic.outOfPositionTitle}
            className="border-border/70 bg-[#161A1D]"
            valueClassName={summary.outOfPosition > 0 ? 'text-[#F5CD47]' : undefined} />
          <StatTile label={t.tactic.emptySlots} value={summary.emptySlots}
            className="border-border/70 bg-[#161A1D]"
            valueClassName={summary.emptySlots > 0 ? 'text-[#F5CD47]' : undefined} />
        </div>
      </section>
    )
  }

  return (
    <section className="flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
      <div className="flex items-stretch gap-2.5">
        {/* Bloc note du XI avec accent gauche 3px */}
        <div className={cn(
          'flex w-24 shrink-0 flex-col items-center justify-center rounded-md border border-border border-l-[3px] bg-[#161A1D] py-1.5',
          accentLeft,
        )}>
          <span className={cn('text-2xl leading-none font-bold tabular-nums', scoreText(summary.average))}>{summary.average.toFixed(0)}</span>
          <span className="mt-1 text-[10px] font-medium tracking-wide text-[#9FADBC] uppercase">{t.tactic.xiRating.replace(':', '')}</span>
          <span className="mt-0.5 px-1 text-center text-[9px] leading-tight text-[#738496]">
            {t.tactic.phaseRatings(Math.round(summary.phases.ip), Math.round(summary.phases.oop))}
          </span>
        </div>

        {/* Barres horizontales ATT / MID / DEF */}
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
          {SUMMARY_BAR_LINES.map((line) => {
            const v = summary.lines[line]
            const pct = v === null ? 0 : Math.max(0, Math.min(100, v))
            return (
              <div key={line} className="grid grid-cols-[3.6rem_minmax(0,1fr)_1.8rem] items-center gap-2 text-[11px]">
                <span className="truncate font-medium text-[#9FADBC]">{t.tactic.lines[line]}</span>
                <div className="h-2 overflow-hidden rounded-full border border-border/50 bg-[#161A1D]">
                  <div className={cn('h-full rounded-full transition-[width]', LINE_BAR_FILL[line])} style={{ width: `${pct}%` }} />
                </div>
                <span className={cn('text-right font-semibold tabular-nums', v === null ? 'text-[#738496]' : scoreText(v))}>
                  {v === null ? '—' : v.toFixed(0)}
                </span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Ligne méta compacte : Âge moy. · Hors poste · Postes vides */}
      <div className="grid grid-cols-3 gap-1.5 border-t border-border/70 pt-2 text-[11px]">
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1">
          <span className="truncate text-[#9FADBC]">{t.tactic.avgAge}</span>
          <span className="font-semibold tabular-nums text-[#DEE4EA]">{summary.averageAge === null ? '—' : summary.averageAge.toFixed(1)}</span>
        </div>
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1" title={t.tactic.outOfPositionTitle}>
          <span className="truncate text-[#9FADBC]">{t.tactic.outOfPosition}</span>
          <span className={cn('font-semibold tabular-nums', summary.outOfPosition > 0 ? 'text-[#F5CD47]' : 'text-[#DEE4EA]')}>{summary.outOfPosition}</span>
        </div>
        <div className="flex items-center justify-between gap-1 rounded border border-border/60 bg-[#161A1D]/70 px-2 py-1">
          <span className="truncate text-[#9FADBC]">{t.tactic.emptySlots}</span>
          <span className={cn('font-semibold tabular-nums', summary.emptySlots > 0 ? 'text-[#F5CD47]' : 'text-[#DEE4EA]')}>{summary.emptySlots}</span>
        </div>
      </div>
    </section>
  )
}

function SquadList({ players, roles, excludedIds, starterIds, dropActive, twoColumns = false, onOpen, onRestore }: {
  players: Player[]
  roles: RoleDefinition[]
  excludedIds: number[]
  starterIds: Set<number>
  dropActive: boolean
  twoColumns?: boolean
  onOpen: (id: number) => void
  onRestore: (id: number) => void
}) {
  const { t, roleName } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: BENCH_ID })
  const excluded = new Set(excludedIds)
  const pool = players
    .map((p) => ({ player: p, best: bestRole(p, roles) }))
    .sort((a, b) => (b.best?.rating.score ?? 0) - (a.best?.rating.score ?? 0))

  return (
    <div ref={setNodeRef}
      className={cn('min-h-full p-2 transition-colors', dropActive && 'bg-amber-500/5 outline-2 -outline-offset-4 outline-dashed outline-amber-500/50', dropActive && isOver && 'bg-amber-500/10 outline-amber-400')}>
      <p className="mb-2 px-1 text-[11px] leading-snug text-[#9FADBC]">{t.tactic.squadHint}</p>
      <ul className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
        {pool.map(({ player, best }) => {
          const available = isAvailable(player)
          const isStarter = starterIds.has(player.id)
          const row = (
            <div onClick={() => onOpen(player.id)}
              className={cn(
                'flex items-center gap-2 rounded-md border border-border/60 bg-[#161A1D]/65 px-2 py-1.5 transition-colors hover:border-[#38414A] hover:bg-[#2C333A]',
                isStarter && 'border-l-[3px] border-l-[#4BCE97] bg-[#164B35]/20 hover:bg-[#164B35]/35',
                available ? 'cursor-grab' : 'cursor-not-allowed opacity-40',
              )}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-[#DEE4EA]">{player.name}</span>
                  {isStarter && <span className="rounded-[3px] bg-[#164B35] px-1 py-0 text-[9px] font-bold tracking-wide text-[#7EE2B8]">{t.tactic.inXi}</span>}
                  {excluded.has(player.id) && <span className="rounded-[3px] bg-[#332E1B] px-1 py-0 text-[9px] font-semibold text-[#F5CD47]">{t.tactic.dropped}</span>}
                  {!available && <span className="rounded-[3px] bg-[#42221F] px-1 py-0 text-[9px] font-semibold text-[#FD9891]">{t.tactic.unavailable}</span>}
                </span>
                <span className="block truncate text-[11px] text-[#9FADBC]">
                  {t.player.ageValue(player.age)} · {POSITIONS.filter((p) => (player.positions[p] ?? 0) >= 17).map((p) => t.positions[p]).join(' / ')}
                  {best?.rating.rated && <> · {roleName(best.role)}</>}
                </span>
              </span>
              {excluded.has(player.id) && (
                <Button variant="ghost" size="icon-xs" title={t.tactic.restore} aria-label={t.tactic.restore}
                  className="text-[#F5CD47] hover:text-[#F5CD47]"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onRestore(player.id) }}>
                  <Undo2Icon />
                </Button>
              )}
              <AvgRating value={player.avgRating} matches={player.ratedMatches} className="text-[11px]" />
              {best && <RatingBadge rating={best.rating} size="sm" />}
            </div>
          )
          return (
            <li key={player.id}>
              {available ? <DraggablePlayer id={`pool-${player.id}`} playerId={player.id}>{row}</DraggablePlayer> : row}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Joueurs ni titulaires ni doublures (indisponibles et écartés compris), du meilleur au moins bon. */
function UnusedList({ unused, excludedIds, twoColumns = false, onOpen }: {
  unused: { player: Player; best: ReturnType<typeof bestRole>; backupOf: Position | null }[]
  excludedIds: number[]
  twoColumns?: boolean
  onOpen: (id: number) => void
}) {
  const { t, roleName } = useI18n()
  const excluded = new Set(excludedIds)
  if (unused.length === 0) return <p className="px-1 py-2 text-xs text-muted-foreground">{t.tactic.unusedEmpty}</p>
  return (
    <div>
      <p className="mb-2 px-1 text-[11px] leading-snug text-[#9FADBC]">{t.tactic.unusedHint}</p>
      <ul className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
        {unused.map(({ player, best, backupOf }) => {
          const available = isAvailable(player)
          const row = (
            <div onClick={() => onOpen(player.id)}
              className={cn('flex items-center gap-2 rounded-md border border-border/60 bg-[#161A1D]/65 px-2 py-1.5 transition-colors hover:border-[#38414A] hover:bg-[#2C333A]', available ? 'cursor-grab' : 'cursor-not-allowed opacity-40')}>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium text-[#DEE4EA]">{player.name}</span>
                  {excluded.has(player.id) && <span className="rounded-[3px] bg-[#332E1B] px-1 py-0 text-[9px] font-semibold text-[#F5CD47]">{t.tactic.dropped}</span>}
                  {!available && <span className="rounded-[3px] bg-[#42221F] px-1 py-0 text-[9px] font-semibold text-[#FD9891]">{t.tactic.unavailable}</span>}
                  {backupOf && <span className="rounded-[3px] bg-[#164555] px-1 py-0 text-[9px] font-semibold text-[#9DD9EE]">{t.tactic.laterBackup(t.positions[backupOf])}</span>}
                </span>
                <span className="block truncate text-[11px] text-[#9FADBC]">
                  {t.player.ageValue(player.age)} · {POSITIONS.filter((p) => (player.positions[p] ?? 0) >= 17).map((p) => t.positions[p]).join(' / ')}
                  {best?.rating.rated && <> · {roleName(best.role)}</>}
                </span>
              </span>
              <AvgRating value={player.avgRating} matches={player.ratedMatches} className="text-[11px]" />
              {best && <RatingBadge rating={best.rating} size="sm" />}
            </div>
          )
          return (
            <li key={player.id}>
              {available ? <DraggablePlayer id={`unused-${player.id}`} playerId={player.id}>{row}</DraggablePlayer> : row}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function BackupsList({ lineup, twoColumns = false, onOpen }: { lineup: Lineup; twoColumns?: boolean; onOpen: (id: number) => void }) {
  return (
    <div className={cn(twoColumns ? 'grid grid-cols-1 gap-1.5 md:grid-cols-2' : 'space-y-1')}>
      {lineup.slots.map((s) => (
        <div key={s.slot.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5 rounded-md border border-border/60 bg-[#161A1D]/65 px-1.5 py-1">
          <PositionChip position={s.slot.position} className="justify-center" />
          {s.backups.length === 0 && <span className="col-span-2 text-xs text-[#738496]">—</span>}
          {s.backups.map((b) => (
            <DraggablePlayer key={b.player.id} id={`backup-${s.slot.id}-${b.player.id}`} playerId={b.player.id}>
              <button onClick={() => onOpen(b.player.id)} title={b.player.name}
                className="flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left transition-colors hover:bg-[#2C333A]">
                <span className="min-w-0 flex-1 truncate text-xs text-[#DEE4EA]">{b.player.name}</span>
                <RatingBadge rating={b.rating} size="sm" />
              </button>
            </DraggablePlayer>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Un terrain (une phase de jeu) : marquages, cartes de poste et cases de dépôt pendant un déplacement. */
function PitchView({ phase, lineup, oop, view, roles, starterIds, big, label, movingId, acceptsPlayers, onRole, onPin, onRemove, onInstructions, onOpen }: {
  phase: Phase
  lineup: Lineup
  /** Vue combinée : composition sans ballon, superposée (flèches vers les places sans ballon). */
  oop: Lineup | null
  /** Postes vus dans cette phase. */
  view: TacticSlot[]
  roles: RoleDefinition[]
  /** Titulaires (pour distinguer échange et remplacement au survol). */
  starterIds: Set<number>
  big: boolean
  label: string | null
  /** Carte de cette phase en cours de déplacement. */
  movingId: string | null
  acceptsPlayers: boolean
  onRole: (slotId: string, roleId: string) => void
  onPin: (slotId: string, pinned: boolean) => void
  onRemove: (slot: LineupSlot) => void
  onInstructions: (slotId: string) => void
  onOpen: (playerId: number) => void
}) {
  // Taille de la zone du terrain : le terrain prend toute sa hauteur, et sa largeur jusqu'à PITCH_RATIO.
  const areaRef = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => setArea({ w: entry.contentRect.width, h: entry.contentRect.height }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ratio = area && area.h > 0 ? Math.min(PITCH_RATIO, area.w / area.h) : PITCH_RATIO
  const isIp = phase === 'ip'
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {label && (
        <div className={cn('shrink-0 self-center rounded-full px-3 py-0.5 text-xs font-semibold ring-1',
          isIp ? 'bg-[#164B35] text-[#7EE2B8] ring-[#2B5B47]' : 'bg-[#164555] text-[#9DD9EE] ring-[#2A5366]')}>
          {label}
        </div>
      )}
      {/* Terrain vertical sur toute la hauteur de sa zone. */}
      <div ref={areaRef} className="flex min-h-0 min-w-0 flex-1 items-center justify-center" style={{ containerType: 'size' }}>
        <div className={cn('relative overflow-hidden rounded-xl shadow-2xl shadow-black/50 ring-1', isIp ? 'ring-[#2B5B47]' : 'ring-[#2A5366]')}
          style={{
            height: '100cqh',
            width: `min(100cqw, ${PITCH_RATIO * 100}cqh)`,
            background: isIp
              ? 'radial-gradient(ellipse at center, rgba(126, 226, 184, 0.05) 0%, rgba(0, 0, 0, 0.38) 100%), repeating-linear-gradient(180deg, #163529 0 10%, #193C2E 10% 20%)'
              : 'radial-gradient(ellipse at center, rgba(157, 217, 238, 0.05) 0%, rgba(0, 0, 0, 0.40) 100%), repeating-linear-gradient(180deg, #152E38 0 10%, #183642 10% 20%)',
          }}>
          <PitchLines ratio={ratio} />
          {oop && !movingId && <OopShape ip={lineup} oop={oop} />}
          {movingId && <CellGrid phase={phase} slots={view} movingId={movingId} />}
          {lineup.slots.map((s) => (
            <SlotCard key={s.slot.id} phase={phase} slot={s} roles={roles} starterIds={starterIds} big={big}
              oopRole={oop?.slots.find((o) => o.slot.id === s.slot.id)?.role}
              acceptsPlayers={acceptsPlayers}
              onRole={(roleId) => onRole(s.slot.id, roleId)}
              onPin={() => onPin(s.slot.id, !s.tacticSlot.pinned)}
              onRemove={() => onRemove(s)}
              onInstructions={() => onInstructions(s.slot.id)}
              onOpen={onOpen} />
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * Vue combinée : pour chaque poste qui change de case sans ballon, un trait pointillé part de la carte
 * (place avec ballon) vers un repère à la place sans ballon (poste et nom du titulaire).
 */
function OopShape({ ip, oop }: { ip: Lineup; oop: Lineup }) {
  const { t } = useI18n()
  const moves = ip.slots.flatMap((s) => {
    const o = oop.slots.find((x) => x.slot.id === s.slot.id)
    return o && (o.slot.x !== s.slot.x || o.slot.y !== s.slot.y) ? [{ from: s, to: o }] : []
  })
  return (
    <>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        {moves.map(({ from, to }) => (
          <line key={from.slot.id} x1={from.slot.x} y1={from.slot.y} x2={to.slot.x} y2={to.slot.y}
            stroke="rgba(157, 217, 238, 0.8)" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {moves.map(({ from, to }) => (
        <div key={from.slot.id} style={pitchPoint(to.slot.x, to.slot.y)}
          title={`${t.tactic.phase.oop} · ${t.positions[to.slot.position]}${from.starter ? ` · ${from.starter.player.name}` : ''}`}
          className="pointer-events-auto absolute z-[5] flex max-w-[17%] -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full bg-[#164555]/92 px-2 py-0.5 text-[11px] font-semibold text-[#9DD9EE] shadow-lg ring-1 ring-[#6CC3E0]/55">
          <span className="shrink-0">{t.positions[to.slot.position]}</span>
          {from.starter && <span className="truncate font-normal text-[#9DD9EE]/85">{lastName(from.starter.player.name)}</span>}
        </div>
      ))}
    </>
  )
}

/** Dernier mot du nom (repères compacts de la vue combinée). */
function lastName(name: string): string {
  const words = name.trim().split(/\s+/)
  return words[words.length - 1] ?? name
}

/**
 * Cases de dépôt affichées pendant le déplacement d'une carte de poste : 5 par ligne
 * (défense, milieu défensif, milieu, milieu offensif) et 3 en attaque, comme dans FM.
 */
function CellGrid({ phase, slots, movingId }: { phase: Phase; slots: TacticSlot[]; movingId: string }) {
  const cells: { row: number; col: number }[] = []
  for (let row = 0; row < PITCH_ROWS; row++) {
    for (let col = 0; col < PITCH_COLS; col++) if (canPlace(slots, movingId, row, col)) cells.push({ row, col })
  }
  return (
    <>
      {cells.map(({ row, col }) => {
        const occupant = slots.find((s) => s.row === row && s.col === col)
        return <DropCell key={`${row}:${col}`} phase={phase} row={row} col={col} occupied={!!occupant && occupant.slotId !== movingId} />
      })}
    </>
  )
}

function DropCell({ phase, row, col, occupied }: { phase: Phase; row: number; col: number; occupied: boolean }) {
  const { t } = useI18n()
  const { setNodeRef, isOver } = useDroppable({ id: `${CELL_PREFIX}${phase}:${row}:${col}` })
  const { x, y } = cellCenter(row, col)
  return (
    <div ref={setNodeRef} style={pitchPoint(x, y)}
      className={cn(
        'absolute z-20 flex h-[14%] w-[18.5%] -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-start rounded-lg border-2 border-dashed pt-1 text-[10px] leading-tight font-bold transition',
        isOver ? 'z-30 border-sky-300 bg-sky-400/25 text-sky-100' : 'border-white/20 bg-white/5 text-white/50',
      )}>
      {t.positions[positionAt(row, col)!]}
      {isOver && occupied && <span className="font-normal">{t.tactic.swap}</span>}
    </div>
  )
}

function DraggablePlayer({ id, playerId, children }: { id: string; playerId: number; children: ReactNode }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id, data: { kind: 'player', playerId } satisfies DragData })
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={cn('min-w-0 touch-none', isDragging && 'opacity-30')}>
      {children}
    </div>
  )
}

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

function SlotCard({ phase, slot, oopRole, roles, starterIds, big, acceptsPlayers, onRole, onPin, onRemove, onInstructions, onOpen }: {
  phase: Phase
  slot: LineupSlot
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
        '@container absolute z-10 w-[19%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border bg-[#22272B]/95 shadow-lg shadow-black/40 backdrop-blur-sm transition',
        isOver ? 'scale-105 border-[#F5CD47] ring-2 ring-[#F5CD47]/40' : 'border-[#38414A] hover:border-[#738496]',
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
        <RolePicker roles={roles} value={slot.shape.roleId} current={slot.role} position={position} phase={phase} player={slot.starter?.player} onChange={onRole}
          className={cn('h-[1.65em] flex-1 font-medium text-[#9FADBC] hover:bg-[#2C333A] hover:text-[#DEE4EA]', NARROW.role)} />
        <button onClick={onPin} onPointerDown={(e) => e.stopPropagation()}
          title={slot.tacticSlot.pinned ? t.tactic.unpinTitle : t.tactic.pinTitle}
          aria-label={slot.tacticSlot.pinned ? t.tactic.unpinTitle : t.tactic.pinTitle}
          className={cn(
            'flex h-[1.65em] shrink-0 items-center rounded px-[0.28em] transition-opacity hover:bg-[#2C333A]',
            slot.tacticSlot.pinned ? 'bg-[#1C2B41] text-[#85B8FF] opacity-100' : 'text-[#9FADBC] opacity-45 hover:opacity-100',
          )}>
          {slot.tacticSlot.pinned ? <LockIcon className="size-[1.05em]" /> : <LockOpenIcon className="size-[1.05em]" />}
        </button>
      </div>

      {starter ? (
        <DraggablePlayer id={`xi-${phase}-${slot.slot.id}`} playerId={starter.player.id}>
          <div className={cn('group/body relative cursor-grab', s.body)} onClick={() => onOpen(starter.player.id)}>
            <div className="flex items-start gap-[0.35em]">
              <div className={cn('line-clamp-2 min-w-0 leading-tight font-semibold [overflow-wrap:anywhere] text-[#DEE4EA] hover:underline', s.name)} title={starter.player.name}>
                {starter.player.name}
              </div>
            </div>
            <div className={cn('mt-[0.2em] truncate text-[#9FADBC]', s.meta)} title={t.tactic.familiarityAt(t.positions[position])}>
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
                  className="absolute top-0.5 right-0.5 rounded bg-[#22272B]/95 p-0.5 text-[#738496] opacity-0 transition group-hover/body:opacity-100 hover:bg-[#42221F] hover:text-[#FD9891] focus-visible:opacity-100">
                  <XIcon className="size-[1.05em]" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t.tactic.removeFromXi}</TooltipContent>
            </Tooltip>
          </div>
        </DraggablePlayer>
      ) : (
        <div className={cn('text-[#738496]', s.body, s.meta)}>{t.tactic.dropHere}</div>
      )}

      {dropHint && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 truncate bg-[#F5CD47] px-[0.5em] py-[0.15em] text-center text-[0.85em] font-semibold text-[#1D2125]">
          {dropHint}
        </div>
      )}

      {/* Vue combinée : rôle sans ballon quand il change */}
      {oopRole && oopRole.id !== slot.role.id && (
        <div className={cn('truncate border-t border-[#6CC3E0]/20 bg-[#164555]/75 px-[0.45em] py-[0.15em] text-[#9DD9EE]', s.meta)}
          title={`${t.tactic.phase.oop} : ${roleName(oopRole)}`}>
          <span className="opacity-75">{t.tactic.oopShort}</span> {roleName(oopRole)}
        </div>
      )}

      {/* Pied unifié : doublure à gauche + pastille compacte « N PI » cliquable à droite */}
      {hasFooter && (
        <div className={cn('flex items-center gap-[0.35em] border-t border-[#2C333A] bg-[#161A1D]/65 px-[0.45em] py-[0.18em] text-[#9FADBC]', s.meta)}>
          {backup ? (
            <div className="flex min-w-0 flex-1 items-center gap-[0.3em]" title={`${backup.player.name} — ${t.tactic.nextBackup}`}>
              <span className="text-[#738496]">↳</span>
              <span className="min-w-0 flex-1 truncate">{backup.player.name}</span>
              <span className={cn('shrink-0 font-semibold tabular-nums', backup.rating.rated ? scoreText(backup.rating.score) : 'text-[#738496]')}>
                {backup.rating.rated ? backup.rating.score.toFixed(0) : '—'}
              </span>
            </div>
          ) : (
            <span className="flex-1" />
          )}
          {piList.length > 0 && (
            <button type="button" onClick={onInstructions} onPointerDown={(e) => e.stopPropagation()}
              title={`${piList.map((k) => t.tactic.playerInstructions[k]).join(' · ')} — ${t.tactic.piClickHint}`}
              className="shrink-0 rounded-[3px] bg-[#164B35] px-[0.35em] py-[0.05em] text-[0.92em] font-semibold text-[#7EE2B8] transition-colors hover:bg-[#164B35]/80">
              {t.tactic.piBadge(piList.length)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
/** Marquages du terrain vertical, dans les proportions du terrain affiché. */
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

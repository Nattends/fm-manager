import { ArrowDownIcon, ArrowUpIcon, ChevronRightIcon, Loader2Icon, SearchIcon } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppNavigation } from '@/lib/appNavigation'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { ClubLogo } from '@/components/ClubLogo'
import { Flag } from '@/components/Nationality'
import { ReorderableTh } from '@/components/ReorderableColumns'
import { DetailPane, EmptyState, PageHeader } from '@/components/layout'
import { scoreColor, scoreText } from '@/components/styles'
import { loadScouting, peekScouting } from '@/data/fmSave'
import {
  allLeagueClubs, autoExpandLeagues, clubLeague, LEAGUE_MIN_CLUBS, leagueDescending, leagueLabel, leagueTable, searchLeaguesAndClubs, sortLeagueClubs, sortLeagues,
  type LeagueClubRow, type LeagueRow, type LeagueSort,
} from '@/domain/leagues'
import { clubLevels, leagueFactor, leagueTier, squadClubIndex } from '@/domain/moneyball'
import { nationName } from '@/domain/nationalities'
import { bestScores, type ScoutDb } from '@/domain/scouting'
import { clubScores } from '@/lib/moneyballCache'
import { useBestScoresReady } from '@/lib/fastRating'
import { useMoneyballSettings } from '@/lib/scoringParams'
import { useDebouncedValue } from '@/lib/useDebouncedValue'
import { useColumnWidths } from '@/lib/useColumnWidths'
import { useHiddenColumns } from '@/lib/useHiddenColumns'
import { useSessionState } from '@/lib/useSessionState'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'
import { ClubSquadPanel } from './ClubSquadPanel'

const WIDTHS_KEY = 'leagues.columnWidths'
const HIDDEN_KEY = 'leagues.hiddenColumns'
/** Au-delà de ce nombre de clubs correspondants, la recherche ne déplie plus les championnats automatiquement. */
const MAX_AUTO_EXPAND_CLUBS = 40
const COLUMNS: readonly LeagueSort[] = ['rank', 'name', 'nation', 'clubs', 'players', 'level', 'gap', 'factor', 'bonus', 'best']

/** Championnats de la sauvegarde : niveau et coefficient de la pondération inter-ligues du Moneyball. */
export function LeaguesPage() {
  const { t, lang } = useI18n()
  const { players, roles, activeClub } = useStore()
  const { pendingClubSquad, clearClubSquadRequest } = useAppNavigation()
  const saveId = activeClub.saveId ?? null
  const params = useMoneyballSettings()
  const [db, setDb] = useState<ScoutDb | null | undefined>(() => peekScouting(saveId))
  const [search, setSearch] = useSessionState(`leagues.${activeClub.id}.search`, '')
  // Filtrage retardé : les calculs ne tournent pas à chaque frappe, mais une fois la saisie arrêtée.
  const debouncedSearch = useDebouncedValue(search)
  const [sort, setSort] = useSessionState<LeagueSort>(`leagues.${activeClub.id}.sort`, 'level')
  const [desc, setDesc] = useSessionState<boolean | null>(`leagues.${activeClub.id}.desc`, null)
  /** Championnats dépliés (leurs clubs s'affichent sous leur ligne). */
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  /** Club dont l'effectif est affiché dans le volet. */
  const [squadClub, setSquadClub] = useState<number | null>(null)
  const colWidths = useColumnWidths(WIDTHS_KEY)
  const fixedTable = colWidths.tableProps(COLUMNS)
  const { hidden, toggle: toggleHidden, isHidden, hiddenList } = useHiddenColumns(HIDDEN_KEY, COLUMNS)
  const handledClubRequest = useRef<string | null>(null)
  const requestedClub = useMemo(() => {
    if (!db || !pendingClubSquad) return null
    const index = db.clubs.findIndex((c) => c.name === pendingClubSquad)
    return index >= 0 ? index : null
  }, [db, pendingClubSquad])
  const selectedSquadClub = requestedClub ?? squadClub

  useEffect(() => {
    if (db !== undefined) return
    let cancelled = false
    loadScouting(saveId)
      .then((d) => { if (!cancelled) setDb(d) })
      .catch((e) => { if (!cancelled) { setDb(null); toast.error(String(e)) } })
    return () => { cancelled = true }
  }, [db, saveId])

  useEffect(() => {
    if (!pendingClubSquad || requestedClub !== null) {
      handledClubRequest.current = null
      return
    }
    if (!db || handledClubRequest.current === pendingClubSquad) return
    handledClubRequest.current = pendingClubSquad
    clearClubSquadRequest()
    toast.error(t.leagues.clubNotFound(pendingClubSquad))
  }, [db, pendingClubSquad, requestedClub, clearClubSquadRequest, t])

  // mêmes notes et mêmes niveaux de club que le modèle du Moneyball (réglages clubTop / clubMinPlayers compris)
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const ready = useBestScoresReady(db, bestRoles)
  const scores = useMemo(() => (db && ready ? clubScores(db, bestRoles).scores : null), [db, bestRoles, ready])
  // rôle de la meilleure note de chaque joueur (effectif d'un club)
  const best = useMemo(() => (db && ready ? bestScores(db, bestRoles).best : null), [db, bestRoles, ready])
  const levels = useMemo(
    () => (db && scores ? clubLevels(db, scores, params.clubTop, params.clubMinPlayers) : null),
    [db, scores, params.clubTop, params.clubMinPlayers])
  const rows = useMemo(() => (db && levels ? leagueTable(db, levels) : []), [db, levels])
  // Clubs de tous les championnats en un seul passage sur les joueurs : une frappe ne refait que filtrer et trier.
  const clubsByLeague = useMemo(() => (db && levels && scores ? allLeagueClubs(db, levels, scores) : null), [db, levels, scores])
  const ownClub = useMemo(() => (db ? squadClubIndex(db, players) : -1), [db, players])
  /** Championnats affichés (niveau connu) : la recherche et le dépliage automatique s'y limitent. */
  const visibleLeagues = useMemo(() => new Set(rows.map((r) => r.league)), [rows])
  const ownLeague = db ? clubLeague(db, ownClub) : -1
  const own = useMemo(() => rows.find((r) => r.league === ownLeague) ?? null, [rows, ownLeague])
  const ownLevel = own?.level ?? NaN
  const ownClubLevel = ownClub >= 0 && levels ? levels[ownClub] ?? NaN : NaN

  // Championnats et clubs correspondant à la recherche (null si vide), limités aux championnats affichés :
  // textes normalisés mis en cache par base, seule la requête est normalisée à chaque frappe.
  const searchHits = useMemo(
    () => (db ? searchLeaguesAndClubs(db, debouncedSearch, lang, visibleLeagues) : null),
    [db, debouncedSearch, lang, visibleLeagues])
  const expandedLeagues = useMemo(() => {
    if (!db) return open
    const next = new Set(open)
    if (requestedClub !== null) {
      const league = clubLeague(db, requestedClub)
      if (league >= 0) next.add(league)
    }
    // Déplier automatiquement les championnats ayant des clubs correspondants, seulement si peu de clubs
    // correspondent : une recherche large ne doit pas monter des milliers de lignes (chacune demandant son
    // logo, cherché en fond) et bloquer la fenêtre ; les championnats restent listés et se déplient au clic.
    if (searchHits) {
      for (const league of autoExpandLeagues(searchHits, MAX_AUTO_EXPAND_CLUBS)) next.add(league)
    }
    return next
  }, [db, open, requestedClub, searchHits])

  const selectSquadClub = (club: number) => {
    if (requestedClub !== null) setOpen(new Set(expandedLeagues))
    clearClubSquadRequest()
    setSquadClub(selectedSquadClub === club ? null : club)
  }
  const closeSquadClub = () => {
    clearClubSquadRequest()
    setSquadClub(null)
  }

  const nation = (code: string) => (code ? nationName(code, lang) : '')
  const shown = useMemo(() => {
    const found = rows.filter((r) => !searchHits || searchHits.leagues.has(r.league) || searchHits.clubs.has(r.league))
    return sortLeagues(found, sort, desc ?? leagueDescending(sort), (c) => nationName(c, lang))
  }, [rows, searchHits, sort, desc, lang])
  // clubs des championnats dépliés, triés comme la liste ; filtrés par la recherche si le championnat ne correspond pas
  const clubsOf = useMemo(() => {
    const map = new Map<number, LeagueClubRow[]>()
    if (!clubsByLeague) return map
    for (const league of expandedLeagues) {
      let clubs = clubsByLeague[league] ?? []
      if (searchHits && !searchHits.leagues.has(league)) {
        const matching = searchHits.clubs.get(league)
        if (matching) clubs = clubs.filter((c) => matching.has(c.club))
      }
      map.set(league, sortLeagueClubs(clubs, sort, desc ?? leagueDescending(sort), (c) => nationName(c, lang)))
    }
    return map
  }, [clubsByLeague, expandedLeagues, sort, desc, lang, searchHits])
  const toggle = (league: number) => {
    if (requestedClub !== null) {
      const next = new Set(expandedLeagues)
      if (!next.delete(league)) next.add(league)
      setSquadClub(selectedSquadClub)
      clearClubSquadRequest()
      setOpen(next)
      return
    }
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(league)) next.add(league)
      return next
    })
  }

  if (db === undefined || !ready) {
    return <div className="flex items-center gap-2 p-6 text-muted-foreground"><Loader2Icon className="size-4 animate-spin" />{t.common.loading}</div>
  }
  if (!db) {
    return <div className="flex h-full flex-col"><PageHeader title={t.leagues.title} /><EmptyState message={t.moneyball.noDb} /></div>
  }
  if (!rows.length) {
    return <div className="flex h-full flex-col"><PageHeader title={t.leagues.title} /><EmptyState message={t.leagues.empty} /></div>
  }

  const fmt = (v: number, digits = 1) => v.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const level = (v: number) => (Number.isNaN(v) ? '–' : fmt(v))
  const sortBy = (key: LeagueSort) => {
    if (key === sort) setDesc(!(desc ?? leagueDescending(key)))
    else { setSort(key); setDesc(null) }
  }
  const down = desc ?? leagueDescending(sort)
  const labelOf = (id: string): string => ({
    rank: t.leagues.col.rank, name: t.leagues.col.league, nation: t.leagues.col.nation, clubs: t.leagues.col.clubs,
    players: t.leagues.col.players, level: t.leagues.col.level, gap: t.leagues.col.gap, factor: t.leagues.col.factor,
    bonus: t.leagues.col.bonus, best: t.leagues.col.best,
  })[id as LeagueSort]
  const hiddenColumns = hiddenList(labelOf)
  const shownCount = COLUMNS.length - hidden.length
  const th = (label: string, key: LeagueSort, opts: { right?: boolean; title?: string; className?: string } = {}) => (
    <ReorderableTh columnId={key} colWidths={colWidths} resizeOnly title={opts.title} onClick={() => sortBy(key)}
      onHide={shownCount > 1 ? () => toggleHidden(key, false) : undefined}
      hiddenColumns={hiddenColumns}
      onShow={(id) => toggleHidden(id, true)}
      className={cn('cursor-pointer px-2.5 py-2 align-bottom leading-tight select-none transition-colors hover:text-foreground',
        opts.right ? 'text-right' : 'text-left', key === sort && 'text-info-text', opts.className, isHidden(key) && 'hidden')}>
      <span className={cn('inline-flex items-center gap-1', opts.right && 'flex-row-reverse')}>
        {label}
        {key === sort && (down ? <ArrowDownIcon className="size-3 text-primary" /> : <ArrowUpIcon className="size-3 text-primary" />)}
      </span>
    </ReorderableTh>
  )
  const cellWidth = (id: LeagueSort): string => cn(colWidths.widthOf(id) && 'overflow-hidden text-ellipsis', isHidden(id) && 'hidden')

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.leagues.title} count={shown.length}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 w-52 pl-8" placeholder={t.leagues.search} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </PageHeader>

      <div className="shrink-0 space-y-0.5 border-b border-border bg-card/20 px-3 py-2 text-xs lg:px-5">
        <p className="font-medium text-slate-200">
          {own && !Number.isNaN(ownLevel) ? t.leagues.yours(`${own.label} (${nation(own.nation)})`, level(ownLevel)) : t.leagues.noOwn}
        </p>
        <p className="text-muted-foreground">
          {t.leagues.formula(String(params.leagueFactorPerPoint), String(params.leagueFactorMin), String(params.leagueFactorMax),
            String(params.tierPerPoint), String(params.tierCap))}
        </p>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col xl:flex-row">
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <table {...fixedTable} className={cn('w-full text-[13px]', fixedTable.className)}>
          <thead className="sticky top-0 z-10 bg-surface-sunken text-left text-[10.5px] font-semibold tracking-wider text-subtlest uppercase shadow-[0_1px_0_0_var(--border)]">
            <tr className="border-b border-border">
              {th(t.leagues.col.rank, 'rank', { right: true, className: 'w-10' })}
              {th(t.leagues.col.league, 'name')}
              {th(t.leagues.col.nation, 'nation')}
              {th(t.leagues.col.clubs, 'clubs', { right: true, title: t.leagues.help.clubs })}
              {th(t.leagues.col.players, 'players', { right: true, title: t.leagues.help.players, className: 'max-lg:hidden' })}
              {th(t.leagues.col.level, 'level', { right: true, title: t.leagues.help.level })}
              {th(t.leagues.col.gap, 'gap', { right: true, title: t.leagues.help.gap })}
              {th(t.leagues.col.factor, 'factor', { right: true, title: t.leagues.help.factor })}
              {th(t.leagues.col.bonus, 'bonus', { right: true, title: t.leagues.help.bonus })}
              {th(t.leagues.col.best, 'best', { title: t.leagues.help.best, className: 'max-lg:hidden' })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const clubs = clubsOf.get(r.league)
              return (
                <Fragment key={r.league}>
                  <Row row={r} rank={i + 1} mine={r.league === own?.league} ownLevel={ownLevel}
                    nation={nation(r.nation)} best={r.bestClub >= 0 ? db.clubs[r.bestClub]?.name ?? '' : ''}
                    bestLevel={r.bestClub >= 0 && levels ? levels[r.bestClub] : NaN}
                    factor={leagueFactor(r.level, ownLevel, params)} bonus={leagueTier(r.level, ownLevel, params)} fmt={fmt} level={level}
                    cellWidth={cellWidth}
                    open={!!clubs} onToggle={() => toggle(r.league)} />
                  {clubs?.map((c, j) => (
                    <ClubRow key={`${r.league}-${c.club}`} row={c} rank={j + 1} mine={c.club === ownClub} ownLevel={ownClubLevel}
                      nation={nation(c.nation)} best={c.bestPlayer >= 0 ? db.players[c.bestPlayer]?.name ?? '' : ''} fmt={fmt} level={level}
                      cellWidth={cellWidth}
                      selected={c.club === selectedSquadClub} onSelect={() => selectSquadClub(c.club)} />
                  ))}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <DetailPane open={selectedSquadClub !== null} onClose={closeSquadClub} closeLabel={t.common.close} resizeLabel={t.common.resizePane}
        widthClass="w-[34rem] 2xl:w-[46rem]">
        {selectedSquadClub !== null && best && scores && (
          <ClubSquadPanel key={selectedSquadClub} db={db} club={selectedSquadClub} roles={bestRoles} scores={scores} best={best}
            level={levels?.[selectedSquadClub] ?? NaN}
            gap={levels && !Number.isNaN(levels[selectedSquadClub]) && !Number.isNaN(ownClubLevel) && selectedSquadClub !== ownClub ? levels[selectedSquadClub] - ownClubLevel : null}
            league={(() => { const l = clubLeague(db, selectedSquadClub); return l >= 0 ? leagueLabel(db.leagues[l]) : '' })()} />
        )}
      </DetailPane>
      </div>
    </div>
  )
}

/** Écart de niveau signé (« +2,3 », « −1,0 »), coloré ; « – » si inconnu. */
function GapCell({ gap, fmt, title, className }: { gap: number | null; fmt: (v: number, digits?: number) => string; title?: string; className?: string }) {
  return (
    <td title={title} className={cn('px-2.5 py-1.5 text-right tabular-nums',
      gap === null ? 'text-slate-600' : gap > 0.05 ? 'text-emerald-300' : gap < -0.05 ? 'text-rose-300' : 'text-slate-500', className)}>
      {gap === null ? '–' : `${gap > 0.05 ? '+' : gap < -0.05 ? '−' : ''}${fmt(Math.abs(gap))}`}
    </td>
  )
}

function LevelBadge({ value, level }: { value: number; level: (v: number) => string }) {
  if (Number.isNaN(value)) return <span className="text-slate-600">–</span>
  return (
    <span className={cn('inline-flex h-5 min-w-10 items-center justify-center rounded-md px-1 text-[11px] font-semibold tabular-nums ring-1', scoreColor(value))}>
      {level(value)}
    </span>
  )
}

function Row({ row, rank, mine, ownLevel, nation, best, bestLevel, factor, bonus, fmt, level, cellWidth, open, onToggle }: {
  row: LeagueRow
  rank: number
  mine: boolean
  ownLevel: number
  nation: string
  best: string
  bestLevel: number
  factor: number
  /** Critère championnat du Moneyball (`leagueTier`), null si inconnu. */
  bonus: number | null
  fmt: (v: number, digits?: number) => string
  level: (v: number) => string
  cellWidth: (id: LeagueSort) => string
  /** Clubs affichés sous la ligne. */
  open: boolean
  onToggle: () => void
}) {
  const { t } = useI18n()
  const unknown = Number.isNaN(row.level)
  const gap = unknown || Number.isNaN(ownLevel) ? null : row.level - ownLevel
  return (
    <tr className={cn('cursor-pointer border-b border-border/50 transition-colors hover:bg-secondary/65', mine && 'bg-emerald-500/10', open && 'bg-info-soft/45')}
      title={unknown ? t.leagues.unknownLevel(LEAGUE_MIN_CLUBS) : open ? t.leagues.hideClubs : t.leagues.showClubs}
      tabIndex={0} aria-expanded={open} onClick={onToggle}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle() } }}>
      <td className={cn('px-2.5 py-1.5 text-right text-xs text-muted-foreground tabular-nums', cellWidth('rank'))}>{rank}</td>
      <td className={cn('px-2.5 py-1.5 font-medium', mine ? 'text-emerald-300' : 'text-slate-200', cellWidth('name'))}>
        <span className="inline-flex items-center gap-1">
          <ChevronRightIcon className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
          {row.label}
        </span>
      </td>
      <td className={cn('px-2.5 py-1.5', cellWidth('nation'))}>
        <span className="inline-flex items-center gap-1.5 text-slate-300">
          {row.nation && <Flag code={row.nation} />}<span className="truncate">{nation}</span>
        </span>
      </td>
      <td className={cn('px-2.5 py-1.5 text-right tabular-nums text-slate-300', cellWidth('clubs'))}>
        {row.ratedClubs < row.clubs ? <><span className="text-muted-foreground">{row.ratedClubs} / </span>{row.clubs}</> : row.clubs}
      </td>
      <td className={cn('px-2.5 py-1.5 text-right tabular-nums text-slate-300 max-lg:hidden', cellWidth('players'))}>{row.players}</td>
      <td className={cn('px-2.5 py-1.5 text-right', cellWidth('level'))}><LevelBadge value={row.level} level={level} /></td>
      <GapCell gap={gap} fmt={fmt} className={cellWidth('gap')} />
      <td className={cn('px-2.5 py-1.5 text-right font-semibold tabular-nums',
        unknown ? 'font-normal text-slate-600' : factor > 1.005 ? 'text-emerald-300' : factor < 0.995 ? 'text-rose-300' : 'text-slate-300', cellWidth('factor'))}>
        ×{fmt(factor, 2)}
      </td>
      <td className={cn('px-2.5 py-1.5 text-right font-semibold tabular-nums',
        bonus === null ? 'font-normal text-slate-600' : bonus > 0.05 ? 'text-emerald-300' : bonus < -0.05 ? 'text-rose-300' : 'text-slate-300', cellWidth('bonus'))}>
        {bonus === null ? '–' : `${bonus > 0.05 ? '+' : bonus < -0.05 ? '−' : ''}${fmt(Math.abs(bonus))}`}
      </td>
      <td className={cn('px-2.5 py-1.5 max-lg:hidden', cellWidth('best'))}>
        {best && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-300">
            <ClubLogo name={best} size={16} />
            <span className="truncate">{best}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">{level(bestLevel)}</span>
          </span>
        )}
      </td>
    </tr>
  )
}

/** Un club d'un championnat déplié : mêmes colonnes, écart mesuré au niveau de votre club, meilleur joueur. */
function ClubRow({ row, rank, mine, ownLevel, nation, best, fmt, level, cellWidth, selected, onSelect }: {
  row: LeagueClubRow
  rank: number
  mine: boolean
  /** Niveau de votre club, NaN si inconnu. */
  ownLevel: number
  nation: string
  best: string
  fmt: (v: number, digits?: number) => string
  level: (v: number) => string
  cellWidth: (id: LeagueSort) => string
  /** Effectif du club affiché dans le volet. */
  selected: boolean
  onSelect: () => void
}) {
  const { t } = useI18n()
  const unknown = Number.isNaN(row.level)
  const gap = unknown || Number.isNaN(ownLevel) ? null : row.level - ownLevel
  return (
    <tr className={cn('cursor-pointer border-b border-border/30 bg-card/40 text-[12px] transition-colors hover:bg-secondary/65', mine && 'bg-emerald-500/10',
      selected && 'bg-emerald-950/70 shadow-[inset_2px_0_0_0_var(--color-emerald-400)]')}
      title={unknown ? `${t.leagues.clubUnknownLevel}\n${t.leagues.showSquad}` : t.leagues.showSquad}
      tabIndex={0} aria-selected={selected} onClick={onSelect}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}>
      <td className={cn('px-2.5 py-1 text-right text-[11px] text-slate-600 tabular-nums', cellWidth('rank'))}>{rank}</td>
      <td className={cn('py-1 pr-2.5 pl-8', mine ? 'font-medium text-emerald-300' : 'text-slate-300', cellWidth('name'))}>
        <span className="inline-flex min-w-0 items-center gap-1.5"><ClubLogo name={row.name} size={16} /><span className="truncate">{row.name}</span></span>
      </td>
      <td className={cn('px-2.5 py-1', cellWidth('nation'))}>
        <span className="inline-flex items-center gap-1.5 text-slate-400">
          {row.nation && <Flag code={row.nation} />}<span className="truncate">{nation}</span>
        </span>
      </td>
      <td />
      <td className={cn('px-2.5 py-1 text-right tabular-nums text-slate-400 max-lg:hidden', cellWidth('players'))}>{row.players}</td>
      <td className={cn('px-2.5 py-1 text-right', cellWidth('level'))}><LevelBadge value={row.level} level={level} /></td>
      <GapCell gap={gap} fmt={fmt} title={t.leagues.clubGap} className={cellWidth('gap')} />
      <td />
      <td />
      <td className={cn('px-2.5 py-1 max-lg:hidden', cellWidth('best'))}>
        {best && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-400" title={t.leagues.bestPlayer}>
            <span className="truncate">{best}</span>
            <span className={cn('text-[11px] font-semibold tabular-nums', scoreText(row.bestScore))}>{row.bestScore.toFixed(0)}</span>
          </span>
        )}
      </td>
    </tr>
  )
}

import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, SearchIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Flag } from '@/components/Nationality'
import { EmptyState, PageHeader } from '@/components/layout'
import { scoreColor } from '@/components/styles'
import { loadScouting, peekScouting } from '@/data/fmSave'
import { clubLeague, LEAGUE_MIN_CLUBS, leagueDescending, leagueTable, sortLeagues, type LeagueRow, type LeagueSort } from '@/domain/leagues'
import { clubLevels, leagueFactor, leagueTier, squadClubIndex } from '@/domain/moneyball'
import { nationName } from '@/domain/nationalities'
import type { ScoutDb } from '@/domain/scouting'
import { matchesSearch } from '@/domain/search'
import { clubScores } from '@/lib/moneyballCache'
import { useBestScoresReady } from '@/lib/fastRating'
import { useMoneyballSettings } from '@/lib/scoringParams'
import { useI18n } from '@/i18n'
import { useStore } from '@/store'

/** Championnats de la sauvegarde : niveau et coefficient de la pondération inter-ligues du Moneyball. */
export function LeaguesPage() {
  const { t, lang } = useI18n()
  const { players, roles } = useStore()
  const params = useMoneyballSettings()
  const [db, setDb] = useState<ScoutDb | null | undefined>(() => peekScouting())
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<LeagueSort>('level')
  const [desc, setDesc] = useState<boolean | null>(null)

  useEffect(() => {
    if (db !== undefined) return
    let cancelled = false
    loadScouting()
      .then((d) => { if (!cancelled) setDb(d) })
      .catch((e) => { if (!cancelled) { setDb(null); toast.error(String(e)) } })
    return () => { cancelled = true }
  }, [db])

  // mêmes notes et mêmes niveaux de club que le modèle du Moneyball (réglages clubTop / clubMinPlayers compris)
  const bestRoles = useMemo(() => roles.filter((r) => r.phase !== 'oop'), [roles])
  const ready = useBestScoresReady(db, bestRoles)
  const levels = useMemo(
    () => (db && ready ? clubLevels(db, clubScores(db, bestRoles).scores, params.clubTop, params.clubMinPlayers) : null),
    [db, bestRoles, params.clubTop, params.clubMinPlayers, ready])
  const rows = useMemo(() => (db && levels ? leagueTable(db, levels) : []), [db, levels])
  const ownClub = useMemo(() => (db ? squadClubIndex(db, players) : -1), [db, players])
  const own = db ? rows[clubLeague(db, ownClub)] ?? null : null
  const ownLevel = own?.level ?? NaN

  const nation = (code: string) => (code ? nationName(code, lang) : '')
  const shown = useMemo(() => {
    const found = rows.filter((r) => matchesSearch(search, r.label, nationName(r.nation, lang), r.nation))
    return sortLeagues(found, sort, desc ?? leagueDescending(sort), (c) => nationName(c, lang))
  }, [rows, search, sort, desc, lang])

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
  const th = (label: string, key: LeagueSort | null, opts: { right?: boolean; title?: string; className?: string } = {}) => (
    <th title={opts.title} onClick={key ? () => sortBy(key) : undefined}
      className={cn('px-2.5 py-2 align-bottom leading-tight', opts.right ? 'text-right' : 'text-left',
        key && 'cursor-pointer hover:text-slate-200', key === sort && 'text-slate-200', opts.className)}>
      <span className={cn('inline-flex items-center gap-1', opts.right && 'flex-row-reverse')}>
        {label}
        {key === sort && (down ? <ArrowDownIcon className="size-3" /> : <ArrowUpIcon className="size-3" />)}
      </span>
    </th>
  )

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

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 z-10 bg-card/95 text-left text-[11px] font-semibold tracking-wider text-muted-foreground uppercase shadow-[0_1px_0_0_var(--border)] backdrop-blur-sm">
            <tr className="border-b border-border">
              {th(t.leagues.col.rank, null, { right: true, className: 'w-10' })}
              {th(t.leagues.col.league, 'name')}
              {th(t.leagues.col.nation, 'nation')}
              {th(t.leagues.col.clubs, 'clubs', { right: true, title: t.leagues.help.clubs })}
              {th(t.leagues.col.players, 'players', { right: true, title: t.leagues.help.players, className: 'max-lg:hidden' })}
              {th(t.leagues.col.level, 'level', { right: true, title: t.leagues.help.level })}
              {th(t.leagues.col.gap, 'level', { right: true, title: t.leagues.help.gap })}
              {th(t.leagues.col.factor, 'level', { right: true, title: t.leagues.help.factor })}
              {th(t.leagues.col.bonus, 'level', { right: true, title: t.leagues.help.bonus })}
              {th(t.leagues.col.best, null, { className: 'max-lg:hidden' })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <Row key={r.league} row={r} rank={i + 1} mine={r.league === own?.league} ownLevel={ownLevel}
                nation={nation(r.nation)} best={r.bestClub >= 0 ? db.clubs[r.bestClub]?.name ?? '' : ''}
                bestLevel={r.bestClub >= 0 && levels ? levels[r.bestClub] : NaN}
                factor={leagueFactor(r.level, ownLevel, params)} bonus={leagueTier(r.level, ownLevel, params)} fmt={fmt} level={level} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Row({ row, rank, mine, ownLevel, nation, best, bestLevel, factor, bonus, fmt, level }: {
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
}) {
  const { t } = useI18n()
  const unknown = Number.isNaN(row.level)
  const gap = unknown || Number.isNaN(ownLevel) ? null : row.level - ownLevel
  return (
    <tr className={cn('border-b border-border/50 hover:bg-secondary/40', mine && 'bg-emerald-500/10')}
      title={unknown ? t.leagues.unknownLevel(LEAGUE_MIN_CLUBS) : undefined}>
      <td className="px-2.5 py-1.5 text-right text-xs text-muted-foreground tabular-nums">{rank}</td>
      <td className={cn('px-2.5 py-1.5 font-medium', mine ? 'text-emerald-300' : 'text-slate-200')}>{row.label}</td>
      <td className="px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-slate-300">
          {row.nation && <Flag code={row.nation} />}<span className="truncate">{nation}</span>
        </span>
      </td>
      <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-300">
        {row.ratedClubs < row.clubs ? <><span className="text-muted-foreground">{row.ratedClubs} / </span>{row.clubs}</> : row.clubs}
      </td>
      <td className="px-2.5 py-1.5 text-right tabular-nums text-slate-300 max-lg:hidden">{row.players}</td>
      <td className="px-2.5 py-1.5 text-right">
        {unknown ? <span className="text-slate-600">–</span> : (
          <span className={cn('inline-flex h-5 min-w-10 items-center justify-center rounded-md px-1 text-[11px] font-semibold tabular-nums ring-1', scoreColor(row.level))}>
            {level(row.level)}
          </span>
        )}
      </td>
      <td className={cn('px-2.5 py-1.5 text-right tabular-nums',
        gap === null ? 'text-slate-600' : gap > 0.05 ? 'text-emerald-300' : gap < -0.05 ? 'text-rose-300' : 'text-slate-500')}>
        {gap === null ? '–' : `${gap > 0.05 ? '+' : gap < -0.05 ? '−' : ''}${fmt(Math.abs(gap))}`}
      </td>
      <td className={cn('px-2.5 py-1.5 text-right font-semibold tabular-nums',
        unknown ? 'font-normal text-slate-600' : factor > 1.005 ? 'text-emerald-300' : factor < 0.995 ? 'text-rose-300' : 'text-slate-300')}>
        ×{fmt(factor, 2)}
      </td>
      <td className={cn('px-2.5 py-1.5 text-right font-semibold tabular-nums',
        bonus === null ? 'font-normal text-slate-600' : bonus > 0.05 ? 'text-emerald-300' : bonus < -0.05 ? 'text-rose-300' : 'text-slate-300')}>
        {bonus === null ? '–' : `${bonus > 0.05 ? '+' : bonus < -0.05 ? '−' : ''}${fmt(Math.abs(bonus))}`}
      </td>
      <td className="px-2.5 py-1.5 max-lg:hidden">
        {best && (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-slate-300">
            <span className="truncate">{best}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">{level(bestLevel)}</span>
          </span>
        )}
      </td>
    </tr>
  )
}

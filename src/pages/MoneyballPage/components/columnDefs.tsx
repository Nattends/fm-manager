import { StarIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Messages } from '@/i18n/en'
import { ClubLogo } from '@/components/ClubLogo'
import { Flag } from '@/components/Nationality'
import { PositionChip } from '@/components/chips'
import { Ability, AvgRating } from '@/components/ui'
import { scoreColor } from '@/components/styles'
import { isoDate } from '@/domain/fmSave'
import {
  knownValue, primaryPosition, statValue,
  type MoneyballParams, type MoneyballRow,
} from '@/domain/moneyball'
import { clubName, scoutKey, type ScoutDb } from '@/domain/scouting'
import type { useShortlist } from '@/lib/shortlist'
import type { useValueFormat } from '@/lib/useValueFormat'
import { criterionHelp, type ColumnDef, type SlotTextFn } from '../types'
import { Signed } from './Signed'

interface ColumnDefsParams {
  t: Messages
  lang: string
  db: ScoutDb
  params: MoneyballParams
  ownClub: number
  slotText: SlotTextFn
  level: (v: number | null) => string
  levelOf: (club: number) => number
  leagueLine: (r: MoneyballRow) => string
  per90: (v: number | null) => string
  shortlist: ReturnType<typeof useShortlist>
  valueText: ReturnType<typeof useValueFormat>
}

export function buildColumnDefs({ t, lang, db, params, ownClub, slotText, level, levelOf, leagueLine, per90, shortlist, valueText }: ColumnDefsParams): ColumnDef[] {

  return [
    {
      id: 'name', label: t.fmImport.nameCol, sort: 'name',
      cell: ({ player: p }) => {
        const on = shortlist.keys.has(scoutKey(p))
        return (
          <span className="inline-flex items-center gap-1.5 font-medium">
            <button type="button" title={on ? t.scouting.shortlistRemove : t.scouting.shortlistAdd} aria-pressed={on}
              onClick={(e) => { e.stopPropagation(); shortlist.toggle(scoutKey(p)) }}
              className={cn('shrink-0 rounded p-0.5 text-[#738496] hover:text-amber-300', on && 'text-amber-300')}>
              <StarIcon className={cn('size-4', on && 'fill-current')} />
            </button>
            {p.nationality && <Flag code={p.nationality} />}{p.name}
          </span>
        )
      },
    },
    { id: 'age', label: t.squad.col.age, sort: 'age', right: true, cell: (r) => <span className="tabular-nums">{r.age}</span> },
    {
      id: 'position', label: t.moneyball.col.position,
      cell: ({ player: p }) => {
        const pos = primaryPosition(p)
        return pos ? <PositionChip position={pos} /> : <span className="text-[#738496]">–</span>
      },
    },
    {
      id: 'club', label: t.squad.col.club,
      cell: ({ player: p }) => (
        <span className="flex max-w-48 min-w-0 items-center gap-1.5 text-muted-foreground" title={t.moneyball.clubLevel(level(levelOf(p.club)), level(levelOf(ownClub)))}>
          {clubName(db, p.club) && <ClubLogo name={clubName(db, p.club)} size={16} />}
          <span className="truncate">{clubName(db, p.club) || '–'}</span>
        </span>
      ),
    },
    {
      id: 'clubLevel', label: t.moneyball.col.clubLevel, title: t.moneyball.help.clubLevel, sort: 'clubLevel', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{level(r.clubLevel)}</span>,
    },
    {
      id: 'league', label: t.moneyball.col.league, title: t.moneyball.help.league, sort: 'league',
      cell: (r) => (
        <span className="block max-w-40 truncate text-muted-foreground" title={leagueLine(r)}>
          {r.league >= 0 && db.leagues[r.league]?.nation && <Flag code={db.leagues[r.league].nation} />} {r.leagueLabel || '–'}
        </span>
      ),
    },
    {
      id: 'leagueLevel', label: t.moneyball.col.leagueLevel, title: t.moneyball.help.leagueLevel, sort: 'leagueLevel', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{level(r.leagueLevel)}</span>,
    },
    {
      id: 'slot', label: t.moneyball.col.slot,
      cell: (r) => r.slot && <span className="block max-w-44 truncate text-xs text-muted-foreground">{slotText(r.slot)}</span>,
    },
    {
      id: 'slotRating', label: t.moneyball.col.slotRating, title: t.moneyball.help.slotRating, sort: 'slotRating', right: true,
      cell: (r) => (
        <span className={cn('inline-flex h-5 min-w-8 items-center justify-center rounded-md px-1 text-[11px] font-semibold tabular-nums ring-1', scoreColor(r.slotRating))}>
          {r.slotRating.toFixed(0)}
        </span>
      ),
    },
    {
      id: 'rating', label: t.moneyball.col.rating, title: t.moneyball.help.rating, sort: 'rating', right: true,
      cell: (r) => <span className="text-foreground/85 tabular-nums">{r.rating.toFixed(0)}</span>,
    },
    { id: 'ca', label: t.squad.col.ca, title: t.player.ca, sort: 'ca', right: true, cell: ({ player: p }) => <Ability value={p.ca} kind="ca" className="text-[11px]" /> },
    { id: 'pa', label: t.squad.col.pa, title: t.player.pa, sort: 'pa', right: true, cell: ({ player: p }) => <Ability value={p.pa} kind="pa" className="text-[11px]" /> },
    { id: 'gain', label: t.moneyball.col.gain, title: criterionHelp(t, 'gain', params), sort: 'gain', right: true, cell: (r) => <Signed value={r.gain} /> },
    { id: 'surplus', label: t.moneyball.col.surplus, title: t.moneyball.help.surplus, sort: 'surplus', right: true, cell: (r) => <Signed value={r.surplus} /> },
    {
      id: 'perf', label: t.moneyball.col.perf, title: criterionHelp(t, 'perf', params), sort: 'perf', right: true,
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <AvgRating value={r.player.avgRating} matches={r.player.ratedMatches} className="text-[11px]" />
          <Signed value={r.perf} />
        </span>
      ),
    },
    { id: 'contract', label: t.moneyball.col.contract, title: criterionHelp(t, 'contract', params), sort: 'contract', right: true, cell: (r) => <Signed value={r.contract} /> },
    { id: 'tier', label: t.moneyball.col.tier, title: criterionHelp(t, 'tier', params), sort: 'tier', right: true, cell: (r) => <Signed value={r.tier} /> },
    {
      id: 'avgRating', label: t.squad.col.avgRating, sort: 'avgRating', right: true,
      cell: ({ player: p }) => <AvgRating value={p.avgRating} matches={p.ratedMatches} className="text-[11px]" />,
    },
    { id: 'minutes', label: t.moneyball.col.minutes, sort: 'minutes', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats ? p.stats.minutes.toLocaleString(lang) : '–'}</span> },
    { id: 'goals', label: t.moneyball.stat.goals, sort: 'goals', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats?.goals ?? '–'}</span> },
    { id: 'assists', label: t.moneyball.stat.assists, sort: 'assists', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.stats?.assists ?? '–'}</span> },
    { id: 'xg90', label: t.moneyball.col.xg90, sort: 'xg', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{per90(statValue(p, 'xg'))}</span> },
    { id: 'xa90', label: t.moneyball.col.xa90, sort: 'xa', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{per90(statValue(p, 'xa'))}</span> },
    { id: 'value', label: t.squad.col.value, sort: 'value', right: true, cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{valueText(knownValue(p))}</span> },
    { id: 'fee', label: t.moneyball.col.fee, title: t.moneyball.help.fee, sort: 'fee', right: true, cell: (r) => <span className="text-foreground/85 tabular-nums">{valueText(r.fee)}</span> },
    {
      id: 'contractEnd', label: t.player.contractEnd, sort: 'contractEnd', right: true,
      cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.contractEnd ? isoDate(p.contractEnd) : '–'}</span>,
    },
    {
      id: 'wage', label: t.player.wage, sort: 'wage', right: true,
      cell: ({ player: p }) => <span className="text-foreground/85 tabular-nums">{p.wage !== null ? t.scouting.perWeek(p.wage.toLocaleString(lang)) : '–'}</span>,
    },
    { id: 'score', label: t.moneyball.col.score, title: t.moneyball.help.score, sort: 'score', right: true, cell: (r) => <Signed value={r.score} className="font-semibold" /> },
  ]
}

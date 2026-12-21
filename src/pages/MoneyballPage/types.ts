import type { MoneyballParams, MoneyballRow, MoneyballSort, TeamSlot } from '@/domain/moneyball'
import type { Messages } from '@/i18n/en'

export const LIMIT = 200
export const ALL_SLOTS = 'all'
export const CRITERIA = ['gain', 'surplus', 'perf', 'contract', 'tier'] as const

export const COLUMNS_KEY = 'moneyball.columns.v3'
/** Ancienne clé (v2), migrée une fois : la colonne minutes y devient visible par défaut. */
export const LEGACY_COLUMNS_KEY = 'moneyball.columns.v2'
export const WIDTHS_KEY = 'moneyball.columnWidths'

export const MONEYBALL_COLUMNS = [
  'name', 'age', 'position', 'club', 'clubLevel', 'league', 'leagueLevel', 'slot', 'slotRating', 'rating', 'ca', 'pa', 'gain', 'surplus', 'perf', 'contract', 'tier',
  'avgRating', 'minutes', 'goals', 'assists', 'xg90', 'xa90', 'value', 'fee', 'contractEnd', 'wage', 'score',
] as const
export type MoneyballColumn = (typeof MONEYBALL_COLUMNS)[number]

export const HIDDEN_COLUMNS: MoneyballColumn[] = [
  'position', 'clubLevel', 'leagueLevel', 'rating', 'avgRating', 'goals', 'assists', 'xg90', 'xa90', 'value', 'contractEnd',
]

/** Colonnes triées localement sur les lignes affichées (absentes de `MoneyballSort` côté Rust). */
export type LocalMoneyballSort = 'position' | 'club' | 'slot'
export const isLocalSort = (id: MoneyballColumn): id is LocalMoneyballSort => id === 'position' || id === 'club' || id === 'slot'

export type CriteriaSortKey = 'label' | 'raw' | 'weight' | 'weighted'
export type OutputStatSortKey = 'label' | 'per90' | 'zscore' | 'mean'

export const pct = (v: number) => `${Math.round(v * 100)} %`

/** Explication d'un critère, avec les paramètres réglés dans Settings. */
export function criterionHelp(t: Messages, c: (typeof CRITERIA)[number], p: MoneyballParams): string {
  const h = t.moneyball.help
  if (c === 'gain') return h.gain(pct(p.depthShare))
  if (c === 'perf') return h.perf(String(p.outputPointsPerSd), String(p.outputCap), String(p.outputMinMinutes))
  if (c === 'contract') return h.contract(pct(p.fee.expired), p.fee.shortDays, pct(p.fee.short), p.fee.yearDays, pct(p.fee.year))
  if (c === 'tier') return h.tier(String(p.tierPerPoint), String(p.tierCap))
  return h.surplus
}

export interface ColumnDef {
  id: MoneyballColumn
  label: string
  title?: string
  sort?: MoneyballSort
  right?: boolean
  cell: (r: MoneyballRow) => React.ReactNode
}

export type SlotTextFn = (s: TeamSlot) => string

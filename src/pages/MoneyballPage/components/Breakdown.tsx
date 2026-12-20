import { ArrowDownIcon, ArrowUpIcon, XIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import {
  OUTPUT_GROUP_OF, OUTPUT_LOWER_BETTER, OUTPUT_PCT_STATS, primaryPosition, statValue,
  type MoneyballModel, type MoneyballParams, type MoneyballRow, type OutputStat,
} from '@/domain/moneyball'
import { CRITERIA, criterionHelp, type CriteriaSortKey, type OutputStatSortKey, type SlotTextFn } from '../types'
import { Signed } from './Signed'
import { VersusMean } from './VersusMean'

/** Détail du score d'un joueur : chaque critère, son poids et sa part du score. */
export function Breakdown({ row, model, params, slotText, clubLine, leagueLine, onClose }: {
  row: MoneyballRow
  model: MoneyballModel
  params: MoneyballParams
  slotText: SlotTextFn
  /** Niveau du club du joueur comparé à celui de l'effectif. */
  clubLine: string
  /** Championnat du joueur et son niveau comparés aux nôtres ('' si inconnu). */
  leagueLine: string
  /** Ferme le panneau (plus aucun joueur sélectionné). */
  onClose: () => void
}) {
  const { t, lang } = useI18n()
  const [critSort, setCritSort] = useState<{ key: CriteriaSortKey; desc: boolean } | null>(null)
  const [statSort, setStatSort] = useState<{ key: OutputStatSortKey; desc: boolean } | null>(null)
  const weights = params.weights
  const p = row.player
  const pos = primaryPosition(p)
  const group = pos ? OUTPUT_GROUP_OF[pos] : null
  const norms = group ? model.output.norms.get(group) : undefined
  // stats du rendement de son poste, avec la moyenne des joueurs du même poste
  const baseStats = useMemo(
    () => (group && p.stats ? (Object.keys(model.output.weights[group]) as OutputStat[]) : []),
    [group, p.stats, model.output.weights],
  )
  const toggleCrit = (key: CriteriaSortKey) =>
    setCritSort((prev) => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: key !== 'label' }))
  const toggleStat = (key: OutputStatSortKey) =>
    setStatSort((prev) => (prev?.key === key ? { key, desc: !prev.desc } : { key, desc: key !== 'label' }))
  const sortedCriteria = useMemo(() => {
    if (!critSort) return [...CRITERIA]
    const dir = critSort.desc ? -1 : 1
    return [...CRITERIA].sort((a, b) => {
      if (critSort.key === 'label') return t.moneyball.col[a].localeCompare(t.moneyball.col[b], lang) * dir
      const val = (c: (typeof CRITERIA)[number]): number | null => {
        if (critSort.key === 'weight') return weights[c]
        if (critSort.key === 'raw') return row[c]
        return row[c] === null ? null : row[c]! * weights[c]
      }
      const av = val(a)
      const bv = val(b)
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      return (av - bv) * dir
    })
  }, [critSort, row, weights, t, lang])
  const sortedStats = useMemo(() => {
    if (!statSort) return baseStats
    const dir = statSort.desc ? -1 : 1
    return [...baseStats].sort((a, b) => {
      if (statSort.key === 'label') return t.moneyball.stat[a].localeCompare(t.moneyball.stat[b], lang) * dir
      const val = (stat: OutputStat): number | null => {
        const v = statValue(p, stat)
        const norm = norms?.get(stat)
        if (statSort.key === 'per90') return v
        if (statSort.key === 'mean') return norm?.mean ?? null
        if (v === null || !norm || !norm.sd) return null
        return ((OUTPUT_LOWER_BETTER.includes(stat) ? -1 : 1) * (v - norm.mean)) / norm.sd
      }
      const av = val(a)
      const bv = val(b)
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      return (av - bv) * dir
    })
  }, [statSort, baseStats, p, norms, t, lang])
  const sortIcon = (active: boolean, desc: boolean) => active && (
    desc ? <ArrowDownIcon className="size-3 shrink-0 text-[#579DFF]" /> : <ArrowUpIcon className="size-3 shrink-0 text-[#579DFF]" />
  )
  const fmt = (stat: OutputStat, v: number | null | undefined) => v === null || v === undefined ? '–'
    : OUTPUT_PCT_STATS.includes(stat) ? `${Math.round(v)} %`
    : v.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return (
    <div className="space-y-3 border-b border-border bg-card p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[10.5px] font-semibold tracking-wider text-[#738496] uppercase">{t.moneyball.breakdown}</h2>
        <span className="ml-auto text-lg font-semibold text-foreground tabular-nums"><Signed value={row.score} /></span>
        <Button variant="ghost" size="icon-xs" onClick={onClose} title={t.common.close} aria-label={t.common.close}
          className="ml-2 self-center text-muted-foreground hover:text-foreground">
          <XIcon />
        </Button>
      </div>
      {row.slot && (
        <p className="text-xs text-foreground/85">
          {t.moneyball.breakdownAt(slotText(row.slot))} · {t.moneyball.col.slotRating} {row.slotRating}
          <br />
          <span className="text-[#9FADBC]">
            {row.slot.starterName ? t.moneyball.starterNow(row.slot.starterName, row.slot.starter) : t.moneyball.noStarter}
            <br />
            {clubLine}
            {leagueLine && <><br />{leagueLine}</>}
          </span>
        </p>
      )}
      {/* volet large (fenêtre verticale) : critères et stats côte à côte plutôt qu'étirés sur toute la largeur */}
      <div className="grid grid-cols-1 items-start gap-4 @[42rem]:grid-cols-2">
        <div className="space-y-2 rounded-lg border border-border bg-[#161A1D] px-3 py-2">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[#738496]">
                <th onClick={() => toggleCrit('label')}
                  className={cn('cursor-pointer py-1 text-left font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'label' && 'text-[#85B8FF]')}>
                  <span className="inline-flex items-center gap-1">{t.fmImport.nameCol}{sortIcon(critSort?.key === 'label', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('raw')} title={t.moneyball.weightsHint}
                  className={cn('cursor-pointer py-1 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'raw' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">±{sortIcon(critSort?.key === 'raw', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('weight')}
                  className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'weight' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.weights}{sortIcon(critSort?.key === 'weight', critSort?.desc ?? false)}</span>
                </th>
                <th onClick={() => toggleCrit('weighted')} title={t.moneyball.help.score}
                  className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', critSort?.key === 'weighted' && 'text-[#85B8FF]')}>
                  <span className="inline-flex flex-row-reverse items-center gap-1">Σ{sortIcon(critSort?.key === 'weighted', critSort?.desc ?? false)}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedCriteria.map((c) => (
                <tr key={c} title={criterionHelp(t, c, params)} className="border-t border-border/70 hover:bg-[#2C333A]/50">
                  <td className="py-1.5 text-foreground/85">{t.moneyball.col[c]}</td>
                  <td className="py-1.5 text-right"><Signed value={row[c]} /></td>
                  <td className="py-1.5 pl-2 text-right text-[#738496] tabular-nums">×{weights[c]}</td>
                  <td className="py-1.5 pl-2 text-right font-medium"><Signed value={row[c] === null ? null : row[c]! * weights[c]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {row.perfRaw !== null && row.perfFactor !== 1 && (
            <p className="text-[11px] text-[#738496]">
              {t.moneyball.leagueWeighting(
                `${row.perfRaw > 0 ? '+' : row.perfRaw < 0 ? '−' : ''}${Math.abs(row.perfRaw).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`,
                row.perfFactor.toLocaleString(lang, { maximumFractionDigits: 2 }),
              )}
            </p>
          )}
        </div>
        {p.stats && (
          <div className="rounded-lg border border-border bg-[#161A1D] px-3 py-2">
            <table className="w-full text-xs" title={criterionHelp(t, 'perf', params)}>
              <thead>
                <tr className="text-[#738496]">
                  <th onClick={() => toggleStat('label')}
                    className={cn('cursor-pointer py-1 text-left font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'label' && 'text-[#85B8FF]')}>
                    <span className="inline-flex items-center gap-1">
                      <span>{t.moneyball.season(p.stats.minutes.toLocaleString(lang))} · {p.stats.goals} {t.moneyball.stat.goals.toLowerCase()}, {p.stats.assists} {t.moneyball.stat.assists.toLowerCase()}</span>
                      {sortIcon(statSort?.key === 'label', statSort?.desc ?? false)}
                    </span>
                  </th>
                  <th onClick={() => toggleStat('per90')}
                    className={cn('cursor-pointer py-1 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'per90' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.per90}{sortIcon(statSort?.key === 'per90', statSort?.desc ?? false)}</span>
                  </th>
                  <th onClick={() => toggleStat('zscore')} title={t.leagues.col.gap}
                    className={cn('w-16 cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'zscore' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.leagues.col.gap}{sortIcon(statSort?.key === 'zscore', statSort?.desc ?? false)}</span>
                  </th>
                  <th onClick={() => toggleStat('mean')}
                    className={cn('cursor-pointer py-1 pl-2 text-right font-medium transition-colors hover:text-[#DEE4EA]', statSort?.key === 'mean' && 'text-[#85B8FF]')}>
                    <span className="inline-flex flex-row-reverse items-center gap-1">{t.moneyball.groupMean}{sortIcon(statSort?.key === 'mean', statSort?.desc ?? false)}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedStats.map((stat) => {
                  const v = statValue(p, stat)
                  const mean = norms?.get(stat)?.mean
                  return (
                    <tr key={stat} className="border-t border-border/70 hover:bg-[#2C333A]/50">
                      <td className="py-1.5 text-foreground/85">{t.moneyball.stat[stat]}</td>
                      <td className="py-1.5 text-right text-foreground tabular-nums">{fmt(stat, v)}</td>
                      <td className="py-1.5 pl-2"><VersusMean value={v} mean={mean} lowerBetter={OUTPUT_LOWER_BETTER.includes(stat)} /></td>
                      <td className="py-1.5 pl-2 text-right text-[#738496] tabular-nums">{fmt(stat, mean)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

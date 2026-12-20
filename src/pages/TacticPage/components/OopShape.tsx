import { useI18n } from '@/i18n'
import type { Lineup } from '@/domain/lineup'
import { lastName, pitchPoint } from '../types'

/**
 * Vue combinée : pour chaque poste qui change de case sans ballon, un trait pointillé part de la carte
 * (place avec ballon) vers un repère à la place sans ballon (poste et nom du titulaire).
 */
export function OopShape({ ip, oop }: { ip: Lineup; oop: Lineup }) {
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

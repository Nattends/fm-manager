import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'

/** Nombre signé à une décimale (« +3,2 », « −1,0 »), coloré selon le signe. */
export function Signed({ value, className }: { value: number | null; className?: string }) {
  const { lang } = useI18n()
  if (value === null) return <span className="text-[#738496]">–</span>
  const text = Math.abs(value).toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <span className={cn('tabular-nums', value > 0.05 ? 'text-emerald-300' : value < -0.05 ? 'text-rose-300' : 'text-[#738496]', className)}>
      {value > 0.05 ? '+' : value < -0.05 ? '−' : ''}{text}
    </span>
  )
}

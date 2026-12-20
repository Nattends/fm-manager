import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function CompareRow({ label, left, right, leftClass, rightClass, strong }: {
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

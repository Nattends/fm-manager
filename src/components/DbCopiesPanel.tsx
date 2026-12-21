import { HistoryIcon, Loader2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Panel } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { askConfirm } from '@/lib/confirm'
import { formatDateTime, listDbCopies, restoreDbCopy, type DbCopy } from '@/lib/dbCopies'

/** Copies automatiques de la base : liste et restauration. */
export function DbCopiesPanel({ busy }: { busy: boolean }) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<{ copies: DbCopy[]; error: string | null } | null>(null)
  const [restoring, setRestoring] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    listDbCopies().then((s) => { if (live) setState(s) }, (e) => { if (live) setState({ copies: [], error: String(e) }) })
    return () => { live = false }
  }, [])

  const restore = async (copy: DbCopy) => {
    if (!(await askConfirm(t.dbCopies.confirm(formatDateTime(copy.at, lang))))) return
    setRestoring(copy.name)
    try {
      await restoreDbCopy(copy)
    } catch (e) {
      toast.error(t.dbCopies.failed(String(e)))
      setRestoring(null)
    }
  }

  return (
    <Panel title={t.dbCopies.title} className="md:col-span-2">
      <p className="mb-3 text-[13px] leading-relaxed text-muted-foreground">{t.dbCopies.text}</p>
      {state?.error && <p className="mb-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger-text">{t.dbCopies.startFailed(state.error)}</p>}
      {state && state.copies.length === 0 && <p className="text-[13px]">{t.dbCopies.empty}</p>}
      <ul className="divide-y divide-border">
        {state?.copies.map((c) => (
          <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
            <span className="font-medium tabular-nums">{formatDateTime(c.at, lang)}</span>
            <span className="text-muted-foreground">{t.dbCopies.reasons[c.reason] ?? c.reason}</span>
            <span className="text-xs text-subtlest tabular-nums">v{c.version} · {t.dbCopies.size((c.bytes / 1e6).toFixed(1))}</span>
            <Button variant="outline" size="sm" className="ml-auto" onClick={() => void restore(c)} disabled={busy || restoring !== null}>
              {restoring === c.name ? <Loader2Icon className="animate-spin" /> : <HistoryIcon />}{t.dbCopies.restore}
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

import { SearchIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import tags from 'virtual:changelog'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/layout'
import { buildChangelog, inlineSpans, releaseText, type Release } from '@/domain/changelog'
import { matchesSearch } from '@/domain/search'
import { useI18n } from '@/i18n'
import { appVersion } from '@/lib/updates'
import { cn } from '@/lib/utils'

const RELEASES = buildChangelog(tags)

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const formatDate = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`)
  return Number.isNaN(d.getTime()) ? iso : dateFormat.format(d)
}

/** Texte d'une note avec son **gras** et son `code`. */
function NoteText({ text }: { text: string }) {
  return inlineSpans(text).map((s, i) =>
    s.style === 'bold' ? <strong key={i} className="font-semibold text-slate-100">{s.text}</strong>
      : s.style === 'code' ? <code key={i} className="rounded bg-secondary/60 px-1 py-px text-[12px]">{s.text}</code>
        : <span key={i}>{s.text}</span>)
}

function ReleaseCard({ release, installed }: { release: Release; installed: boolean }) {
  const { t } = useI18n()
  // puces consécutives regroupées en une liste, dans l'ordre du message
  const groups: (string | string[])[] = []
  for (const n of release.notes) {
    const last = groups[groups.length - 1]
    if (n.kind === 'para') groups.push(n.text)
    else if (Array.isArray(last)) last.push(n.text)
    else groups.push([n.text])
  }
  return (
    <section className={cn('rounded-lg border bg-card p-4 shadow-sm shadow-black/20', installed ? 'border-emerald-500/50' : 'border-border')}>
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="rounded-md bg-secondary/80 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-slate-200 ring-1 ring-border">
          {release.version}
        </span>
        <h2 className="text-[15px] font-semibold text-slate-100">{release.title}</h2>
        {installed && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">{t.changelog.installed}</span>}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatDate(release.date)}</span>
      </div>
      {groups.length > 0 && (
        <div className="mt-2.5 space-y-1.5 text-[13px] leading-relaxed text-slate-300">
          {groups.map((g, i) => Array.isArray(g) ? (
            <ul key={i} className="list-disc space-y-1 pl-5 marker:text-slate-500">
              {g.map((text, j) => <li key={j}><NoteText text={text} /></li>)}
            </ul>
          ) : <p key={i}><NoteText text={g} /></p>)}
        </div>
      )}
    </section>
  )
}

/** Settings › Version history : ce qu'apporte chaque version (messages des tags git). */
export function ChangelogPage() {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [version, setVersion] = useState('')
  useEffect(() => {
    appVersion().then(setVersion).catch(() => setVersion(''))
  }, [])
  const shown = useMemo(() => RELEASES.filter((r) => matchesSearch(query, releaseText(r))), [query])

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t.nav.sub.versions} count={query ? `${shown.length} / ${RELEASES.length}` : RELEASES.length}>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-8 w-64 max-w-full pl-8" placeholder={t.changelog.search} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-3 p-4 lg:p-6">
          {RELEASES.length === 0 && <p className="text-[13px] text-muted-foreground">{t.changelog.empty}</p>}
          {RELEASES.length > 0 && shown.length === 0 && <p className="text-[13px] text-muted-foreground">{t.changelog.noMatch}</p>}
          {shown.map((r) => <ReleaseCard key={r.version} release={r} installed={r.version === version} />)}
        </div>
      </div>
    </div>
  )
}

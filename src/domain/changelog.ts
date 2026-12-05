// Historique des versions (Settings › Version history), tiré des messages des tags annotés vX.Y.Z.
// Les tags sont lus au build par le plugin Vite `virtual:changelog` (vite.config.ts) : 1re ligne = titre,
// le reste = notes en Markdown (listes « - », **gras**, `code`), comme les releases GitHub.

/** Tag tel que le plugin le fournit. */
export interface RawTag {
  tag: string
  /** Date du tag, AAAA-MM-JJ. */
  date: string
  /** Message complet du tag. */
  message: string
}

export type NoteBlock = { kind: 'item' | 'para'; text: string }

export interface Release {
  version: string
  date: string
  title: string
  notes: NoteBlock[]
}

const VERSION_TAG = /^v(\d+)\.(\d+)\.(\d+)$/

const parts = (version: string) => version.split('.').map(Number)

/** Compare deux versions « X.Y.Z » (négatif si a < b). */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a), pb = parts(b)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0)
  return 0
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Titre sans le numéro de version (« v0.2.0 — Clubs » → « Clubs », « Logos, version 0.39.1 » / « Logos (v0.29.1) » → « Logos »). */
export function releaseTitle(subject: string, version: string): string {
  const v = escapeRe(version)
  const title = subject.trim()
    .replace(new RegExp(`^v?${v}\\s*[—–:-]\\s*`, 'i'), '')
    .replace(new RegExp(`[,—–-]?\\s*\\(?(version\\s+)?v?(?<![\\d.])${v}\\)?$`, 'i'), '')
    .trim()
  return title ? title[0].toUpperCase() + title.slice(1) : `Version ${version}`
}

/** Notes Markdown → puces et paragraphes (les lignes coupées sont recollées). */
export function parseNotes(body: string): NoteBlock[] {
  const blocks: NoteBlock[] = []
  let current: NoteBlock | null = null
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim()
    const bullet = /^[-*•]\s+(.*)$/.exec(line)
    if (bullet) {
      current = { kind: 'item', text: bullet[1] }
      blocks.push(current)
    } else if (!line) {
      current = null
    } else if (current) {
      current.text += ` ${line}`
    } else {
      current = { kind: 'para', text: line.replace(/^#+\s*/, '') }
      blocks.push(current)
    }
  }
  return blocks
}

export type InlineSpan = { text: string; style?: 'bold' | 'code' }

/** Mise en forme dans une ligne : **gras** et `code`. */
export function inlineSpans(text: string): InlineSpan[] {
  const spans: InlineSpan[] = []
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) spans.push({ text: text.slice(last, m.index) })
    spans.push(m[1] !== undefined ? { text: m[1], style: 'bold' } : { text: m[2], style: 'code' })
    last = m.index + m[0].length
  }
  if (last < text.length) spans.push({ text: text.slice(last) })
  return spans
}

/** Tags → versions, de la plus récente à la plus ancienne (les tags hors vX.Y.Z sont ignorés). */
export function buildChangelog(tags: readonly RawTag[]): Release[] {
  const releases: Release[] = []
  for (const t of tags) {
    const m = VERSION_TAG.exec(t.tag.trim())
    if (!m) continue
    const version = `${m[1]}.${m[2]}.${m[3]}`
    // une éventuelle signature PGP n'a rien à faire dans les notes
    const message = t.message.split('-----BEGIN PGP SIGNATURE-----')[0]
    const [subject = '', ...rest] = message.replace(/^\s*\n/, '').split(/\r?\n/)
    releases.push({ version, date: t.date.trim(), title: releaseTitle(subject, version), notes: parseNotes(rest.join('\n')) })
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version))
}

/** Le texte d'une version contient-il la recherche ? (titre, notes, numéro) */
export function releaseText(r: Release): string {
  return [r.version, r.title, ...r.notes.map((n) => n.text)].join(' ').replace(/\*\*|`/g, '')
}

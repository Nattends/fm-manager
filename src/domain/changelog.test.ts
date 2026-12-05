import { describe, expect, it } from 'vitest'
import { buildChangelog, compareVersions, inlineSpans, parseNotes, releaseText, releaseTitle } from './changelog'

describe('releaseTitle', () => {
  it('retire le numéro de version, devant ou derrière', () => {
    expect(releaseTitle('v0.2.0 — clubs, prêts et tactique', '0.2.0')).toBe('Clubs, prêts et tactique')
    expect(releaseTitle('Logos des clubs retrouvés, version 0.39.1', '0.39.1')).toBe('Logos des clubs retrouvés')
    expect(releaseTitle('Correctif v1.2.3', '1.2.3')).toBe('Correctif')
    expect(releaseTitle('Filtres CA / PA en minimum (v0.28.1)', '0.28.1')).toBe('Filtres CA / PA en minimum')
  })
  it('garde un titre sans numéro, et en invente un s’il ne reste rien', () => {
    expect(releaseTitle('Nouveau logo', '0.39.2')).toBe('Nouveau logo')
    expect(releaseTitle('v0.5.0', '0.5.0')).toBe('Version 0.5.0')
  })
  it('ne coupe pas une autre version plus longue', () => {
    expect(releaseTitle('Retour de la 0.10.1', '0.10.1')).toBe('Retour de la')
    expect(releaseTitle('Comme la 10.1.1', '0.1.1')).toBe('Comme la 10.1.1')
  })
})

describe('parseNotes', () => {
  it('sépare puces et paragraphes, recolle les lignes coupées', () => {
    expect(parseNotes('Effectif et attributs,\nmeilleur XI.\n\n- Plusieurs clubs\n  avec logos\n* Prêts\n\n## Divers')).toEqual([
      { kind: 'para', text: 'Effectif et attributs, meilleur XI.' },
      { kind: 'item', text: 'Plusieurs clubs avec logos' },
      { kind: 'item', text: 'Prêts' },
      { kind: 'para', text: 'Divers' },
    ])
  })
  it('ignore les lignes vides et les fins de ligne Windows', () => {
    expect(parseNotes('\r\n- A\r\n\r\n- B\r\n')).toEqual([{ kind: 'item', text: 'A' }, { kind: 'item', text: 'B' }])
    expect(parseNotes('')).toEqual([])
  })
})

describe('inlineSpans', () => {
  it('repère le gras et le code', () => {
    expect(inlineSpans('**Scouting** : copie de `roles.json` ici')).toEqual([
      { text: 'Scouting', style: 'bold' },
      { text: ' : copie de ' },
      { text: 'roles.json', style: 'code' },
      { text: ' ici' },
    ])
    expect(inlineSpans('texte simple')).toEqual([{ text: 'texte simple' }])
  })
})

describe('buildChangelog', () => {
  const tags = [
    { tag: 'v0.9.0', date: '2026-11-02', message: 'Moneyball, version 0.9.0\n\n- Classement' },
    { tag: 'v0.10.0', date: '2026-11-05', message: 'Ligues, version 0.10.0\n\n- **Leagues** : niveaux\n' },
    { tag: 'test', date: '2026-11-06', message: 'pas une version' },
    { tag: 'v0.1.0', date: '2026-10-28', message: 'v0.1.0 — première version\n\nEffectif,\nphotos.\n-----BEGIN PGP SIGNATURE-----\nxyz\n' },
  ]
  it('trie par version décroissante et ignore les autres tags', () => {
    const log = buildChangelog(tags)
    expect(log.map((r) => r.version)).toEqual(['0.10.0', '0.9.0', '0.1.0'])
    expect(log[0]).toEqual({ version: '0.10.0', date: '2026-11-05', title: 'Ligues', notes: [{ kind: 'item', text: '**Leagues** : niveaux' }] })
    expect(log[2].title).toBe('Première version')
    expect(log[2].notes).toEqual([{ kind: 'para', text: 'Effectif, photos.' }])
  })
  it('texte de recherche sans la mise en forme', () => {
    expect(releaseText(buildChangelog(tags)[0])).toBe('0.10.0 Ligues Leagues : niveaux')
  })
})

describe('compareVersions', () => {
  it('compare numériquement', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('0.2.1', '0.2.10')).toBeLessThan(0)
  })
})

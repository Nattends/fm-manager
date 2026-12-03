import { describe, expect, it } from 'vitest'
import { initialWatch, watchStep, type FileStamp, type WatchState } from './saveWatch'

const A: FileStamp = { size: 100, modified: 1000 }
const B: FileStamp = { size: 120, modified: 2000 }
const C: FileStamp = { size: 150, modified: 3000 }

/** Applique une suite d'observations [instant, état] ; renvoie les instants où la relecture est demandée. */
function run(start: WatchState, steps: [number, FileStamp | null][]): { refreshes: number[], state: WatchState } {
  let state = start
  const refreshes: number[] = []
  for (const [now, stamp] of steps) {
    const r = watchStep(state, stamp, now, 5000)
    state = r.state
    if (r.refresh) refreshes.push(now)
  }
  return { refreshes, state }
}

describe('surveillance de la sauvegarde', () => {
  it('relit le fichier modifié une fois stable', () => {
    const { refreshes, state } = run(initialWatch(A), [[0, A], [3000, B], [6000, B], [9000, B], [12000, B]])
    // modifié à 3 s, encore identique à 9 s (6 s plus tard) : une seule relecture
    expect(refreshes).toEqual([9000])
    expect(state.baseline).toEqual(B)
  })

  it('attend la fin de l’écriture', () => {
    // taille qui grossit pendant l'écriture, fichier absent un instant (remplacement)
    const { refreshes } = run(initialWatch(A), [[0, B], [3000, C], [6000, null], [9000, C], [12000, C], [15000, C]])
    expect(refreshes).toEqual([15000])
  })

  it('ne relit pas sans changement ni au premier passage sans référence', () => {
    expect(run(initialWatch(A), [[0, A], [3000, A], [60000, A]]).refreshes).toEqual([])
    const first = run(initialWatch(null), [[0, B], [3000, B], [9000, B]])
    expect(first.refreshes).toEqual([])
    expect(first.state.baseline).toEqual(B)
  })

  it('relit au démarrage une sauvegarde modifiée appli fermée', () => {
    // référence = dernier passage de l'appli (A), fichier déjà réécrit (B)
    expect(run(initialWatch(A), [[0, B], [3000, B], [6000, B]]).refreshes).toEqual([6000])
  })

  it('revenu à l’état connu : rien à relire', () => {
    expect(run(initialWatch(A), [[0, B], [3000, A], [9000, A]]).refreshes).toEqual([])
  })
})

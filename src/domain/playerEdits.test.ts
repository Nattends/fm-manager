import { expect, it } from 'vitest'
import { demoSquad } from './demoSquad'
import { mergeEdits } from './playerEdits'
import type { Player } from './types'

it('garde les modifications du formulaire et les mises à jour de la sauvegarde', () => {
  const initial: Player = { ...demoSquad()[0], id: 1, clubId: 1, photo: null, photoLookup: null, notes: '', wage: 100, attributes: { pace: 10 } }
  const current: Player = { ...initial, wage: 200, attributes: { pace: 12 }, photo: 'data:,' }
  const merged = mergeEdits(initial, { ...initial, notes: 'watch', status: 'for_sale' }, current)
  expect(merged).toEqual({ ...current, notes: 'watch', status: 'for_sale' })
  expect(mergeEdits(initial, { ...initial, wage: 150 }, current).wage).toBe(150)
})

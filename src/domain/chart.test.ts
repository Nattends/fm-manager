import { describe, expect, it } from 'vitest'
import { binOf, dayIndex, histogram, nearestIndex, niceStep, niceTicks, quantile } from './chart'

describe('graphiques', () => {
  it('numérote les jours des dates du jeu', () => {
    expect(dayIndex('2026-07-02') - dayIndex('2026-07-01')).toBe(1)
    expect(dayIndex('2027-07-01') - dayIndex('2026-07-01')).toBe(365)
    expect(dayIndex('pas une date')).toBeNaN()
  })

  it('choisit des pas et des graduations ronds', () => {
    expect(niceStep(100, 4)).toBe(25)
    expect(niceStep(37, 4)).toBe(10)
    expect(niceStep(0.8, 4)).toBe(0.2)
    expect(niceTicks(83, 148, 4)).toEqual({ lo: 80, hi: 160, ticks: [80, 100, 120, 140, 160] })
    const flat = niceTicks(120, 120)
    expect(flat.lo).toBeLessThan(120)
    expect(flat.hi).toBeGreaterThan(120)
  })

  it('trouve le point le plus proche', () => {
    expect(nearestIndex([], 3)).toBe(-1)
    expect(nearestIndex([10], 3)).toBe(0)
    expect(nearestIndex([0, 10, 20], 4)).toBe(0)
    expect(nearestIndex([0, 10, 20], 6)).toBe(1)
    expect(nearestIndex([0, 10, 20], 99)).toBe(2)
    expect(nearestIndex([0, 10, 20], -5)).toBe(0)
  })

  it('calcule quantiles et histogramme', () => {
    const sorted = Float64Array.from({ length: 101 }, (_, i) => i)
    expect(quantile(sorted, 0.5)).toBe(50)
    expect(quantile(sorted, 0.255)).toBeCloseTo(25.5)
    const h = histogram(sorted, 10, 0)
    expect(h.lo).toBe(0)
    expect(h.hi).toBe(100)
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(101)
    expect(h.counts[9]).toBe(11) // 90..100, la borne haute comprise
    // valeurs extrêmes rangées dans les classes du bord
    const trimmed = histogram(sorted, 10, 0.1)
    expect(trimmed.lo).toBe(10)
    expect(trimmed.counts[0]).toBe(18)
    expect(binOf(-50, 0, 10, 10)).toBe(0)
    expect(binOf(500, 0, 10, 10)).toBe(9)
    // toutes les valeurs égales
    expect(histogram(Float64Array.from([3, 3, 3]), 5).counts.reduce((a, b) => a + b, 0)).toBe(3)
  })
})

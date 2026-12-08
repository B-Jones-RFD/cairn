import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DIGITS,
  isValidKey,
  keyBetween,
  spreadKeys,
} from '../src/domain/position.js'

const key = fc
  .string({ unit: fc.constantFrom(...DIGITS), minLength: 1, maxLength: 8 })
  .filter(isValidKey)

const between = (a: string | null, b: string | null): string =>
  keyBetween(a, b).getOrElse((e) => {
    throw new Error(`keyBetween failed: ${JSON.stringify(e)}`)
  })

describe('keyBetween', () => {
  it('returns a valid key strictly between two ordered keys', () => {
    fc.assert(
      fc.property(key, key, (x, y) => {
        fc.pre(x !== y)
        const [a, b] = x < y ? [x, y] : [y, x]
        const k = between(a, b)
        expect(isValidKey(k)).toBe(true)
        expect(a < k && k < b).toBe(true)
      })
    )
  })

  it('handles open ends', () => {
    fc.assert(
      fc.property(key, (a) => {
        const after = between(a, null)
        const before = between(null, a)
        expect(a < after && isValidKey(after)).toBe(true)
        expect(before < a && isValidKey(before)).toBe(true)
      })
    )
    expect(isValidKey(between(null, null))).toBe(true)
  })

  it('keeps every key ordered under random inserts', () => {
    fc.assert(
      fc.property(
        fc.array(fc.nat(), { minLength: 1, maxLength: 200 }),
        (picks) => {
          const keys: string[] = []
          for (const p of picks) {
            const i = p % (keys.length + 1)
            keys.splice(i, 0, between(keys[i - 1] ?? null, keys[i] ?? null))
          }
          expect(keys).toEqual([...keys].sort())
          expect(new Set(keys).size).toBe(keys.length)
        }
      )
    )
  })

  it('stays short when items are always added at the front', () => {
    let first: string | null = null
    for (let i = 0; i < 1000; i++) first = between(null, first)
    expect(first!.length).toBeLessThan(250)
  })

  it('rejects invalid or unordered input', () => {
    expect(keyBetween('a0', null).isLeft()).toBe(true)
    expect(keyBetween('b', 'a').isLeft()).toBe(true)
    expect(keyBetween('a', 'a').isLeft()).toBe(true)
  })
})

describe('spreadKeys', () => {
  it('gives n valid, strictly increasing keys of one length, with room everywhere', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2000 }), (n) => {
        const keys = spreadKeys(n)
        expect(keys).toHaveLength(n)
        expect(keys.every(isValidKey)).toBe(true)
        expect(new Set(keys.map((k) => k.length)).size).toBeLessThanOrEqual(1)
        for (let i = 1; i < keys.length; i++)
          expect(keys[i - 1]! < keys[i]!).toBe(true)
        if (n === 0) return
        expect(keyBetween(null, keys[0]!).isRight()).toBe(true)
        expect(keyBetween(keys[n - 1]!, null).isRight()).toBe(true)
        for (let i = 1; i < keys.length; i++) {
          const k = between(keys[i - 1]!, keys[i]!)
          expect(k.length).toBeLessThanOrEqual(keys[i]!.length + 1)
        }
      }),
      { numRuns: 50 }
    )
  })

  it('uses the shortest length that fits', () => {
    expect(spreadKeys(1)).toEqual(['V'])
    expect(spreadKeys(30)[0]).toHaveLength(1)
    expect(spreadKeys(31)[0]).toHaveLength(2)
    expect(spreadKeys(2000)[0]).toHaveLength(3)
    expect(spreadKeys(-3)).toEqual([])
  })
})

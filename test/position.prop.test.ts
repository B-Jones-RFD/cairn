import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DIGITS, isValidKey, keyBetween } from '../src/domain/position.js'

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

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyAll, boardView, emptyBoard, merge } from '../src/domain/board.js'
import type { Op } from '../src/domain/ops.js'
import { ops } from './arbitraries.js'

const fold = (xs: Iterable<Op>) => applyAll(emptyBoard, xs)

describe('board fold', () => {
  it('converges whatever order ops arrive in', () => {
    fc.assert(
      fc.property(
        ops().chain((xs) =>
          fc.tuple(
            fc.constant(xs),
            fc.shuffledSubarray(xs, {
              minLength: xs.length,
              maxLength: xs.length,
            })
          )
        ),
        ([xs, shuffled]) => {
          expect(fold(shuffled)).toEqual(fold(xs))
          expect(boardView(fold(shuffled))).toEqual(boardView(fold(xs)))
        }
      )
    )
  })

  it('ignores ops it has already seen', () => {
    fc.assert(
      fc.property(
        ops().chain((xs) => fc.tuple(fc.constant(xs), fc.subarray(xs))),
        ([xs, again]) => {
          expect(fold([...xs, ...again])).toEqual(fold(xs))
        }
      )
    )
  })

  it('gives the same board when ops are applied in batches, as sync does', () => {
    fc.assert(
      fc.property(ops(), fc.nat(), (xs, cut) => {
        const at = xs.length === 0 ? 0 : cut % xs.length
        const batched = applyAll(fold(xs.slice(at)), xs.slice(0, at))
        expect(batched).toEqual(fold(xs))
      })
    )
  })

  it('merging two boards equals folding all of their ops, as loading a snapshot does', () => {
    fc.assert(
      fc.property(
        ops().chain((xs) => fc.tuple(fc.subarray(xs), fc.subarray(xs))),
        ([a, b]) => {
          expect(merge(fold(a), fold(b))).toEqual(fold([...a, ...b]))
          expect(merge(fold(a), fold(b))).toEqual(merge(fold(b), fold(a)))
        }
      )
    )
  })
})

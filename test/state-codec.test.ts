import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyAll, emptyBoard } from '../src/domain/board.js'
import { decodeState, encodeState } from '../src/domain/state-codec.js'
import { ops } from './arbitraries.js'

describe('board state codec', () => {
  it('round-trips any board through JSON', () => {
    fc.assert(
      fc.property(ops(), (xs) => {
        const board = applyAll(emptyBoard, xs)
        const decoded = decodeState(
          JSON.parse(JSON.stringify(encodeState(board)))
        )
        expect(
          decoded.getOrElse((e) => {
            throw new Error(JSON.stringify(e))
          })
        ).toEqual(board)
      })
    )
  })

  it('rejects a board with a bad register, naming where', () => {
    const bad = {
      members: [],
      lists: [
        ['todo', { title: { value: '', at: '000000000000001-000000-d' } }],
      ],
      cards: [],
    }
    expect(
      decodeState(bad).fold(
        (e) => e.path,
        () => ''
      )
    ).toBe('state.lists[0][1].title.value')
  })
})

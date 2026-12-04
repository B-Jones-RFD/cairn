import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodeOp, encodeOp } from '../src/domain/codec.js'
import { op } from './arbitraries.js'

const valid = {
  kind: 'CardDueSet',
  at: '000000000000010-000000-dev-a',
  by: 'ann@example.com',
  card: 'c1',
  due: '2027-03-11',
}

describe('op codec', () => {
  it('round-trips every op through JSON', () => {
    fc.assert(
      fc.property(op, (o) => {
        const decoded = decodeOp(JSON.parse(JSON.stringify(encodeOp(o))))
        expect(decoded.isRight()).toBe(true)
        expect(
          decoded.getOrElse(() => {
            throw new Error('unreachable')
          })
        ).toEqual(o)
      })
    )
  })

  it('accepts a well-formed op', () => {
    expect(decodeOp(valid).isRight()).toBe(true)
  })

  it.each([
    ['not an object', [], '$'],
    ['unknown kind', { ...valid, kind: 'CardExploded' }, 'kind'],
    ['bad clock', { ...valid, at: 'yesterday' }, 'at'],
    ['bad member', { ...valid, by: 'ann' }, 'by'],
    ['impossible date', { ...valid, due: '2027-02-30' }, 'due'],
    ['missing card', { ...valid, card: undefined }, 'card'],
  ])('rejects %s, naming the field', (_, input, path) => {
    const result = decodeOp(input)
    expect(result.isLeft()).toBe(true)
    expect(
      result.fold(
        (e) => e.path,
        () => ''
      )
    ).toBe(path)
  })
})

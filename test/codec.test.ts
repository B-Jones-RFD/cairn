import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodeOp, encodeOp, validateOp } from '../src/domain/codec.js'
import { CardId, DeviceId, ListId, MemberId } from '../src/domain/ids.js'
import type { Op } from '../src/domain/ops.js'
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

describe('validateOp', () => {
  const meta = {
    at: { wall: 10, counter: 0, device: DeviceId('dev-a') },
    by: MemberId('ann@example.com'),
  }
  const card = CardId('c1')
  const list = ListId('todo')

  it('returns every valid op unchanged', () => {
    fc.assert(
      fc.property(op, (o) => {
        expect(
          validateOp(o).getOrElse(() => {
            throw new Error('rejected a valid op')
          })
        ).toBe(o)
      })
    )
  })

  it.each([
    ['an empty title', { kind: 'CardRetitled', card, title: '  ' }, 'title'],
    [
      'a position ending in 0',
      { kind: 'CardMoved', card, list, position: 'a10' },
      'position',
    ],
    [
      'an impossible date',
      { kind: 'CardDueSet', card, due: '2027-02-30' },
      'due',
    ],
    [
      'a malformed member',
      { kind: 'CardAssigned', card, member: 'ann' as MemberId },
      'member',
    ],
    [
      'a member readers would change',
      { kind: 'CardAssigned', card, member: 'Ann@Example.com' as MemberId },
      'member',
    ],
  ] as const)('rejects %s, naming the field', (_, body, path) => {
    const result = validateOp({ ...body, ...meta } as Op)
    expect(
      result.fold(
        (e) => e.path,
        () => 'accepted'
      )
    ).toBe(path)
  })
})

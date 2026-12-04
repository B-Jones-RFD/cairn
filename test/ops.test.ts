import { describe, expect, it } from 'vitest'
import { compare, zero } from '../src/domain/hlc.js'
import { CardId, DeviceId, MemberId } from '../src/domain/ids.js'
import { stamp } from '../src/domain/ops.js'

describe('stamp', () => {
  it('advances the device clock and attaches it to the op', () => {
    const start = zero(DeviceId('dev-a'))
    const [value, state] = stamp(
      { kind: 'CardRetitled', card: CardId('c1'), title: 'Hi' },
      MemberId('ann@example.com'),
      1000
    ).run(start)
    expect(value.at).toEqual(state)
    expect(compare(state, start)).toBe(1)
    expect(value).toMatchObject({ kind: 'CardRetitled', by: 'ann@example.com' })
  })

  it('gives successive ops in the same millisecond increasing clocks', () => {
    const by = MemberId('ann@example.com')
    const body = { kind: 'BoardRenamed', title: 'x' } as const
    const two = stamp(body, by, 5).bind((first) =>
      stamp(body, by, 5).map((second) => [first, second] as const)
    )
    const [first, second] = two.eval(zero(DeviceId('dev-a')))
    expect(compare(second.at, first.at)).toBe(1)
  })
})

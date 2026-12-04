import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  compare,
  decode,
  encode,
  receive,
  tick,
  type Hlc,
} from '../src/domain/hlc.js'
import { DeviceId } from '../src/domain/ids.js'

const device = fc.stringMatching(/^[a-z0-9]{1,12}$/).map(DeviceId)
const wall = fc.integer({ min: 0, max: 4_102_444_800_000 })
const hlc: fc.Arbitrary<Hlc> = fc.record({
  wall,
  counter: fc.integer({ min: 0, max: 50_000 }),
  device,
})

describe('hlc', () => {
  it('tick is always later than the clock it advanced', () => {
    fc.assert(
      fc.property(
        hlc,
        wall,
        (clock, now) => compare(tick(clock, now), clock) === 1
      )
    )
  })

  it('receive is later than both the local clock and the remote stamp', () => {
    fc.assert(
      fc.property(hlc, hlc, wall, (local, remote, now) => {
        const next = receive(local, remote, now)
        return (
          compare(next, local) === 1 &&
          next.wall >= remote.wall &&
          (next.wall > remote.wall || next.counter > remote.counter)
        )
      })
    )
  })

  it('compare is antisymmetric and only equal for identical stamps', () => {
    fc.assert(
      fc.property(hlc, hlc, (a, b) => {
        expect(compare(a, b)).toBe(-compare(b, a) || 0)
        const same =
          a.wall === b.wall && a.counter === b.counter && a.device === b.device
        expect(compare(a, b) === 0).toBe(same)
      })
    )
  })

  it('decode inverts encode', () => {
    fc.assert(
      fc.property(hlc, (clock) => {
        expect(
          decode(encode(clock)).getOrElse(() => {
            throw new Error('decode failed')
          })
        ).toEqual(clock)
      })
    )
  })

  it('string order of encodings matches compare', () => {
    fc.assert(
      fc.property(hlc, hlc, (a, b) => {
        const ea = encode(a)
        const eb = encode(b)
        expect(ea < eb ? -1 : ea > eb ? 1 : 0).toBe(compare(a, b))
      })
    )
  })

  it('rejects strings that are not encoded clocks', () => {
    expect(decode('nope').isLeft()).toBe(true)
  })
})

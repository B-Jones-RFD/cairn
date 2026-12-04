/**
 * Hybrid logical clock. Timestamps follow physical time when clocks agree and
 * still order causally when they don't: a device that has seen a remote op
 * always stamps its next op later than it.
 *
 * Ties on wall time and counter are broken by device id, so any two stamps
 * from different devices compare unequal and every device sorts ops the same way.
 *
 * Remote stamps far in the future are accepted as-is (dropping them would lose
 * a person's work); a device with a badly wrong clock can pin last-write-wins
 * until real time catches up. Revisit if that shows up in practice.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { DeviceId } from './ids.js'

/** A clock reading: milliseconds since epoch, a counter within that millisecond, and the device. */
export type Hlc = {
  readonly wall: number
  readonly counter: number
  readonly device: DeviceId
}

/** The starting clock for a device. */
export const zero = (device: DeviceId): Hlc => ({ wall: 0, counter: 0, device })

/** Advance the clock for a local event happening at physical time `now`. */
export const tick = (clock: Hlc, now: number): Hlc =>
  now > clock.wall
    ? { wall: now, counter: 0, device: clock.device }
    : { wall: clock.wall, counter: clock.counter + 1, device: clock.device }

/** Advance the clock on receiving `remote` at physical time `now`. */
export const receive = (clock: Hlc, remote: Hlc, now: number): Hlc => {
  const wall = Math.max(clock.wall, remote.wall, now)
  const counter =
    wall === clock.wall && wall === remote.wall
      ? Math.max(clock.counter, remote.counter) + 1
      : wall === clock.wall
        ? clock.counter + 1
        : wall === remote.wall
          ? remote.counter + 1
          : 0
  return { wall, counter, device: clock.device }
}

const cmp = <T>(a: T, b: T): -1 | 0 | 1 => (a < b ? -1 : a > b ? 1 : 0)

/** Total order: wall time, then counter, then device id. */
export const compare = (a: Hlc, b: Hlc): -1 | 0 | 1 =>
  cmp(a.wall, b.wall) || cmp(a.counter, b.counter) || cmp(a.device, b.device)

const WALL_WIDTH = 15
const COUNTER_WIDTH = 6

/**
 * Encode as a string whose plain string order matches {@link compare}, for
 * file names and storage keys. Format: `<wall>-<counter base36>-<device>`.
 */
export const encode = (clock: Hlc): string =>
  `${String(clock.wall).padStart(WALL_WIDTH, '0')}-${clock.counter
    .toString(36)
    .padStart(COUNTER_WIDTH, '0')}-${clock.device}`

/** Why a string isn't an encoded clock. */
export type HlcDecodeError = {
  readonly kind: 'InvalidHlc'
  readonly input: string
}

const ENCODED = new RegExp(
  `^(\\d{${WALL_WIDTH}})-([0-9a-z]{${COUNTER_WIDTH}})-(.+)$`
)

/** Parse the output of {@link encode}. */
export const decode = (input: string): Either<HlcDecodeError, Hlc> => {
  const match = ENCODED.exec(input)
  if (match === null) return Either.left({ kind: 'InvalidHlc', input })
  const [, wall = '', counter = '', device = ''] = match
  return Either.right({
    wall: Number(wall),
    counter: parseInt(counter, 36),
    device: DeviceId(device),
  })
}

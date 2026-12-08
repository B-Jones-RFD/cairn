/**
 * Fractional position keys for ordering cards and lists. A key is a string of
 * base-62 digits; plain string comparison gives the order, and there is always
 * room for a new key between any two, so moving an item writes one key and
 * never renumbers its neighbours.
 *
 * Keys never end in `0` (the smallest digit): otherwise nothing could be
 * placed before `x0` without also being before `x`.
 *
 * Two people inserting at the same spot can pick the same key; the helpers in
 * `board.ts` break such ties by item id.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'

/** Digits in ascending code-unit order, so string order is numeric order. */
export const DIGITS =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length

/** Why a key couldn't be made. */
export type PositionError =
  | { readonly kind: 'InvalidKey'; readonly key: string }
  | {
      readonly kind: 'NotOrdered'
      readonly before: string
      readonly after: string
    }

/** True when `key` is a usable position key. */
export const isValidKey = (key: string): boolean =>
  key.length > 0 &&
  !key.endsWith('0') &&
  [...key].every((c) => DIGITS.includes(c))

const digit = (c: string | undefined): number =>
  c === undefined ? 0 : DIGITS.indexOf(c)

/**
 * A key strictly between `a` and `b`, where `a` is '' for "start" and `b` is
 * null for "end". Assumes valid, ordered input.
 */
const midpoint = (a: string, b: string | null): string => {
  if (b !== null) {
    let n = 0
    while ((a[n] ?? '0') === b[n]) n++
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
  }
  const lo = digit(a[0])
  const hi = b === null ? BASE : digit(b[0])
  if (hi - lo > 1) return DIGITS[Math.round((lo + hi) / 2)] ?? ''
  if (b !== null && b.length > 1) return b.slice(0, 1)
  return (DIGITS[lo] ?? '') + midpoint(a.slice(1), null)
}

/**
 * A key that sorts after `before` and before `after`. Pass `null` for an open
 * end: `keyBetween(null, null)` is the first key of an empty list.
 */
export const keyBetween = (
  before: string | null,
  after: string | null
): Either<PositionError, string> => {
  if (before !== null && !isValidKey(before))
    return Either.left({ kind: 'InvalidKey', key: before })
  if (after !== null && !isValidKey(after))
    return Either.left({ kind: 'InvalidKey', key: after })
  if (before !== null && after !== null && before >= after)
    return Either.left({ kind: 'NotOrdered', before, after })
  return Either.right(midpoint(before ?? '', after))
}

/**
 * `n` fresh keys for a container being rebalanced: strictly increasing, all
 * the same length (the shortest that fits `n` with a gap of at least two
 * values between neighbours and at both ends) and evenly spaced through the
 * key space, so later drops land in wide gaps and give short keys. `n` of 0
 * or less gives none.
 */
export const spreadKeys = (n: number): readonly string[] => {
  const count = Math.max(0, Math.trunc(n))
  if (count === 0) return []
  let length = 1
  while (BASE ** length < 2 * (count + 1)) length++
  const space = BASE ** length
  const keys: string[] = []
  for (let i = 1; i <= count; i++) {
    let value = Math.floor((i * space) / (count + 1))
    // A key can't end in `0`; the gaps are at least 2, so one up stays in order.
    if (value % BASE === 0) value++
    keys.push(encode(value, length))
  }
  return keys
}

/** `value` as exactly `length` base-62 digits, with leading zeros. */
const encode = (value: number, length: number): string => {
  let out = ''
  let rest = value
  for (let i = 0; i < length; i++) {
    out = (DIGITS[rest % BASE] ?? '') + out
    rest = Math.floor(rest / BASE)
  }
  return out
}

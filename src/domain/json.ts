/**
 * Small decoders for untrusted JSON. A decoder takes a value and the path it
 * was found at, and returns an `Either` whose Left names that path.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { decode as decodeHlc, type Hlc } from './hlc.js'
import { MemberId } from './ids.js'
import { isValidKey } from './position.js'

/** Why a value couldn't be decoded. `path` names the offending field (`$` is the whole value). */
export type DecodeError = {
  readonly kind: 'DecodeError'
  readonly path: string
  readonly expected: string
}

export type Decoder<T> = (
  input: unknown,
  path: string
) => Either<DecodeError, T>

export type Obj = Readonly<Record<string, unknown>>

export const ok = <A>(value: A): Either<DecodeError, A> =>
  Either.right<A, DecodeError>(value)

export const fail = <A>(
  path: string,
  expected: string
): Either<DecodeError, A> =>
  Either.left<DecodeError, A>({ kind: 'DecodeError', path, expected })

/** `path` + `key`, with no leading separator at the root. */
export const at = (path: string, key: string | number): string =>
  typeof key === 'number'
    ? `${path}[${key}]`
    : path === '' || path === '$'
      ? key
      : `${path}.${key}`

export const object: Decoder<Obj> = (input, path) =>
  typeof input === 'object' && input !== null && !Array.isArray(input)
    ? ok(input as Obj)
    : fail(path, 'object')

export const string: Decoder<string> = (input, path) =>
  typeof input === 'string' ? ok(input) : fail(path, 'string')

export const boolean: Decoder<boolean> = (input, path) =>
  typeof input === 'boolean' ? ok(input) : fail(path, 'boolean')

export const count: Decoder<number> = (input, path) =>
  typeof input === 'number' && Number.isSafeInteger(input) && input >= 0
    ? ok(input)
    : fail(path, 'non-negative integer')

/** A string with something other than whitespace in it. */
export const text: Decoder<string> = (input, path) =>
  string(input, path).bind((s) =>
    s.trim().length > 0 ? ok(s) : fail(path, 'non-empty string')
  )

/** A non-empty string turned into a branded id. */
export const id =
  <T>(make: (s: string) => T): Decoder<T> =>
  (input, path) =>
    text(input, path).map(make)

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const member: Decoder<MemberId> = (input, path) =>
  string(input, path).bind((s) =>
    EMAIL.test(s) ? ok(MemberId(s)) : fail(path, 'email')
  )

export const positionKey: Decoder<string> = (input, path) =>
  string(input, path).bind((s) =>
    isValidKey(s) ? ok(s) : fail(path, 'position key')
  )

const DATE = /^\d{4}-\d{2}-\d{2}$/

const isRealDate = (s: string): boolean => {
  const time = Date.parse(`${s}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(s)
}

/** A calendar date, `YYYY-MM-DD`. */
export const isoDate: Decoder<string> = (input, path) =>
  string(input, path).bind((s) =>
    DATE.test(s) && isRealDate(s) ? ok(s) : fail(path, 'YYYY-MM-DD')
  )

export const hlc: Decoder<Hlc> = (input, path) =>
  string(input, path).bind((s) =>
    decodeHlc(s).mapLeft((): DecodeError => ({
      kind: 'DecodeError',
      path,
      expected: 'encoded HLC',
    }))
  )

export const nullable =
  <T>(decoder: Decoder<T>): Decoder<T | null> =>
  (input, path) =>
    input === null ? ok(null) : decoder(input, path)

export const optional =
  <T>(decoder: Decoder<T>): Decoder<T | undefined> =>
  (input, path) =>
    input === undefined ? ok(undefined) : decoder(input, path)

export const array =
  <T>(decoder: Decoder<T>): Decoder<T[]> =>
  (input, path) =>
    Array.isArray(input)
      ? Either.traverse(input, (item, i) => decoder(item, at(path, i)))
      : fail(path, 'array')

/** A map stored as an array of `[key, value]` pairs. */
export const entries =
  <K, V>(key: Decoder<K>, value: Decoder<V>): Decoder<ReadonlyMap<K, V>> =>
  (input, path) =>
    array((pair, p): Either<DecodeError, readonly [K, V]> =>
      Array.isArray(pair) && pair.length === 2
        ? Either.sequence([key(pair[0], at(p, 0)), value(pair[1], at(p, 1))])
        : fail(p, '[key, value] pair')
    )(input, path).map((pairs) => new Map(pairs))

/** Parse JSON text. Anything that isn't JSON is a `DecodeError` at `$`. */
export const parseJson = (text: string): Either<DecodeError, unknown> =>
  Either.tryCatch(
    () => JSON.parse(text) as unknown,
    (): DecodeError => ({ kind: 'DecodeError', path: '$', expected: 'JSON' })
  )

/** Decode `obj[key]`. */
export const field = <T>(
  obj: Obj,
  key: string,
  decoder: Decoder<T>,
  path = ''
): Either<DecodeError, T> => decoder(obj[key], at(path, key))

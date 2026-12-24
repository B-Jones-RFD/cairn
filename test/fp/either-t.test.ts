import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { EitherT } from '../../src/fp/either-t.js'

type M<A> = EitherT<string, A>

/** What running `m` gives, as plain data, so two chains can be compared. */
const outcome = async <L, A>(m: EitherT<L, A>) =>
  (await m.run().run()).fold<{ left: L } | { right: A }>(
    (left) => ({ left }),
    (right) => ({ right })
  )

const of = (n: number): M<number> => EitherT.of(n)

/** A step that has yet to run: a Right given a moment later. */
const later = (n: number): M<number> =>
  EitherT.fromAsyncIO(AsyncIO.from(async () => Either.right<string, number>(n)))

const chain: fc.Arbitrary<M<number>> = fc.oneof(
  fc.integer().map(of),
  fc.integer().map(later),
  fc.string().map((l): M<number> => EitherT.left(l))
)

/** A step that gives a Left for some inputs and a Right for others. */
const step = fc.tuple(fc.integer(), fc.integer({ min: 1, max: 4 })).map(
  ([k, d]) =>
    (n: number): M<number> =>
      n % d === 0 ? later(n + k) : EitherT.left(`no ${n}`)
)

/** A step that counts how often it is run. */
const counter = () => {
  const seen = { runs: 0 }
  const count: M<number> = EitherT.fromAsyncIO(
    AsyncIO.from(async () => Either.right<string, number>(++seen.runs))
  )
  return { seen, count }
}

const STEPS = 100_000

describe('EitherT', () => {
  describe('monad laws', () => {
    it('left identity: of(a).bind(f) is f(a)', () =>
      fc.assert(
        fc.asyncProperty(fc.integer(), step, async (a, f) => {
          expect(await outcome(of(a).bind(f))).toEqual(await outcome(f(a)))
        })
      ))

    it('right identity: m.bind(of) is m', () =>
      fc.assert(
        fc.asyncProperty(chain, async (m) => {
          expect(await outcome(m.bind(of))).toEqual(await outcome(m))
        })
      ))

    it('associativity: m.bind(f).bind(g) is m.bind((a) => f(a).bind(g))', () =>
      fc.assert(
        fc.asyncProperty(chain, step, step, async (m, f, g) => {
          expect(await outcome(m.bind(f).bind(g))).toEqual(
            await outcome(m.bind((a) => f(a).bind(g)))
          )
        })
      ))
  })

  describe('a Left', () => {
    it('skips every later bind and map', async () => {
      const { seen, count } = counter()
      let mapped = 0
      const m = EitherT.left<string, number>('stop')
        .bind(() => count)
        .map(() => ++mapped)
      expect(await outcome(m)).toEqual({ left: 'stop' })
      expect(seen.runs).toBe(0)
      expect(mapped).toBe(0)
    })

    it('ends a do block', async () => {
      const { seen, count } = counter()
      const m = EitherT.do(function* () {
        yield* count
        yield* EitherT.left('stop')
        return yield* count
      })
      expect(await outcome(m)).toEqual({ left: 'stop' })
      expect(seen.runs).toBe(1)
    })

    it('is all that mapLeft changes', async () => {
      const shout = (s: string) => s.toUpperCase()
      expect(
        await outcome(EitherT.left<string, number>('no').mapLeft(shout))
      ).toEqual({ left: 'NO' })
      expect(await outcome(of(1).mapLeft(shout))).toEqual({ right: 1 })
    })
  })

  it('binds each Right in a do block', async () => {
    const m = EitherT.do(function* () {
      const a = yield* EitherT.fromEither(Either.right<string, number>(1))
      const b = yield* later(2)
      return a + b
    })
    expect(await outcome(m)).toEqual({ right: 3 })
  })

  describe('mapConcurrently', () => {
    /** Waits `ms`, then gives a Left if `fails`, logging as it goes. */
    const timed =
      (log: string[]) =>
      ({ ms, fails }: { ms: number; fails: boolean }): M<number> =>
        EitherT.fromAsyncIO(
          AsyncIO.from(async () => {
            log.push(`start ${ms}`)
            await new Promise((resolve) => setTimeout(resolve, ms))
            log.push(`finish ${ms}`)
            return fails
              ? Either.left<string, number>(`failed ${ms}`)
              : Either.right<string, number>(ms)
          })
        )

    it('starts every item at once and keeps input order', async () => {
      const log: string[] = []
      const m = EitherT.mapConcurrently(
        [
          { ms: 20, fails: false },
          { ms: 1, fails: false },
        ],
        timed(log)
      )
      expect(await outcome(m)).toEqual({ right: [20, 1] })
      expect(log).toEqual(['start 20', 'start 1', 'finish 1', 'finish 20'])
    })

    it('waits for every item, then gives the first Left in input order', async () => {
      const log: string[] = []
      const m = EitherT.mapConcurrently(
        [
          { ms: 10, fails: true },
          { ms: 1, fails: true },
          { ms: 25, fails: false },
        ],
        timed(log)
      )
      expect(await outcome(m)).toEqual({ left: 'failed 10' })
      expect(log.slice(3)).toEqual(['finish 1', 'finish 10', 'finish 25'])
    })

    it('gives an empty array for no items', async () => {
      expect(await outcome(EitherT.mapConcurrently([], of))).toEqual({
        right: [],
      })
    })
  })

  it('runs nothing before run() is run, and everything again on each run', async () => {
    const { seen, count } = counter()
    let blocks = 0
    const io = EitherT.do(function* () {
      blocks += 1
      yield* count
      return yield* EitherT.mapConcurrently([1, 2], () => count)
    }).run()
    await Promise.resolve()
    expect([blocks, seen.runs]).toEqual([0, 0])
    await io.run()
    expect([blocks, seen.runs]).toEqual([1, 3])
    await io.run()
    expect([blocks, seen.runs]).toEqual([2, 6])
  })

  it('passes a rejection through unchanged', async () => {
    const boom = new Error('boom')
    const rejects: M<number> = EitherT.fromAsyncIO(
      AsyncIO.from(() => Promise.reject(boom))
    )
    const chained = rejects.map((n) => n + 1).mapLeft(() => 'a Left')
    await expect(chained.run().run()).rejects.toBe(boom)
    const all = EitherT.mapConcurrently([1, 2], () => rejects)
    await expect(all.run().run()).rejects.toBe(boom)
  })

  describe(`${STEPS} steps don't overflow the stack`, () => {
    it('as chained binds', async () => {
      let m = of(0)
      for (let i = 0; i < STEPS; i++) m = m.bind((n) => of(n + 1))
      expect(await outcome(m)).toEqual({ right: STEPS })
    })

    it('as a do loop', async () => {
      const m = EitherT.do(function* () {
        let n = 0
        for (let i = 0; i < STEPS; i++) n = yield* of(n + 1)
        return n
      })
      expect(await outcome(m)).toEqual({ right: STEPS })
    })
  })

  it('widens the Left to the union of the steps’ Lefts', async () => {
    type Bad = { readonly kind: 'bad' }
    type Late = { readonly kind: 'late' }
    const parsed = EitherT.fromEither(Either.right<Bad, number>(1))
    const late = (): EitherT<Late, string> => EitherT.left({ kind: 'late' })

    // `pnpm typecheck` checks these: neither the bind nor the block is annotated.
    const chained = parsed.bind(late)
    const block = EitherT.do(function* () {
      yield* parsed
      return yield* late()
    })
    const both: readonly EitherT<Bad | Late, string>[] = [chained, block]
    // @ts-expect-error -- `Bad` is part of the Left, so this type is too narrow.
    const narrow: EitherT<Late, string> = chained

    for (const m of [...both, narrow])
      expect(await outcome(m)).toEqual({ left: { kind: 'late' } })
  })
})

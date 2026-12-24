/**
 * An app-side `EitherT`: async steps that can each fail with a `Left`, as one
 * chain or `do` block in which the first `Left` ends the work. Haskell's
 * `ExceptT` over `IO`.
 *
 * On trial until func-help publishes its own. It has only the members
 * `openSharePointStore` and its tests use, under func-help's proposed names,
 * so moving to the published one should change only the import.
 *
 * @module
 */

import { AsyncIO, Do, Either, type Monad } from '@b-jones-rfd/func-help'

/**
 * An `AsyncIO<Either<L, A>>` whose `map`, `bind` and `do` see through both
 * layers: they work on the `Right`, and a `Left` skips every later step.
 *
 * It is only a description: nothing happens until the `AsyncIO` from
 * {@link EitherT.run} is run, and each run does the work again. A throw or a
 * rejection is not a `Left`: it passes through, and the promise rejects.
 *
 * @example
 * const total = EitherT.do(function* () {
 *   const a = yield* EitherT.fromEither(parse('1')) // a Left ends the block
 *   const b = yield* EitherT.fromAsyncIO(load(a))
 *   return a + b
 * })
 * await total.run().run() // Either<ParseError | LoadError, number>
 */
export class EitherT<L, A> implements Monad<A> {
  private constructor(private readonly inner: AsyncIO<Either<L, A>>) {}

  /** A step that has already succeeded with `value`. */
  static of<A>(value: A): EitherT<never, A> {
    return new EitherT(AsyncIO.of(Either.of(value)))
  }

  /**
   * A step that has already failed with `value`: the chain ends here. An
   * object literal with a string tag needs its type named, as in
   * `EitherT.left<OpenError>({ kind: 'not-set-up', missing })`, or the tag
   * widens to `string`.
   */
  static left<L, A = never>(value: L): EitherT<L, A> {
    return new EitherT(AsyncIO.of(Either.left<L, A>(value)))
  }

  /** A step whose result is already known, such as a decoded value. */
  static fromEither<L, A>(either: Either<L, A>): EitherT<L, A> {
    return new EitherT(AsyncIO.of(either))
  }

  /** An effect that already gives an `Either`. The inverse of {@link EitherT.run}. */
  static fromAsyncIO<L, A>(io: AsyncIO<Either<L, A>>): EitherT<L, A> {
    return new EitherT(io)
  }

  /**
   * Run `f`'s step for every item at the same time, giving the `Right`s in
   * input order. It waits for every step, then gives the first `Left` in
   * input order (not the first to arrive), so the same failures always give
   * the same `Left`. A rejection rejects without waiting.
   */
  static mapConcurrently<T, L, A>(
    items: readonly T[],
    f: (item: T, index: number) => EitherT<L, A>
  ): EitherT<L, A[]> {
    return new EitherT(
      AsyncIO.mapConcurrently(items, (item, i) => f(item, i).inner).map(
        (eithers) => Either.sequence(eithers)
      )
    )
  }

  /**
   * Do notation: `const a = yield* step` binds the step's `Right`, and a
   * `Left` ends the block. The block's `Left` type is the union of its
   * steps'. After a `Left` the block is abandoned at that `yield*`, so a
   * `catch` or `finally` around it doesn't run.
   */
  static do<Y extends EitherT<any, any>, A>(
    block: () => Generator<Y, A, unknown>
  ): EitherT<Y extends EitherT<infer L, any> ? L : never, A> {
    // `Do.run` can't know which monad `of` builds, so it returns a `Monad`.
    return Do.run(EitherT.of, block) as EitherT<
      Y extends EitherT<infer L, any> ? L : never,
      A
    >
  }

  /** Change the `Right`; a `Left` is left alone. */
  map<B>(f: (a: A) => B): EitherT<L, B> {
    return new EitherT(this.inner.map((either) => either.map(f)))
  }

  /** Change the `Left`; a `Right` is left alone. */
  mapLeft<L2>(f: (l: L) => L2): EitherT<L2, A> {
    return new EitherT(this.inner.map((either) => either.mapLeft(f)))
  }

  /**
   * The next step, given this one's `Right`; a `Left` skips it. The step may
   * fail with a different type, and the result's `Left` is the union.
   */
  bind<B, L2 = L>(f: (a: A) => EitherT<L2, B>): EitherT<L | L2, B> {
    return new EitherT(
      this.inner.bind((either) =>
        either.fold<AsyncIO<Either<L | L2, B>>>(
          (l) => AsyncIO.of(Either.left<L | L2, B>(l)),
          (a) => f(a).inner
        )
      )
    )
  }

  /** The `AsyncIO` inside. Nothing happens until that is run. */
  run(): AsyncIO<Either<L, A>> {
    return this.inner
  }

  /** Lets a `do` block `yield*` this step and get its `Right`. */
  *[Symbol.iterator](): Generator<this, A, unknown> {
    // The block is resumed with the value `bind` passes on, which is an `A`.
    return (yield this) as A
  }
}

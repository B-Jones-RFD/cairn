/**
 * The setup page's effects: tea-set `Task`s over a {@link SetupEnv}.
 *
 * Discover and check fail with a {@link PageError}. Create and delete always
 * succeed with a {@link Run}: the steps made, and the error that stopped
 * them, if any, so the log shows what happened before a failure. Only a
 * rejected `AsyncIO` (a bug) fails them, as `Io`.
 *
 * @module
 */

import type { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { Task } from '@b-jones-rfd/tea-set'
import type { WebInfo } from '../sharepoint/client.js'
import {
  checkSetup,
  createMissing,
  recycleLists,
  type SetupFailure,
  type SetupReport,
  type SetupStep,
} from '../sharepoint/setup.js'
import type { SetupEnv } from './env.js'
import type { PageError } from './errors.js'

/** What a create or delete did: its steps, and the error that stopped it. */
export type Run = {
  readonly steps: readonly SetupStep[]
  readonly error: PageError | null
}

const io = (error: unknown): PageError => ({
  kind: 'Io',
  message: error instanceof Error ? error.message : String(error),
})

/** Carries a {@link PageError} out of a task's promise. */
class Stop {
  constructor(readonly error: PageError) {}
}

const task = <A>(work: () => Promise<A>): Task<PageError, A> =>
  Task.fromPromise(work, (error) =>
    error instanceof Stop ? error.error : io(error)
  )

/** Run `effect`; a `Left` stops the task with `toError` of it. */
const must = async <E, A>(
  effect: AsyncIO<Either<E, A>>,
  toError: (e: E) => PageError
): Promise<A> =>
  (await effect.run()).fold(
    (e) => {
      throw new Stop(toError(e))
    },
    (a) => a
  )

/** Find the web the page is on. */
export const discover = (env: SetupEnv): Task<PageError, WebInfo> =>
  task(() =>
    must(env.discover(), (error): PageError => ({ kind: 'Setup', error }))
  )

/** Check what is set up on the web at `webUrl`. */
export const check = (
  env: SetupEnv,
  webUrl: string
): Task<PageError, SetupReport> =>
  task(() =>
    must(checkSetup(env.client(webUrl)), (error): PageError => ({
      kind: 'Setup',
      error,
    }))
  )

const toRun = (result: Either<SetupFailure, readonly SetupStep[]>): Run =>
  result.fold(
    (failure): Run => ({
      steps: failure.steps,
      error: { kind: 'Setup', error: failure.error },
    }),
    (steps): Run => ({ steps, error: null })
  )

/** Create whatever `report` says is missing. */
export const create = (
  env: SetupEnv,
  report: SetupReport
): Task<PageError, Run> =>
  task(async () =>
    toRun(
      await createMissing(
        env.client(report.web.serverRelativeUrl),
        report
      ).run()
    )
  )

/** Send the cairn lists in `report` to the recycle bin. */
export const recycle = (
  env: SetupEnv,
  report: SetupReport
): Task<PageError, Run> =>
  task(async () =>
    toRun(
      await recycleLists(env.client(report.web.serverRelativeUrl), report).run()
    )
  )

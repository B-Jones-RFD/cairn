/**
 * The app's subscriptions: page visibility, and the poll timer that brings in
 * other people's changes.
 *
 * - {@link visibility} is always on. It reports whether the tab is visible
 *   once when it starts and again on every `visibilitychange`.
 * - {@link every} ticks the poll. It runs only while the tab is visible and a
 *   screen other than loading is showing: every {@link POLL_MS} normally and
 *   every {@link RETRY_MS} once polls keep failing, except on My cards, which
 *   ticks every {@link MINE_POLL_MS} (each of its polls reads every board). A
 *   changed interval restarts it, since the interval is its `params`.
 *
 * The sources reach the page only through a {@link Page}, so a test can drive
 * them with a fake one. This module uses no DOM types: `program.ts` imports
 * it, and the tests type-check that without the DOM library.
 *
 * @module
 */

import { Sub, type Teardown } from '@b-jones-rfd/tea-set'
import type { Model, Msg } from './program.js'

/** How often a visible board or board list polls, in milliseconds. */
export const POLL_MS = 15_000

/** How often it polls instead once {@link FAILURES_TO_BACK_OFF} polls in a row have failed. */
export const RETRY_MS = 60_000

/** How often a visible My cards screen polls, failing or not, in milliseconds. */
export const MINE_POLL_MS = 60_000

/**
 * How often the board list refreshes its "n due" count, in milliseconds of
 * poll ticks. Each count reads every board, so it runs on every fourth
 * {@link POLL_MS} tick, not on each one.
 */
export const COUNT_EVERY_MS = 60_000

/** How many polls in a row must fail before the note shows and polling slows. */
export const FAILURES_TO_BACK_OFF = 2

/** The part of `document` the visibility source uses. */
export type VisibilityDocument = {
  readonly visibilityState: string
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

/** The page the sources run in: its document and a repeating timer. */
export type Page = {
  readonly document: VisibilityDocument
  /** Call `tick` every `ms` milliseconds until the returned teardown runs. */
  readonly every: (ms: number, tick: () => void) => Teardown
}

/** Whether the page is reconnecting: enough polls in a row have failed. */
export const retrying = (failures: number): boolean =>
  failures >= FAILURES_TO_BACK_OFF

/** The poll interval after `failures` failed polls in a row. */
export const pollInterval = (failures: number): number =>
  retrying(failures) ? RETRY_MS : POLL_MS

/** The poll interval for `model`'s screen after `failures` failed polls in a row. */
export const screenInterval = (
  screen: Model['screen'],
  failures: number
): number =>
  screen === 'mine'
    ? Math.max(MINE_POLL_MS, pollInterval(failures))
    : pollInterval(failures)

/**
 * `VisibilityChanged` once at start and on every `visibilitychange`, keyed
 * `'page/visibility'`.
 */
export const visibility = (page: Page): Sub<Msg> =>
  Sub.fromSource<Msg, null>('page/visibility', null, (_, dispatch) => {
    const report = () =>
      dispatch({
        kind: 'VisibilityChanged',
        visible: page.document.visibilityState === 'visible',
      })
    page.document.addEventListener('visibilitychange', report)
    report()
    return () => page.document.removeEventListener('visibilitychange', report)
  })

/** `PollTick` every `ms` milliseconds, keyed `'time/every'` with `ms` as its params. */
export const every = (page: Page, ms: number): Sub<Msg> =>
  Sub.fromSource<Msg, number>('time/every', ms, (interval, dispatch) =>
    page.every(interval, () => dispatch({ kind: 'PollTick' }))
  )

/**
 * What the program listens to for `model`: {@link visibility} always, and
 * {@link every} at the screen's interval ({@link screenInterval}) while the
 * tab is visible on any screen but loading.
 */
export const subscriptions = (page: Page, model: Model): Sub<Msg> =>
  model.screen !== 'loading' && model.visible
    ? Sub.batch(
        visibility(page),
        every(page, screenInterval(model.screen, model.failures))
      )
    : visibility(page)

/** The browser's page: the real `document` and `setInterval`. */
export const browserPage = (document: VisibilityDocument): Page => ({
  document,
  every: (ms, tick) => {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  },
})

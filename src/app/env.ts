/**
 * Everything the app needs from outside, injected so the program's effects
 * can run against a `MemoryStore` in tests. `main.tsx` builds the real one.
 *
 * @module
 */

import type { BoardStore } from '../store/board-store.port.js'
import type { Page } from './subs.js'

/** The app's dependencies, as its effects see them. */
export type AppEnv = {
  /** Where boards are read and written. */
  readonly store: BoardStore
  /** Today's local date, `YYYY-MM-DD`: what "overdue" is measured against. */
  readonly today: () => string
  /** The page the subscriptions watch: its visibility and the poll timer. */
  readonly page: Page
}

const pad = (n: number, width: number): string => String(n).padStart(width, '0')

/** `date`'s local calendar date as `YYYY-MM-DD`. */
export const localDate = (date: Date): string =>
  `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`

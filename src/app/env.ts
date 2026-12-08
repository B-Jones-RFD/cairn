/**
 * Everything the app needs from outside, injected so the program's effects
 * can run against a `MemoryStore` in tests. `main.tsx` builds the real one.
 *
 * @module
 */

import type { BoardStore } from '../store/board-store.port.js'

/** The app's dependencies, as its effects see them. */
export type AppEnv = {
  /** Where boards are read and written. */
  readonly store: BoardStore
}

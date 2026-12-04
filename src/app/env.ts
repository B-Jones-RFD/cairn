/**
 * Everything the app needs from the platform, injected so the program's
 * effects can run against temp folders in tests. `src/tauri/platform.ts`
 * builds the real one.
 *
 * @module
 */

import type { LocalEnv } from '../local/env.js'
import type { FolderPort } from '../sync/folder.port.js'
import type { SyncEnv, SyncLimits } from '../sync/replica.js'

/** The platform, as the app's effects see it. */
export type AppEnv = {
  /** The app data folder: the profile and saved replicas. */
  readonly local: FolderPort
  /** A board's shared folder, from the absolute path the person picked. */
  readonly boardFolder: (path: string) => FolderPort
  /** Ask the person for a folder: its absolute path, or `null` if they cancelled. */
  readonly pickFolder: () => Promise<string | null>
  /** A new random id (`crypto.randomUUID` in the app). */
  readonly newId: () => string
  /** Physical time in milliseconds (`Date.now` in the app). */
  readonly now: () => number
  readonly limits: SyncLimits
}

/** The local stores' view of the platform. */
export const localEnv = (env: AppEnv): LocalEnv => ({
  local: env.local,
  newId: env.newId,
})

/** The sync code's view of the platform, for the board folder at `path`. */
export const syncEnv = (env: AppEnv, path: string): SyncEnv => ({
  folder: env.boardFolder(path),
  now: env.now,
  limits: env.limits,
})

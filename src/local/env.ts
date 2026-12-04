/**
 * The app's local data folder: per-install files that are never shared.
 *
 * ```
 * <app data>/
 *   profile.json         this install's device id and the user's email and name
 *   boards/<boardId>.json  one saved replica per board
 * ```
 *
 * It is a {@link FolderPort} rooted at the app data folder: the Node adapter
 * backs it in tests, the Tauri `fs` adapter will back it in the app.
 *
 * @module
 */

import type { IdSource } from '../domain/ids.js'
import type { FolderPort } from '../sync/folder.port.js'

/** What the local stores need: the local data folder and a source of new ids. */
export type LocalEnv = IdSource & { readonly local: FolderPort }

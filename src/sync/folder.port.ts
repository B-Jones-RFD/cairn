/**
 * What sync needs from a board's shared folder. Paths are relative to the
 * board folder and use `/`. The Node adapter backs the spike; a Tauri `fs`
 * adapter replaces it in the app.
 *
 * @module
 */

import type { AsyncIO } from '@b-jones-rfd/func-help'

export type FolderPort = {
  /** File names in `dir`, or none if it doesn't exist. */
  readonly list: (dir: string) => AsyncIO<readonly string[]>
  /** A file's text. */
  readonly read: (path: string) => AsyncIO<string>
  /** Add text to the end of a file, creating it and its folders if needed. */
  readonly append: (path: string, text: string) => AsyncIO<void>
  /** Replace a file in one step (write a temporary file, then rename it into place). */
  readonly write: (path: string, text: string) => AsyncIO<void>
  /** Delete a file. Deleting one that's already gone is not an error. */
  readonly remove: (path: string) => AsyncIO<void>
}

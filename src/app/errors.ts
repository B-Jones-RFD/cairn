/**
 * Every failure the app shows. Effects turn each `Left` and each rejected
 * `AsyncIO` into one of these, and the error banner describes it.
 *
 * @module
 */

import type { BoardId } from '../domain/ids.js'
import type { DecodeError } from '../domain/json.js'
import type { PositionError } from '../domain/position.js'
import type { SavedBoardError } from '../local/replica-store.js'
import type { BoardFileError } from '../sync/board-file.js'
import type { LineError } from '../sync/files.js'
import type { RecordError } from '../sync/replica.js'

/**
 * What went wrong.
 *
 * - `InvalidInput`: something the person typed was refused (`error.path` names the field).
 * - `Board`: a folder's `board.json` is missing, already there, or unreadable.
 * - `FolderMoved`: a saved board's folder is gone, or now holds a different board.
 * - `NoSavedBoard`: the board's saved replica is missing.
 * - `Unreadable`: a local file (profile or saved board) couldn't be decoded.
 * - `UnreadableBoards`: some saved boards couldn't be listed; the rest were.
 * - `Record`: a change was refused before anything was written.
 * - `Position`: no position key could be made after the board's existing ones.
 * - `SkippedLines`: lines or snapshots from the shared folder were unreadable
 *   and skipped. Everything else was applied.
 * - `Io`: the file system refused (permission, disk, a folder that went away).
 */
export type AppError =
  | { readonly kind: 'InvalidInput'; readonly error: DecodeError }
  | { readonly kind: 'Board'; readonly error: BoardFileError }
  | {
      readonly kind: 'FolderMoved'
      readonly folder: string
      readonly found: BoardId | null
    }
  | { readonly kind: 'NoSavedBoard'; readonly boardId: BoardId }
  | {
      readonly kind: 'Unreadable'
      readonly file: string
      readonly error: DecodeError
    }
  | {
      readonly kind: 'UnreadableBoards'
      readonly files: readonly SavedBoardError[]
    }
  | { readonly kind: 'Record'; readonly error: RecordError }
  | { readonly kind: 'Position'; readonly error: PositionError }
  | { readonly kind: 'SkippedLines'; readonly errors: readonly LineError[] }
  | { readonly kind: 'Io'; readonly message: string }

const FIELDS: Readonly<Record<string, string>> = {
  member: 'Enter a valid email address.',
  name: 'Enter your name.',
  title: 'Enter a title.',
}

const describeBoardError = (error: BoardFileError): string => {
  switch (error.kind) {
    case 'NotABoard':
      return 'That folder isn’t a cairn board. Pick the folder that holds board.json.'
    case 'AlreadyABoard':
      return 'That folder already holds a board. Join it instead, or pick an empty folder.'
    case 'Invalid':
      return `That folder’s board.json can’t be read (${error.error.path}).`
    case 'UnsupportedVersion':
      return `That board was made by a newer version of cairn (format ${error.version}).`
  }
}

/** A sentence for the error banner. */
export const describeError = (error: AppError): string => {
  switch (error.kind) {
    case 'InvalidInput':
      return (
        FIELDS[error.error.path] ??
        `${error.error.path}: expected ${error.error.expected}.`
      )
    case 'Board':
      return describeBoardError(error.error)
    case 'FolderMoved':
      return error.found === null
        ? `The board’s folder is missing or has moved: ${error.folder}`
        : `The folder ${error.folder} now holds a different board.`
    case 'NoSavedBoard':
      return 'This board’s saved copy is missing.'
    case 'Unreadable':
      return `${error.file} can’t be read (${error.error.path}: expected ${error.error.expected}).`
    case 'UnreadableBoards':
      return `Some saved boards can’t be read: ${error.files.map((f) => f.file).join(', ')}`
    case 'Record':
      return `That change was refused (${error.error.error.path}).`
    case 'Position':
      return `Couldn’t place the new item (${error.error.kind}).`
    case 'SkippedLines':
      return `Skipped ${error.errors.length} unreadable entr${error.errors.length === 1 ? 'y' : 'ies'} in the shared folder, starting with ${error.errors[0]?.file ?? '?'}.`
    case 'Io':
      return `File error: ${error.message}`
  }
}

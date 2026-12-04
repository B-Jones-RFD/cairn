/**
 * The `board.json` marker in a board's shared folder. It gives the board a
 * stable {@link BoardId}, since each person's path to the folder differs and
 * can change if OneDrive moves it.
 *
 * ```
 * <board folder>/
 *   board.json   { format: 'cairn-board', version: 1, id, createdAt }
 * ```
 *
 * The marker is written once, by the device that creates the board, and never
 * changed, so it doesn't break "one writer per file".
 *
 * @module
 */

import { AsyncIO, Either, IO, Reader } from '@b-jones-rfd/func-help'
import { BoardId, type IdSource } from '../domain/ids.js'
import {
  count,
  field,
  id,
  object,
  parseJson,
  string,
  type DecodeError,
} from '../domain/json.js'
import type { SyncEnv } from './replica.js'

/** The marker's path, relative to the board folder. */
export const BOARD_FILE = 'board.json'

const FORMAT = 'cairn-board'
const VERSION = 1

/** What `board.json` holds. `createdAt` is milliseconds since epoch. */
export type BoardMarker = { readonly id: BoardId; readonly createdAt: number }

/**
 * Why a folder's marker couldn't be created or read.
 *
 * - `NotABoard`: the folder has no `board.json`.
 * - `AlreadyABoard`: creating was refused because the folder already is board `id`.
 * - `Invalid`: the file isn't a board marker; `error` names the field.
 * - `UnsupportedVersion`: a marker from a newer app.
 */
export type BoardFileError =
  | { readonly kind: 'NotABoard' }
  | { readonly kind: 'AlreadyABoard'; readonly id: BoardId }
  | { readonly kind: 'Invalid'; readonly error: DecodeError }
  | { readonly kind: 'UnsupportedVersion'; readonly version: number }

const left = <A>(error: BoardFileError): Either<BoardFileError, A> =>
  Either.left<BoardFileError, A>(error)

const invalid = (error: DecodeError): BoardFileError => ({
  kind: 'Invalid',
  error,
})

/** Decode a marker file's text. */
export const decodeBoardFile = (
  text: string
): Either<BoardFileError, BoardMarker> =>
  parseJson(text)
    .bind((json) => object(json, '$'))
    .mapLeft(invalid)
    .bind((o) =>
      field(o, 'format', string)
        .bind((format) =>
          format === FORMAT
            ? field(o, 'version', count)
            : Either.left<DecodeError, number>({
                kind: 'DecodeError',
                path: 'format',
                expected: FORMAT,
              })
        )
        .mapLeft(invalid)
        .bind((version) =>
          version !== VERSION
            ? left<BoardMarker>({ kind: 'UnsupportedVersion', version })
            : Either.sequence([
                field(o, 'id', id(BoardId)),
                field(o, 'createdAt', count),
              ])
                .map(([boardId, createdAt]): BoardMarker => ({
                  id: boardId,
                  createdAt,
                }))
                .mapLeft(invalid)
        )
    )

/** Encode a marker as file text. */
export const encodeBoardFile = (marker: BoardMarker): string =>
  JSON.stringify({
    format: FORMAT,
    version: VERSION,
    id: marker.id,
    createdAt: marker.createdAt,
  })

const read = (env: SyncEnv): AsyncIO<Either<BoardFileError, BoardMarker>> =>
  env.folder
    .list('')
    .bind((names) =>
      names.includes(BOARD_FILE)
        ? env.folder.read(BOARD_FILE).map(decodeBoardFile)
        : AsyncIO.of(left<BoardMarker>({ kind: 'NotABoard' }))
    )

/** Read the folder's marker. A folder without one is `NotABoard`. */
export const readBoardFile = (): Reader<
  SyncEnv,
  AsyncIO<Either<BoardFileError, BoardMarker>>
> => Reader.asks(read)

/**
 * Make the folder a new board: write `board.json` with a new id and return the
 * id. Only the device creating the board calls this. A folder that already has
 * a marker is refused with `AlreadyABoard` (or the reason its marker can't be
 * read), and nothing is written.
 */
export const createBoardFile = (): Reader<
  SyncEnv & IdSource,
  AsyncIO<Either<BoardFileError, BoardId>>
> =>
  Reader.asks((env: SyncEnv & IdSource) =>
    read(env).bind((existing) =>
      existing.fold(
        (error) =>
          error.kind === 'NotABoard'
            ? AsyncIO.fromIO(
                IO.from(() => ({
                  id: BoardId(env.newId()),
                  createdAt: env.now(),
                }))
              ).bind((marker) =>
                env.folder
                  .write(BOARD_FILE, encodeBoardFile(marker))
                  .map(() => Either.right<BoardId, BoardFileError>(marker.id))
              )
            : AsyncIO.of(left<BoardId>(error)),
        (marker) =>
          AsyncIO.of(left<BoardId>({ kind: 'AlreadyABoard', id: marker.id }))
      )
    )
  )

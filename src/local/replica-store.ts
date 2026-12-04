/**
 * Saved replicas: one JSON file per board, `boards/<boardId>.json`, in the
 * local data folder. Boards are small enough to rewrite whole on each save.
 *
 * The file records `folder`, this person's path to the board's shared folder.
 * It's per device and may need re-picking later.
 *
 * Save after appending to the shared folder, never before; on load, run
 * `recover` (in `src/sync/replica.ts`) before recording anything.
 *
 * @module
 */

import { AsyncIO, Either, Reader } from '@b-jones-rfd/func-help'
import { encode as encodeHlc } from '../domain/hlc.js'
import { BoardId, DeviceId } from '../domain/ids.js'
import {
  count,
  entries,
  field,
  hlc,
  id,
  member,
  object,
  parseJson,
  string,
  type DecodeError,
  type Decoder,
} from '../domain/json.js'
import { decodeState, encodeState } from '../domain/state-codec.js'
import { cursor } from '../sync/files.js'
import type { OwnLog, Replica } from '../sync/replica.js'
import type { LocalEnv } from './env.js'

/** The folder holding saved replicas, in the local data folder. */
export const BOARDS = 'boards'

const FORMAT = 'cairn-replica'
const VERSION = 1

/** The path of a board's saved replica. */
export const replicaPath = (boardId: BoardId): string =>
  `${BOARDS}/${boardId}.json`

/** A replica as saved: the replica and this person's path to the board's shared folder. */
export type SavedReplica = {
  readonly replica: Replica
  readonly folder: string
}

/** Encode a saved replica as file text. */
export const encodeSavedReplica = ({ replica, folder }: SavedReplica): string =>
  JSON.stringify({
    format: FORMAT,
    version: VERSION,
    boardId: replica.boardId,
    folder,
    device: replica.device,
    member: replica.member,
    clock: encodeHlc(replica.clock),
    cursors: [...replica.cursors],
    own: replica.own,
    state: encodeState(replica.board),
  })

const ownLog: Decoder<OwnLog> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'seq', count, path),
      field(o, 'bytes', count, path),
      field(o, 'lines', count, path),
      field(o, 'sinceSnapshot', count, path),
    ]).map(([seq, bytes, lines, sinceSnapshot]): OwnLog => ({
      seq,
      bytes,
      lines,
      sinceSnapshot,
    }))
  )

const mismatch = (path: string, expected: string): DecodeError => ({
  kind: 'DecodeError',
  path,
  expected,
})

/** Decode a saved replica's text. The clock must belong to the saved device. */
export const decodeSavedReplica = (
  text: string
): Either<DecodeError, SavedReplica> =>
  parseJson(text)
    .bind((json) => object(json, '$'))
    .bind((o) =>
      field(o, 'format', string).bind((format) =>
        format !== FORMAT || o['version'] !== VERSION
          ? Either.left<DecodeError, SavedReplica>(
              mismatch('version', `${FORMAT} version ${VERSION}`)
            )
          : Either.sequence([
              field(o, 'boardId', id(BoardId)),
              field(o, 'folder', string),
              field(o, 'device', id(DeviceId)),
              field(o, 'member', member),
              field(o, 'clock', hlc),
              field(o, 'cursors', entries(id(DeviceId), cursor)),
              field(o, 'own', ownLog),
              decodeState(o['state']),
            ]).bind(
              ([boardId, folder, device, m, clock, cursors, own, board]) =>
                clock.device !== device
                  ? Either.left<DecodeError, SavedReplica>(
                      mismatch('clock', `a clock of device ${device}`)
                    )
                  : Either.right<SavedReplica, DecodeError>({
                      folder,
                      replica: {
                        boardId,
                        device,
                        member: m,
                        clock,
                        board,
                        cursors,
                        own,
                      },
                    })
            )
      )
    )

/** Save a board's replica, replacing the previous save. */
export const saveReplica = (
  saved: SavedReplica
): Reader<LocalEnv, AsyncIO<void>> =>
  Reader.asks((env: LocalEnv) =>
    env.local.write(
      replicaPath(saved.replica.boardId),
      encodeSavedReplica(saved)
    )
  )

const fileName = (boardId: BoardId) => `${boardId}.json`

/**
 * Load a board's saved replica: `null` if there is none, a `Left` if the file
 * is unreadable or belongs to a different board.
 */
export const loadReplica = (
  boardId: BoardId
): Reader<LocalEnv, AsyncIO<Either<DecodeError, SavedReplica | null>>> =>
  Reader.asks((env: LocalEnv) =>
    env.local
      .list(BOARDS)
      .bind((names) =>
        names.includes(fileName(boardId))
          ? env.local
              .read(replicaPath(boardId))
              .map((text) =>
                decodeSavedReplica(text).bind((saved) =>
                  saved.replica.boardId === boardId
                    ? Either.right<SavedReplica | null, DecodeError>(saved)
                    : Either.left<DecodeError, SavedReplica | null>(
                        mismatch('boardId', boardId)
                      )
                )
              )
          : AsyncIO.of(Either.right<SavedReplica | null, DecodeError>(null))
      )
  )

/** A saved board, as a board picker lists it. `title` is `null` until the board has one. */
export type SavedBoard = {
  readonly boardId: BoardId
  readonly title: string | null
  readonly folder: string
}

/** A saved replica file that couldn't be read. It is skipped, and reported. */
export type SavedBoardError = {
  readonly file: string
  readonly error: DecodeError
}

/** Every saved board, by id, and the files that couldn't be read. */
export type SavedBoards = {
  readonly boards: readonly SavedBoard[]
  readonly errors: readonly SavedBoardError[]
}

/** List the saved boards. An unreadable file is reported and the rest still listed. */
export const listSavedBoards = (): Reader<LocalEnv, AsyncIO<SavedBoards>> =>
  Reader.asks((env: LocalEnv) =>
    env.local.list(BOARDS).bind((names) => {
      const files = names.filter((n) => n.endsWith('.json')).sort()
      return AsyncIO.traverse(files, (name) =>
        env.local
          .read(`${BOARDS}/${name}`)
          .map((text) => ({ name, saved: decodeSavedReplica(text) }))
      ).map((reads): SavedBoards => {
        const boards: SavedBoard[] = []
        const errors: SavedBoardError[] = []
        for (const { name, saved } of reads)
          saved.fold(
            (error) => errors.push({ file: `${BOARDS}/${name}`, error }),
            ({ replica, folder }) =>
              boards.push({
                boardId: replica.boardId,
                title: replica.board.title?.value ?? null,
                folder,
              })
          )
        return { boards, errors }
      })
    })
  )

/**
 * The board folder's layout and file formats.
 *
 * ```
 * <board folder>/
 *   board.json                            the board's id, written once (see board-file.ts)
 *   devices/<deviceId>/seg-000001.jsonl   one encoded op per line, append-only
 *   devices/<deviceId>/snap-000004.json   the whole board as that device saw it
 * ```
 *
 * Only the device named in the path ever writes or deletes files under it.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { decodeOp, encodeOp } from '../domain/codec.js'
import type { BoardState } from '../domain/board.js'
import { encode as encodeHlc, type Hlc } from '../domain/hlc.js'
import { DeviceId } from '../domain/ids.js'
import {
  count,
  entries,
  fail,
  field,
  hlc,
  id,
  object,
  string,
  type DecodeError,
  type Decoder,
} from '../domain/json.js'
import type { Op } from '../domain/ops.js'
import { decodeState, encodeState } from '../domain/state-codec.js'

export const DEVICES = 'devices'

/** The next thing to read from a device: line `lines` (0-based) of segment `seq`. */
export type Cursor = { readonly seq: number; readonly lines: number }

export const compareCursor = (a: Cursor, b: Cursor): number =>
  a.seq - b.seq || a.lines - b.lines

const pad = (seq: number) => String(seq).padStart(6, '0')

export const deviceDir = (device: DeviceId): string => `${DEVICES}/${device}`
export const segmentPath = (device: DeviceId, seq: number): string =>
  `${deviceDir(device)}/seg-${pad(seq)}.jsonl`
export const snapshotPath = (device: DeviceId, seq: number): string =>
  `${deviceDir(device)}/snap-${pad(seq)}.json`

export type FileName = {
  readonly type: 'segment' | 'snapshot'
  readonly seq: number
}

/** Recognize segment and snapshot names; anything else (temp files, OneDrive leftovers) is ignored. */
export const parseName = (name: string): FileName | null => {
  const match = /^(seg|snap)-(\d{6,})\.(jsonl|json)$/.exec(name)
  if (match === null) return null
  const [, kind, seq, ext] = match
  if ((kind === 'seg') !== (ext === 'jsonl')) return null
  return { type: kind === 'seg' ? 'segment' : 'snapshot', seq: Number(seq) }
}

/** One op as a segment line. */
export const opLine = (op: Op): string => `${JSON.stringify(encodeOp(op))}\n`

/**
 * The complete lines of a segment. A last line without its newline is still
 * being written (or synced) and is left for next time.
 */
export const completeLines = (content: string): string[] => {
  const end = content.lastIndexOf('\n')
  return end === -1 ? [] : content.slice(0, end).split('\n')
}

/** A line that couldn't be read. It is skipped, and reported. */
export type LineError = {
  readonly file: string
  readonly line: number
  readonly error: DecodeError | { readonly kind: 'InvalidJson' }
}

/** Decode lines `from` onward. Bad lines are reported, not fatal. */
export const decodeLines = (
  file: string,
  lines: readonly string[],
  from: number
): { readonly ops: Op[]; readonly errors: LineError[] } => {
  const ops: Op[] = []
  const errors: LineError[] = []
  for (let i = from; i < lines.length; i++) {
    const parsed = Either.tryCatch(() => JSON.parse(lines[i] ?? '') as unknown)
    parsed
      .mapLeft((): LineError['error'] => ({ kind: 'InvalidJson' }))
      .bind((json) => decodeOp(json).mapLeft((e): LineError['error'] => e))
      .fold(
        (error) => errors.push({ file, line: i + 1, error }),
        (op) => ops.push(op)
      )
  }
  return { ops, errors }
}

/** A snapshot file's contents. `vector` says how far into each device's log `state` reaches. */
export type Snapshot = {
  readonly device: DeviceId
  readonly seq: number
  readonly clock: Hlc
  readonly vector: ReadonlyMap<DeviceId, Cursor>
  readonly state: BoardState
}

const FORMAT = 'cairn-snapshot'
const VERSION = 1

export const encodeSnapshot = (snapshot: Snapshot): string =>
  JSON.stringify({
    format: FORMAT,
    version: VERSION,
    device: snapshot.device,
    seq: snapshot.seq,
    clock: encodeHlc(snapshot.clock),
    vector: [...snapshot.vector],
    state: encodeState(snapshot.state),
  })

/** Decode a {@link Cursor}. */
export const cursor: Decoder<Cursor> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'seq', count, path),
      field(o, 'lines', count, path),
    ]).map(([seq, lines]): Cursor => ({ seq, lines }))
  )

export const decodeSnapshot = (text: string): Either<DecodeError, Snapshot> =>
  Either.tryCatch(() => JSON.parse(text) as unknown)
    .mapLeft((): DecodeError => ({
      kind: 'DecodeError',
      path: '$',
      expected: 'JSON',
    }))
    .bind((json) => object(json, '$'))
    .bind((o) =>
      field(o, 'format', string).bind((format) =>
        format !== FORMAT || o['version'] !== VERSION
          ? fail<Snapshot>('version', `${FORMAT} version ${VERSION}`)
          : Either.sequence([
              field(o, 'device', id(DeviceId)),
              field(o, 'seq', count),
              field(o, 'clock', hlc),
              field(o, 'vector', entries(id(DeviceId), cursor)),
              decodeState(o['state']),
            ]).map(([device, seq, clock, vector, state]): Snapshot => ({
              device,
              seq,
              clock,
              vector,
              state,
            }))
      )
    )

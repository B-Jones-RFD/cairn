/**
 * One device's copy of a board, and the two things it does with the shared
 * folder: record a local change, and sync in everyone else's.
 *
 * Effects are `AsyncIO`s built inside a `Reader` over {@link SyncEnv}, so the
 * folder, the clock and the limits are injected and tests can swap them.
 *
 * The replica itself (clock, board, cursors) is saved in the app's local data
 * folder (see `src/local/replica-store.ts`). Write order: append to the shared
 * folder first, then save locally; on start, {@link recover} repairs whatever
 * a crash between the two left behind.
 *
 * @module
 */

import { AsyncIO, Either, IO, Reader } from '@b-jones-rfd/func-help'
import {
  apply,
  applyAll,
  emptyBoard,
  merge,
  type BoardState,
} from '../domain/board.js'
import { validateOp, type DecodeError } from '../domain/codec.js'
import { receive, zero, type Hlc } from '../domain/hlc.js'
import { DeviceId, type BoardId, type MemberId } from '../domain/ids.js'
import { stamp, type Op, type OpBody } from '../domain/ops.js'
import {
  DEVICES,
  compareCursor,
  completeLines,
  decodeLines,
  decodeSnapshot,
  deviceDir,
  encodeSnapshot,
  opLine,
  parseName,
  segmentPath,
  snapshotPath,
  type Cursor,
  type LineError,
  type Snapshot,
} from './files.js'
import type { FolderPort } from './folder.port.js'

export type SyncLimits = {
  /** Start a new segment once the current one would pass this many bytes. */
  readonly segmentBytes: number
  /** Write a snapshot after this many local ops. */
  readonly opsPerSnapshot: number
}

export const defaultLimits: SyncLimits = {
  segmentBytes: 256 * 1024,
  opsPerSnapshot: 500,
}

export type SyncEnv = {
  readonly folder: FolderPort
  /** Physical time in milliseconds. */
  readonly now: () => number
  readonly limits: SyncLimits
}

/** Where this device is in its own log. */
export type OwnLog = {
  readonly seq: number
  readonly bytes: number
  readonly lines: number
  readonly sinceSnapshot: number
}

export type Replica = {
  readonly boardId: BoardId
  readonly device: DeviceId
  readonly member: MemberId
  readonly clock: Hlc
  readonly board: BoardState
  /** How far this device has read each other device's log. */
  readonly cursors: ReadonlyMap<DeviceId, Cursor>
  readonly own: OwnLog
}

/**
 * A device joining a board for the first time. After that, load the saved
 * replica and {@link recover} it instead, so a restart resumes its own log.
 */
export const newReplica = (
  boardId: BoardId,
  device: DeviceId,
  member: MemberId
): Replica => ({
  boardId,
  device,
  member,
  clock: zero(device),
  board: emptyBoard,
  cursors: new Map(),
  own: { seq: 1, bytes: 0, lines: 0, sinceSnapshot: 0 },
})

const now = (env: SyncEnv): AsyncIO<number> => AsyncIO.fromIO(IO.from(env.now))

const byteLength = (text: string): number =>
  new TextEncoder().encode(text).length

/* --------------------------------------------------------------------------
 * Snapshot and compaction
 * ----------------------------------------------------------------------- */

/**
 * Save the board as this device sees it, close the current segment, and
 * delete this device's files that the previous snapshot already covered. One
 * generation is kept on purpose: OneDrive may deliver the deletes before the
 * new snapshot, and readers then still have the older one.
 */
export const snapshot = (replica: Replica): Reader<SyncEnv, AsyncIO<Replica>> =>
  Reader.asks((env: SyncEnv) => {
    const seq = replica.own.seq
    const contents: Snapshot = {
      device: replica.device,
      seq,
      clock: replica.clock,
      vector: new Map(replica.cursors).set(replica.device, {
        seq: seq + 1,
        lines: 0,
      }),
      state: replica.board,
    }
    const dir = deviceDir(replica.device)
    const compact = env.folder.list(dir).bind((names) => {
      const files = names.flatMap((name) => {
        const parsed = parseName(name)
        return parsed === null ? [] : [{ name, ...parsed }]
      })
      const previous = Math.max(
        0,
        ...files
          .filter((f) => f.type === 'snapshot' && f.seq < seq)
          .map((f) => f.seq)
      )
      const stale = files.filter((f) =>
        f.type === 'segment' ? f.seq <= previous : f.seq < previous
      )
      return AsyncIO.traverse(stale, (f) =>
        env.folder.remove(`${dir}/${f.name}`)
      )
    })
    return env.folder
      .write(snapshotPath(replica.device, seq), encodeSnapshot(contents))
      .bind(() => compact)
      .map((): Replica => ({
        ...replica,
        own: { seq: seq + 1, bytes: 0, lines: 0, sinceSnapshot: 0 },
      }))
  })

/* --------------------------------------------------------------------------
 * Record
 * ----------------------------------------------------------------------- */

/**
 * Why `record` refused a change. `InvalidOp`: other devices would reject the
 * op when reading it (see {@link validateOp}); `error` names the field.
 */
export type RecordError = {
  readonly kind: 'InvalidOp'
  readonly error: DecodeError
}

/** What `record` returns: the updated replica and the op it wrote. */
export type Recorded = { readonly replica: Replica; readonly op: Op }

/**
 * Make a local change: stamp it, check every reader will accept it, then
 * append it to this device's log and apply it.
 *
 * An invalid op comes back as a `Left` of {@link RecordError} and changes
 * nothing: the folder isn't touched and the replica, clock included, is as it
 * was. Folder failures are environmental and reject the `AsyncIO` instead.
 */
export const record = (
  replica: Replica,
  body: OpBody
): Reader<SyncEnv, AsyncIO<Either<RecordError, Recorded>>> =>
  Reader.asks((env: SyncEnv) =>
    now(env).bind((time) => {
      const [op, clock] = stamp(body, replica.member, time).run(replica.clock)
      return validateOp(op).fold(
        (error) =>
          AsyncIO.of(
            Either.left<RecordError, Recorded>({ kind: 'InvalidOp', error })
          ),
        () =>
          write(env, replica, op, clock).map((r) =>
            Either.right<Recorded, RecordError>({ replica: r, op })
          )
      )
    })
  )

/** Append a validated op, apply it and advance the clock; snapshot if due. */
const write = (
  env: SyncEnv,
  replica: Replica,
  op: Op,
  clock: Hlc
): AsyncIO<Replica> => {
  const line = opLine(op)
  const size = byteLength(line)
  const { own } = replica
  const roll = own.bytes > 0 && own.bytes + size > env.limits.segmentBytes
  const seq = roll ? own.seq + 1 : own.seq
  const next: Replica = {
    ...replica,
    clock,
    board: apply(replica.board, op),
    own: {
      seq,
      bytes: (roll ? 0 : own.bytes) + size,
      lines: (roll ? 0 : own.lines) + 1,
      sinceSnapshot: own.sinceSnapshot + 1,
    },
  }
  return env.folder
    .append(segmentPath(replica.device, seq), line)
    .bind(() =>
      next.own.sinceSnapshot >= env.limits.opsPerSnapshot
        ? snapshot(next).run(env)
        : AsyncIO.of(next)
    )
}

/* --------------------------------------------------------------------------
 * Recover
 * ----------------------------------------------------------------------- */

/**
 * What `recover` returns. `recovered` counts ops in this device's segments
 * past the saved position (ops the local save may not have reflected);
 * `errors` are lines or a snapshot that couldn't be read, skipped.
 */
export type Recovery = {
  readonly replica: Replica
  readonly recovered: number
  readonly errors: readonly LineError[]
}

/**
 * Repair a loaded replica from this device's own files in the shared folder,
 * which are the source of truth for its log position. A crash can leave the
 * folder ahead of the local save (an op appended but not saved, a snapshot
 * written but not saved) or leave a half-written last line.
 *
 * 1. Re-read this device's segments from the saved `own.seq` (or the oldest
 *    present, if that one is gone) through the newest, apply every op and move
 *    the clock past each one, so no clock reading is ever reused. Re-applying
 *    ops the board already has is safe: `apply` is idempotent. If this
 *    device's newest snapshot reaches the saved position, its board is merged
 *    in too, in case the segments it covers were already compacted away.
 * 2. Set `own` from the files: after the newest snapshot if no segment
 *    follows it, otherwise at the end of the newest segment, or at a new
 *    segment if the newest one ends in a partial line (so the next `record`
 *    never extends it into a corrupt one).
 */
export const recover = (replica: Replica): Reader<SyncEnv, AsyncIO<Recovery>> =>
  Reader.asks((env: SyncEnv) => {
    const { device } = replica
    const saved = replica.own
    return env.folder.list(deviceDir(device)).bind((names) => {
      const files = names.map(parseName).filter((f) => f !== null)
      const segments = files
        .filter((f) => f.type === 'segment')
        .map((f) => f.seq)
        .sort((a, b) => a - b)
      const newestSeg = segments[segments.length - 1] ?? 0
      const newestSnap = Math.max(
        0,
        ...files.filter((f) => f.type === 'snapshot').map((f) => f.seq)
      )
      const start = segments.includes(saved.seq)
        ? saved.seq
        : (segments[0] ?? saved.seq)
      // Segments past the snapshot are read even if older than `start`, to count `sinceSnapshot`.
      const toRead = segments.filter((seq) => seq >= start || seq > newestSnap)

      type OwnSnapshot = { snapshot: Snapshot | null; errors: LineError[] }
      const ownSnapshot: AsyncIO<OwnSnapshot> =
        newestSnap > 0 && newestSnap >= saved.seq
          ? env.folder.read(snapshotPath(device, newestSnap)).map((text) =>
              decodeSnapshot(text).fold(
                (error): OwnSnapshot => ({
                  snapshot: null,
                  errors: [
                    { file: snapshotPath(device, newestSnap), line: 0, error },
                  ],
                }),
                (snapshot): OwnSnapshot => ({ snapshot, errors: [] })
              )
            )
          : AsyncIO.of<OwnSnapshot>({ snapshot: null, errors: [] })

      const reads = AsyncIO.traverse(toRead, (seq) =>
        env.folder.read(segmentPath(device, seq)).map((content) => {
          const file = segmentPath(device, seq)
          const lines = completeLines(content)
          const { ops, errors } = decodeLines(file, lines, 0)
          const fresh =
            seq > saved.seq
              ? ops.length
              : seq === saved.seq
                ? decodeLines(file, lines, saved.lines).ops.length
                : 0
          return { seq, content, lines: lines.length, ops, errors, fresh }
        })
      )

      return AsyncIO.sequence([ownSnapshot, reads, now(env)] as const).map(
        ([snap, segs, time]): Recovery => {
          let board =
            snap.snapshot === null
              ? replica.board
              : merge(replica.board, snap.snapshot.state)
          let clock =
            snap.snapshot === null
              ? replica.clock
              : receive(replica.clock, snap.snapshot.clock, time)
          let recovered = 0
          let sinceSnapshot = 0
          for (const seg of segs) {
            for (const op of seg.ops) {
              board = apply(board, op)
              clock = receive(clock, op.at, time)
            }
            if (seg.seq > newestSnap) sinceSnapshot += seg.ops.length
            recovered += seg.fresh
          }
          const last = segs[segs.length - 1]
          const own: OwnLog =
            newestSeg <= newestSnap || last === undefined
              ? {
                  seq: newestSnap + 1,
                  bytes: 0,
                  lines: 0,
                  sinceSnapshot,
                }
              : last.content.length > 0 && !last.content.endsWith('\n')
                ? { seq: last.seq + 1, bytes: 0, lines: 0, sinceSnapshot }
                : {
                    seq: last.seq,
                    bytes: byteLength(last.content),
                    lines: last.lines,
                    sinceSnapshot,
                  }
          return {
            replica: { ...replica, board, clock, own },
            recovered,
            errors: [...snap.errors, ...segs.flatMap((s) => s.errors)],
          }
        }
      )
    })
  })

/* --------------------------------------------------------------------------
 * Sync
 * ----------------------------------------------------------------------- */

export type DeviceReport = {
  readonly device: DeviceId
  /** `waiting`: this device's older files were compacted and the snapshot covering them hasn't arrived yet. */
  readonly status: 'read' | 'waiting'
  readonly applied: number
  readonly loadedSnapshot: boolean
  readonly errors: readonly LineError[]
}

export type SyncReport = {
  readonly replica: Replica
  readonly devices: readonly DeviceReport[]
}

type Pulled = {
  readonly ops: Op[]
  readonly errors: LineError[]
  readonly cursor: Cursor
  readonly snapshot: Snapshot | null
  readonly status: 'read' | 'waiting'
}

const nothing = (
  cursor: Cursor,
  status: Pulled['status'],
  errors: LineError[] = []
): Pulled => ({
  ops: [],
  errors,
  cursor,
  snapshot: null,
  status,
})

/**
 * Read what's new from one other device's folder.
 *
 * - First contact with a device that has a snapshot: load the snapshot, then
 *   read the segments after it. (Its older segments may already be gone.)
 * - Otherwise read on from the cursor, through consecutive segments.
 * - If the segment at the cursor is gone and later ones exist, it was
 *   compacted away: load the device's latest snapshot if it reaches past the
 *   cursor. If it doesn't yet (OneDrive can deliver the deletes before the new
 *   snapshot), report `waiting` and try again next sync.
 */
const pull = (
  env: SyncEnv,
  device: DeviceId,
  from: Cursor | undefined
): AsyncIO<Pulled> =>
  env.folder.list(deviceDir(device)).bind((names) => {
    const files = names.map(parseName).filter((f) => f !== null)
    const segments = new Set(
      files.filter((f) => f.type === 'segment').map((f) => f.seq)
    )
    const latestSnap = Math.max(
      0,
      ...files.filter((f) => f.type === 'snapshot').map((f) => f.seq)
    )
    const firstSeg = segments.size === 0 ? undefined : Math.min(...segments)

    const readSegments = (
      start: Cursor,
      snapshot: Snapshot | null
    ): AsyncIO<Pulled> => {
      const seqs: number[] = []
      for (let seq = start.seq; segments.has(seq); seq++) seqs.push(seq)
      return AsyncIO.traverse(seqs, (seq) =>
        env.folder.read(segmentPath(device, seq)).map((content) => {
          const lines = completeLines(content)
          const skip = seq === start.seq ? start.lines : 0
          return {
            seq,
            lines: Math.max(lines.length, skip),
            ...decodeLines(segmentPath(device, seq), lines, skip),
          }
        })
      ).map((reads): Pulled => {
        const last = reads[reads.length - 1]
        return {
          ops: reads.flatMap((r) => r.ops),
          errors: reads.flatMap((r) => r.errors),
          cursor:
            last === undefined ? start : { seq: last.seq, lines: last.lines },
          snapshot,
          status: 'read',
        }
      })
    }

    const loadSnapshot = (cursor: Cursor | undefined): AsyncIO<Pulled> => {
      const path = snapshotPath(device, latestSnap)
      const fallback = cursor ?? { seq: firstSeg ?? 1, lines: 0 }
      return env.folder.read(path).bind((text) =>
        decodeSnapshot(text).fold(
          (error) =>
            AsyncIO.of(
              nothing(fallback, 'waiting', [{ file: path, line: 0, error }])
            ),
          (snap) => {
            const covered = snap.vector.get(device) ?? {
              seq: snap.seq + 1,
              lines: 0,
            }
            const behind =
              cursor !== undefined && compareCursor(covered, cursor) <= 0
            const gap = firstSeg !== undefined && covered.seq < firstSeg
            return behind || gap
              ? AsyncIO.of(nothing(fallback, 'waiting'))
              : readSegments(covered, snap)
          }
        )
      )
    }

    if (from === undefined)
      return latestSnap > 0
        ? loadSnapshot(undefined)
        : readSegments({ seq: firstSeg ?? 1, lines: 0 }, null)
    if (segments.has(from.seq)) return readSegments(from, null)
    // Nothing past the cursor yet: the device hasn't written more (or it hasn't synced here yet).
    if (![...segments].some((seq) => seq > from.seq))
      return AsyncIO.of(nothing(from, 'read'))
    return latestSnap > 0
      ? loadSnapshot(from)
      : AsyncIO.of(nothing(from, 'waiting'))
  })

/** Fold everything new from every other device into this replica. */
export const sync = (replica: Replica): Reader<SyncEnv, AsyncIO<SyncReport>> =>
  Reader.asks((env: SyncEnv) =>
    env.folder.list(DEVICES).bind((names) => {
      const others = names
        .filter((n) => n !== replica.device)
        .sort()
        .map(DeviceId)
      const step = (acc: SyncReport, device: DeviceId): AsyncIO<SyncReport> =>
        AsyncIO.sequence([
          pull(env, device, acc.replica.cursors.get(device)),
          now(env),
        ] as const).map(([pulled, time]): SyncReport => {
          const r = acc.replica
          const fromSnapshot = pulled.snapshot
          const board = applyAll(
            fromSnapshot === null
              ? r.board
              : merge(r.board, fromSnapshot.state),
            pulled.ops
          )
          const seen =
            fromSnapshot === null
              ? pulled.ops.map((o) => o.at)
              : [fromSnapshot.clock, ...pulled.ops.map((o) => o.at)]
          const clock = seen.reduce((c, at) => receive(c, at, time), r.clock)
          return {
            replica: {
              ...r,
              board,
              clock,
              cursors: new Map(r.cursors).set(device, pulled.cursor),
            },
            devices: [
              ...acc.devices,
              {
                device,
                status: pulled.status,
                applied: pulled.ops.length,
                loadedSnapshot: fromSnapshot !== null,
                errors: pulled.errors,
              },
            ],
          }
        })
      return others.reduce(
        (io, device) => io.bind((acc) => step(acc, device)),
        AsyncIO.of<SyncReport>({ replica, devices: [] })
      )
    })
  )

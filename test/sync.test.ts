import type { AsyncIO, Reader } from '@b-jones-rfd/func-help'
import {
  mkdtemp,
  readdir,
  rename,
  rm,
  appendFile,
  mkdir,
  readFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boardView } from '../src/domain/board.js'
import { compare } from '../src/domain/hlc.js'
import {
  BoardId,
  CardId,
  DeviceId,
  ListId,
  MemberId,
} from '../src/domain/ids.js'
import type { Op, OpBody } from '../src/domain/ops.js'
import { opLine, parseName } from '../src/sync/files.js'
import { nodeFolder } from '../src/sync/node-folder.js'
import {
  defaultLimits,
  newReplica,
  record,
  sync,
  type RecordError,
  type Replica,
  type SyncEnv,
  type SyncLimits,
} from '../src/sync/replica.js'

const run = <A>(r: Reader<SyncEnv, AsyncIO<A>>, env: SyncEnv): Promise<A> =>
  r.run(env).run()

type Device = { replica: Replica; env: SyncEnv }

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A device on the shared folder with its own clock, starting at `start` ms. */
const device = (
  id: string,
  email: string,
  start = 1_000,
  limits: SyncLimits = defaultLimits
): Device => {
  let t = start
  return {
    replica: newReplica(BoardId('board-1'), DeviceId(id), MemberId(email)),
    env: { folder: nodeFolder(root), now: () => ++t, limits },
  }
}

const rec = async (d: Device, body: OpBody): Promise<Op> => {
  const result = await run(record(d.replica, body), d.env)
  const { replica, op } = result.getOrElse(() => {
    throw new Error(`record refused ${body.kind}`)
  })
  d.replica = replica
  return op
}

const pull = async (d: Device) => {
  const report = await run(sync(d.replica), d.env)
  d.replica = report.replica
  return report.devices
}

const view = (d: Device) => boardView(d.replica.board)

const ann = 'ann@example.com'
const bo = 'bo@example.com'
const todo = ListId('todo')
const c1 = CardId('c1')

const seed = async (d: Device) => {
  await rec(d, { kind: 'BoardCreated', title: 'Team' })
  await rec(d, { kind: 'MemberJoined', member: d.replica.member, name: 'Ann' })
  await rec(d, {
    kind: 'ListCreated',
    list: todo,
    title: 'To do',
    position: 'V',
  })
  await rec(d, {
    kind: 'CardCreated',
    card: c1,
    list: todo,
    position: 'V',
    title: 'First',
  })
}

/** Many small edits, to fill segments and trigger snapshots. */
const churn = async (d: Device, n: number, from = 0) => {
  for (let i = from; i < from + n; i++) {
    await rec(d, {
      kind: 'CardCreated',
      card: CardId(`k${i}`),
      list: todo,
      position: `b${String(i).padStart(3, '0')}z`,
      title: `Card ${i}`,
    })
  }
}

const files = async (id: string) =>
  (await readdir(join(root, 'devices', id)))
    .map(parseName)
    .filter((f) => f !== null)

describe('sync through a shared folder', () => {
  it('brings a second device up to date, and back', async () => {
    const a = device('dev-a', ann)
    const b = device('dev-b', bo)
    await seed(a)

    await pull(b)
    expect(view(b)).toEqual(view(a))

    await rec(b, { kind: 'MemberJoined', member: b.replica.member, name: 'Bo' })
    await rec(b, { kind: 'CardAssigned', card: c1, member: b.replica.member })
    await pull(a)
    expect(view(a)).toEqual(view(b))
    expect(view(a).lists[0]?.cards[0]?.assignees).toEqual([bo])
  })

  it('reconciles edits made offline on both devices', async () => {
    const a = device('dev-a', ann, 1_000)
    const b = device('dev-b', bo, 5_000)
    await seed(a)
    await pull(b)

    await rec(a, { kind: 'CardRetitled', card: c1, title: 'Ann was here' })
    await rec(b, { kind: 'CardRetitled', card: c1, title: 'Bo was later' })
    await rec(b, { kind: 'CardDueSet', card: c1, due: '2027-03-11' })
    await rec(a, { kind: 'CardDescribed', card: c1, description: 'notes' })

    await pull(a)
    await pull(b)
    expect(view(a)).toEqual(view(b))
    expect(view(a).lists[0]?.cards[0]).toMatchObject({
      title: 'Bo was later',
      due: '2027-03-11',
      description: 'notes',
    })
  })

  it('stamps new ops after everything a device has seen, even when its clock is behind', async () => {
    const ahead = device('dev-a', ann, 9_000_000)
    const behind = device('dev-b', bo, 1_000)
    await seed(ahead)
    await pull(behind)
    const op = await rec(behind, {
      kind: 'CardRetitled',
      card: c1,
      title: 'Mine',
    })
    expect(compare(op.at, ahead.replica.clock)).toBe(1)
    await pull(ahead)
    expect(view(ahead).lists[0]?.cards[0]?.title).toBe('Mine')
  })

  it('reads across rolled segments, in several sittings', async () => {
    const limits = { segmentBytes: 400, opsPerSnapshot: 1_000 }
    const a = device('dev-a', ann, 1_000, limits)
    const b = device('dev-b', bo, 1_000, limits)
    await seed(a)
    await churn(a, 6)
    await pull(b)
    await churn(a, 10, 6)
    await pull(b)
    expect(
      (await files('dev-a')).filter((f) => f.type === 'segment').length
    ).toBeGreaterThan(3)
    expect(view(b)).toEqual(view(a))
  })

  it('compacts its own log and keeps lagging and new devices correct', async () => {
    const limits = { segmentBytes: 400, opsPerSnapshot: 5 }
    const a = device('dev-a', ann, 1_000, limits)
    const lagging = device('dev-b', bo, 1_000, limits)
    await seed(a)
    await pull(lagging)
    await churn(a, 36)

    const left = await files('dev-a')
    const snaps = left.filter((f) => f.type === 'snapshot').map((f) => f.seq)
    const segs = left.filter((f) => f.type === 'segment').map((f) => f.seq)
    expect(snaps.length).toBeLessThanOrEqual(2)
    expect(Math.min(...segs)).toBeGreaterThan(Math.min(...snaps))

    const report = await pull(lagging)
    expect(report[0]).toMatchObject({ status: 'read', loadedSnapshot: true })
    expect(view(lagging)).toEqual(view(a))

    const fresh = device('dev-c', 'cy@example.com', 1_000, limits)
    expect((await pull(fresh))[0]).toMatchObject({ loadedSnapshot: true })
    expect(view(fresh)).toEqual(view(a))
  })

  it('waits when older files are gone and no snapshot covering them has arrived', async () => {
    const limits = { segmentBytes: 400, opsPerSnapshot: 3 }
    const a = device('dev-a', ann, 1_000, limits)
    const b = device('dev-b', bo, 1_000, limits)
    await seed(a)
    await pull(b)
    await churn(a, 12)

    const dir = join(root, 'devices', 'dev-a')
    const away = join(root, 'not-yet-synced')
    await mkdir(away)
    const snapshots = (await readdir(dir)).filter((n) => n.startsWith('snap-'))
    for (const name of snapshots)
      await rename(join(dir, name), join(away, name))

    const before = b.replica.cursors.get(DeviceId('dev-a'))
    expect((await pull(b))[0]).toMatchObject({ status: 'waiting', applied: 0 })
    expect(b.replica.cursors.get(DeviceId('dev-a'))).toEqual(before)

    for (const name of snapshots)
      await rename(join(away, name), join(dir, name))
    expect((await pull(b))[0]).toMatchObject({ status: 'read' })
    expect(view(b)).toEqual(view(a))
  })

  it('skips corrupt lines, and picks up a half-written line once it is complete', async () => {
    const reader = device('dev-b', bo)
    const by = MemberId(ann)
    const at = (wall: number) => ({
      wall,
      counter: 0,
      device: DeviceId('dev-x'),
    })
    const first: Op = { kind: 'BoardCreated', title: 'From X', at: at(1), by }
    const second: Op = {
      kind: 'BoardRenamed',
      title: 'Renamed by X',
      at: at(2),
      by,
    }
    const seg = join(root, 'devices', 'dev-x', 'seg-000001.jsonl')
    await mkdir(join(root, 'devices', 'dev-x'), { recursive: true })
    const half = Math.floor(opLine(second).length / 2)
    await appendFile(
      seg,
      `${opLine(first)}not json\n${opLine(second).slice(0, half)}`
    )

    const report = await pull(reader)
    expect(report[0]).toMatchObject({ applied: 1, status: 'read' })
    expect(report[0]?.errors.map((e) => e.line)).toEqual([2])
    expect(view(reader).title).toBe('From X')

    await appendFile(seg, opLine(second).slice(half))
    const again = await pull(reader)
    expect(again[0]).toMatchObject({ applied: 1, errors: [] })
    expect(view(reader).title).toBe('Renamed by X')
  })

  it('refuses an op readers would reject, and changes nothing', async () => {
    const a = device('dev-a', ann)
    await seed(a)
    const dir = join(root, 'devices', 'dev-a')
    const contents = async () =>
      Promise.all(
        (await readdir(dir))
          .sort()
          .map(async (name) => [name, await readFile(join(dir, name), 'utf8')])
      )
    const before = { replica: a.replica, files: await contents() }

    const result = await run(
      record(a.replica, {
        kind: 'CardMoved',
        card: c1,
        list: todo,
        position: 'a10',
      }),
      a.env
    )
    expect(
      result.fold(
        (e): RecordError | null => e,
        () => null
      )
    ).toEqual({
      kind: 'InvalidOp',
      error: {
        kind: 'DecodeError',
        path: 'position',
        expected: 'position key',
      },
    })
    expect(await contents()).toEqual(before.files)
    expect(a.replica).toBe(before.replica)

    const op = await rec(a, { kind: 'CardRetitled', card: c1, title: 'Next' })
    expect(compare(op.at, before.replica.clock)).toBe(1)
    expect(view(a).lists[0]?.cards[0]?.title).toBe('Next')
    const b = device('dev-b', bo)
    await pull(b)
    expect(view(b)).toEqual(view(a))
  })
})

import type { AsyncIO, Reader } from '@b-jones-rfd/func-help'
import { appendFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { boardView } from '../src/domain/board.js'
import { compare, encode } from '../src/domain/hlc.js'
import {
  BoardId,
  CardId,
  DeviceId,
  ListId,
  MemberId,
} from '../src/domain/ids.js'
import type { Op, OpBody } from '../src/domain/ops.js'
import type { LocalEnv } from '../src/local/env.js'
import {
  loadReplica,
  saveReplica,
  type SavedReplica,
} from '../src/local/replica-store.js'
import {
  completeLines,
  decodeLines,
  opLine,
  parseName,
} from '../src/sync/files.js'
import { nodeFolder } from '../src/sync/node-folder.js'
import {
  defaultLimits,
  newReplica,
  record,
  recover,
  sync,
  type Recovery,
  type Replica,
  type SyncEnv,
  type SyncLimits,
} from '../src/sync/replica.js'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-recover-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const shared = () => join(root, 'shared')
const boardId = BoardId('board-1')

type Device = { replica: Replica; env: SyncEnv; local: LocalEnv }

/**
 * A device with its own local data folder. Every "start" resets its physical
 * clock to `start`, as a restart after a clock change might, so reusing a
 * clock reading would show up.
 */
const start = (
  id: string,
  email: string,
  replica?: Replica,
  limits: SyncLimits = defaultLimits
): Device => {
  let t = 1_000
  return {
    replica: replica ?? newReplica(boardId, DeviceId(id), MemberId(email)),
    env: { folder: nodeFolder(shared()), now: () => ++t, limits },
    local: {
      local: nodeFolder(join(root, `local-${id}`)),
      newId: () => 'unused',
    },
  }
}

const runSync = <A>(r: Reader<SyncEnv, AsyncIO<A>>, d: Device): Promise<A> =>
  r.run(d.env).run()
const runLocal = <A>(r: Reader<LocalEnv, AsyncIO<A>>, d: Device): Promise<A> =>
  r.run(d.local).run()

const rec = async (d: Device, body: OpBody): Promise<Op> => {
  const result = await runSync(record(d.replica, body), d)
  const { replica, op } = result.getOrElse(() => {
    throw new Error(`record refused ${body.kind}`)
  })
  d.replica = replica
  return op
}

const save = (d: Device) =>
  runLocal(saveReplica({ replica: d.replica, folder: shared() }), d)

const load = async (d: Device): Promise<SavedReplica> => {
  const saved = (await runLocal(loadReplica(boardId), d)).getOrElse((e) => {
    throw new Error(JSON.stringify(e))
  })
  if (saved === null) throw new Error('nothing saved')
  return saved
}

/** Restart `d` from its local save and recover it. */
const restart = async (
  d: Device,
  limits: SyncLimits = defaultLimits
): Promise<{ device: Device; recovery: Recovery }> => {
  const saved = await load(d)
  const fresh = start(d.replica.device, d.replica.member, saved.replica, limits)
  const recovery = await runSync(recover(fresh.replica), fresh)
  fresh.replica = recovery.replica
  return { device: fresh, recovery }
}

const pull = async (d: Device) => {
  const report = await runSync(sync(d.replica), d)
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

const deviceDir = (id: string) => join(shared(), 'devices', id)

const files = async (id: string) =>
  (await readdir(deviceDir(id))).map(parseName).filter((f) => f !== null)

const segmentSeqs = async (id: string) =>
  (await files(id))
    .filter((f) => f.type === 'segment')
    .map((f) => f.seq)
    .sort((a, b) => a - b)

/** Every op in a device's segments. */
const loggedOps = async (id: string): Promise<Op[]> => {
  const names = (await readdir(deviceDir(id))).filter((n) =>
    n.startsWith('seg-')
  )
  const all: Op[] = []
  for (const name of names) {
    const content = await readFile(join(deviceDir(id), name), 'utf8')
    all.push(...decodeLines(name, completeLines(content), 0).ops)
  }
  return all
}

describe('restarting from the local save', () => {
  it('resumes its own log without reusing a clock reading', async () => {
    const a = start('dev-a', ann)
    await seed(a)
    await save(a)

    const { device: a2, recovery } = await restart(a)
    expect(recovery.recovered).toBe(0)
    expect(a2.replica.own).toMatchObject({ seq: 1, lines: 4 })
    await rec(a2, { kind: 'CardRetitled', card: c1, title: 'After restart' })
    await rec(a2, { kind: 'CardDescribed', card: c1, description: 'more' })
    await save(a2)

    const b = start('dev-b', bo)
    await pull(b)
    expect(view(b)).toEqual(view(a2))
    expect(view(b).lists[0]?.cards[0]?.title).toBe('After restart')

    const stamps = (await loggedOps('dev-a')).map((o) => encode(o.at))
    expect(stamps).toHaveLength(6)
    expect(new Set(stamps).size).toBe(stamps.length)
  })
})

describe('recovering after a crash', () => {
  it('picks up an op appended but never saved', async () => {
    const a = start('dev-a', ann)
    await seed(a)
    await save(a)
    const lost = await rec(a, {
      kind: 'CardRetitled',
      card: c1,
      title: 'Not saved',
    })

    const { device: a2, recovery } = await restart(a)
    expect(recovery.recovered).toBe(1)
    expect(view(a2).lists[0]?.cards[0]?.title).toBe('Not saved')
    expect(compare(a2.replica.clock, lost.at)).toBe(1)

    const next = await rec(a2, {
      kind: 'CardRetitled',
      card: c1,
      title: 'Next',
    })
    expect(compare(next.at, lost.at)).toBe(1)
    expect(view(a2).lists[0]?.cards[0]?.title).toBe('Next')
    expect(a2.replica.own).toMatchObject({ seq: 1, lines: 6 })
  })

  it('starts a new segment after a half-written line, which stays unread', async () => {
    const a = start('dev-a', ann)
    await seed(a)
    await save(a)
    const partial = opLine({
      kind: 'BoardRenamed',
      title: 'Half',
      at: { wall: 999_999, counter: 0, device: DeviceId('dev-a') },
      by: MemberId(ann),
    })
    await appendFile(
      join(deviceDir('dev-a'), 'seg-000001.jsonl'),
      partial.slice(0, Math.floor(partial.length / 2))
    )

    const { device: a2, recovery } = await restart(a)
    expect(recovery.errors).toEqual([])
    expect(a2.replica.own).toMatchObject({ seq: 2, bytes: 0, lines: 0 })
    await rec(a2, { kind: 'CardRetitled', card: c1, title: 'After crash' })
    expect(await segmentSeqs('dev-a')).toEqual([1, 2])

    const b = start('dev-b', bo)
    const report = await pull(b)
    expect(report[0]).toMatchObject({ applied: 5, errors: [] })
    expect(view(b)).toEqual(view(a2))
    expect(view(b).title).toBe('Team')
    expect(view(b).lists[0]?.cards[0]?.title).toBe('After crash')
  })

  it('moves past a snapshot written but never saved', async () => {
    const limits = { segmentBytes: 400, opsPerSnapshot: 5 }
    const a = start('dev-a', ann, undefined, limits)
    await seed(a)
    await save(a)
    const b = start('dev-b', bo, undefined, limits)
    await pull(b)
    await rec(a, { kind: 'CardRetitled', card: c1, title: 'Snapshotted' })
    expect((await files('dev-a')).some((f) => f.type === 'snapshot')).toBe(true)

    const { device: a2 } = await restart(a, limits)
    const snaps = (await files('dev-a'))
      .filter((f) => f.type === 'snapshot')
      .map((f) => f.seq)
    expect(a2.replica.own.seq).toBeGreaterThan(Math.max(...snaps))
    expect(view(a2).lists[0]?.cards[0]?.title).toBe('Snapshotted')

    await churn(a2, 8)
    await pull(b)
    expect(view(b)).toEqual(view(a2))
    const fresh = start('dev-c', 'cy@example.com', undefined, limits)
    await pull(fresh)
    expect(view(fresh)).toEqual(view(a2))
  })

  it('keeps ops whose segments were compacted away since the last save', async () => {
    const limits = { segmentBytes: 400, opsPerSnapshot: 5 }
    const a = start('dev-a', ann, undefined, limits)
    await seed(a)
    await save(a)
    await churn(a, 30)
    expect(await segmentSeqs('dev-a')).not.toContain(1)

    const { device: a2 } = await restart(a, limits)
    expect(view(a2)).toEqual(view(a))
    expect(compare(a2.replica.clock, a.replica.clock)).toBe(1)

    await churn(a2, 3, 30)
    const b = start('dev-b', bo, undefined, limits)
    await pull(b)
    expect(view(b)).toEqual(view(a2))
  })
})

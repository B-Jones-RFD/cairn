import type { AsyncIO, Reader } from '@b-jones-rfd/func-help'
import fc from 'fast-check'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyAll, emptyBoard } from '../src/domain/board.js'
import { receive } from '../src/domain/hlc.js'
import { BoardId, DeviceId, MemberId } from '../src/domain/ids.js'
import type { LocalEnv } from '../src/local/env.js'
import {
  listSavedBoards,
  loadReplica,
  saveReplica,
  type SavedReplica,
} from '../src/local/replica-store.js'
import { nodeFolder } from '../src/sync/node-folder.js'
import { newReplica, type Replica } from '../src/sync/replica.js'
import { devices, ops } from './arbitraries.js'

let root = ''
let env: LocalEnv
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-local-'))
  env = { local: nodeFolder(root), newId: () => 'unused' }
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const run = <A>(r: Reader<LocalEnv, AsyncIO<A>>): Promise<A> => r.run(env).run()

const load = async (boardId: BoardId): Promise<SavedReplica | null> =>
  (await run(loadReplica(boardId))).getOrElse((e) => {
    throw new Error(JSON.stringify(e))
  })

const cursor = fc.record({
  seq: fc.integer({ min: 1, max: 50 }),
  lines: fc.integer({ min: 0, max: 500 }),
})

const own = fc.record({
  seq: fc.integer({ min: 1, max: 50 }),
  bytes: fc.integer({ min: 0, max: 300_000 }),
  lines: fc.integer({ min: 0, max: 500 }),
  sinceSnapshot: fc.integer({ min: 0, max: 500 }),
})

describe('saved replicas', () => {
  it('load back exactly what was saved', async () => {
    const me = DeviceId('dev-me')
    await fc.assert(
      fc.asyncProperty(
        ops(),
        fc.array(fc.tuple(fc.constantFrom(...devices), cursor)),
        own,
        fc.string(),
        async (xs, cursors, log, folder) => {
          const start = newReplica(
            BoardId('b-prop'),
            me,
            MemberId('ann@example.com')
          )
          const replica: Replica = {
            ...start,
            board: applyAll(emptyBoard, xs),
            clock: xs.reduce((c, o) => receive(c, o.at, 7), start.clock),
            cursors: new Map(cursors),
            own: log,
          }
          await run(saveReplica({ replica, folder }))
          expect(await load(replica.boardId)).toEqual({ replica, folder })
        }
      ),
      { numRuns: 50 }
    )
  })

  it('loads nothing for a board that was never saved', async () => {
    expect(await load(BoardId('nope'))).toBe(null)
  })

  it('lists saved boards with their titles, reporting unreadable files', async () => {
    const save = (id: string, title: string | null, folder: string) => {
      const start = newReplica(
        BoardId(id),
        DeviceId('dev-me'),
        MemberId('ann@example.com')
      )
      const board = applyAll(
        emptyBoard,
        title === null
          ? []
          : [
              {
                kind: 'BoardCreated',
                title,
                at: { wall: 1, counter: 0, device: start.device },
                by: start.member,
              },
            ]
      )
      return run(saveReplica({ replica: { ...start, board }, folder }))
    }
    await save('b1', 'Team', '/one')
    await save('b2', null, '/two')
    await save('b3', 'Home', '/three')
    await writeFile(join(root, 'boards', 'b2.json'), 'not json')

    const listed = await run(listSavedBoards())
    expect(listed.boards).toEqual([
      { boardId: 'b1', title: 'Team', folder: '/one' },
      { boardId: 'b3', title: 'Home', folder: '/three' },
    ])
    expect(listed.errors.map((e) => e.file)).toEqual(['boards/b2.json'])
  })

  it('lists nothing when no board has been saved', async () => {
    expect(await run(listSavedBoards())).toEqual({ boards: [], errors: [] })
  })
})

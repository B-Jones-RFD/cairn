import type { AsyncIO, Either, Reader } from '@b-jones-rfd/func-help'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IdSource } from '../src/domain/ids.js'
import {
  createBoardFile,
  readBoardFile,
  type BoardFileError,
} from '../src/sync/board-file.js'
import { nodeFolder } from '../src/sync/node-folder.js'
import { defaultLimits, type SyncEnv } from '../src/sync/replica.js'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-board-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const env = (): SyncEnv & IdSource => {
  let n = 0
  return {
    folder: nodeFolder(root),
    now: () => 1_000,
    limits: defaultLimits,
    newId: () => `board-${++n}`,
  }
}

const run = <A>(r: Reader<SyncEnv & IdSource, AsyncIO<A>>): Promise<A> =>
  r.run(env()).run()

const error = <A>(e: Either<BoardFileError, A>): BoardFileError | null =>
  e.fold(
    (x): BoardFileError | null => x,
    () => null
  )

const marker = (fields: Record<string, unknown>) =>
  writeFile(
    join(root, 'board.json'),
    JSON.stringify({
      format: 'cairn-board',
      version: 1,
      id: 'b1',
      createdAt: 5,
      ...fields,
    })
  )

describe('board.json', () => {
  it('reads back the id it was created with', async () => {
    const created = await run(createBoardFile())
    const id = created.getOrElse(() => {
      throw new Error('create refused')
    })
    const read = await run(readBoardFile())
    expect(read.map((m) => m.id).getOrElse(() => null as never)).toBe(id)
    expect(read.map((m) => m.createdAt).getOrElse(() => -1)).toBe(1_000)
  })

  it('refuses to create a board in a folder that already is one', async () => {
    const first = await run(createBoardFile())
    const id = first.getOrElse(() => {
      throw new Error('create refused')
    })
    expect(error(await run(createBoardFile()))).toEqual({
      kind: 'AlreadyABoard',
      id,
    })
    expect(
      (await run(readBoardFile()))
        .map((m) => m.id)
        .getOrElse(() => null as never)
    ).toBe(id)
  })

  it('reports a folder without a marker as NotABoard', async () => {
    expect(error(await run(readBoardFile()))).toEqual({ kind: 'NotABoard' })
  })

  it('reports a wrong format as Invalid', async () => {
    await marker({ format: 'something-else' })
    expect(error(await run(readBoardFile()))).toMatchObject({
      kind: 'Invalid',
      error: { path: 'format' },
    })
  })

  it('reports a file that is not JSON as Invalid', async () => {
    await writeFile(join(root, 'board.json'), '{ nope')
    expect(error(await run(readBoardFile()))).toMatchObject({
      kind: 'Invalid',
    })
  })

  it('reports a newer version as UnsupportedVersion', async () => {
    await marker({ version: 2 })
    expect(error(await run(readBoardFile()))).toEqual({
      kind: 'UnsupportedVersion',
      version: 2,
    })
  })
})

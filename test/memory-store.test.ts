import { describe, expect, it } from 'vitest'
import type { Member } from '../src/domain/board.js'
import { MemberId } from '../src/domain/ids.js'
import { ImageId } from '../src/domain/ids.js'
import { memoryStore, type MemoryImage } from '../src/store/memory-store.js'
import type { StoreResult } from '../src/store/board-store.port.js'
import {
  boardStoreContract,
  type ContractOptions,
} from './board-store.contract.js'

const ann: Member = {
  userId: 7,
  email: MemberId('ann@example.com'),
  name: 'Ann',
}

const right = async <A>(io: StoreResult<A>): Promise<A> =>
  (await io.run()).getOrElse((error) => {
    throw new Error(JSON.stringify(error))
  })

/** Two site users besides Ann, for the contract's member rules. */
const others: readonly Member[] = [
  { userId: 12, email: MemberId('bo@example.com'), name: 'Bo' },
  { userId: 15, email: MemberId('cy@example.com'), name: 'Cy' },
]

/** The contract's images as `MemoryStore` takes them, with ids 1, 2, … */
const imagesFor = (options?: ContractOptions): readonly MemoryImage[] =>
  (options?.images ?? []).map((image, i) => {
    const url = `https://example.com/${i + 1}.jpg?v=1`
    return {
      id: ImageId(i + 1),
      title: image.title,
      url,
      thumbUrl: url,
      pickerUrl: url,
      credit: '',
      bytes: 1000,
      version: 1,
      ...(image.archived === undefined ? {} : { archived: image.archived }),
    }
  })

/** A clock that ticks 1 s on each read. */
const ticking = () => {
  let t = Date.UTC(2026, 11, 8)
  return () => (t += 1000)
}

/** A clock that moves only when the contract ticks it. */
const manual = () => {
  let t = Date.UTC(2026, 11, 8)
  return { now: () => t, tick: (ms: number) => void (t += ms) }
}

boardStoreContract('MemoryStore (ticking clock)', (options) => {
  const auto = ticking()
  let offset = 0
  return {
    store: memoryStore({
      user: ann,
      users: others,
      now: () => auto() + offset,
      images: imagesFor(options),
    }),
    tick: (ms) => void (offset += ms),
  }
})
boardStoreContract('MemoryStore (stopped clock)', (options) => ({
  store: memoryStore({
    user: ann,
    users: others,
    now: () => 0,
    images: imagesFor(options),
  }),
  tick: () => undefined,
}))
boardStoreContract('MemoryStore (manual clock)', (options) => {
  const clock = manual()
  return {
    store: memoryStore({
      user: ann,
      users: others,
      now: clock.now,
      images: imagesFor(options),
    }),
    tick: clock.tick,
  }
})

describe('MemoryStore', () => {
  it('numbers boards, lists and cards separately, from 1', async () => {
    const store = memoryStore({ user: ann, now: ticking() })
    const a = await right(store.createBoard({ title: 'A' }))
    const b = await right(store.createBoard({ title: 'B' }))
    const list = await right(
      store.createList({ boardId: a.id, title: 'L', position: 'V' })
    )
    const card = await right(
      store.createCard({
        boardId: a.id,
        listId: list.id,
        title: 'C',
        position: 'V',
      })
    )
    expect([a.id, b.id, list.id, card.id]).toEqual([1, 2, 1, 1])
  })

  it('stamps modified from the injected clock', async () => {
    const store = memoryStore({ user: ann, now: () => Date.UTC(2027, 0, 2) })
    const board = await right(store.createBoard({ title: 'A' }))
    expect(board.modified).toBe('2027-01-02T00:00:00.000Z')
  })

  it('keeps modified moving forward when the clock goes back', async () => {
    const times = [5000, 1000, 1000]
    const store = memoryStore({ user: ann, now: () => times.shift() ?? 0 })
    const board = await right(store.createBoard({ title: 'A' }))
    const renamed = await right(store.updateBoard(board.id, { title: 'B' }))
    const again = await right(store.updateBoard(board.id, { title: 'C' }))
    expect([board.modified, renamed.modified, again.modified]).toEqual([
      '1970-01-01T00:00:05.000Z',
      '1970-01-01T00:00:05.001Z',
      '1970-01-01T00:00:05.002Z',
    ])
  })

  it('ignores fields a patch does not name, even if passed at runtime', async () => {
    const store = memoryStore({ user: ann, now: ticking() })
    const board = await right(store.createBoard({ title: 'A' }))
    const sneaky = { title: 'B', id: 42 } as { title: string }
    const updated = await right(store.updateBoard(board.id, sneaky))
    expect(updated.id).toBe(board.id)
  })

  it('lists the user and the other site users once each, by name', async () => {
    const bo: Member = {
      userId: 12,
      email: MemberId('bo@example.com'),
      name: 'Bo',
    }
    const al: Member = {
      userId: 3,
      email: MemberId('al@example.com'),
      name: 'Al',
    }
    const store = memoryStore({ user: ann, users: [bo, ann, al] })
    expect(await right(store.siteUsers())).toEqual([al, ann, bo])
  })

  it('refuses a cursor that is not a timestamp', async () => {
    const store = memoryStore({ user: ann })
    const board = await right(store.createBoard({ title: 'A' }))
    const result = await store.changesSince(board.id, 'yesterday').run()
    expect(result.isLeft()).toBe(true)
  })
})

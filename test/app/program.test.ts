import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { Cmd, runCmd } from '@b-jones-rfd/tea-set'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/app/env.js'
import {
  appProgram,
  type AppProgram,
  type Model,
  type Msg,
} from '../../src/app/program.js'
import {
  cardsInList,
  visibleLists,
  type Member,
} from '../../src/domain/board.js'
import { BoardId, MemberId } from '../../src/domain/ids.js'
import type {
  BoardStore,
  StoreError,
} from '../../src/store/board-store.port.js'
import { memoryStore } from '../../src/store/memory-store.js'

const ann: Member = {
  userId: 7,
  email: MemberId('ann@example.com'),
  name: 'Ann',
}

/** The program over a store, and its current model. */
type App = {
  readonly program: AppProgram
  readonly store: BoardStore
  model: Model
}

const fresh = (): BoardStore => {
  let t = Date.UTC(2026, 11, 8)
  return memoryStore({ user: ann, now: () => (t += 1000) })
}

const app = (store: BoardStore = fresh()): App => {
  const env: AppEnv = { store }
  return {
    program: appProgram(env),
    store,
    model: { screen: 'loading', error: null },
  }
}

/** Run `cmd` and feed every message it produces back through `update`. */
const settle = async (a: App, cmd: Cmd<Msg>): Promise<void> => {
  for (const msg of await runCmd(cmd)) await send(a, msg)
}

/** Dispatch `msg` and wait until every effect it starts has finished. */
const send = async (a: App, msg: Msg): Promise<void> => {
  const [model, cmd] = a.program.update(msg, a.model)
  a.model = model
  await settle(a, cmd)
}

/** Start the program, as on page load. */
const launch = async (a: App = app()): Promise<App> => {
  const [model, cmd] = a.program.init()
  a.model = model
  await settle(a, cmd)
  return a
}

type Screen<S extends Model['screen']> = Extract<Model, { screen: S }>

const screen = <S extends Model['screen']>(a: App, s: S): Screen<S> => {
  expect(a.model.screen).toBe(s)
  return a.model as Screen<S>
}

/** Lists and their card titles, as the board view shows them. */
const titles = (a: App) => {
  const { data } = screen(a, 'board')
  return visibleLists(data).map((l) => ({
    title: l.title,
    cards: cardsInList(data, l.id).map((c) => c.title),
  }))
}

/** A store whose `method` fails with `error`, or rejects if `error` is an `Error`. */
const failing = (
  method: keyof BoardStore,
  error: StoreError | Error
): BoardStore => ({
  ...fresh(),
  [method]: () =>
    error instanceof Error
      ? AsyncIO.from(() => Promise.reject(error))
      : AsyncIO.of(Either.left<StoreError, never>(error)),
})

const offline: StoreError = { kind: 'unavailable', message: 'offline' }

describe('start', () => {
  it('loads the current user and the boards', async () => {
    const store = fresh()
    await store.createBoard({ title: 'Existing' }).run()
    const a = await launch(app(store))
    const model = screen(a, 'boards')
    expect(model.user).toEqual(ann)
    expect(model.boards.map((b) => b.title)).toEqual(['Existing'])
    expect(model.error).toBe(null)
  })

  it('shows a store error on the loading screen', async () => {
    const a = await launch(app(failing('currentUser', offline)))
    expect(screen(a, 'loading').error).toEqual({
      kind: 'Store',
      error: offline,
    })
  })
})

describe('boards', () => {
  it('creates a board, opens it empty, and lists it on the way back', async () => {
    const a = await launch()
    await send(a, { kind: 'CreateRequested', title: ' Plans ' })
    const model = screen(a, 'board')
    expect(model.data.board).toMatchObject({ title: 'Plans', members: [ann] })
    expect(model.data.lists).toEqual([])

    await send(a, { kind: 'BackRequested' })
    expect(screen(a, 'boards').boards.map((b) => b.title)).toEqual(['Plans'])
  })

  it('refuses a blank title without calling the store', async () => {
    const a = await launch()
    await send(a, { kind: 'CreateRequested', title: '   ' })
    const model = screen(a, 'boards')
    expect(model.busy).toBe(false)
    expect(model.error).toMatchObject({
      kind: 'InvalidInput',
      error: { path: 'title' },
    })
    const boards = (await a.store.listBoards().run()).getOrElse(() => [])
    expect(boards).toEqual([])
  })

  it('opens a board with its lists and cards', async () => {
    const store = fresh()
    const board = (await store.createBoard({ title: 'Plans' }).run()).getOrElse(
      () => {
        throw new Error('no board')
      }
    )
    const list = (
      await store
        .createList({ boardId: board.id, title: 'To do', position: 'V' })
        .run()
    ).getOrElse(() => {
      throw new Error('no list')
    })
    await store
      .createCard({
        boardId: board.id,
        listId: list.id,
        title: 'Book room',
        position: 'V',
      })
      .run()

    const a = await launch(app(store))
    await send(a, { kind: 'OpenRequested', boardId: board.id })
    expect(titles(a)).toEqual([{ title: 'To do', cards: ['Book room'] }])
  })

  it('shows not-found when opening a board that is gone', async () => {
    const a = await launch()
    await send(a, { kind: 'OpenRequested', boardId: BoardId(404) })
    expect(screen(a, 'boards').error).toEqual({
      kind: 'Store',
      error: { kind: 'not-found', entity: 'board', id: 404 },
    })
  })
})

describe('on a board', () => {
  const onBoard = async (store?: BoardStore) => {
    const a = await launch(app(store))
    await send(a, { kind: 'CreateRequested', title: 'Plans' })
    return a
  }

  it('adds lists and cards at the end, as the store returns them', async () => {
    const a = await onBoard()
    await send(a, { kind: 'ListAdded', title: 'To do' })
    await send(a, { kind: 'ListAdded', title: 'Done' })
    const first = visibleLists(screen(a, 'board').data)[0]?.id
    if (first === undefined) throw new Error('no list')
    for (const title of ['One', 'Two', 'Three'])
      await send(a, { kind: 'CardAdded', list: first, title })

    expect(titles(a)).toEqual([
      { title: 'To do', cards: ['One', 'Two', 'Three'] },
      { title: 'Done', cards: [] },
    ])
    const { data } = screen(a, 'board')
    const stored = (await a.store.loadBoard(data.board.id).run()).getOrElse(
      () => {
        throw new Error('not stored')
      }
    )
    expect(stored).toEqual(data)
  })

  it('shows a store error in the banner and keeps the board as it was', async () => {
    const a = await onBoard(failing('createList', offline))
    await send(a, { kind: 'ListAdded', title: 'To do' })
    const model = screen(a, 'board')
    expect(model.busy).toBe(false)
    expect(model.error).toEqual({ kind: 'Store', error: offline })
    expect(model.data.lists).toEqual([])

    await send(a, { kind: 'ErrorDismissed' })
    expect(screen(a, 'board').error).toBe(null)
  })

  it('shows a rejected store call as Io', async () => {
    const a = await onBoard(failing('createList', new Error('boom')))
    await send(a, { kind: 'ListAdded', title: 'To do' })
    expect(screen(a, 'board').error).toEqual({ kind: 'Io', message: 'boom' })
  })

  it('ignores requests while an effect is running', async () => {
    const a = await onBoard()
    const busy: Model = { ...screen(a, 'board'), busy: true }
    const [model, cmd] = a.program.update(
      { kind: 'ListAdded', title: 'To do' },
      busy
    )
    expect(model).toBe(busy)
    expect(cmd).toEqual(Cmd.none)
  })
})

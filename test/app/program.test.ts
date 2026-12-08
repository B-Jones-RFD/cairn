import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { Cmd, runCmd } from '@b-jones-rfd/tea-set'
import { localDate } from '../../src/app/env.js'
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
  type BoardData,
  type Member,
} from '../../src/domain/board.js'
import {
  BoardId,
  MemberId,
  type CardId,
  type ListId,
} from '../../src/domain/ids.js'
import type {
  BoardStore,
  CardPatch,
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

/** The fixed "today" every test runs on. */
const TODAY = '2026-12-08'

const app = (store: BoardStore = fresh()): App => {
  const env: AppEnv = { store, today: () => TODAY }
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

const bo: Member = {
  userId: 12,
  email: MemberId('bo@example.com'),
  name: 'Bo',
}
const cy: Member = {
  userId: 15,
  email: MemberId('cy@example.com'),
  name: 'Cy',
}

/** A store with Bo and Cy as the site's other users. */
const peopled = (): BoardStore => {
  let t = Date.UTC(2026, 11, 8)
  return memoryStore({ user: ann, users: [bo, cy], now: () => (t += 1000) })
}

/**
 * A store whose next `update*` call fails with `offline`, once `failNext` is
 * set; every other call passes through.
 */
const flaky = (inner: BoardStore = peopled()) => {
  let failNext = false
  const maybe =
    <A extends unknown[], R>(f: (...args: A) => R): ((...args: A) => R) =>
    (...args) => {
      if (!failNext) return f(...args)
      failNext = false
      return AsyncIO.of(Either.left<StoreError, never>(offline)) as unknown as R
    }
  const store: BoardStore = {
    ...inner,
    updateBoard: maybe(inner.updateBoard),
    updateList: maybe(inner.updateList),
    updateCard: maybe(inner.updateCard),
  }
  return { store, failNextUpdate: () => void (failNext = true) }
}

/** A store that counts its `siteUsers` calls. */
const counting = (inner: BoardStore = peopled()) => {
  const calls = { siteUsers: 0 }
  const store: BoardStore = {
    ...inner,
    siteUsers: () => {
      calls.siteUsers += 1
      return inner.siteUsers()
    },
  }
  return { store, calls }
}

/** The board as the store holds it now. */
const stored = async (a: App): Promise<BoardData> =>
  (await a.store.loadBoard(screen(a, 'board').data.board.id).run()).getOrElse(
    (error) => {
      throw new Error(JSON.stringify(error))
    }
  )

/**
 * Launch on `store` and open a board with lists "To do" and "Done", and cards
 * "One" and "Two" in "To do".
 */
const editing = async (store: BoardStore = peopled()) => {
  const a = await launch(app(store))
  await send(a, { kind: 'CreateRequested', title: 'Plans' })
  await send(a, { kind: 'ListAdded', title: 'To do' })
  await send(a, { kind: 'ListAdded', title: 'Done' })
  const [todo, done] = visibleLists(screen(a, 'board').data).map((l) => l.id)
  if (todo === undefined || done === undefined) throw new Error('no lists')
  await send(a, { kind: 'CardAdded', list: todo, title: 'One' })
  await send(a, { kind: 'CardAdded', list: todo, title: 'Two' })
  const [one, two] = cardsInList(screen(a, 'board').data, todo).map((c) => c.id)
  if (one === undefined || two === undefined) throw new Error('no cards')
  return { a, todo, done, one, two }
}

const cardOf = (a: App, id: CardId) => {
  const card = screen(a, 'board').data.cards.find((c) => c.id === id)
  if (card === undefined) throw new Error(`no card ${id}`)
  return card
}

const listOf = (a: App, id: ListId) => {
  const list = screen(a, 'board').data.lists.find((l) => l.id === id)
  if (list === undefined) throw new Error(`no list ${id}`)
  return list
}

describe('editing a board', () => {
  it('renames the board and a list, and the model holds what the store saved', async () => {
    const { a, todo } = await editing()
    await send(a, {
      kind: 'BoardEdited',
      patch: { title: ' Launch ', description: 'April' },
    })
    await send(a, { kind: 'ListEdited', list: todo, patch: { title: 'Next' } })
    const model = screen(a, 'board')
    expect(model.data.board).toMatchObject({
      title: 'Launch',
      description: 'April',
    })
    expect(listOf(a, todo).title).toBe('Next')
    expect(model.saving).toEqual([])
    expect(model.error).toBe(null)
    expect(await stored(a)).toEqual(model.data)
  })

  it('does not save a blank title, and shows the store’s invalid message', async () => {
    const { a, todo } = await editing()
    await send(a, { kind: 'BoardEdited', patch: { title: '   ' } })
    let model = screen(a, 'board')
    expect(model.data.board.title).toBe('Plans')
    expect(model.error).toEqual({
      kind: 'Store',
      error: { kind: 'invalid', message: 'title is blank' },
    })

    await send(a, { kind: 'ListEdited', list: todo, patch: { title: '' } })
    model = screen(a, 'board')
    expect(listOf(a, todo).title).toBe('To do')
    expect(model.error).toMatchObject({
      kind: 'Store',
      error: { kind: 'invalid' },
    })
    expect(model.busy).toBe(false)
    expect(await stored(a)).toEqual(model.data)
  })

  it('shows an edit at once and keeps a later edit while an earlier one saves', async () => {
    const { a, one } = await editing()
    const [first, sendFirst] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { title: 'Uno' } },
      a.model
    )
    expect(cardOf({ ...a, model: first }, one).title).toBe('Uno')
    const [second, sendNone] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { due: '2027-01-15' } },
      first
    )
    expect(sendNone).toEqual(Cmd.none)
    a.model = second

    // The first save comes back without the second edit; it stays on screen.
    const [saved] = await runCmd(sendFirst)
    if (saved === undefined) throw new Error('no message')
    const [afterFirst, sendSecond] = a.program.update(saved, a.model)
    a.model = afterFirst
    expect(cardOf(a, one)).toMatchObject({ title: 'Uno', due: '2027-01-15' })
    expect(screen(a, 'board').saving).toHaveLength(1)

    await settle(a, sendSecond)
    expect(screen(a, 'board').saving).toEqual([])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })
})

describe('editing a card', () => {
  it('saves each field on its own, and the model holds the store’s version', async () => {
    const { a, one } = await editing()
    const patches: CardPatch[] = [
      { title: 'Book the room' },
      { description: 'Ground floor' },
      { assignees: [ann] },
      { due: '2027-01-15' },
      { due: null },
    ]
    for (const patch of patches) {
      const before = cardOf(a, one)
      await send(a, { kind: 'CardEdited', card: one, patch })
      const after = cardOf(a, one)
      expect(after).toEqual({ ...before, ...patch, modified: after.modified })
      expect(Date.parse(after.modified)).toBeGreaterThan(
        Date.parse(before.modified)
      )
    }
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('moves a card to the end of another list', async () => {
    const { a, todo, done, one } = await editing()
    await send(a, { kind: 'CardAdded', list: done, title: 'Old' })
    await send(a, { kind: 'CardEdited', card: one, patch: { listId: done } })
    expect(titles(a)).toEqual([
      { title: 'To do', cards: ['Two'] },
      { title: 'Done', cards: ['Old', 'One'] },
    ])
    expect(cardOf(a, one).listId).toBe(done)
    expect(cardOf(a, one).listId).not.toBe(todo)
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('ignores a move to an archived list or to the card’s own list', async () => {
    const { a, todo, done, one } = await editing()
    await send(a, { kind: 'ListEdited', list: done, patch: { archived: true } })
    const before = screen(a, 'board')
    await send(a, { kind: 'CardEdited', card: one, patch: { listId: done } })
    await send(a, { kind: 'CardEdited', card: one, patch: { listId: todo } })
    expect(a.model).toBe(before)
  })

  it('opens and closes a card, and closes it when it is archived', async () => {
    const { a, one } = await editing()
    await send(a, { kind: 'CardOpened', card: one })
    expect(screen(a, 'board').openCard).toBe(one)
    await send(a, { kind: 'CardClosed' })
    expect(screen(a, 'board').openCard).toBe(null)

    await send(a, { kind: 'CardOpened', card: one })
    await send(a, { kind: 'CardEdited', card: one, patch: { archived: true } })
    expect(screen(a, 'board').openCard).toBe(null)
  })
})

describe('archiving and restoring', () => {
  it('archives and restores a card', async () => {
    const { a, todo, one } = await editing()
    await send(a, { kind: 'CardEdited', card: one, patch: { archived: true } })
    expect(
      cardsInList(screen(a, 'board').data, todo).map((c) => c.id)
    ).not.toContain(one)
    expect(cardOf(a, one).archived).toBe(true)

    await send(a, { kind: 'CardEdited', card: one, patch: { archived: false } })
    expect(titles(a)[0]).toEqual({ title: 'To do', cards: ['One', 'Two'] })
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('archives a list with its cards hidden, and restores it with its unarchived cards', async () => {
    const { a, todo, one } = await editing()
    await send(a, { kind: 'CardEdited', card: one, patch: { archived: true } })
    await send(a, { kind: 'ListEdited', list: todo, patch: { archived: true } })
    expect(titles(a)).toEqual([{ title: 'Done', cards: [] }])
    expect(cardOf(a, one).archived).toBe(true)

    await send(a, {
      kind: 'ListEdited',
      list: todo,
      patch: { archived: false },
    })
    expect(titles(a)).toEqual([
      { title: 'To do', cards: ['Two'] },
      { title: 'Done', cards: [] },
    ])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('does not restore a card whose list is archived', async () => {
    const { a, todo, one } = await editing()
    await send(a, { kind: 'CardEdited', card: one, patch: { archived: true } })
    await send(a, { kind: 'ListEdited', list: todo, patch: { archived: true } })
    const before = screen(a, 'board')
    await send(a, { kind: 'CardEdited', card: one, patch: { archived: false } })
    expect(a.model).toBe(before)
    expect((await stored(a)).cards.find((c) => c.id === one)?.archived).toBe(
      true
    )
  })

  it('archives a board from the board screen and restores it from the board list', async () => {
    const { a } = await editing()
    const boardId = screen(a, 'board').data.board.id
    await send(a, { kind: 'BoardArchived' })
    let boards = screen(a, 'boards').boards
    expect(boards.find((b) => b.id === boardId)?.archived).toBe(true)

    await send(a, { kind: 'BoardRestored', boardId })
    const model = screen(a, 'boards')
    expect(model.busy).toBe(false)
    expect(model.error).toBe(null)
    boards = model.boards
    expect(boards.find((b) => b.id === boardId)?.archived).toBe(false)
    const listed = (await a.store.listBoards().run()).getOrElse(() => [])
    expect(listed).toEqual(boards)
  })

  it('reloads the board list when restoring a board fails', async () => {
    const { store, failNextUpdate } = flaky()
    const { a } = await editing(store)
    const boardId = screen(a, 'board').data.board.id
    await send(a, { kind: 'BoardArchived' })
    failNextUpdate()
    await send(a, { kind: 'BoardRestored', boardId })
    const model = screen(a, 'boards')
    expect(model.error).toEqual({ kind: 'Store', error: offline })
    expect(model.busy).toBe(false)
    expect(model.boards.find((b) => b.id === boardId)?.archived).toBe(true)
  })
})

describe('members', () => {
  it('adds and removes a member', async () => {
    const { a } = await editing()
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    const model = screen(a, 'board')
    expect(model.panel).toBe('members')
    expect(model.siteUsers).toEqual([ann, bo, cy])

    await send(a, { kind: 'BoardEdited', patch: { members: [ann, bo] } })
    expect(screen(a, 'board').data.board.members).toEqual([ann, bo])
    await send(a, { kind: 'BoardEdited', patch: { members: [bo] } })
    expect(screen(a, 'board').data.board.members).toEqual([bo])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('loads the site’s users once per board, not each time the dialog opens', async () => {
    const { store, calls } = counting()
    const { a } = await editing(store)
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    await send(a, { kind: 'PanelClosed' })
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    expect(calls.siteUsers).toBe(1)

    // Opening the board again starts over.
    await send(a, { kind: 'BackRequested' })
    const again = screen(a, 'boards').boards[0]
    if (again === undefined) throw new Error('no board')
    await send(a, { kind: 'OpenRequested', boardId: again.id })
    expect(screen(a, 'board').siteUsers).toBe(null)
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    expect(calls.siteUsers).toBe(2)
  })

  it('shows a failure to load the site’s users, and tries again on the next open', async () => {
    const inner = peopled()
    let fail = true
    const store: BoardStore = {
      ...inner,
      siteUsers: () =>
        fail
          ? AsyncIO.of(Either.left<StoreError, never>(offline))
          : inner.siteUsers(),
    }
    const { a } = await editing(store)
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    expect(screen(a, 'board')).toMatchObject({
      siteUsers: null,
      error: { kind: 'Store', error: offline },
    })
    fail = false
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    expect(screen(a, 'board').siteUsers).toEqual([ann, bo, cy])
  })
})

/** A store that records every `updateList` and `updateCard` call. */
const recording = (inner: BoardStore = peopled()) => {
  const calls: { entity: 'list' | 'card'; id: number; patch: object }[] = []
  const store: BoardStore = {
    ...inner,
    updateList: (id, patch) => {
      calls.push({ entity: 'list', id, patch })
      return inner.updateList(id, patch)
    },
    updateCard: (id, patch) => {
      calls.push({ entity: 'card', id, patch })
      return inner.updateCard(id, patch)
    },
  }
  return { store, calls }
}

describe('dragging and dropping', () => {
  it('reorders a card within its list with one position-only update', async () => {
    const { store, calls } = recording()
    const { a, todo, one } = await editing(store)
    await send(a, { kind: 'CardDropped', card: one, list: todo, index: 1 })
    expect(titles(a)[0]).toEqual({ title: 'To do', cards: ['Two', 'One'] })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ entity: 'card', id: one })
    expect(Object.keys(calls[0]?.patch ?? {})).toEqual(['position'])
    expect(screen(a, 'board').saving).toEqual([])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('moves a card into another list at an index', async () => {
    const { store, calls } = recording()
    const { a, todo, done, one } = await editing(store)
    await send(a, { kind: 'CardAdded', list: done, title: 'Old' })
    await send(a, { kind: 'CardAdded', list: done, title: 'New' })
    await send(a, { kind: 'CardDropped', card: one, list: done, index: 1 })
    expect(titles(a)).toEqual([
      { title: 'To do', cards: ['Two'] },
      { title: 'Done', cards: ['Old', 'One', 'New'] },
    ])
    expect(calls).toHaveLength(1)
    expect(Object.keys(calls[0]?.patch ?? {}).sort()).toEqual([
      'listId',
      'position',
    ])
    expect(cardOf(a, one).listId).not.toBe(todo)
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('moves a card into an empty list', async () => {
    const { a, done, two } = await editing()
    await send(a, { kind: 'CardDropped', card: two, list: done, index: 0 })
    expect(titles(a)).toEqual([
      { title: 'To do', cards: ['One'] },
      { title: 'Done', cards: ['Two'] },
    ])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('reorders a list with one position-only update', async () => {
    const { store, calls } = recording()
    const { a, done } = await editing(store)
    await send(a, { kind: 'ListDropped', list: done, index: 0 })
    expect(titles(a).map((l) => l.title)).toEqual(['Done', 'To do'])
    expect(calls).toEqual([
      { entity: 'list', id: done, patch: { position: expect.any(String) } },
    ])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('sends nothing for a drop where nothing moved', async () => {
    const { store, calls } = recording()
    const { a, todo, done, one, two } = await editing(store)
    const before = a.model
    await send(a, { kind: 'CardDropped', card: one, list: todo, index: 0 })
    await send(a, { kind: 'CardDropped', card: two, list: todo, index: 1 })
    await send(a, { kind: 'ListDropped', list: todo, index: 0 })
    await send(a, { kind: 'ListDropped', list: done, index: 1 })
    expect(a.model).toBe(before)
    expect(calls).toEqual([])
  })

  it('ignores a drop into an archived list', async () => {
    const { a, done, one } = await editing()
    await send(a, { kind: 'ListEdited', list: done, patch: { archived: true } })
    const before = a.model
    await send(a, { kind: 'CardDropped', card: one, list: done, index: 0 })
    expect(a.model).toBe(before)
  })

  it('shows the banner and reloads when the store refuses a drop', async () => {
    const { store, failNextUpdate } = flaky()
    const { a, todo, one } = await editing(store)
    failNextUpdate()
    await send(a, { kind: 'CardDropped', card: one, list: todo, index: 1 })
    const model = screen(a, 'board')
    expect(model.error).toEqual({ kind: 'Store', error: offline })
    expect(model.busy).toBe(false)
    expect(titles(a)[0]).toEqual({ title: 'To do', cards: ['One', 'Two'] })
    expect(await stored(a)).toEqual(model.data)
  })
})

describe('when an edit fails', () => {
  it('shows the banner and reloads the board', async () => {
    const { store, failNextUpdate } = flaky()
    const { a, one } = await editing(store)
    failNextUpdate()
    await send(a, { kind: 'CardEdited', card: one, patch: { title: 'Lost' } })
    const model = screen(a, 'board')
    expect(model.error).toEqual({ kind: 'Store', error: offline })
    expect(model.busy).toBe(false)
    expect(model.saving).toEqual([])
    expect(cardOf(a, one).title).toBe('One')
    expect(await stored(a)).toEqual(model.data)
  })

  it('drops the edits still queued behind the failed one', async () => {
    const { store, failNextUpdate } = flaky()
    const { a, one, two } = await editing(store)
    failNextUpdate()
    const [first, cmd] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { title: 'Lost' } },
      a.model
    )
    const [second] = a.program.update(
      { kind: 'CardEdited', card: two, patch: { title: 'Also lost' } },
      first
    )
    a.model = second
    await settle(a, cmd)
    expect(titles(a)[0]).toEqual({ title: 'To do', cards: ['One', 'Two'] })
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('does not leave the board while edits are saving', async () => {
    const { a, one } = await editing()
    const [saving] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { title: 'Uno' } },
      a.model
    )
    const [model, cmd] = a.program.update({ kind: 'BackRequested' }, saving)
    expect(model).toBe(saving)
    expect(cmd).toEqual(Cmd.none)
  })
})

describe('today', () => {
  it('comes from the env, so overdue marks can be tested', async () => {
    const { a } = await editing()
    expect(screen(a, 'board').today).toBe(TODAY)
  })

  it('localDate gives the local calendar date', () => {
    expect(localDate(new Date(2027, 0, 5, 23, 59))).toBe('2027-01-05')
  })
})

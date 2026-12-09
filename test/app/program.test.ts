import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { Cmd, Ok, flattenSubs, runCmd } from '@b-jones-rfd/tea-set'
import { localDate } from '../../src/app/env.js'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/app/env.js'
import {
  appProgram,
  pageTitle,
  type AppProgram,
  type Model,
  type Msg,
} from '../../src/app/program.js'
import {
  COUNT_EVERY_MS,
  MINE_POLL_MS,
  POLL_MS,
  RETRY_MS,
  type Page,
} from '../../src/app/subs.js'
import {
  cardsInList,
  endOfList,
  groupByDue,
  newestModified,
  visibleLists,
  type BoardData,
  type Member,
} from '../../src/domain/board.js'
import {
  BoardId,
  ImageId,
  MemberId,
  type CardId,
  type ListId,
} from '../../src/domain/ids.js'
import type {
  BoardStore,
  CardPatch,
  StoreError,
  StoreResult,
} from '../../src/store/board-store.port.js'
import { memoryStore, type MemoryImage } from '../../src/store/memory-store.js'
import type { Background } from '../../src/domain/background.js'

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

/** A page that never fires: the tests dispatch visibility and ticks themselves. */
const quietPage: Page = {
  document: {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  },
  every: () => () => {},
}

const app = (store: BoardStore = fresh()): App => {
  const env: AppEnv = { store, today: () => TODAY, page: quietPage }
  return {
    program: appProgram(env),
    store,
    model: {
      screen: 'loading',
      visible: true,
      error: null,
      images: [],
      loadingImages: false,
    },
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
      expect(after).toEqual({
        ...before,
        ...patch,
        modified: after.modified,
        version: after.version,
      })
      expect(after.version).toBeGreaterThan(before.version)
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

/** A store that counts its `changesSince` calls (the board's polls). */
const polls = (inner: BoardStore = peopled()) => {
  const calls = { changesSince: 0 }
  const store: BoardStore = {
    ...inner,
    changesSince: (boardId, cursor) => {
      calls.changesSince += 1
      return inner.changesSince(boardId, cursor)
    },
  }
  return { store, calls }
}

describe('removing members', () => {
  it('asks before removing a member with cards, then shows the cards unassigned after an immediate poll', async () => {
    const { store, calls } = polls()
    const { a, one, two } = await editing(store)
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    await send(a, { kind: 'BoardEdited', patch: { members: [ann, bo] } })
    await send(a, { kind: 'CardEdited', card: one, patch: { assignees: [bo] } })
    await send(a, {
      kind: 'CardEdited',
      card: two,
      patch: { assignees: [ann, bo] },
    })
    await send(a, { kind: 'CardEdited', card: two, patch: { archived: true } })

    await send(a, { kind: 'MemberRemoveRequested', member: bo })
    expect(screen(a, 'board').removing).toEqual(bo)
    expect(screen(a, 'board').data.board.members).toEqual([ann, bo])
    await send(a, { kind: 'MemberRemoveCancelled' })
    expect(screen(a, 'board').removing).toBe(null)
    expect((await stored(a)).board.members).toEqual([ann, bo])

    await send(a, { kind: 'MemberRemoveRequested', member: bo })
    const before = calls.changesSince
    await send(a, { kind: 'MemberRemoveConfirmed' })
    const model = screen(a, 'board')
    expect(model.removing).toBe(null)
    expect(model.data.board.members).toEqual([ann])
    // No tick was sent: the save polled at once.
    expect(calls.changesSince).toBe(before + 1)
    expect(cardOf(a, one).assignees).toEqual([])
    expect(cardOf(a, two).assignees).toEqual([ann])
    expect(await stored(a)).toEqual(model.data)
  })

  it('removes a member with no cards without asking', async () => {
    const { a } = await editing()
    await send(a, { kind: 'BoardEdited', patch: { members: [ann, bo, cy] } })
    await send(a, { kind: 'MemberRemoveRequested', member: cy })
    const model = screen(a, 'board')
    expect(model.removing).toBe(null)
    expect(model.data.board.members).toEqual([ann, bo])
    expect((await stored(a)).board.members).toEqual([ann, bo])
  })

  it('can’t remove the last member', async () => {
    const { a } = await editing()
    const model = screen(a, 'board')
    const [next, cmd] = a.program.update(
      { kind: 'MemberRemoveRequested', member: ann },
      model
    )
    expect(next).toBe(model)
    expect(cmd).toEqual(Cmd.none)
  })

  it('closing the dialog drops a removal waiting to be confirmed', async () => {
    const { a, one } = await editing()
    await send(a, { kind: 'PanelOpened', panel: 'members' })
    await send(a, { kind: 'BoardEdited', patch: { members: [ann, bo] } })
    await send(a, { kind: 'CardEdited', card: one, patch: { assignees: [bo] } })
    await send(a, { kind: 'MemberRemoveRequested', member: bo })
    await send(a, { kind: 'PanelClosed' })
    expect(screen(a, 'board').removing).toBe(null)
    await send(a, { kind: 'MemberRemoveConfirmed' })
    expect((await stored(a)).board.members).toEqual([ann, bo])
  })

  it('polls again when a member change is saved while a poll is in flight', async () => {
    const { store, calls } = polls()
    const { a, one } = await editing(store)
    await send(a, { kind: 'BoardEdited', patch: { members: [ann, bo] } })
    await send(a, { kind: 'CardEdited', card: one, patch: { assignees: [bo] } })

    // A poll starts, and its answer is held back.
    const [polling, held] = a.program.update({ kind: 'PollTick' }, a.model)
    a.model = polling
    expect(screen(a, 'board').polling).toBe(true)
    await send(a, {
      kind: 'MemberRemoveRequested',
      member: bo,
    })
    await send(a, { kind: 'MemberRemoveConfirmed' })
    expect(screen(a, 'board').pollAgain).toBe(true)

    const before = calls.changesSince
    await settle(a, held)
    expect(calls.changesSince).toBe(before + 2)
    const model = screen(a, 'board')
    expect(model).toMatchObject({ polling: false, pollAgain: false })
    expect(cardOf(a, one).assignees).toEqual([])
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

/** A store that records every `setPositions` call, and can fail the next one. */
const rebalancing = (inner: BoardStore = peopled()) => {
  const calls: Parameters<BoardStore['setPositions']>[] = []
  let failNext = false
  const store: BoardStore = {
    ...inner,
    setPositions: (boardId, changes) => {
      calls.push([boardId, changes])
      if (!failNext) return inner.setPositions(boardId, changes)
      failNext = false
      return AsyncIO.of(Either.left<StoreError, never>(offline))
    },
  }
  return { store, calls, failNextRebalance: () => void (failNext = true) }
}

/**
 * `editing` with a third card, "Three", and cards Two and Three set to
 * `twoAt` and `threeAt` behind the app's back, then polled in.
 */
const crowded = async (store: BoardStore, twoAt: string, threeAt: string) => {
  const board = await editing(store)
  const { a, todo, one, two } = board
  await send(a, { kind: 'CardAdded', list: todo, title: 'Three' })
  const three = cardsInList(screen(a, 'board').data, todo)[2]?.id
  if (three === undefined) throw new Error('no third card')
  await store.updateCard(one, { position: '1' }).run()
  await store.updateCard(two, { position: twoAt }).run()
  await store.updateCard(three, { position: threeAt }).run()
  await send(a, { kind: 'PollTick' })
  expect(titles(a)[0]?.cards).toEqual(['One', 'Two', 'Three'])
  return { ...board, three }
}

describe('dropping where no short key fits', () => {
  it('rebalances a drop between tied cards in one reorder, shown at once', async () => {
    const { store, calls } = rebalancing()
    const { a, todo, one } = await crowded(store, 'k', 'k')
    const [shown, cmd] = a.program.update(
      { kind: 'CardDropped', card: one, list: todo, index: 1 },
      a.model
    )
    a.model = shown
    expect(titles(a)[0]?.cards).toEqual(['Two', 'One', 'Three'])
    expect(screen(a, 'board').saving).toMatchObject([{ entity: 'reorder' }])
    await settle(a, cmd)
    expect(calls).toHaveLength(1)
    expect(screen(a, 'board')).toMatchObject({ saving: [], error: null })
    expect(titles(a)[0]?.cards).toEqual(['Two', 'One', 'Three'])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('rebalances when the key would be longer than 32 characters', async () => {
    const { store, calls } = rebalancing()
    const long = 'V'.repeat(32)
    const { a, todo, one } = await crowded(store, long, `${long}1`)
    await send(a, { kind: 'CardDropped', card: one, list: todo, index: 1 })
    expect(calls).toHaveLength(1)
    expect(titles(a)[0]?.cards).toEqual(['Two', 'One', 'Three'])
    const data = screen(a, 'board').data
    expect(data.cards.every((c) => c.position.length <= 32)).toBe(true)
    expect(await stored(a)).toEqual(data)
  })

  it('moves a card into another list between tied cards', async () => {
    const { store, calls } = rebalancing()
    const { a, done, one, two, three } = await crowded(store, 'k', 'k')
    await store.updateCard(two, { listId: done, position: 'k' }).run()
    await store.updateCard(three, { listId: done, position: 'k' }).run()
    await send(a, { kind: 'PollTick' })
    await send(a, { kind: 'CardDropped', card: one, list: done, index: 1 })
    expect(calls).toHaveLength(1)
    expect(titles(a)).toEqual([
      { title: 'To do', cards: [] },
      { title: 'Done', cards: ['Two', 'One', 'Three'] },
    ])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('rebalances a drop between tied lists', async () => {
    const { store, calls } = rebalancing()
    const { a, todo, done } = await editing(store)
    await send(a, { kind: 'ListAdded', title: 'Later' })
    const later = visibleLists(screen(a, 'board').data)[2]?.id
    if (later === undefined) throw new Error('no third list')
    await store.updateList(todo, { position: 'k' }).run()
    await store.updateList(done, { position: 'k' }).run()
    await store.updateList(later, { position: '1' }).run()
    await send(a, { kind: 'PollTick' })
    await send(a, { kind: 'ListDropped', list: later, index: 1 })
    expect(calls).toHaveLength(1)
    expect(titles(a).map((l) => l.title)).toEqual(['To do', 'Later', 'Done'])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('shows the banner and reloads when a rebalance fails', async () => {
    const { store, failNextRebalance } = rebalancing()
    const { a, todo, one } = await crowded(store, 'k', 'k')
    failNextRebalance()
    await send(a, { kind: 'CardDropped', card: one, list: todo, index: 1 })
    const model = screen(a, 'board')
    expect(model).toMatchObject({
      error: { kind: 'Store', error: offline },
      busy: false,
      saving: [],
    })
    expect(titles(a)[0]?.cards).toEqual(['One', 'Two', 'Three'])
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

/** A store whose polls (`changesSince` and `listBoards`) can be switched off. */
const unreachable = (inner: BoardStore = peopled()) => {
  let down = false
  const fail = AsyncIO.of(Either.left<StoreError, never>(offline))
  const store: BoardStore = {
    ...inner,
    changesSince: (id, cursor) =>
      down ? fail : inner.changesSince(id, cursor),
    listBoards: () => (down ? fail : inner.listBoards()),
  }
  return { store, setDown: (value: boolean) => void (down = value) }
}

/** The poll interval `a` subscribes to, or `null` when it isn't ticking. */
const interval = (a: App): unknown =>
  flattenSubs(a.program.subscriptions(a.model)).find(
    (s) => s.key === 'time/every'
  )?.params ?? null

/** Another person adds a card titled `title` at the end of `list`. */
const theyAddCard = async (a: App, list: ListId, title: string) => {
  const data = await stored(a)
  const position = endOfList(data, list).getOrElse(() => {
    throw new Error('no position')
  })
  ;(
    await a.store
      .createCard({ boardId: data.board.id, listId: list, title, position })
      .run()
  ).getOrElse((error) => {
    throw new Error(JSON.stringify(error))
  })
}

describe('polling a board', () => {
  it('shows a card and a list rename someone else made', async () => {
    const { a, todo } = await editing()
    await theyAddCard(a, todo, 'Theirs')
    await a.store.updateList(todo, { title: 'Doing' }).run()

    await send(a, { kind: 'PollTick' })
    expect(titles(a)).toEqual([
      { title: 'Doing', cards: ['One', 'Two', 'Theirs'] },
      { title: 'Done', cards: [] },
    ])
    const model = screen(a, 'board')
    expect(model.data).toEqual(await stored(a))
    expect(model.cursor).toBe(newestModified(model.data))
    expect(model.polling).toBe(false)
  })

  it('shows board changes someone else made, and an archived board stays open', async () => {
    const { a } = await editing()
    const id = screen(a, 'board').data.board.id
    await a.store
      .updateBoard(id, { description: 'Theirs', archived: true })
      .run()
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board').data.board).toMatchObject({
      description: 'Theirs',
      archived: true,
    })
  })

  it('keeps a queued edit over a newer version from the store', async () => {
    const { a, one } = await editing()
    const [queued, save] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { title: 'Uno' } },
      a.model
    )
    a.model = queued
    await a.store.updateCard(one, { description: 'Theirs' }).run()

    await send(a, { kind: 'PollTick' })
    expect(cardOf(a, one)).toMatchObject({
      title: 'Uno',
      description: 'Theirs',
    })

    await settle(a, save)
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('keeps a queued edit when a poll returns an older or equal version', async () => {
    const { a, one } = await editing()
    const before = cardOf(a, one)
    const [queued] = a.program.update(
      { kind: 'CardEdited', card: one, patch: { title: 'Uno' } },
      a.model
    )
    for (const version of [before.version, before.version - 1]) {
      const [polling] = a.program.update({ kind: 'PollTick' }, queued)
      const [after] = a.program.update(
        {
          kind: 'BoardPolled',
          boardId: before.boardId,
          result: Ok({
            board: null,
            lists: [],
            cards: [{ ...before, title: 'Stale', version }],
            cursor: before.modified,
          }),
        },
        polling
      )
      a.model = after
      expect(cardOf(a, one).title).toBe('Uno')
    }
  })

  it('keeps a saved edit when a poll read just before the save lands after it, in the same second', async () => {
    // A stopped clock: every write lands in the same second.
    const t = Date.UTC(2026, 11, 8)
    const { a, one } = await editing(
      memoryStore({ user: ann, users: [bo, cy], now: () => t })
    )
    const before = cardOf(a, one)

    // The poll starts, and reads the card before the save.
    const [polling] = a.program.update({ kind: 'PollTick' }, a.model)
    a.model = polling
    await send(a, { kind: 'CardEdited', card: one, patch: { title: 'Uno' } })
    const saved = cardOf(a, one)
    expect(saved.title).toBe('Uno')
    expect(saved.version).toBeGreaterThan(before.version)

    // Its answer arrives after the save: same second, lower version.
    const stale = { ...before, modified: saved.modified }
    await send(a, {
      kind: 'BoardPolled',
      boardId: before.boardId,
      result: Ok({
        board: null,
        lists: [],
        cards: [stale],
        cursor: saved.modified,
      }),
    })
    expect(cardOf(a, one)).toEqual(saved)
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('ignores a tick while a poll is in flight or the board is busy', async () => {
    const { a } = await editing()
    const [polling, cmd] = a.program.update({ kind: 'PollTick' }, a.model)
    expect(cmd).not.toEqual(Cmd.none)
    expect(a.program.update({ kind: 'PollTick' }, polling)).toEqual([
      polling,
      Cmd.none,
    ])

    const [busy] = a.program.update(
      { kind: 'ListAdded', title: 'Later' },
      a.model
    )
    expect(a.program.update({ kind: 'PollTick' }, busy)).toEqual([
      busy,
      Cmd.none,
    ])
  })

  it('does not tick while hidden, and polls at once when shown again', async () => {
    const { a, todo } = await editing()
    expect(interval(a)).toBe(POLL_MS)
    await send(a, { kind: 'VisibilityChanged', visible: false })
    expect(interval(a)).toBe(null)
    expect(
      flattenSubs(a.program.subscriptions(a.model)).map((s) => s.key)
    ).toEqual(['page/visibility'])

    await theyAddCard(a, todo, 'Theirs')
    await send(a, { kind: 'PollTick' })
    expect(titles(a)[0]?.cards).toEqual(['One', 'Two'])

    await send(a, { kind: 'VisibilityChanged', visible: true })
    expect(titles(a)[0]?.cards).toEqual(['One', 'Two', 'Theirs'])
    expect(interval(a)).toBe(POLL_MS)
  })

  it('backs off quietly after two failures, and recovers on a success', async () => {
    const { store, setDown } = unreachable()
    const { a } = await editing(store)
    setDown(true)

    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board')).toMatchObject({ failures: 1, error: null })
    expect(interval(a)).toBe(POLL_MS)

    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board')).toMatchObject({ failures: 2, error: null })
    expect(interval(a)).toBe(RETRY_MS)

    setDown(false)
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board')).toMatchObject({ failures: 0, error: null })
    expect(interval(a)).toBe(POLL_MS)
  })

  it('never shows a failed poll in the banner, even a rejected one', async () => {
    const { a } = await editing(failing('changesSince', new Error('boom')))
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board')).toMatchObject({
      error: null,
      failures: 1,
      polling: false,
    })
  })

  it('returns to the board list with the banner when the board is gone', async () => {
    const inner = peopled()
    const store: BoardStore = {
      ...inner,
      changesSince: (id) =>
        AsyncIO.of(
          Either.left<StoreError, never>({
            kind: 'not-found',
            entity: 'board',
            id,
          })
        ),
    }
    const { a } = await editing(store)
    const id = screen(a, 'board').data.board.id
    await send(a, { kind: 'PollTick' })
    const model = screen(a, 'boards')
    expect(model.error).toEqual({
      kind: 'Store',
      error: { kind: 'not-found', entity: 'board', id },
    })
    expect(model.boards.map((b) => b.title)).toEqual(['Plans'])
  })

  it('keeps the card dialog open when someone else archives the card', async () => {
    const { a, one } = await editing()
    await send(a, { kind: 'CardOpened', card: one })
    await a.store.updateCard(one, { archived: true }).run()
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'board').openCard).toBe(one)
    expect(cardOf(a, one).archived).toBe(true)

    // Editing it still works and doesn't close it either.
    await send(a, { kind: 'CardEdited', card: one, patch: { title: 'Uno' } })
    expect(screen(a, 'board').openCard).toBe(one)
  })

  it('shows a card once when a poll brings it in before its create returns', async () => {
    const { a, todo } = await editing()
    const [polling, poll] = a.program.update({ kind: 'PollTick' }, a.model)
    const [adding, add] = a.program.update(
      { kind: 'CardAdded', list: todo, title: 'Three' },
      polling
    )
    a.model = adding
    const created = await runCmd(add)
    const polled = await runCmd(poll)
    for (const msg of [...polled, ...created]) await send(a, msg)
    expect(titles(a)[0]?.cards).toEqual(['One', 'Two', 'Three'])
    expect(await stored(a)).toEqual(screen(a, 'board').data)
  })

  it('resets the cursor from the reloaded board after a failed edit, and the next poll catches up', async () => {
    const { store, failNextUpdate } = flaky()
    const { a, one, todo } = await editing(store)
    failNextUpdate()
    await send(a, { kind: 'CardEdited', card: one, patch: { title: 'Lost' } })
    const reloaded = screen(a, 'board')
    expect(reloaded.cursor).toBe(newestModified(reloaded.data))

    await theyAddCard(a, todo, 'Theirs')
    await send(a, { kind: 'PollTick' })
    expect(titles(a)[0]?.cards).toEqual(['One', 'Two', 'Theirs'])
  })
})

describe('polling the board list', () => {
  it('picks up a board someone else created, renamed or archived', async () => {
    const a = await launch(app(peopled()))
    const mine = (await a.store.createBoard({ title: 'Mine' }).run()).getOrElse(
      () => {
        throw new Error('not created')
      }
    )
    await a.store.createBoard({ title: 'Theirs' }).run()
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards').boards.map((b) => b.title)).toEqual([
      'Mine',
      'Theirs',
    ])

    await a.store
      .updateBoard(mine.id, { title: 'Renamed', archived: true })
      .run()
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards').boards).toEqual(
      (await a.store.listBoards().run()).getOrElse(() => [])
    )
  })

  it('does not show a restored board archived again when an older poll lands after the restore', async () => {
    const { a } = await editing()
    const boardId = screen(a, 'board').data.board.id
    await send(a, { kind: 'BoardArchived' })
    // A poll reads the boards while the board is still archived …
    const [polling, cmd] = a.program.update({ kind: 'PollTick' }, a.model)
    a.model = polling
    const late = await runCmd(cmd)
    // … the restore goes through …
    await send(a, { kind: 'BoardRestored', boardId })
    // … and only then does the poll's answer arrive.
    for (const msg of late) await send(a, msg)
    const model = screen(a, 'boards')
    expect(model.polling).toBe(false)
    expect(model.boards.find((b) => b.id === boardId)?.archived).toBe(false)
  })

  it('backs off after two failures without the banner, and recovers', async () => {
    const { store, setDown } = unreachable()
    const a = await launch(app(store))
    setDown(true)
    await send(a, { kind: 'PollTick' })
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards')).toMatchObject({ failures: 2, error: null })
    expect(interval(a)).toBe(RETRY_MS)
    setDown(false)
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards').failures).toBe(0)
    expect(interval(a)).toBe(POLL_MS)
  })

  it('does not tick on the loading screen', () => {
    const a = app()
    expect(interval(a)).toBe(null)
    expect(a.program.update({ kind: 'PollTick' }, a.model)).toEqual([
      a.model,
      Cmd.none,
    ])
  })
})

/** The `Right` of a store call made behind the app's back. */
const made = async <A>(io: StoreResult<A>): Promise<A> =>
  (await io.run()).getOrElse((error) => {
    throw new Error(JSON.stringify(error))
  })

/**
 * A store with two boards whose cards are assigned to Ann: "Beta" with
 * "Late" (overdue), "Today", "Next week" and "Someday" (no due date), and
 * "Alpha" with "Tomorrow" and a card for nobody. Three are overdue or due soon.
 */
const assigned = async (store: BoardStore = fresh()) => {
  const card = async (
    boardId: BoardId,
    listId: ListId,
    title: string,
    position: string,
    due: string | null,
    assignees: readonly Member[] = [ann]
  ) => {
    const created = await made(
      store.createCard({ boardId, listId, title, position })
    )
    return made(store.updateCard(created.id, { due, assignees }))
  }
  const beta = await made(store.createBoard({ title: 'Beta' }))
  const todo = await made(
    store.createList({ boardId: beta.id, title: 'To do', position: 'V' })
  )
  const late = await card(beta.id, todo.id, 'Late', 'G', '2026-12-01')
  await card(beta.id, todo.id, 'Today', 'O', TODAY)
  await card(beta.id, todo.id, 'Next week', 'V', '2026-12-15')
  await card(beta.id, todo.id, 'Someday', 'k', null)
  const alpha = await made(store.createBoard({ title: 'Alpha' }))
  const doing = await made(
    store.createList({ boardId: alpha.id, title: 'Doing', position: 'V' })
  )
  await card(alpha.id, doing.id, 'Tomorrow', 'V', '2026-12-09')
  await card(alpha.id, doing.id, 'Nobody’s', 'k', TODAY, [])
  return { store, beta, alpha, todo, doing, late, card }
}

/** My cards as the screen groups them: each group's status and card titles. */
const groups = (a: App) => {
  const { cards, today } = screen(a, 'mine')
  return groupByDue(cards ?? [], today).map((g) => [
    g.status,
    g.cards.map((c) => c.card.title),
  ])
}

describe('My cards', () => {
  it('shows the user’s cards grouped overdue, due soon, later and no due date', async () => {
    const { store } = await assigned()
    const a = await launch(app(store))
    await send(a, { kind: 'MyCardsOpened' })
    expect(screen(a, 'mine')).toMatchObject({
      busy: false,
      error: null,
      today: TODAY,
    })
    expect(groups(a)).toEqual([
      ['overdue', ['Late']],
      ['due-soon', ['Today', 'Tomorrow']],
      ['later', ['Next week']],
      ['none', ['Someday']],
    ])
  })

  it('opens a card’s board with its dialog open, and Back returns to My cards, then the board list', async () => {
    const { store, beta, late } = await assigned()
    const a = await launch(app(store))
    await send(a, { kind: 'MyCardsOpened' })
    await send(a, {
      kind: 'CardOpenedFromMine',
      boardId: beta.id,
      card: late.id,
    })
    const board = screen(a, 'board')
    expect(board.data.board.id).toBe(beta.id)
    expect(board.openCard).toBe(late.id)
    expect(board.back).toBe('mine')

    await send(a, { kind: 'BackRequested' })
    expect(groups(a)[0]).toEqual(['overdue', ['Late']])

    await send(a, { kind: 'BackRequested' })
    expect(screen(a, 'boards').boards.map((b) => b.title)).toEqual([
      'Beta',
      'Alpha',
    ])
  })

  it('stays on My cards with the banner when the card’s board can’t be opened', async () => {
    const { store, late } = await assigned()
    const a = await launch(app(store))
    await send(a, { kind: 'MyCardsOpened' })
    await send(a, {
      kind: 'CardOpenedFromMine',
      boardId: BoardId(404),
      card: late.id,
    })
    expect(screen(a, 'mine')).toMatchObject({
      busy: false,
      opening: null,
      error: { kind: 'Store', error: { kind: 'not-found', id: 404 } },
    })
  })

  it('shows a failure to load in the banner', async () => {
    const a = await launch(app(failing('myCards', offline)))
    await send(a, { kind: 'MyCardsOpened' })
    expect(screen(a, 'mine')).toMatchObject({
      cards: null,
      busy: false,
      error: { kind: 'Store', error: offline },
    })
  })

  it('polls every MINE_POLL_MS, picking up new assignments, and backs off quietly', async () => {
    const { store, beta, todo, card } = await assigned()
    let down = false
    const a = await launch(
      app({
        ...store,
        myCards: () =>
          down
            ? AsyncIO.of(Either.left<StoreError, never>(offline))
            : store.myCards(),
      })
    )
    await send(a, { kind: 'MyCardsOpened' })
    expect(interval(a)).toBe(MINE_POLL_MS)

    await card(beta.id, todo.id, 'New', 'n', '2026-12-01')
    await send(a, { kind: 'PollTick' })
    expect(groups(a)[0]).toEqual(['overdue', ['Late', 'New']])

    down = true
    await send(a, { kind: 'PollTick' })
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'mine')).toMatchObject({ failures: 2, error: null })
    expect(interval(a)).toBe(MINE_POLL_MS)
    down = false
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'mine').failures).toBe(0)
  })
})

describe('the board list’s due count', () => {
  it('counts overdue plus due-soon cards', async () => {
    const { store } = await assigned()
    const a = await launch(app(store))
    expect(screen(a, 'boards')).toMatchObject({ due: 3, counting: false })
  })

  it('leaves the count out without the banner or a failure when myCards fails', async () => {
    const { store } = await assigned()
    const a = await launch(
      app({ ...store, myCards: failing('myCards', offline).myCards })
    )
    expect(screen(a, 'boards')).toMatchObject({
      due: null,
      counting: false,
      error: null,
      failures: 0,
    })
  })

  it('counts again every COUNT_EVERY_MS of polls, not on each one', async () => {
    const { store, beta, todo, card } = await assigned()
    const a = await launch(app(store))
    await card(beta.id, todo.id, 'New', 'n', TODAY)
    const ticks = COUNT_EVERY_MS / POLL_MS
    for (let i = 1; i < ticks; i++) await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards').due).toBe(3)
    await send(a, { kind: 'PollTick' })
    expect(screen(a, 'boards').due).toBe(4)
  })

  it('counts again on returning to the board list', async () => {
    const { store, beta, todo, card } = await assigned()
    const a = await launch(app(store))
    await send(a, { kind: 'OpenRequested', boardId: beta.id })
    await card(beta.id, todo.id, 'New', 'n', TODAY)
    await send(a, { kind: 'BackRequested' })
    expect(screen(a, 'boards').due).toBe(4)
  })
})

describe('pageTitle', () => {
  it('is "cairn" while starting, and "Boards" on the board list', async () => {
    const a = app()
    const [loading] = a.program.init()
    expect(pageTitle(loading)).toBe('cairn')
    await launch(a)
    expect(pageTitle(a.model)).toBe('Boards')
  })

  it('stays on the screen’s name while a board opens, then is the board’s title', async () => {
    const store = fresh()
    const board = (await store.createBoard({ title: 'Plans' }).run()).getOrElse(
      () => {
        throw new Error('no board')
      }
    )
    const a = await launch(app(store))
    const [opening] = a.program.update(
      { kind: 'OpenRequested', boardId: board.id },
      a.model
    )
    expect(pageTitle(opening)).toBe('Boards')
    await send(a, { kind: 'OpenRequested', boardId: board.id })
    expect(pageTitle(a.model)).toBe('Plans')
  })

  it('follows a rename, yours at once and someone else’s on the next poll', async () => {
    const a = await launch()
    await send(a, { kind: 'CreateRequested', title: 'Plans' })
    const [edited] = a.program.update(
      { kind: 'BoardEdited', patch: { title: 'Launch' } },
      a.model
    )
    expect(pageTitle(edited)).toBe('Launch')
    await send(a, { kind: 'BoardEdited', patch: { title: 'Launch' } })
    expect(pageTitle(a.model)).toBe('Launch')

    const id = screen(a, 'board').data.board.id
    await a.store.updateBoard(id, { title: 'Theirs' }).run()
    await send(a, { kind: 'PollTick' })
    expect(pageTitle(a.model)).toBe('Theirs')
  })

  it('is "My cards" on My cards', async () => {
    const a = await launch()
    await send(a, { kind: 'MyCardsOpened' })
    expect(pageTitle(a.model)).toBe('My cards')
  })
})

describe('background images', () => {
  const harbour: MemoryImage = {
    id: ImageId(1),
    title: 'Harbour',
    url: 'https://example.com/harbour.jpg?v=1',
    thumbUrl: 'https://example.com/_t/harbour_jpg.jpg?v=1',
    pickerUrl: 'https://example.com/_w/harbour_jpg.jpg?v=1',
    credit: '',
    bytes: 1000,
    version: 1,
  }

  /** A store with one image, counting its `backgrounds` reads; `fail` makes them fail. */
  const pictured = () => {
    let t = Date.UTC(2026, 11, 8)
    const inner = memoryStore({
      user: ann,
      users: [bo, cy],
      now: () => (t += 1000),
      images: [harbour],
    })
    const calls = { backgrounds: 0, fail: false }
    const store: BoardStore = {
      ...inner,
      backgrounds: () => {
        calls.backgrounds += 1
        return calls.fail
          ? AsyncIO.of(Either.left<StoreError, never>(offline))
          : inner.backgrounds()
      },
    }
    return { store, calls }
  }

  it('loads on startup, once, though the board list is entered meanwhile', async () => {
    const { store, calls } = pictured()
    const a = await launch(app(store))
    expect(screen(a, 'boards')).toMatchObject({
      images: [harbour],
      loadingImages: false,
    })
    expect(calls.backgrounds).toBe(1)
  })

  it('starts no second read while one is in flight', async () => {
    const { store, calls } = pictured()
    const { a } = await editing(store)
    const reading = { ...screen(a, 'board'), loadingImages: true }
    const [model, cmd] = a.program.update(
      { kind: 'PanelOpened', panel: 'background' },
      reading
    )
    expect(model).toMatchObject({ panel: 'background', loadingImages: true })
    expect(cmd).toEqual(Cmd.none)
    expect(calls.backgrounds).toBe(1)
  })

  it('loads again on entering the board list and on opening the background dialog, not other panels', async () => {
    const { store, calls } = pictured()
    const { a } = await editing(store)
    expect(calls.backgrounds).toBe(1)
    expect(screen(a, 'board').images).toEqual([harbour])

    await send(a, { kind: 'PanelOpened', panel: 'members' })
    await send(a, { kind: 'PanelOpened', panel: 'archived' })
    expect(calls.backgrounds).toBe(1)
    await send(a, { kind: 'PanelOpened', panel: 'background' })
    expect(screen(a, 'board').panel).toBe('background')
    expect(calls.backgrounds).toBe(2)

    await send(a, { kind: 'PanelClosed' })
    await send(a, { kind: 'BackRequested' })
    expect(screen(a, 'boards').images).toEqual([harbour])
    expect(calls.backgrounds).toBe(3)
  })

  it('changes nothing else when a read fails: no banner, no retry note, no failure counted', async () => {
    const { store, calls } = pictured()
    calls.fail = true
    const a = await launch(app(store))
    // Not known yet, rather than an empty library.
    expect(screen(a, 'boards')).toMatchObject({
      images: null,
      loadingImages: false,
      error: null,
      failures: 0,
    })

    calls.fail = false
    await send(a, { kind: 'CreateRequested', title: 'Plans' })
    await send(a, { kind: 'PanelOpened', panel: 'background' })
    expect(screen(a, 'board').images).toEqual([harbour])

    calls.fail = true
    const before = screen(a, 'board')
    await send(a, { kind: 'PanelOpened', panel: 'background' })
    expect(screen(a, 'board')).toEqual({ ...before, loadingImages: false })
  })

  it('tells an empty library from one not read yet', async () => {
    const [loading] = app().program.init()
    expect(loading.images).toBe(null)
    const a = await launch(app())
    expect(screen(a, 'boards').images).toEqual([])
  })

  it('saves a pick as one board edit, and sends nothing for the current background', async () => {
    const { store } = pictured()
    const { a } = await editing(store)
    const board = screen(a, 'board').data.board
    await send(a, { kind: 'PanelOpened', panel: 'background' })

    const image: Background = { kind: 'image', id: harbour.id }
    const [shown, cmd] = a.program.update(
      { kind: 'BoardEdited', patch: { background: image } },
      a.model
    )
    expect(screen({ ...a, model: shown }, 'board')).toMatchObject({
      saving: [{ entity: 'board', id: board.id, patch: { background: image } }],
      panel: 'background',
    })
    a.model = shown
    await settle(a, cmd)
    const saved = screen(a, 'board').data.board
    expect(saved.background).toEqual(image)
    expect(saved.version).toBe(board.version + 1)
    expect((await stored(a)).board).toEqual(saved)

    const again = a.program.update(
      { kind: 'BoardEdited', patch: { background: { ...image } } },
      a.model
    )
    expect(again[0]).toBe(a.model)
    expect(again[1]).toEqual(Cmd.none)
    expect((await stored(a)).board.version).toBe(saved.version)
  })
})

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { describe, expect, it } from 'vitest'
import type { Member } from '../src/domain/board.js'
import { NO_BACKGROUND } from '../src/domain/background.js'
import { BoardId, CardId, ImageId, MemberId } from '../src/domain/ids.js'
import type { SpClient, SpError } from '../src/sharepoint/client.js'
import { SCHEMA } from '../src/sharepoint/schema.js'
import type {
  BoardStore,
  StoreError,
  StoreResult,
} from '../src/store/board-store.port.js'
import {
  MY_CARDS_BOARDS_AT_ONCE,
  openSharePointStore,
  type OpenError,
} from '../src/store/sharepoint-store.js'
import {
  boardStoreContract,
  type ContractOptions,
} from './board-store.contract.js'
import {
  addFile,
  ANN,
  BATCH,
  fakeSite,
  type FakeList,
  type FakeSite,
  type FakeUser,
} from './sharepoint/fake-site.js'

const START = Date.UTC(2026, 11, 8, 12, 0, 0, 300)

/** A fake site with cairn's lists, its library and their fields, on clock `now`. */
const cairnSite = (now: () => number = () => START): FakeSite => {
  const site = fakeSite({ now })
  for (const def of SCHEMA) {
    const list = site.addList(def.title, def.baseTemplate)
    for (const f of def.fields)
      list.fields.push({
        InternalName: f.internalName,
        TypeAsString: f.kind,
        Indexed: f.indexed === true,
      })
  }
  return site
}

const opened = async (client: SpClient): Promise<BoardStore> =>
  (await openSharePointStore(client).run()).fold(
    (error) => {
      throw new Error(`expected a store, got ${JSON.stringify(error)}`)
    },
    (store) => store
  )

const right = async <A>(io: StoreResult<A>): Promise<A> =>
  (await io.run()).fold(
    (error) => {
      throw new Error(`expected Right, got ${JSON.stringify(error)}`)
    },
    (value) => value
  )

const leftOf = <L, A>(result: Either<L, A>): L =>
  result.fold(
    (error) => error,
    (value) => {
      throw new Error(`expected Left, got ${JSON.stringify(value)}`)
    }
  )

const left = async <A>(io: StoreResult<A>): Promise<StoreError> =>
  leftOf(await io.run())

/** The fake's item `id` in list `title`, to change behind the store's back. */
const item = (site: FakeSite, title: string, id: number) => {
  const found = site.lists
    .find((l) => l.Title === title)
    ?.items.find((i) => i.Id === id)
  if (found === undefined) throw new Error(`no item ${id} in ${title}`)
  return found
}

/** The client of `site`, recording the path of every GET. */
const spied = (site: FakeSite) => {
  const gets: string[] = []
  const client: SpClient = {
    ...site.client,
    get: (path) => {
      gets.push(decodeURIComponent(path))
      return site.client.get(path)
    },
  }
  return { client, gets }
}

/** A board with one list and one card. */
const boardWithCard = async (store: BoardStore) => {
  const board = await right(store.createBoard({ title: 'Plans' }))
  const list = await right(
    store.createList({ boardId: board.id, title: 'To do', position: 'V' })
  )
  const card = await right(
    store.createCard({
      boardId: board.id,
      listId: list.id,
      title: 'Draft',
      position: 'V',
    })
  )
  return { board, list, card }
}

/** Bo and Cy, two site users besides Ann. */
const BO: FakeUser = {
  Id: 12,
  Title: 'Bo Park',
  Email: 'bo@example.com',
  LoginName: 'i:0#.w|corp\\bo',
}
const CY: FakeUser = {
  Id: 3,
  Title: 'Cy Diaz',
  Email: 'cy@example.com',
  LoginName: 'i:0#.w|corp\\cy',
}

/** {@link cairnSite} with Bo and Cy as site users too. */
const peopledSite = (now?: () => number): FakeSite => {
  const site = cairnSite(now)
  site.users.push({ ...BO }, { ...CY })
  return site
}

/** Put the contract's images into `site`'s library, as JPGs with ids 1, 2, … */
const withImages = (site: FakeSite, options?: ContractOptions): FakeSite => {
  const library = site.lists.find((l) => l.Title === 'TaskBackgrounds')
  if (library === undefined) throw new Error('no library')
  ;(options?.images ?? []).forEach((image, i) =>
    addFile(site, library, {
      name: `image-${i + 1}.jpg`,
      title: image.title,
      archived: image.archived ?? false,
    })
  )
  return site
}

boardStoreContract('SharePointStore (stopped clock)', async (options) => {
  let t = START
  const site = withImages(
    peopledSite(() => t),
    options
  )
  return { store: await opened(site.client), tick: (ms) => void (t += ms) }
})

boardStoreContract('SharePointStore (ticking clock)', async (options) => {
  let t = START
  const site = withImages(
    peopledSite(() => (t += 700)),
    options
  )
  return { store: await opened(site.client), tick: (ms) => void (t += ms) }
})

describe('openSharePointStore', () => {
  it('reports exactly the missing lists and library', async () => {
    const site = cairnSite()
    site.lists.splice(1, 1)
    site.lists.splice(2, 1)
    const result = await openSharePointStore(site.client).run()
    expect(leftOf(result)).toEqual({
      kind: 'not-set-up',
      missing: ['TaskLists', 'TaskBackgrounds'],
    })
  })

  it('names a missing field by list and display name', async () => {
    const site = cairnSite()
    const boards = site.lists.find((l) => l.Title === 'TaskBoards')
    if (boards === undefined) throw new Error('no boards list')
    boards.fields = boards.fields.filter(
      (f) => f.InternalName !== 'CairnBackground'
    )
    site.lists.splice(3, 1)
    const result = await openSharePointStore(site.client).run()
    expect(leftOf(result)).toEqual({
      kind: 'not-set-up',
      missing: ['TaskBoards › Background', 'TaskBackgrounds'],
    })
  })

  it('is unavailable when a list’s fields can’t be read', async () => {
    const site = cairnSite()
    site.failOn = {
      fragment: "getbytitle('TaskCards')/fields",
      error: { kind: 'network', message: 'offline' },
    }
    const error: OpenError = leftOf(
      await openSharePointStore(site.client).run()
    )
    expect(error.kind).toBe('unavailable')
  })

  it('succeeds when every list, the library and their fields exist', async () => {
    const result = await openSharePointStore(cairnSite().client).run()
    expect(result.isRight()).toBe(true)
  })

  it('is unavailable when SharePoint cannot be reached', async () => {
    const site = cairnSite()
    site.failOn = {
      fragment: '_api/web/lists',
      error: { kind: 'network', message: 'offline' },
    }
    const error: OpenError = leftOf(
      await openSharePointStore(site.client).run()
    )
    expect(error.kind).toBe('unavailable')
  })

  it('sends nothing more after a failed first read, and gives its message', async () => {
    const site = cairnSite()
    site.failOn = {
      fragment: '_api/web/lists?',
      error: { kind: 'http', status: 403, code: null, message: 'denied' },
    }
    const { client, gets } = spied(site)
    expect(leftOf(await openSharePointStore(client).run())).toEqual({
      kind: 'unavailable',
      message: 'SharePoint answered 403: denied',
    })
    expect(gets).toHaveLength(1)
  })

  it('is unavailable, saying what was wrong, when a body is unreadable', async () => {
    const client: SpClient = {
      ...cairnSite().client,
      get: () => AsyncIO.of(Either.right<SpError, unknown>({ value: 'no' })),
    }
    expect(leftOf(await openSharePointStore(client).run())).toEqual({
      kind: 'unavailable',
      message: 'SharePoint sent something unexpected: value: expected array',
    })
  })

  it('starts every field read before any of them finishes', async () => {
    const site = cairnSite()
    const events: string[] = []
    const client: SpClient = {
      ...site.client,
      get: (path) =>
        AsyncIO.from(async () => {
          const isFields = path.includes('/fields')
          if (isFields) events.push('start')
          await new Promise((resolve) => setTimeout(resolve, 1))
          if (isFields) events.push('finish')
          return site.client.get(path).run()
        }),
    }
    expect((await openSharePointStore(client).run()).isRight()).toBe(true)
    expect(events).toEqual([
      ...SCHEMA.map(() => 'start'),
      ...SCHEMA.map(() => 'finish'),
    ])
  })

  it('requests nothing until it is run', async () => {
    const { client, gets } = spied(cairnSite())
    const io = openSharePointStore(client)
    await Promise.resolve()
    expect(gets).toEqual([])
    await io.run()
    expect(gets).toHaveLength(1 + SCHEMA.length)
  })

  it.each([
    ['the first read', '_api/web/lists?'],
    ['a field read', "getbytitle('TaskCards')/fields"],
  ])('rejects when the client throws in %s', async (_, fragment) => {
    const site = cairnSite()
    const bug = new Error('a bug')
    const client: SpClient = {
      ...site.client,
      get: (path) => {
        if (path.includes(fragment)) throw bug
        return site.client.get(path)
      },
    }
    await expect(openSharePointStore(client).run()).rejects.toBe(bug)
  })

  it('gives the first failed field read in schema order, not the first to fail', async () => {
    const site = cairnSite()
    const failed: string[] = []
    const failAfter = (ms: number, message: string) =>
      AsyncIO.from(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms))
        failed.push(message)
        return Either.left<SpError, unknown>({ kind: 'network', message })
      })
    const client: SpClient = {
      ...site.client,
      get: (path) => {
        if (path.includes("getbytitle('TaskBoards')/fields"))
          return failAfter(20, 'boards')
        if (path.includes("getbytitle('TaskCards')/fields"))
          return failAfter(1, 'cards')
        return site.client.get(path)
      },
    }
    expect(leftOf(await openSharePointStore(client).run())).toEqual({
      kind: 'unavailable',
      message: 'SharePoint can’t be reached: boards',
    })
    expect(failed).toEqual(['cards', 'boards'])
  })
})

describe('SharePointStore', () => {
  it('reads the current user with a lowercased email', async () => {
    const store = await opened(cairnSite().client)
    expect(await right(store.currentUser())).toEqual({
      userId: ANN.Id,
      email: 'ann.lee@example.com',
      name: 'Ann Lee',
    })
  })

  it('gives a member with an empty EMail the account name as email', async () => {
    const site = cairnSite()
    site.users.push({
      Id: 12,
      Title: 'Bo Park',
      Email: '',
      LoginName: 'i:0#.w|CORP\\bo',
    })
    const store = await opened(site.client)
    const board = await right(store.createBoard({ title: 'Plans' }))
    const bo: Member = { userId: 12, email: MemberId('x@y.z'), name: 'Bo' }
    const updated = await right(
      store.updateBoard(board.id, { members: [...board.members, bo] })
    )
    expect(updated.members[1]).toEqual({
      userId: 12,
      email: 'corp\\bo',
      name: 'Bo Park',
    })

    site.currentUserId = 12
    const fresh = await opened(site.client)
    expect((await right(fresh.currentUser())).email).toBe('corp\\bo')
  })

  it('lists site users: users only, not hidden, mapped as members, by name', async () => {
    const site = cairnSite()
    site.users.push(
      {
        Id: 12,
        Title: 'Bo Park',
        Email: '',
        LoginName: 'i:0#.w|CORP\\bo',
      },
      {
        Id: 3,
        Title: 'Al Cruz',
        Email: 'Al.Cruz@Example.com',
        LoginName: 'i:0#.w|corp\\al',
      },
      {
        Id: 1073741823,
        Title: 'System Account',
        Email: '',
        LoginName: 'SHAREPOINT\\system',
        IsHiddenInUI: true,
      },
      {
        Id: 40,
        Title: 'Plans Members',
        Email: '',
        LoginName: 'Plans Members',
        PrincipalType: 8,
      }
    )
    const { client, gets } = spied(site)
    const store = await opened(client)
    expect(await right(store.siteUsers())).toEqual([
      { userId: 3, email: 'al.cruz@example.com', name: 'Al Cruz' },
      { userId: ANN.Id, email: 'ann.lee@example.com', name: 'Ann Lee' },
      { userId: 12, email: 'corp\\bo', name: 'Bo Park' },
    ])
    expect(gets).toContain(
      '_api/web/siteusers?$filter=PrincipalType eq 1 and IsHiddenInUI eq false&$select=Id,Title,Email,LoginName&$top=5000'
    )
  })

  it("reads a null description as '' and a null or empty due as null", async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, card } = await boardWithCard(store)
    item(site, 'TaskBoards', board.id)['CairnDescription'] = null
    Object.assign(item(site, 'TaskCards', card.id), {
      CairnDescription: null,
      CairnDue: null,
    })
    let loaded = await right(store.loadBoard(board.id))
    expect(loaded.board.description).toBe('')
    expect(loaded.cards[0]).toMatchObject({ description: '', due: null })

    item(site, 'TaskCards', card.id)['CairnDue'] = ''
    loaded = await right(store.loadBoard(board.id))
    expect(loaded.cards[0]?.due).toBe(null)
  })

  it('sends only the fields a patch names, with person and lookup fields as ids', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, card } = await boardWithCard(store)
    const other = await right(
      store.createList({ boardId: board.id, title: 'Done', position: 'k' })
    )
    const user = await right(store.currentUser())
    const lastWrite = () => site.writes[site.writes.length - 1]

    await right(
      store.updateCard(card.id, { listId: other.id, assignees: [user] })
    )
    expect(lastWrite()).toEqual({
      path: `_api/web/lists/getbytitle('TaskCards')/items(${card.id})`,
      body: { CairnListId: other.id, CairnAssigneesId: [ANN.Id] },
      verbose: false,
      method: 'MERGE',
    })

    const due = await right(store.updateCard(card.id, { due: '2027-01-15' }))
    expect(due.due).toBe('2027-01-15')
    await right(store.updateCard(card.id, { due: null }))
    expect(lastWrite()?.body).toEqual({ CairnDue: null })

    await right(store.updateBoard(board.id, { members: [user] }))
    expect(lastWrite()?.body).toEqual({ CairnMembersId: [ANN.Id] })

    const moved = await right(store.loadBoard(board.id))
    expect(moved.cards[0]).toMatchObject({
      listId: other.id,
      assignees: [user],
      due: null,
    })
  })

  it('creates a board with the current user as its member', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    await right(store.createBoard({ title: 'Plans' }))
    expect(site.writes[0]).toMatchObject({
      path: "_api/web/lists/getbytitle('TaskBoards')/items",
      body: {
        Title: 'Plans',
        CairnDescription: '',
        CairnMembersId: [ANN.Id],
        CairnArchived: false,
      },
      method: undefined,
    })
  })

  it('returns two writes in the same second from a cursor taken between them', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, card } = await boardWithCard(store)
    const second = await right(
      store.createCard({
        boardId: board.id,
        listId: card.listId,
        title: 'Other',
        position: 'k',
      })
    )
    const first = await right(store.updateCard(card.id, { title: 'A' }))
    const next = await right(store.updateCard(second.id, { title: 'B' }))
    expect(next.modified).toBe(first.modified)

    const changes = await right(store.changesSince(board.id, first.modified))
    expect(changes.cards).toContainEqual(first)
    expect(changes.cards).toContainEqual(next)
  })

  it('asks for changes 5 seconds behind the cursor, on the board', async () => {
    const site = cairnSite()
    const { client, gets } = spied(site)
    const store = await opened(client)
    const { board } = await boardWithCard(store)
    gets.length = 0
    await right(store.changesSince(board.id, '2026-12-08T12:00:07.250Z'))
    const filter = `$filter=CairnBoardId eq ${board.id} and Modified ge datetime'2026-12-08T12:00:02Z'`
    expect(gets.filter((g) => g.includes(filter))).toHaveLength(2)
  })

  it('leaves an unchanged board out of changesSince', async () => {
    let t = START
    const site = cairnSite(() => t)
    const store = await opened(site.client)
    const { board, card } = await boardWithCard(store)
    t += 60_000
    const edited = await right(store.updateCard(card.id, { title: 'Later' }))
    const changes = await right(store.changesSince(board.id, edited.modified))
    expect(changes.board).toBe(null)
    expect(changes.lists).toEqual([])
    expect(changes.cards).toEqual([edited])
  })

  it('follows odata.nextLink across pages', async () => {
    const site = cairnSite()
    const { client, gets } = spied(site)
    const store = await opened(client)
    const { board, list } = await boardWithCard(store)
    for (const position of ['k', 'n', 'q', 't'])
      await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: position,
          position,
        })
      )
    await right(store.createBoard({ title: 'Second' }))
    await right(store.createBoard({ title: 'Third' }))
    site.pageLimit = 2
    gets.length = 0

    const loaded = await right(store.loadBoard(board.id))
    expect(loaded.cards.map((c) => c.id)).toEqual([1, 2, 3, 4, 5])
    expect(gets.filter((g) => g.includes('$skiptoken'))).toHaveLength(2)
    expect(await right(store.listBoards())).toHaveLength(3)
  })

  it('makes a 404 not-found for the entity and id asked about', async () => {
    const store = await opened(cairnSite().client)
    expect(await left(store.updateCard(CardId(42), { title: 'x' }))).toEqual({
      kind: 'not-found',
      entity: 'card',
      id: 42,
    })
    expect(await left(store.loadBoard(BoardId(43)))).toEqual({
      kind: 'not-found',
      entity: 'board',
      id: 43,
    })
  })

  it('makes a network failure unavailable', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board } = await boardWithCard(store)
    site.failOn = {
      fragment: 'TaskCards',
      error: { kind: 'network', message: 'offline' },
    }
    const error = await left(store.loadBoard(board.id))
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(error.kind === 'unavailable' && error.message).toContain('offline')
  })

  it('reads a card with nobody assigned, which SharePoint sends without the expansion', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, card } = await boardWithCard(store)
    expect(card.assignees).toEqual([])
    const loaded = await right(store.loadBoard(board.id))
    expect(loaded.cards[0]?.assignees).toEqual([])
  })

  it('refuses assignee ids that come without their expansion', async () => {
    const site = cairnSite()
    const user = await right((await opened(site.client)).currentUser())
    const client: SpClient = {
      ...site.client,
      get: (path) =>
        AsyncIO.from(async () =>
          (await site.client.get(path).run()).map((body) => {
            const item = body as Record<string, unknown>
            if (Array.isArray(item['CairnAssignees'])) {
              delete item['CairnAssignees']
              item['CairnAssigneesId'] = [user.userId]
            }
            return item
          })
        ),
    }
    const store = await opened(client)
    const { card } = await boardWithCard(await opened(site.client))
    const error = await left(store.updateCard(card.id, { assignees: [user] }))
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(error.kind === 'unavailable' && error.message).toContain(
      'CairnAssigneesId'
    )
  })

  it('makes a decode failure unavailable, not a rejection', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, list } = await boardWithCard(store)
    delete item(site, 'TaskLists', list.id)['CairnPosition']
    const error = await left(store.loadBoard(board.id))
    expect(error).toMatchObject({ kind: 'unavailable' })
    expect(error.kind === 'unavailable' && error.message).toContain(
      'CairnPosition'
    )
  })

  it('reads version from owshiddenversion after a create, after a MERGE and in changesSince', async () => {
    const site = cairnSite()
    const { client, gets } = spied(site)
    const store = await opened(client)
    const { board, list, card } = await boardWithCard(store)
    expect([board.version, list.version, card.version]).toEqual([1, 1, 1])
    const itemReads = gets.filter((g) => g.includes('/items'))
    expect(itemReads.length).toBeGreaterThan(0)
    for (const g of itemReads) expect(g).toContain('owshiddenversion')

    item(site, 'TaskCards', card.id).owshiddenversion = 41
    const edited = await right(store.updateCard(card.id, { title: 'Next' }))
    expect(edited.version).toBe(42)
    const renamed = await right(store.updateList(list.id, { title: 'Doing' }))
    expect(renamed.version).toBe(2)

    const changes = await right(store.changesSince(board.id, board.modified))
    expect(changes.cards).toEqual([edited])
    expect(changes.lists).toEqual([renamed])
    expect(changes.board?.version).toBe(1)
  })

  it('makes an item without a positive owshiddenversion a decode failure', async () => {
    for (const bad of [undefined, null, 0, 1.5, '3']) {
      const site = cairnSite()
      const store = await opened(site.client)
      const { board, card } = await boardWithCard(store)
      const stored = item(site, 'TaskCards', card.id)
      if (bad === undefined) Reflect.deleteProperty(stored, 'owshiddenversion')
      else Object.assign(stored, { owshiddenversion: bad })
      const error = await left(store.loadBoard(board.id))
      expect(error).toMatchObject({ kind: 'unavailable' })
      expect(error.kind === 'unavailable' && error.message).toContain(
        'owshiddenversion'
      )
    }
  })

  it('refuses a due date that is not a real date before writing', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { card } = await boardWithCard(store)
    const writes = site.writes.length
    expect(
      await left(store.updateCard(card.id, { due: '2027-02-30' }))
    ).toMatchObject({ kind: 'invalid' })
    expect(site.writes).toHaveLength(writes)
  })

  it('sends setPositions as one $batch of MERGEs naming the entity type', async () => {
    const site = cairnSite()
    const { client, gets } = spied(site)
    const store = await opened(client)
    const { board, list, card } = await boardWithCard(store)
    const other = await right(
      store.createList({ boardId: board.id, title: 'Done', position: 'k' })
    )
    const writes = site.writes.length
    const result = await right(
      store.setPositions(board.id, {
        lists: [{ id: list.id, position: 'U' }],
        cards: [{ id: card.id, position: 'G', listId: other.id }],
      })
    )
    expect(site.writes.slice(writes)).toEqual([
      {
        path: BATCH,
        body: [
          {
            path: `_api/web/lists/getbytitle('TaskLists')/items(${list.id})`,
            entityType: 'SP.Data.TaskListsListItem',
            body: { CairnPosition: 'U' },
          },
          {
            path: `_api/web/lists/getbytitle('TaskCards')/items(${card.id})`,
            entityType: 'SP.Data.TaskCardsListItem',
            body: { CairnListId: other.id, CairnPosition: 'G' },
          },
        ],
        verbose: true,
        method: undefined,
      },
    ])
    expect(result.cards[0]).toMatchObject({ listId: other.id, position: 'G' })

    // The entity types are read once, then cached.
    await right(
      store.setPositions(board.id, {
        lists: [{ id: list.id, position: 'W' }],
        cards: [{ id: card.id, position: 'H' }],
      })
    )
    expect(
      gets.filter((g) => g.includes('ListItemEntityTypeFullName'))
    ).toHaveLength(2)
  })

  it('makes a failed $batch part a Left, keeping the parts before it', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board, list, card } = await boardWithCard(store)
    site.failOn = {
      fragment: `TaskCards')/items(${card.id})`,
      error: { kind: 'http', status: 500, code: null, message: 'boom' },
    }
    expect(
      await left(
        store.setPositions(board.id, {
          lists: [{ id: list.id, position: 'U' }],
          cards: [{ id: card.id, position: 'G' }],
        })
      )
    ).toMatchObject({ kind: 'unavailable' })
    site.failOn = null
    const loaded = await right(store.loadBoard(board.id))
    expect(loaded.lists[0]?.position).toBe('U')
    expect(loaded.cards[0]?.position).toBe('V')
  })

  describe('removing a member', () => {
    /** A board whose members are Ann, Bo and Cy, with three cards. */
    const peopledBoard = async () => {
      const site = peopledSite()
      const store = await opened(site.client)
      const users = await right(store.siteUsers())
      const person = (id: number) => {
        const found = users.find((u) => u.userId === id)
        if (found === undefined) throw new Error(`no user ${id}`)
        return found
      }
      const [ann, bo, cy] = [person(ANN.Id), person(BO.Id), person(CY.Id)]
      const { board, list, card } = await boardWithCard(store)
      await right(store.updateBoard(board.id, { members: [ann, bo, cy] }))
      const more = async (title: string, position: string) =>
        right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title,
            position,
          })
        )
      const annOnly = await more('Ann only', 'k')
      const boArchived = await more('Bo archived', 'O')
      await right(store.updateCard(card.id, { assignees: [bo, cy] }))
      await right(store.updateCard(annOnly.id, { assignees: [ann] }))
      await right(store.updateCard(boArchived.id, { assignees: [bo] }))
      await right(store.updateCard(boArchived.id, { archived: true }))
      return { site, store, ann, bo, cy, board, card, annOnly, boArchived }
    }

    const cardPath = (id: number) =>
      `_api/web/lists/getbytitle('TaskCards')/items(${id})`

    it('sends one $batch with only the changed cards, then MERGEs the board', async () => {
      const { site, store, ann, cy, board, card, boArchived } =
        await peopledBoard()
      const writes = site.writes.length
      await right(store.updateBoard(board.id, { members: [ann, cy] }))
      expect(site.writes.slice(writes)).toEqual([
        {
          path: BATCH,
          body: [
            {
              path: cardPath(card.id),
              entityType: 'SP.Data.TaskCardsListItem',
              body: { CairnAssigneesId: { results: [CY.Id] } },
            },
            {
              path: cardPath(boArchived.id),
              entityType: 'SP.Data.TaskCardsListItem',
              body: { CairnAssigneesId: { results: [] } },
            },
          ],
          verbose: true,
          method: undefined,
        },
        {
          path: `_api/web/lists/getbytitle('TaskBoards')/items(${board.id})`,
          body: { CairnMembersId: [ANN.Id, CY.Id] },
          verbose: false,
          method: 'MERGE',
        },
      ])
    })

    it('sends no $batch when the removed member has no cards', async () => {
      const { site, store, ann, bo, cy, board, card } = await peopledBoard()
      await right(store.updateCard(card.id, { assignees: [cy] }))
      await right(store.updateCard(card.id, { assignees: [bo] }))
      // Cy is now on no card.
      const writes = site.writes.length
      await right(store.updateBoard(board.id, { members: [ann, bo] }))
      expect(site.writes.slice(writes).map((w) => w.path)).toEqual([
        `_api/web/lists/getbytitle('TaskBoards')/items(${board.id})`,
      ])
    })

    it('leaves the board unchanged and returns a Left when a batch part fails', async () => {
      const { site, store, ann, cy, board, boArchived } = await peopledBoard()
      const before = await right(store.loadBoard(board.id))
      site.failOn = {
        fragment: `TaskCards')/items(${boArchived.id})`,
        error: { kind: 'http', status: 500, code: null, message: 'boom' },
      }
      expect(
        await left(store.updateBoard(board.id, { members: [ann, cy] }))
      ).toMatchObject({ kind: 'unavailable' })
      site.failOn = null
      expect((await right(store.loadBoard(board.id))).board).toEqual(
        before.board
      )
    })

    it('keeps an ex-member already assigned, but refuses adding a non-member', async () => {
      const { site, store, ann, bo, cy, board, annOnly } = await peopledBoard()
      await right(store.updateBoard(board.id, { members: [ann] }))
      // Written before the rules: Bo is still on a card, as an ex-member.
      item(site, 'TaskCards', annOnly.id)['CairnAssigneesId'] = [ANN.Id, BO.Id]
      const kept = await right(
        store.updateCard(annOnly.id, { assignees: [bo] })
      )
      expect(kept.assignees.map((m) => m.userId)).toEqual([BO.Id])
      const writes = site.writes.length
      expect(
        await left(store.updateCard(annOnly.id, { assignees: [bo, cy] }))
      ).toEqual({
        kind: 'invalid',
        message: 'Only board members can be assigned',
      })
      expect(site.writes).toHaveLength(writes)
    })
  })
})

describe('myCards', () => {
  /**
   * The client of `site`, where every GET waits a moment before it answers,
   * recording each path and the most GETs ever in flight at once.
   */
  const slow = (site: FakeSite) => {
    const gets: string[] = []
    const seen = { inFlight: 0, most: 0 }
    const client: SpClient = {
      ...site.client,
      get: (path) =>
        AsyncIO.from(async () => {
          gets.push(decodeURIComponent(path))
          seen.inFlight += 1
          seen.most = Math.max(seen.most, seen.inFlight)
          await new Promise((resolve) => setTimeout(resolve, 1))
          try {
            return await site.client.get(path).run()
          } finally {
            seen.inFlight -= 1
          }
        }),
    }
    return { client, gets, seen }
  }

  /** Six boards, each with a list and a card assigned to Ann, and one archived board. */
  const sixBoards = async (store: BoardStore) => {
    const ann = await right(store.currentUser())
    const ids: number[] = []
    for (let i = 0; i < 7; i++) {
      const { board, card } = await boardWithCard(store)
      await right(store.updateCard(card.id, { assignees: [ann] }))
      ids.push(board.id)
    }
    const archived = ids.pop()!
    await right(store.updateBoard(BoardId(archived), { archived: true }))
    return { open: ids, archived }
  }

  it('reads each unarchived board with the indexed board queries only, never an assignee filter', async () => {
    const site = cairnSite()
    const { client, gets } = slow(site)
    const store = await opened(client)
    const { open, archived } = await sixBoards(store)
    gets.length = 0
    expect(await right(store.myCards())).toHaveLength(open.length)

    const items = gets.filter((g) => g.includes('/items'))
    expect(
      items.filter((g) => g.includes("getbytitle('TaskBoards')"))
    ).toHaveLength(1)
    expect(
      items.some(
        (g) => g.includes('$filter') && g.includes("getbytitle('TaskBoards')")
      )
    ).toBe(false)
    for (const title of ['TaskLists', 'TaskCards'])
      expect(
        items
          .filter((g) => g.includes(`getbytitle('${title}')`))
          .map((g) => /\$filter=([^&]*)/.exec(g)?.[1])
          .sort()
      ).toEqual(open.map((id) => `CairnBoardId eq ${id}`).sort())
    const filters = gets.map((g) => /\$filter=([^&]*)/.exec(g)?.[1] ?? '')
    expect(filters.some((f) => f.includes('Assignees'))).toBe(false)
    expect(gets.some((g) => g.includes(`CairnBoardId eq ${archived}`))).toBe(
      false
    )
  })

  it(`has at most ${MY_CARDS_BOARDS_AT_ONCE} boards in flight`, async () => {
    const site = cairnSite()
    const { client, seen } = slow(site)
    const store = await opened(client)
    await sixBoards(store)
    seen.most = 0
    await right(store.myCards())
    expect(seen.most).toBe(MY_CARDS_BOARDS_AT_ONCE)
  })

  it('fails as a whole when one board’s read fails', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    await sixBoards(store)
    site.failOn = {
      fragment: "getbytitle('TaskCards')",
      error: { kind: 'network', message: 'offline' },
    }
    expect((await left(store.myCards())).kind).toBe('unavailable')
  })
})

describe('board backgrounds', () => {
  it('writes a background as text, reads it back, and reads anything malformed or missing as none', async () => {
    const site = cairnSite()
    const store = await opened(site.client)
    const { board } = await boardWithCard(store)
    expect(board.background).toEqual(NO_BACKGROUND)

    const saved = await right(
      store.updateBoard(board.id, {
        background: { kind: 'image', id: ImageId(4) },
      })
    )
    expect(site.writes[site.writes.length - 1]?.body).toEqual({
      CairnBackground: 'image:4',
    })
    expect(saved.background).toEqual({ kind: 'image', id: ImageId(4) })

    await right(store.updateBoard(board.id, { background: NO_BACKGROUND }))
    expect(site.writes[site.writes.length - 1]?.body).toEqual({
      CairnBackground: '',
    })

    for (const stored of ['photo:x', 'color:nope', null, 42]) {
      item(site, 'TaskBoards', board.id)['CairnBackground'] = stored
      expect((await right(store.loadBoard(board.id))).board.background).toEqual(
        NO_BACKGROUND
      )
    }
    delete item(site, 'TaskBoards', board.id)['CairnBackground']
    expect((await right(store.listBoards()))[0]?.background).toEqual(
      NO_BACKGROUND
    )
  })
})

describe('backgrounds', () => {
  /** A site with the files `add` puts into its library, and its open store. */
  const withFiles = async (
    add: (library: FakeList, site: FakeSite) => void
  ) => {
    const site = cairnSite()
    const library = site.lists.find((l) => l.Title === 'TaskBackgrounds')
    if (library === undefined) throw new Error('no library')
    add(library, site)
    const { client, gets } = spied(site)
    return { site, store: await opened(client), gets }
  }

  it('reads the library in one request of unarchived files', async () => {
    const { store, gets } = await withFiles((library, site) => {
      addFile(site, library, { name: 'a.jpg', title: 'A' })
    })
    gets.length = 0
    await right(store.backgrounds())
    expect(gets).toEqual([
      "_api/web/lists/getbytitle('TaskBackgrounds')/items?$select=Id,Title,FileRef,FileLeafRef,File_x0020_Type,File/Length,owshiddenversion,CairnCredit,ThumbnailExists,EncodedAbsThumbnailUrl,EncodedAbsWebImgUrl&$expand=File&$filter=FSObjType eq 0 and CairnArchived ne 1&$top=500",
    ])
  })

  it('builds absolute URLs with ?v=, using the copies when SharePoint has made them', async () => {
    const { store } = await withFiles((library, site) => {
      const harbour = addFile(site, library, {
        name: 'harbour at dusk.jpg',
        title: 'Harbour at dusk',
        credit: ' Ann ',
        length: '30627',
      })
      harbour.owshiddenversion = 3
      addFile(site, library, {
        name: 'plain.png',
        title: 'Plain',
        thumbnails: false,
      })
    })
    expect(await right(store.backgrounds())).toEqual([
      {
        id: ImageId(1),
        title: 'Harbour at dusk',
        url: 'https://sp.example.com/sites/dev/TaskBackgrounds/harbour%20at%20dusk.jpg?v=3',
        thumbUrl:
          'https://sp.example.com/sites/dev/TaskBackgrounds/_t/harbour%20at%20dusk_jpg.jpg?v=3',
        pickerUrl:
          'https://sp.example.com/sites/dev/TaskBackgrounds/_w/harbour%20at%20dusk_jpg.jpg?v=3',
        credit: 'Ann',
        bytes: 30627,
        version: 3,
      },
      {
        id: ImageId(2),
        title: 'Plain',
        url: 'https://sp.example.com/sites/dev/TaskBackgrounds/plain.png?v=1',
        thumbUrl:
          'https://sp.example.com/sites/dev/TaskBackgrounds/plain.png?v=1',
        pickerUrl:
          'https://sp.example.com/sites/dev/TaskBackgrounds/plain.png?v=1',
        credit: '',
        bytes: 1000,
        version: 1,
      },
    ])
  })

  it('keeps JPG and PNG in any case, ignores other types and archived files, and sorts by title', async () => {
    const { store } = await withFiles((library, site) => {
      addFile(site, library, { name: 'zebra.JPG', title: 'zebra' })
      addFile(site, library, { name: 'drawing.svg', title: 'Drawing' })
      addFile(site, library, { name: 'photo.webp', title: 'Photo' })
      addFile(site, library, { name: 'notes.txt', title: 'Notes' })
      addFile(site, library, { name: 'Apple.PNG', title: null })
      addFile(site, library, { name: 'old.jpeg', title: 'Old', archived: true })
      addFile(site, library, { name: 'banana.jpeg', title: '  ' })
    })
    const images = await right(store.backgrounds())
    expect(images.map((i) => [i.id, i.title])).toEqual([
      [ImageId(5), 'Apple'],
      [ImageId(7), 'banana'],
      [ImageId(1), 'zebra'],
    ])
  })

  it('makes an unreadable file size unavailable, not a rejection', async () => {
    const { store } = await withFiles((library, site) => {
      addFile(site, library, { name: 'a.jpg', length: 'big' })
    })
    expect((await left(store.backgrounds())).kind).toBe('unavailable')
  })

  it('links to the library under the web', async () => {
    const store = await opened(cairnSite().client)
    expect(store.backgroundsLibraryUrl()).toBe(
      'https://sp.example.com/sites/dev/TaskBackgrounds'
    )
  })
})

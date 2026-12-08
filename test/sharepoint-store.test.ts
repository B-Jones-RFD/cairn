import { AsyncIO, type Either } from '@b-jones-rfd/func-help'
import { describe, expect, it } from 'vitest'
import type { Member } from '../src/domain/board.js'
import { BoardId, CardId, MemberId } from '../src/domain/ids.js'
import type { SpClient } from '../src/sharepoint/client.js'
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
import { boardStoreContract } from './board-store.contract.js'
import {
  ANN,
  BATCH,
  fakeSite,
  type FakeSite,
  type FakeUser,
} from './sharepoint/fake-site.js'

const START = Date.UTC(2026, 11, 8, 12, 0, 0, 300)

/** A fake site with cairn's three lists, on clock `now`. */
const cairnSite = (now: () => number = () => START): FakeSite => {
  const site = fakeSite({ now })
  for (const list of SCHEMA) site.addList(list.title)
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

boardStoreContract('SharePointStore (stopped clock)', async () => {
  let t = START
  const site = peopledSite(() => t)
  return { store: await opened(site.client), tick: (ms) => void (t += ms) }
})

boardStoreContract('SharePointStore (ticking clock)', async () => {
  let t = START
  const site = peopledSite(() => (t += 700))
  return { store: await opened(site.client), tick: (ms) => void (t += ms) }
})

describe('openSharePointStore', () => {
  it('reports exactly the missing lists', async () => {
    const site = fakeSite()
    site.addList('CairnBoards')
    const result = await openSharePointStore(site.client).run()
    expect(leftOf(result)).toEqual({
      kind: 'not-set-up',
      missing: ['CairnLists', 'CairnCards'],
    })
  })

  it('succeeds when all three lists exist', async () => {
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
    item(site, 'CairnBoards', board.id)['CairnDescription'] = null
    Object.assign(item(site, 'CairnCards', card.id), {
      CairnDescription: null,
      CairnDue: null,
    })
    let loaded = await right(store.loadBoard(board.id))
    expect(loaded.board.description).toBe('')
    expect(loaded.cards[0]).toMatchObject({ description: '', due: null })

    item(site, 'CairnCards', card.id)['CairnDue'] = ''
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
      path: `_api/web/lists/getbytitle('CairnCards')/items(${card.id})`,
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
      path: "_api/web/lists/getbytitle('CairnBoards')/items",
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
      fragment: 'CairnCards',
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
    delete item(site, 'CairnLists', list.id)['CairnPosition']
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

    item(site, 'CairnCards', card.id).owshiddenversion = 41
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
      const stored = item(site, 'CairnCards', card.id)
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
            path: `_api/web/lists/getbytitle('CairnLists')/items(${list.id})`,
            entityType: 'SP.Data.CairnListsListItem',
            body: { CairnPosition: 'U' },
          },
          {
            path: `_api/web/lists/getbytitle('CairnCards')/items(${card.id})`,
            entityType: 'SP.Data.CairnCardsListItem',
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
      fragment: `CairnCards')/items(${card.id})`,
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
      `_api/web/lists/getbytitle('CairnCards')/items(${id})`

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
              entityType: 'SP.Data.CairnCardsListItem',
              body: { CairnAssigneesId: { results: [CY.Id] } },
            },
            {
              path: cardPath(boArchived.id),
              entityType: 'SP.Data.CairnCardsListItem',
              body: { CairnAssigneesId: { results: [] } },
            },
          ],
          verbose: true,
          method: undefined,
        },
        {
          path: `_api/web/lists/getbytitle('CairnBoards')/items(${board.id})`,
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
        `_api/web/lists/getbytitle('CairnBoards')/items(${board.id})`,
      ])
    })

    it('leaves the board unchanged and returns a Left when a batch part fails', async () => {
      const { site, store, ann, cy, board, boArchived } = await peopledBoard()
      const before = await right(store.loadBoard(board.id))
      site.failOn = {
        fragment: `CairnCards')/items(${boArchived.id})`,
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
      item(site, 'CairnCards', annOnly.id)['CairnAssigneesId'] = [ANN.Id, BO.Id]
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
      items.filter((g) => g.includes("getbytitle('CairnBoards')"))
    ).toHaveLength(1)
    expect(
      items.some(
        (g) => g.includes('$filter') && g.includes("getbytitle('CairnBoards')")
      )
    ).toBe(false)
    for (const title of ['CairnLists', 'CairnCards'])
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
      fragment: "getbytitle('CairnCards')",
      error: { kind: 'network', message: 'offline' },
    }
    expect((await left(store.myCards())).kind).toBe('unavailable')
  })
})

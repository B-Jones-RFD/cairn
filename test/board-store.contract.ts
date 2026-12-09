/**
 * The contract every {@link BoardStore} adapter must pass. Each adapter's test
 * file calls {@link boardStoreContract} with a factory for a fresh, empty
 * store and a way to move its clock on; `memory-store.test.ts` runs it
 * against `MemoryStore`, `sharepoint-store.test.ts` against `SharePointStore`
 * over a fake site.
 *
 * Timestamps follow SharePoint's: `modified` may have whole-second
 * resolution, so two writes can share a time. The rule is that `modified`
 * never goes back, and that `changesSince` returns everything changed after
 * the cursor, possibly with repeats, but never an older version than one it
 * returned before.
 *
 * The store needs at least two site users besides the current one, for the
 * member and assignee rules. Asked for `images`, the factory gives the store
 * those background images, with item IDs 1, 2, … in the order given.
 *
 * Versions order copies of an item instead: a new entity has a `version` of
 * at least 1, each update returns a strictly higher one than the copy it
 * updated, and `changesSince` never returns a lower version of an item than
 * one it returned before.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import { NO_BACKGROUND } from '../src/domain/background.js'
import type { Board, CardList, Member } from '../src/domain/board.js'
import { BoardId, CardId, ImageId, ListId } from '../src/domain/ids.js'
import type {
  BoardChanges,
  BoardStore,
  StoreError,
  StoreResult,
} from '../src/store/board-store.port.js'

/** An id no store will have handed out in a test. */
const MISSING = 999_999

const later = (a: string, b: string): boolean => Date.parse(a) > Date.parse(b)

/** Run a call and return its `Right`, failing the test on a `Left`. */
const right = async <A>(io: StoreResult<A>): Promise<A> =>
  (await io.run()).fold(
    (error) => {
      throw new Error(`expected Right, got ${JSON.stringify(error)}`)
    },
    (value) => value
  )

/** Run a call and return its `Left`, failing the test on a `Right`. */
const left = async <A>(io: StoreResult<A>): Promise<StoreError> =>
  (await io.run()).fold(
    (error) => error,
    (value) => {
      throw new Error(`expected Left, got ${JSON.stringify(value)}`)
    }
  )

const notEarlier = (a: string, b: string): boolean =>
  Date.parse(a) >= Date.parse(b)

const userIds = (people: readonly { readonly userId: number }[]) =>
  people.map((p) => p.userId)

/** A fresh, empty store under test, and its clock. */
export type ContractStore = {
  readonly store: BoardStore
  /** Move the store's clock on by `ms`, so later writes land in a later second. */
  readonly tick: (ms: number) => void
}

/** A background image for a contract store: its title, and whether it is archived. */
export type ContractImage = {
  readonly title: string
  readonly archived?: boolean
}

/** What a contract store starts with besides its users. */
export type ContractOptions = {
  /** The site's background images, with item IDs 1, 2, … in this order. */
  readonly images?: readonly ContractImage[]
}

/** Register the contract tests for the adapter `name`. */
export const boardStoreContract = (
  name: string,
  makeStore: (
    options?: ContractOptions
  ) => ContractStore | Promise<ContractStore>
): void => {
  describe(`BoardStore contract: ${name}`, () => {
    let store: BoardStore
    let tick: (ms: number) => void
    beforeEach(async () => {
      ;({ store, tick } = await makeStore())
    })

    /** A board with one list, ready for cards. */
    const boardWithList = async () => {
      const board = await right(store.createBoard({ title: 'Plans' }))
      const list = await right(
        store.createList({ boardId: board.id, title: 'To do', position: 'V' })
      )
      return { board, list }
    }

    const newestOf = (board: Board, lists: readonly CardList[]) =>
      [board.modified, ...lists.map((l) => l.modified)].reduce((a, b) =>
        later(b, a) ? b : a
      )

    it('makes the creating user the first member', async () => {
      const user = await right(store.currentUser())
      const board = await right(
        store.createBoard({ title: 'Plans', description: 'Q2' })
      )
      expect(board.members[0]).toEqual(user)
      expect(board).toMatchObject({
        title: 'Plans',
        description: 'Q2',
        archived: false,
      })
    })

    it('lists site users, the current user included', async () => {
      const user = await right(store.currentUser())
      const users = await right(store.siteUsers())
      expect(users).toContainEqual(user)
      for (const u of users) {
        expect(Number.isSafeInteger(u.userId)).toBe(true)
        expect(u.email).not.toBe('')
        expect(typeof u.name).toBe('string')
      }
    })

    it('returns created entities from listBoards and loadBoard, with server ids and modified', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Book room',
          position: 'V',
        })
      )
      for (const entity of [board, list, card]) {
        expect(Number.isSafeInteger(entity.id) && entity.id > 0).toBe(true)
        expect(Number.isNaN(Date.parse(entity.modified))).toBe(false)
      }
      expect(card).toMatchObject({
        boardId: board.id,
        listId: list.id,
        title: 'Book room',
        position: 'V',
        description: '',
        assignees: [],
        due: null,
        archived: false,
      })

      expect(await right(store.listBoards())).toContainEqual(board)
      const loaded = await right(store.loadBoard(board.id))
      expect(loaded.board).toEqual(board)
      expect(loaded.lists).toEqual([list])
      expect(loaded.cards).toEqual([card])
    })

    it('gives each new entity its own id', async () => {
      const { board } = await boardWithList()
      const second = await right(
        store.createList({ boardId: board.id, title: 'Done', position: 'k' })
      )
      const lists = (await right(store.loadBoard(board.id))).lists
      expect(new Set(lists.map((l) => l.id)).size).toBe(2)
      expect(lists.map((l) => l.id)).toContain(second.id)
    })

    it('keeps boards apart', async () => {
      const a = await boardWithList()
      const b = await right(store.createBoard({ title: 'Other' }))
      const loaded = await right(store.loadBoard(b.id))
      expect(loaded).toEqual({ board: b, lists: [], cards: [] })
      expect((await right(store.loadBoard(a.board.id))).lists).toEqual([a.list])
    })

    it('changes only the fields a patch names', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      const other = await right(
        store.createList({ boardId: board.id, title: 'Done', position: 'k' })
      )

      const b = await right(store.updateBoard(board.id, { description: 'New' }))
      expect(b).toEqual({
        ...board,
        description: 'New',
        modified: b.modified,
        version: b.version,
      })

      const l = await right(store.updateList(list.id, { title: 'Doing' }))
      expect(l).toEqual({
        ...list,
        title: 'Doing',
        modified: l.modified,
        version: l.version,
      })

      const c = await right(
        store.updateCard(card.id, { listId: other.id, due: '2027-01-15' })
      )
      expect(c).toEqual({
        ...card,
        listId: other.id,
        due: '2027-01-15',
        modified: c.modified,
        version: c.version,
      })

      const archived = await right(
        store.updateCard(card.id, { archived: true })
      )
      expect(archived).toEqual({
        ...c,
        archived: true,
        modified: archived.modified,
        version: archived.version,
      })

      const loaded = await right(store.loadBoard(board.id))
      expect(loaded.board).toEqual(b)
      expect(loaded.lists).toContainEqual(l)
      expect(loaded.cards).toEqual([archived])
    })

    it('never moves modified back', async () => {
      const { board, list } = await boardWithList()
      expect(later(board.modified, list.modified)).toBe(false)
      let previous = list
      for (const title of ['One', 'Two', 'Three']) {
        const next = await right(store.updateList(list.id, { title }))
        expect(notEarlier(next.modified, previous.modified)).toBe(true)
        previous = next
        tick(400)
      }
      const b = await right(store.updateBoard(board.id, { title: 'Renamed' }))
      expect(notEarlier(b.modified, board.modified)).toBe(true)
    })

    it('gives every new entity a version of at least 1', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      for (const v of [board.version, list.version, card.version]) {
        expect(Number.isInteger(v)).toBe(true)
        expect(v).toBeGreaterThanOrEqual(1)
      }
      const loaded = await right(store.loadBoard(board.id))
      expect(loaded.board.version).toBe(board.version)
      expect(loaded.lists).toEqual([list])
      expect(loaded.cards).toEqual([card])
    })

    it('raises the version on every update, even within one second', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      // No tick: every write here lands in the same second.
      let b = board
      let l = list
      let c = card
      for (const title of ['One', 'Two', 'Three']) {
        const nb = await right(store.updateBoard(board.id, { title }))
        const nl = await right(store.updateList(list.id, { title }))
        const nc = await right(store.updateCard(card.id, { title }))
        expect(nb.version).toBeGreaterThan(b.version)
        expect(nl.version).toBeGreaterThan(l.version)
        expect(nc.version).toBeGreaterThan(c.version)
        ;[b, l, c] = [nb, nl, nc]
      }
      const loaded = await right(store.loadBoard(board.id))
      expect(loaded.board.version).toBe(b.version)
      expect(loaded.lists).toEqual([l])
      expect(loaded.cards).toEqual([c])
    })

    it('changesSince never returns a lower version of an item than one it returned before', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      const seen = new Map<string, number>()
      const check = (key: string, version: number) => {
        expect(version).toBeGreaterThanOrEqual(seen.get(key) ?? 0)
        seen.set(key, version)
      }
      let cursor = newestOf(board, [list])
      for (const title of ['One', 'Two', 'Three', 'Four']) {
        await right(store.updateCard(card.id, { title }))
        await right(store.updateList(list.id, { title }))
        await right(store.updateBoard(board.id, { title }))
        const changes = await right(store.changesSince(board.id, cursor))
        if (changes.board !== null) check('board', changes.board.version)
        for (const x of changes.lists) check(`list ${x.id}`, x.version)
        for (const x of changes.cards) check(`card ${x.id}`, x.version)
        cursor = changes.cursor
        tick(400)
      }
      expect(seen.get(`card ${card.id}`)).toBeGreaterThan(card.version)
    })

    it('changesSince returns everything changed after the cursor, at its newest version, and nothing from another board', async () => {
      const { board, list } = await boardWithList()
      const card = await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      const elsewhere = await boardWithList()
      const cursor = newestOf(board, [list])
      tick(1000)

      await right(store.updateCard(card.id, { title: 'Second' }))
      const edited = await right(store.updateCard(card.id, { title: 'Final' }))
      await right(store.updateList(elsewhere.list.id, { title: 'Not here' }))

      const changes = await right(store.changesSince(board.id, cursor))
      expect(changes.cards).toContainEqual(edited)
      expect(changes.cursor).toBe(edited.modified)

      /** Everything returned is on this board, and as it is now. */
      const current = async (c: BoardChanges) => {
        const now = await right(store.loadBoard(board.id))
        if (c.board !== null) expect(c.board).toEqual(now.board)
        for (const l of c.lists) expect(now.lists).toContainEqual(l)
        for (const k of c.cards) expect(now.cards).toContainEqual(k)
      }
      await current(changes)

      tick(10_000)
      const renamed = await right(
        store.updateBoard(board.id, { title: 'Renamed' })
      )
      const archived = await right(
        store.updateList(list.id, { archived: true })
      )
      const more = await right(store.changesSince(board.id, changes.cursor))
      expect(more.board).toEqual(renamed)
      expect(more.lists).toContainEqual(archived)
      expect(more.cursor).toBe(archived.modified)
      await current(more)
    })

    it('changesSince from its own cursor returns nothing newer, and keeps the cursor', async () => {
      const { board, list } = await boardWithList()
      const cursor = newestOf(board, [list])
      tick(1000)
      await right(
        store.createCard({
          boardId: board.id,
          listId: list.id,
          title: 'Draft',
          position: 'V',
        })
      )
      await right(store.updateList(list.id, { title: 'Doing' }))

      const changes = await right(store.changesSince(board.id, cursor))
      const again = await right(store.changesSince(board.id, changes.cursor))
      expect(again.cursor).toBe(changes.cursor)
      if (again.board !== null) expect(again.board).toEqual(changes.board)
      for (const l of again.lists) expect(changes.lists).toContainEqual(l)
      for (const c of again.cards) expect(changes.cards).toContainEqual(c)
    })

    it('gives not-found for unknown ids', async () => {
      const { board, list } = await boardWithList()
      const boardMissing = {
        kind: 'not-found',
        entity: 'board',
        id: MISSING,
      }
      expect(await left(store.loadBoard(BoardId(MISSING)))).toEqual(
        boardMissing
      )
      expect(
        await left(store.updateBoard(BoardId(MISSING), { title: 'x' }))
      ).toEqual(boardMissing)
      expect(
        await left(store.changesSince(BoardId(MISSING), board.modified))
      ).toEqual(boardMissing)
      expect(
        await left(
          store.createList({
            boardId: BoardId(MISSING),
            title: 'x',
            position: 'V',
          })
        )
      ).toEqual(boardMissing)

      const listMissing = { kind: 'not-found', entity: 'list', id: MISSING }
      expect(
        await left(store.updateList(ListId(MISSING), { title: 'x' }))
      ).toEqual(listMissing)
      expect(
        await left(
          store.createCard({
            boardId: board.id,
            listId: ListId(MISSING),
            title: 'x',
            position: 'V',
          })
        )
      ).toEqual(listMissing)

      expect(
        await left(store.updateCard(CardId(MISSING), { title: 'x' }))
      ).toEqual({ kind: 'not-found', entity: 'card', id: MISSING })
      expect((await right(store.loadBoard(board.id))).lists).toEqual([list])
    })

    it('refuses a list or card on a different board than the one named', async () => {
      const a = await boardWithList()
      const b = await boardWithList()
      expect(
        await left(
          store.createCard({
            boardId: a.board.id,
            listId: b.list.id,
            title: 'x',
            position: 'V',
          })
        )
      ).toMatchObject({ kind: 'invalid' })

      const card = await right(
        store.createCard({
          boardId: a.board.id,
          listId: a.list.id,
          title: 'Stay',
          position: 'V',
        })
      )
      expect(
        await left(store.updateCard(card.id, { listId: b.list.id }))
      ).toMatchObject({ kind: 'invalid' })
      expect((await right(store.loadBoard(a.board.id))).cards).toEqual([card])
      expect((await right(store.loadBoard(b.board.id))).cards).toEqual([])
    })

    it('refuses a blank title and a bad position key', async () => {
      expect(await left(store.createBoard({ title: '  ' }))).toMatchObject({
        kind: 'invalid',
      })
      const { board, list } = await boardWithList()
      expect(
        await left(
          store.createList({ boardId: board.id, title: 'x', position: 'a0' })
        )
      ).toMatchObject({ kind: 'invalid' })
      expect(
        await left(store.updateList(list.id, { title: '' }))
      ).toMatchObject({ kind: 'invalid' })
    })

    it('accepts a 255-character position key and refuses a 256-character one', async () => {
      const { board, list } = await boardWithList()
      const longest = 'V'.repeat(255)
      expect(
        (await right(store.updateList(list.id, { position: longest }))).position
      ).toBe(longest)
      expect(
        await left(store.updateList(list.id, { position: longest + 'V' }))
      ).toMatchObject({ kind: 'invalid' })
      expect(
        await left(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'x',
            position: longest + 'V',
          })
        )
      ).toMatchObject({ kind: 'invalid' })
    })

    describe('business rules', () => {
      /** The current user and two other site users. */
      const people = async () => {
        const me = await right(store.currentUser())
        const [bo, cy] = (await right(store.siteUsers())).filter(
          (u) => u.userId !== me.userId
        )
        if (bo === undefined || cy === undefined)
          throw new Error(
            'the contract needs two site users besides the current one'
          )
        return { me, bo, cy }
      }

      it('refuses assigning someone who is not a board member, writing nothing', async () => {
        const { bo } = await people()
        const { board, list } = await boardWithList()
        const card = await right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'Draft',
            position: 'V',
          })
        )
        expect(
          await left(store.updateCard(card.id, { assignees: [bo] }))
        ).toEqual({
          kind: 'invalid',
          message: 'Only board members can be assigned',
        })
        expect((await right(store.loadBoard(board.id))).cards).toEqual([card])

        await right(
          store.updateBoard(board.id, { members: [...board.members, bo] })
        )
        const assigned = await right(
          store.updateCard(card.id, { assignees: [bo] })
        )
        expect(userIds(assigned.assignees)).toEqual([bo.userId])
      })

      it('refuses a card into an archived list on every path, writing nothing', async () => {
        const { board, list } = await boardWithList()
        const card = await right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'Open',
            position: 'V',
          })
        )
        const shut = await right(
          store.createList({ boardId: board.id, title: 'Shut', position: 'k' })
        )
        const inside = await right(
          store.createCard({
            boardId: board.id,
            listId: shut.id,
            title: 'Inside',
            position: 'V',
          })
        )
        // Archiving a list that has cards is allowed.
        await right(store.updateList(shut.id, { archived: true }))
        const before = await right(store.loadBoard(board.id))

        const archived = {
          kind: 'invalid',
          message: 'That list is archived',
        }
        expect(
          await left(
            store.createCard({
              boardId: board.id,
              listId: shut.id,
              title: 'x',
              position: 'k',
            })
          )
        ).toEqual(archived)
        expect(
          await left(store.updateCard(card.id, { listId: shut.id }))
        ).toEqual(archived)
        expect(
          await left(
            store.setPositions(board.id, {
              cards: [{ id: card.id, position: 'k', listId: shut.id }],
            })
          )
        ).toEqual(archived)
        expect(
          await left(
            store.setPositions(board.id, {
              cards: [
                { id: card.id, position: 'k' },
                { id: inside.id, position: 'G' },
              ],
            })
          )
        ).toEqual(archived)
        expect(await right(store.loadBoard(board.id))).toEqual(before)

        // Out of an archived list into an open one is fine.
        const out = await right(
          store.setPositions(board.id, {
            cards: [{ id: inside.id, position: 'k', listId: list.id }],
          })
        )
        expect(out.cards[0]).toMatchObject({ listId: list.id })
      })

      it('refuses restoring a card into an archived list, unless the same patch moves it to an open one', async () => {
        const { board, list } = await boardWithList()
        const open = await right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'Open',
            position: 'V',
          })
        )
        const shut = await right(
          store.createList({ boardId: board.id, title: 'Shut', position: 'k' })
        )
        const inside = await right(
          store.createCard({
            boardId: board.id,
            listId: shut.id,
            title: 'Inside',
            position: 'V',
          })
        )
        await right(store.updateCard(open.id, { archived: true }))
        await right(store.updateCard(inside.id, { archived: true }))
        await right(store.updateList(shut.id, { archived: true }))
        const before = await right(store.loadBoard(board.id))

        expect(
          await left(store.updateCard(inside.id, { archived: false }))
        ).toEqual({ kind: 'invalid', message: 'That list is archived' })
        expect(await right(store.loadBoard(board.id))).toEqual(before)

        // Restoring a card in an open list is fine.
        const restored = await right(
          store.updateCard(open.id, { archived: false })
        )
        expect(restored).toMatchObject({ archived: false, listId: list.id })

        // Restoring and moving to an open list in one patch is fine.
        const moved = await right(
          store.updateCard(inside.id, { archived: false, listId: list.id })
        )
        expect(moved).toMatchObject({ archived: false, listId: list.id })
      })

      it('refuses emptying a board’s members', async () => {
        const { board } = await boardWithList()
        expect(
          await left(store.updateBoard(board.id, { members: [] }))
        ).toEqual({
          kind: 'invalid',
          message: 'A board needs at least one member',
        })
        expect((await right(store.loadBoard(board.id))).board).toEqual(board)
      })

      it('unassigns a removed member from every card on that board, archived ones included, and nowhere else', async () => {
        const { me, bo, cy } = await people()
        const { board, list } = await boardWithList()
        await right(store.updateBoard(board.id, { members: [me, bo, cy] }))
        const card = async (title: string, position: string) =>
          right(
            store.createCard({
              boardId: board.id,
              listId: list.id,
              title,
              position,
            })
          )
        const both = await card('Both', 'G')
        const boOnly = await card('Bo only', 'O')
        const cyOnly = await card('Cy only', 'V')
        const nobody = await card('Nobody', 'k')
        await right(store.updateCard(both.id, { assignees: [bo, cy] }))
        await right(store.updateCard(boOnly.id, { assignees: [bo] }))
        await right(store.updateCard(boOnly.id, { archived: true }))
        await right(store.updateCard(cyOnly.id, { assignees: [cy] }))

        const other = await boardWithList()
        await right(store.updateBoard(other.board.id, { members: [me, bo] }))
        const far = await right(
          store.createCard({
            boardId: other.board.id,
            listId: other.list.id,
            title: 'Far',
            position: 'V',
          })
        )
        await right(store.updateCard(far.id, { assignees: [bo] }))

        const before = await right(store.loadBoard(board.id))
        const otherBefore = await right(store.loadBoard(other.board.id))
        const was = (id: number) => before.cards.find((c) => c.id === id)!

        const updated = await right(
          store.updateBoard(board.id, { members: [me, cy] })
        )
        expect(userIds(updated.members)).toEqual([me.userId, cy.userId])

        const after = await right(store.loadBoard(board.id))
        expect(after.board).toEqual(updated)
        const now = (id: number) => after.cards.find((c) => c.id === id)!
        expect(userIds(now(both.id).assignees)).toEqual([cy.userId])
        expect(now(both.id).version).toBeGreaterThan(was(both.id).version)
        expect(now(boOnly.id)).toMatchObject({ assignees: [], archived: true })
        expect(now(boOnly.id).version).toBeGreaterThan(was(boOnly.id).version)
        expect(now(cyOnly.id)).toEqual(was(cyOnly.id))
        expect(now(nobody.id)).toEqual(was(nobody.id))
        expect(await right(store.loadBoard(other.board.id))).toEqual(
          otherBefore
        )
      })
    })

    describe('myCards', () => {
      it('returns exactly the current user’s unarchived cards in unarchived lists on unarchived boards, with their board and list', async () => {
        const me = await right(store.currentUser())
        const bo = (await right(store.siteUsers())).find(
          (u) => u.userId !== me.userId
        )
        if (bo === undefined)
          throw new Error(
            'the contract needs a site user besides the current one'
          )

        /** A board with members `me` and Bo, and an open list. */
        const shared = async (title: string) => {
          const board = await right(store.createBoard({ title }))
          await right(store.updateBoard(board.id, { members: [me, bo] }))
          const list = await right(
            store.createList({
              boardId: board.id,
              title: 'To do',
              position: 'V',
            })
          )
          return { board, list }
        }
        const card = async (
          where: { board: Board; list: CardList },
          title: string,
          assignees: readonly Member[]
        ) => {
          const created = await right(
            store.createCard({
              boardId: where.board.id,
              listId: where.list.id,
              title,
              position: 'V',
            })
          )
          return right(store.updateCard(created.id, { assignees }))
        }

        const a = await shared('A')
        const mine = await card(a, 'Mine', [me])
        const both = await card(a, 'Both', [bo, me])
        await card(a, 'Bo only', [bo])
        await card(a, 'Nobody', [])
        const archived = await card(a, 'Archived', [me])
        await right(store.updateCard(archived.id, { archived: true }))
        const shut = {
          board: a.board,
          list: await right(
            store.createList({
              boardId: a.board.id,
              title: 'Shut',
              position: 'k',
            })
          ),
        }
        await card(shut, 'In a shut list', [me])
        await right(store.updateList(shut.list.id, { archived: true }))

        const b = await shared('B')
        const elsewhere = await card(b, 'Elsewhere', [me])

        const c = await shared('C')
        await card(c, 'On an archived board', [me])
        await right(store.updateBoard(c.board.id, { archived: true }))

        const expected = async (cardId: number) => {
          const loaded = await right(
            store.loadBoard(cardId === elsewhere.id ? b.board.id : a.board.id)
          )
          const found = loaded.cards.find((x) => x.id === cardId)!
          return {
            board: loaded.board,
            list: loaded.lists.find((l) => l.id === found.listId)!,
            card: found,
          }
        }
        const got = [...(await right(store.myCards()))].sort(
          (x, y) => x.card.id - y.card.id
        )
        expect(got).toEqual([
          await expected(mine.id),
          await expected(both.id),
          await expected(elsewhere.id),
        ])
      })

      it('returns nothing when nothing is assigned to the current user', async () => {
        await boardWithList()
        expect(await right(store.myCards())).toEqual([])
      })
    })

    describe('backgrounds', () => {
      it('starts a new board with none, and saves one as a field patch at a higher version', async () => {
        const { board } = await boardWithList()
        expect(board.background).toEqual(NO_BACKGROUND)

        const teal = await right(
          store.updateBoard(board.id, {
            background: { kind: 'color', key: 'teal' },
          })
        )
        expect(teal).toEqual({
          ...board,
          background: { kind: 'color', key: 'teal' },
          modified: teal.modified,
          version: teal.version,
        })
        expect(teal.version).toBeGreaterThan(board.version)

        // The store doesn't check that an image exists: readers treat a missing one as none.
        const image = await right(
          store.updateBoard(board.id, {
            background: { kind: 'image', id: ImageId(MISSING) },
          })
        )
        expect(image.background).toEqual({
          kind: 'image',
          id: ImageId(MISSING),
        })
        expect(image.version).toBeGreaterThan(teal.version)
        expect((await right(store.loadBoard(board.id))).board).toEqual(image)

        const none = await right(
          store.updateBoard(board.id, { background: NO_BACKGROUND })
        )
        expect(none.background).toEqual(NO_BACKGROUND)
        expect((await right(store.listBoards()))[0]).toEqual(none)
      })

      it('changesSince carries a background change', async () => {
        const { board } = await boardWithList()
        tick(2000)
        await right(
          store.updateBoard(board.id, {
            background: { kind: 'color', key: 'rose' },
          })
        )
        const changes = await right(
          store.changesSince(board.id, board.modified)
        )
        expect(changes.board?.background).toEqual({
          kind: 'color',
          key: 'rose',
        })
      })

      it('has no images when the site has none', async () => {
        expect(await right(store.backgrounds())).toEqual([])
      })

      it('leaves out archived images and sorts by title ignoring case, then id', async () => {
        const { store: withImages } = await makeStore({
          images: [
            { title: 'beta' },
            { title: 'Alpha' },
            { title: 'Gamma', archived: true },
            { title: 'alpha' },
          ],
        })
        const images = await right(withImages.backgrounds())
        expect(images.map((i) => [i.id, i.title])).toEqual([
          [2, 'Alpha'],
          [4, 'alpha'],
          [1, 'beta'],
        ])
      })
    })

    describe('setPositions', () => {
      /** A board with two lists, two cards in the first, and a second board with a list and card. */
      const twoBoards = async () => {
        const { board, list } = await boardWithList()
        const other = await right(
          store.createList({ boardId: board.id, title: 'Done', position: 'k' })
        )
        const a = await right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'a',
            position: 'V',
          })
        )
        const b = await right(
          store.createCard({
            boardId: board.id,
            listId: list.id,
            title: 'b',
            position: 'V',
          })
        )
        const elsewhere = await right(store.createBoard({ title: 'Other' }))
        const farList = await right(
          store.createList({
            boardId: elsewhere.id,
            title: 'Far',
            position: 'V',
          })
        )
        const farCard = await right(
          store.createCard({
            boardId: elsewhere.id,
            listId: farList.id,
            title: 'far',
            position: 'V',
          })
        )
        return { board, list, other, a, b, farList, farCard }
      }

      it('applies every position and returns the items at higher versions', async () => {
        const { board, list, other, a, b } = await twoBoards()
        const result = await right(
          store.setPositions(board.id, {
            lists: [
              { id: list.id, position: 'U' },
              { id: other.id, position: 'G' },
            ],
            cards: [
              { id: a.id, position: 'k' },
              { id: b.id, position: 'G', listId: other.id },
            ],
          })
        )
        const byId = <T extends { readonly id: number }>(
          items: readonly T[],
          id: number
        ) => items.find((i) => i.id === id)
        expect(result.lists).toHaveLength(2)
        expect(result.cards).toHaveLength(2)
        expect(byId(result.lists, list.id)).toMatchObject({ position: 'U' })
        expect(byId(result.lists, other.id)).toMatchObject({ position: 'G' })
        expect(byId(result.cards, a.id)).toMatchObject({
          position: 'k',
          listId: list.id,
        })
        expect(byId(result.cards, b.id)).toMatchObject({
          position: 'G',
          listId: other.id,
        })
        expect(byId(result.lists, list.id)!.version).toBeGreaterThan(
          list.version
        )
        expect(byId(result.cards, b.id)!.version).toBeGreaterThan(b.version)

        const loaded = await right(store.loadBoard(board.id))
        for (const l of result.lists) expect(loaded.lists).toContainEqual(l)
        for (const c of result.cards) expect(loaded.cards).toContainEqual(c)
      })

      it('changes nothing for no changes', async () => {
        const { board } = await twoBoards()
        expect(await right(store.setPositions(board.id, {}))).toEqual({
          lists: [],
          cards: [],
        })
      })

      it('writes nothing when any change is refused', async () => {
        const { board, list, a, farList, farCard } = await twoBoards()
        const before = await right(store.loadBoard(board.id))
        const refused: [Parameters<BoardStore['setPositions']>[1], string][] = [
          [
            {
              lists: [{ id: list.id, position: 'U' }],
              cards: [{ id: a.id, position: 'a0' }],
            },
            'invalid',
          ],
          [
            {
              cards: [
                { id: a.id, position: 'k' },
                { id: farCard.id, position: 'U' },
              ],
            },
            'invalid',
          ],
          [
            {
              lists: [
                { id: list.id, position: 'U' },
                { id: farList.id, position: 'k' },
              ],
            },
            'invalid',
          ],
          [
            { cards: [{ id: a.id, position: 'k', listId: farList.id }] },
            'invalid',
          ],
          [
            {
              lists: [{ id: list.id, position: 'U' }],
              cards: [{ id: CardId(MISSING), position: 'k' }],
            },
            'not-found',
          ],
        ]
        for (const [changes, kind] of refused)
          expect(
            await left(store.setPositions(board.id, changes))
          ).toMatchObject({ kind })
        expect(await right(store.loadBoard(board.id))).toEqual(before)
        expect(
          await left(store.setPositions(BoardId(MISSING), {}))
        ).toMatchObject({ kind: 'not-found', entity: 'board' })
      })
    })
  })
}

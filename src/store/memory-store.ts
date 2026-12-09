/**
 * A {@link BoardStore} held in memory. It is a real adapter, not a test
 * double: it backs `pnpm dev` (a localhost dev server can't reach on-prem
 * SharePoint with integrated auth) and the contract tests.
 *
 * It behaves as SharePoint lists do: boards, lists and cards each get
 * increasing integer ids starting at 1, and every write sets `modified` from
 * the injected clock. `modified` never repeats or goes backwards, even when
 * the clock does, so `changesSince` misses nothing. Every item starts at
 * `version` 1 and goes up by one on each update, as SharePoint's
 * `owshiddenversion` does.
 *
 * It enforces the same rules as `SharePointStore` (see `checks.ts`), and
 * applies a member removal, with its unassignments, all at once.
 *
 * Background images are given when it is built (`images`); `backgrounds`
 * returns the unarchived ones in library order.
 *
 * Nothing persists: a reload starts empty.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import {
  byImageTitle,
  NO_BACKGROUND,
  type BackgroundImage,
} from '../domain/background.js'
import {
  assignedCards,
  type Board,
  type BoardData,
  type Card,
  type CardList,
  type Member,
} from '../domain/board.js'
import { BoardId, CardId, ListId } from '../domain/ids.js'
import type {
  BoardChanges,
  BoardStore,
  Repositioned,
  StoreError,
  StoreResult,
} from './board-store.port.js'
import {
  checkAssignees,
  checkBackground,
  checkDue,
  checkListOpen,
  checkMembers,
  checkPosition,
  checkTitle,
  invalid,
  removedMembers,
  withoutPeople,
} from './checks.js'

/** A background image as {@link memoryStore} holds it: archived ones are left out of `backgrounds`. */
export type MemoryImage = BackgroundImage & { readonly archived?: boolean }

/** How to build a {@link memoryStore}. */
export type MemoryStoreOptions = {
  /** Who `currentUser` returns, and who becomes each new board's first member. */
  readonly user: Member
  /**
   * The other people `siteUsers` returns, besides `user`. Defaults to none.
   * A person with the same `userId` as `user` is left out.
   */
  readonly users?: readonly Member[]
  /** Physical time in milliseconds. Defaults to `Date.now`. */
  readonly now?: () => number
  /** The site's background images. Defaults to none. */
  readonly images?: readonly MemoryImage[]
  /** What `backgroundsLibraryUrl` returns. Defaults to `about:blank`. */
  readonly libraryUrl?: string
}

type Result<A> = Either<StoreError, A>

const ok = <A>(value: A): Result<A> => Either.right<A, StoreError>(value)
const err = <A>(error: StoreError): Result<A> =>
  Either.left<StoreError, A>(error)

/** Defer `work` so it runs on each `run()`, as a remote call would. */
const defer = <A>(work: () => Result<A>): StoreResult<A> =>
  AsyncIO.from(async () => work())

/** Only the `keys` of `patch` that are set, so stray fields can't overwrite ids. */
const pick = <P extends object>(
  patch: P,
  keys: readonly (keyof P)[]
): Partial<P> => {
  const out: Partial<P> = {}
  for (const key of keys) if (patch[key] !== undefined) out[key] = patch[key]
  return out
}

const isAfter = (modified: string, cursor: number): boolean =>
  Date.parse(modified) > cursor

const newest = (stamps: readonly string[], fallback: string): string =>
  stamps.reduce(
    (max, s) => (Date.parse(s) > Date.parse(max) ? s : max),
    fallback
  )

/** A new, empty in-memory store. */
export const memoryStore = ({
  user,
  users = [],
  now = Date.now,
  images = [],
  libraryUrl = 'about:blank',
}: MemoryStoreOptions): BoardStore => {
  const shownImages: readonly BackgroundImage[] = images
    .filter((i) => i.archived !== true)
    .map(({ archived: _archived, ...image }) => image)
    .sort(byImageTitle)
  const everyone: readonly Member[] = [
    user,
    ...users.filter((u) => u.userId !== user.userId),
  ].sort((a, b) => a.name.localeCompare(b.name))
  const boards = new Map<BoardId, Board>()
  const lists = new Map<ListId, CardList>()
  const cards = new Map<CardId, Card>()
  let lastBoard = 0
  let lastList = 0
  let lastCard = 0
  let lastStamp = Number.NEGATIVE_INFINITY

  /** The next `modified`: the clock, or 1 ms after the last stamp if the clock hasn't moved on. */
  const stamp = (): string => {
    lastStamp = Math.max(now(), lastStamp + 1)
    return new Date(lastStamp).toISOString()
  }

  const board = (id: BoardId): Result<Board> => {
    const found = boards.get(id)
    return found === undefined
      ? err({ kind: 'not-found', entity: 'board', id })
      : ok(found)
  }
  const list = (id: ListId): Result<CardList> => {
    const found = lists.get(id)
    return found === undefined
      ? err({ kind: 'not-found', entity: 'list', id })
      : ok(found)
  }
  const card = (id: CardId): Result<Card> => {
    const found = cards.get(id)
    return found === undefined
      ? err({ kind: 'not-found', entity: 'card', id })
      : ok(found)
  }

  /** List `listId`, if it is on board `boardId`. */
  const listOn = (boardId: BoardId, listId: ListId): Result<CardList> =>
    list(listId).bind((l) =>
      l.boardId === boardId
        ? ok(l)
        : invalid<CardList>(`list ${listId} is not on board ${boardId}`)
    )

  /** Board `b` with all its lists and cards. */
  const dataOf = (b: Board): BoardData => ({
    board: b,
    lists: [...lists.values()].filter((l) => l.boardId === b.id),
    cards: [...cards.values()].filter((c) => c.boardId === b.id),
  })

  return {
    currentUser: () => defer(() => ok(user)),

    backgrounds: () => defer(() => ok(shownImages)),

    backgroundsLibraryUrl: () => libraryUrl,

    siteUsers: () => defer(() => ok(everyone)),

    listBoards: () =>
      defer(() => ok([...boards.values()].sort((a, b) => a.id - b.id))),

    loadBoard: (id) => defer(() => board(id).map(dataOf)),

    myCards: () =>
      defer(() =>
        ok([...boards.values()].flatMap((b) => assignedCards(dataOf(b), user)))
      ),

    createBoard: ({ title, description = '' }) =>
      defer(() =>
        checkTitle(title).map(() => {
          const created: Board = {
            id: BoardId(++lastBoard),
            title,
            description,
            members: [user],
            archived: false,
            background: NO_BACKGROUND,
            modified: stamp(),
            version: 1,
          }
          boards.set(created.id, created)
          return created
        })
      ),

    createList: ({ boardId, title, position }) =>
      defer(() =>
        board(boardId)
          .bind(() => checkTitle(title))
          .bind(() => checkPosition(position))
          .map(() => {
            const created: CardList = {
              id: ListId(++lastList),
              boardId,
              title,
              position,
              archived: false,
              modified: stamp(),
              version: 1,
            }
            lists.set(created.id, created)
            return created
          })
      ),

    createCard: ({ boardId, listId, title, position }) =>
      defer(() =>
        board(boardId)
          .bind(() => listOn(boardId, listId))
          .bind(checkListOpen)
          .bind(() => checkTitle(title))
          .bind(() => checkPosition(position))
          .map(() => {
            const created: Card = {
              id: CardId(++lastCard),
              boardId,
              listId,
              title,
              description: '',
              position,
              assignees: [],
              due: null,
              archived: false,
              modified: stamp(),
              version: 1,
            }
            cards.set(created.id, created)
            return created
          })
      ),

    updateBoard: (id, patch) =>
      defer(() =>
        board(id).bind((b) =>
          checkTitle(patch.title)
            .bind(() => checkMembers(patch.members))
            .bind(() => checkBackground(patch.background))
            .map(() => {
              // Unassign removed members from the board's cards, archived ones included.
              const removed =
                patch.members === undefined
                  ? []
                  : removedMembers(b.members, patch.members)
              if (removed.length > 0)
                for (const c of cards.values()) {
                  if (c.boardId !== id) continue
                  const assignees = withoutPeople(c.assignees, removed)
                  if (assignees === null) continue
                  cards.set(c.id, {
                    ...c,
                    assignees,
                    modified: stamp(),
                    version: c.version + 1,
                  })
                }
              const updated: Board = {
                ...b,
                ...pick(patch, [
                  'title',
                  'description',
                  'members',
                  'archived',
                  'background',
                ]),
                modified: stamp(),
                version: b.version + 1,
              }
              boards.set(id, updated)
              return updated
            })
        )
      ),

    updateList: (id, patch) =>
      defer(() =>
        list(id).bind((l) =>
          checkTitle(patch.title)
            .bind(() => checkPosition(patch.position))
            .map(() => {
              const updated: CardList = {
                ...l,
                ...pick(patch, ['title', 'position', 'archived']),
                modified: stamp(),
                version: l.version + 1,
              }
              lists.set(id, updated)
              return updated
            })
        )
      ),

    updateCard: (id, patch) =>
      defer(() =>
        card(id).bind((c) =>
          (patch.listId !== undefined
            ? listOn(c.boardId, patch.listId).bind(checkListOpen)
            : patch.archived === false
              ? listOn(c.boardId, c.listId).bind(checkListOpen)
              : ok<void>(undefined)
          )
            .bind(() =>
              patch.assignees === undefined
                ? ok<void>(undefined)
                : board(c.boardId).bind((b) =>
                    checkAssignees(c.assignees, patch.assignees, b.members)
                  )
            )
            .bind(() => checkTitle(patch.title))
            .bind(() => checkPosition(patch.position))
            .bind(() => checkDue(patch.due))
            .map(() => {
              const updated: Card = {
                ...c,
                ...pick(patch, [
                  'listId',
                  'title',
                  'description',
                  'position',
                  'assignees',
                  'due',
                  'archived',
                ]),
                modified: stamp(),
                version: c.version + 1,
              }
              cards.set(id, updated)
              return updated
            })
        )
      ),

    setPositions: (boardId, changes) =>
      defer(() => {
        const listChanges = changes.lists ?? []
        const cardChanges = changes.cards ?? []
        const onBoard = <T extends { readonly boardId: BoardId }>(
          found: Result<T>,
          what: string
        ): Result<T> =>
          found.bind((item) =>
            item.boardId === boardId
              ? ok(item)
              : invalid<T>(`${what} is not on board ${boardId}`)
          )
        // Check everything before writing anything.
        const checks: Result<unknown>[] = [
          board(boardId),
          ...[...listChanges, ...cardChanges].map((c) =>
            checkPosition(c.position)
          ),
          ...listChanges.map((c) => onBoard(list(c.id), `list ${c.id}`)),
          ...cardChanges.map((c) => onBoard(card(c.id), `card ${c.id}`)),
          ...cardChanges.flatMap((c) =>
            c.listId === undefined ? [] : [listOn(boardId, c.listId)]
          ),
          // Every card lands in an open list: its new one, or the one it is in.
          ...cardChanges.map((c) =>
            onBoard(card(c.id), `card ${c.id}`).bind((found) =>
              list(c.listId ?? found.listId).bind(checkListOpen)
            )
          ),
        ]
        return Either.traverse(checks, (check) => check).map(
          (): Repositioned => {
            const changedLists = new Map<ListId, CardList>()
            for (const { id, position } of listChanges) {
              const l = changedLists.get(id) ?? lists.get(id)
              if (l === undefined) continue
              const updated: CardList = {
                ...l,
                position,
                modified: stamp(),
                version: l.version + 1,
              }
              lists.set(id, updated)
              changedLists.set(id, updated)
            }
            const changedCards = new Map<CardId, Card>()
            for (const { id, position, listId } of cardChanges) {
              const c = changedCards.get(id) ?? cards.get(id)
              if (c === undefined) continue
              const updated: Card = {
                ...c,
                position,
                ...(listId === undefined ? {} : { listId }),
                modified: stamp(),
                version: c.version + 1,
              }
              cards.set(id, updated)
              changedCards.set(id, updated)
            }
            return {
              lists: [...changedLists.values()],
              cards: [...changedCards.values()],
            }
          }
        )
      }),

    changesSince: (boardId, cursor) =>
      defer(() => {
        const since = Date.parse(cursor)
        if (Number.isNaN(since))
          return invalid<BoardChanges>(`not an ISO timestamp: ${cursor}`)
        return board(boardId).map((b): BoardChanges => {
          const changedBoard = isAfter(b.modified, since) ? b : null
          const changedLists = [...lists.values()].filter(
            (l) => l.boardId === boardId && isAfter(l.modified, since)
          )
          const changedCards = [...cards.values()].filter(
            (c) => c.boardId === boardId && isAfter(c.modified, since)
          )
          return {
            board: changedBoard,
            lists: changedLists,
            cards: changedCards,
            cursor: newest(
              [
                ...(changedBoard === null ? [] : [changedBoard.modified]),
                ...changedLists.map((l) => l.modified),
                ...changedCards.map((c) => c.modified),
              ],
              cursor
            ),
          }
        })
      }),
  }
}

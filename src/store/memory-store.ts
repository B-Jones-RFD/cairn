/**
 * A {@link BoardStore} held in memory. It is a real adapter, not a test
 * double: it backs `pnpm dev` (a localhost dev server can't reach on-prem
 * SharePoint with integrated auth) and the contract tests.
 *
 * It behaves as SharePoint lists do: boards, lists and cards each get
 * increasing integer ids starting at 1, and every write sets `modified` from
 * the injected clock. `modified` never repeats or goes backwards, even when
 * the clock does, so `changesSince` misses nothing.
 *
 * Nothing persists: a reload starts empty.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type {
  Board,
  BoardData,
  Card,
  CardList,
  Member,
} from '../domain/board.js'
import { BoardId, CardId, ListId } from '../domain/ids.js'
import { isoDate } from '../domain/json.js'
import { isValidKey } from '../domain/position.js'
import type {
  BoardChanges,
  BoardStore,
  StoreError,
  StoreResult,
} from './board-store.port.js'

/** How to build a {@link memoryStore}. */
export type MemoryStoreOptions = {
  /** Who `currentUser` returns, and who becomes each new board's first member. */
  readonly user: Member
  /** Physical time in milliseconds. Defaults to `Date.now`. */
  readonly now?: () => number
}

type Result<A> = Either<StoreError, A>

const ok = <A>(value: A): Result<A> => Either.right<A, StoreError>(value)
const err = <A>(error: StoreError): Result<A> =>
  Either.left<StoreError, A>(error)
const invalid = <A>(message: string): Result<A> =>
  err({ kind: 'invalid', message })

/** Defer `work` so it runs on each `run()`, as a remote call would. */
const defer = <A>(work: () => Result<A>): StoreResult<A> =>
  AsyncIO.from(async () => work())

const checkTitle = (title: string | undefined): Result<void> =>
  title === undefined || title.trim().length > 0
    ? ok<void>(undefined)
    : invalid<void>('title is blank')

const checkPosition = (position: string | undefined): Result<void> =>
  position === undefined || isValidKey(position)
    ? ok<void>(undefined)
    : invalid<void>(`not a position key: ${position}`)

const checkDue = (due: string | null | undefined): Result<void> =>
  due === undefined || due === null
    ? ok<void>(undefined)
    : isoDate(due, 'due').fold(
        () => invalid<void>(`due is not YYYY-MM-DD: ${due}`),
        () => ok<void>(undefined)
      )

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
  now = Date.now,
}: MemoryStoreOptions): BoardStore => {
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

  return {
    currentUser: () => defer(() => ok(user)),

    listBoards: () =>
      defer(() => ok([...boards.values()].sort((a, b) => a.id - b.id))),

    loadBoard: (id) =>
      defer(() =>
        board(id).map((b): BoardData => ({
          board: b,
          lists: [...lists.values()].filter((l) => l.boardId === id),
          cards: [...cards.values()].filter((c) => c.boardId === id),
        }))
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
            modified: stamp(),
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
            }
            lists.set(created.id, created)
            return created
          })
      ),

    createCard: ({ boardId, listId, title, position }) =>
      defer(() =>
        board(boardId)
          .bind(() => listOn(boardId, listId))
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
            }
            cards.set(created.id, created)
            return created
          })
      ),

    updateBoard: (id, patch) =>
      defer(() =>
        board(id).bind((b) =>
          checkTitle(patch.title).map(() => {
            const updated: Board = {
              ...b,
              ...pick(patch, ['title', 'description', 'members', 'archived']),
              modified: stamp(),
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
              }
              lists.set(id, updated)
              return updated
            })
        )
      ),

    updateCard: (id, patch) =>
      defer(() =>
        card(id).bind((c) =>
          (patch.listId === undefined
            ? ok<void>(undefined)
            : listOn(c.boardId, patch.listId).map((): void => undefined)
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
              }
              cards.set(id, updated)
              return updated
            })
        )
      ),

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

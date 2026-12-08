/**
 * The store port: everything the app reads and writes goes through a
 * {@link BoardStore}. `MemoryStore` backs `pnpm dev` and the contract tests;
 * `SharePointStore` backs production.
 *
 * The store assigns every id and every `modified` time, as SharePoint does,
 * so the app never invents either. `modified` may have whole-second
 * resolution (SharePoint's `Modified`), so two writes can share a time: it
 * never goes back, but it need not move forward. Updates are field patches: only the named
 * fields change (SharePoint `MERGE` with `If-Match: *`, so the last write wins
 * per field). There is no delete: archive with `{ archived: true }`.
 *
 * @module
 */

import type { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type {
  Board,
  BoardData,
  Card,
  CardList,
  Member,
} from '../domain/board.js'
import type { BoardId, CardId, ListId } from '../domain/ids.js'

/**
 * Why a store call failed.
 *
 * - `not-found`: no `entity` with item ID `id`.
 * - `invalid`: the request was refused (a blank title, a bad position key, a
 *   list or card on a different board than the one named).
 * - `unavailable`: the store couldn't be reached or answered with something
 *   unreadable (network, HTTP or decode failures).
 */
export type StoreError =
  | {
      readonly kind: 'not-found'
      readonly entity: 'board' | 'list' | 'card'
      readonly id: number
    }
  | { readonly kind: 'invalid'; readonly message: string }
  | { readonly kind: 'unavailable'; readonly message: string }

/**
 * What every store call returns: a deferred effect whose value is a
 * {@link StoreError} or the result. A rejected effect is a bug, not a store
 * failure: adapters report every failure they expect as a `Left`.
 */
export type StoreResult<A> = AsyncIO<Either<StoreError, A>>

/** A new board. `description` defaults to `''`. */
export type NewBoard = {
  readonly title: string
  readonly description?: string
}

/** A new list on board `boardId`, at `position`. */
export type NewList = {
  readonly boardId: BoardId
  readonly title: string
  readonly position: string
}

/** A new card in list `listId` on board `boardId`, at `position`. */
export type NewCard = {
  readonly boardId: BoardId
  readonly listId: ListId
  readonly title: string
  readonly position: string
}

/** The board fields to change. `members` replaces the whole member list. */
export type BoardPatch = Partial<
  Pick<Board, 'title' | 'description' | 'members' | 'archived'>
>

/** The list fields to change. */
export type ListPatch = Partial<
  Pick<CardList, 'title' | 'position' | 'archived'>
>

/**
 * The card fields to change. A new `listId` moves the card; the list must be
 * on the card's board. `assignees` replaces the whole assignee list.
 */
export type CardPatch = Partial<
  Pick<
    Card,
    | 'listId'
    | 'title'
    | 'description'
    | 'position'
    | 'assignees'
    | 'due'
    | 'archived'
  >
>

/**
 * What changed on a board after a cursor: the board if it changed (`null` if
 * not), and the lists and cards that changed. `cursor` is the newest
 * `modified` returned, or the cursor passed in when nothing came back. Treat
 * it as opaque: pass it to the next `changesSince` call.
 */
export type BoardChanges = {
  readonly board: Board | null
  readonly lists: readonly CardList[]
  readonly cards: readonly Card[]
  readonly cursor: string
}

/** Where boards are kept. */
export type BoardStore = {
  /** The signed-in person. */
  readonly currentUser: () => StoreResult<Member>
  /**
   * People who can be made members: the users with access to the site, the
   * current user included, sorted by name.
   */
  readonly siteUsers: () => StoreResult<readonly Member[]>
  /** Every board, archived ones included. */
  readonly listBoards: () => StoreResult<readonly Board[]>
  /** A board with all its lists and cards, archived ones included. */
  readonly loadBoard: (id: BoardId) => StoreResult<BoardData>
  /** Create a board. The current user becomes its first member. */
  readonly createBoard: (input: NewBoard) => StoreResult<Board>
  /** Create a list on a board. */
  readonly createList: (input: NewList) => StoreResult<CardList>
  /** Create a card in a list. `invalid` if the list is on another board. */
  readonly createCard: (input: NewCard) => StoreResult<Card>
  /** Change the named fields of a board. */
  readonly updateBoard: (id: BoardId, patch: BoardPatch) => StoreResult<Board>
  /** Change the named fields of a list. */
  readonly updateList: (id: ListId, patch: ListPatch) => StoreResult<CardList>
  /** Change the named fields of a card. */
  readonly updateCard: (id: CardId, patch: CardPatch) => StoreResult<Card>
  /**
   * Everything on board `boardId` modified after `cursor` (an ISO timestamp,
   * such as the newest `modified` the app has seen), each at its newest
   * version. It may also return entities the caller has already seen (an
   * adapter can look a little behind the cursor so it misses nothing), but
   * never an older version than one it returned before, so apply changes
   * with "replace when `modified` is newer or equal".
   */
  readonly changesSince: (
    boardId: BoardId,
    cursor: string
  ) => StoreResult<BoardChanges>
}

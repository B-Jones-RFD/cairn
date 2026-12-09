/**
 * The store port: everything the app reads and writes goes through a
 * {@link BoardStore}. `MemoryStore` backs `pnpm dev` and the contract tests;
 * `SharePointStore` backs production.
 *
 * The store assigns every id and every `modified` time, as SharePoint does,
 * so the app never invents either. `modified` may have whole-second
 * resolution (SharePoint's `Modified`), so two writes can share a time: it
 * never goes back, but it need not move forward. Every entity also carries
 * the store's `version`: at least 1 when created, strictly higher after each
 * update, so two copies of an item are ordered by `version` even within one
 * second. Updates are field patches: only the named
 * fields change (SharePoint `MERGE` with `If-Match: *`, so the last write wins
 * per field). There is no delete: archive with `{ archived: true }`.
 *
 * @module
 */

import type { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type { BackgroundImage } from '../domain/background.js'
import type {
  AssignedCard,
  Board,
  BoardChanges,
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
 *   list or card on a different board than the one named, or a business rule:
 *   assigning a non-member, a card into or restored in an archived list, a board with no
 *   members). `message` says why, in words the banner can show.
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
  Pick<Board, 'title' | 'description' | 'members' | 'archived' | 'background'>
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
 * New positions for several items on one board, as a rebalance writes them:
 * lists by id, and cards by id, each card optionally moved to list `listId`
 * (the dropped card, when it lands in another list).
 */
export type PositionChanges = {
  readonly lists?: readonly { readonly id: ListId; readonly position: string }[]
  readonly cards?: readonly {
    readonly id: CardId
    readonly position: string
    readonly listId?: ListId
  }[]
}

/** The lists and cards {@link BoardStore.setPositions} changed, as the store now has them. */
export type Repositioned = {
  readonly lists: readonly CardList[]
  readonly cards: readonly Card[]
}

/** What changed on a board after a cursor (defined in the domain, which merges it). */
export type { BoardChanges } from '../domain/board.js'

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
  /**
   * The cards assigned to the current user (by `userId`) that are shown:
   * not archived, in a list that isn't archived, on a board that isn't
   * archived, each with its board and list. In no particular order. Not a
   * snapshot: each board is read on its own.
   */
  readonly myCards: () => StoreResult<readonly AssignedCard[]>
  /** A board with all its lists and cards, archived ones included. */
  readonly loadBoard: (id: BoardId) => StoreResult<BoardData>
  /** Create a board. The current user becomes its first member. */
  readonly createBoard: (input: NewBoard) => StoreResult<Board>
  /** Create a list on a board. */
  readonly createList: (input: NewList) => StoreResult<CardList>
  /** Create a card in a list. `invalid` if the list is on another board or archived. */
  readonly createCard: (input: NewCard) => StoreResult<Card>
  /**
   * Change the named fields of a board. `members: []` is `invalid`. A
   * `members` patch that drops people first unassigns them from every card
   * on the board, archived ones included (those cards go up a version), then
   * updates the board; it returns only the board, so poll to see the cards.
   * Not atomic: a failure part way can leave people unassigned but still
   * members.
   */
  readonly updateBoard: (id: BoardId, patch: BoardPatch) => StoreResult<Board>
  /** Change the named fields of a list. */
  readonly updateList: (id: ListId, patch: ListPatch) => StoreResult<CardList>
  /**
   * Change the named fields of a card. `invalid` if `listId` names an archived
   * list, if `archived: false` restores the card into an archived list (its
   * new `listId`, or the list it is in), or if `assignees` adds someone who is
   * neither a board member nor already assigned.
   */
  readonly updateCard: (id: CardId, patch: CardPatch) => StoreResult<Card>
  /**
   * Set several positions on board `boardId` at once (and, for a card, its
   * list when `listId` is given). Every position, every id and every
   * `listId` is checked first: a bad key is `invalid`, an unknown id
   * `not-found`, a list or card on another board `invalid`, and a card
   * that would end up in an archived list (its new `listId`, or the list it
   * is in) `invalid`, and then nothing is written. Returns the changed lists and cards, each at a
   * higher `version`. Not atomic once checked: a store failure part way can
   * leave some positions saved.
   */
  readonly setPositions: (
    boardId: BoardId,
    changes: PositionChanges
  ) => StoreResult<Repositioned>
  /**
   * The images boards can use as a background: the library's unarchived
   * images of a used type (JPG or PNG), sorted by title ignoring case, then
   * by id. People add them in SharePoint, not through the store.
   */
  readonly backgrounds: () => StoreResult<readonly BackgroundImage[]>
  /**
   * The address of the backgrounds library's page, where people add images.
   *
   * @TODO: Nothing in the app calls this since the Background dialog's
   * "Add images in SharePoint" link was removed (2026-12-09). Kept for a
   * later way into the library; remove it if none comes.
   */
  readonly backgroundsLibraryUrl: () => string
  /**
   * Everything on board `boardId` modified after `cursor` (an ISO timestamp,
   * such as the newest `modified` the app has seen), each at its newest
   * version. It may also return entities the caller has already seen (an
   * adapter can look a little behind the cursor so it misses nothing), but
   * never a lower `version` than one it returned before, so apply changes
   * with "replace when `version` is higher" (see `applyChanges`).
   */
  readonly changesSince: (
    boardId: BoardId,
    cursor: string
  ) => StoreResult<BoardChanges>
}

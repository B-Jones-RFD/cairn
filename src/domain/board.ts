/**
 * A board as the store holds it: plain entities, one per SharePoint list item,
 * and pure helpers that turn them into what the UI shows.
 *
 * Ids and `modified` times come from the store, never from the app. Lists and
 * cards are archived rather than deleted, so every helper here hides archived
 * items where the UI shouldn't show them.
 *
 * @module
 */

import type { Either } from '@b-jones-rfd/func-help'
import type { BoardId, CardId, ListId, MemberId } from './ids.js'
import { keyBetween, type PositionError } from './position.js'

/** A person on a board: their SharePoint user id, email and display name. */
export type Member = {
  readonly userId: number
  readonly email: MemberId
  readonly name: string
}

/** A board. `members[0]` is the person who created it. */
export type Board = {
  readonly id: BoardId
  readonly title: string
  readonly description: string
  readonly members: readonly Member[]
  readonly archived: boolean
  /** When the store last changed this board: a server ISO timestamp. */
  readonly modified: string
}

/** A column on a board, ordered by its fractional `position` key. */
export type CardList = {
  readonly id: ListId
  readonly boardId: BoardId
  readonly title: string
  /** A fractional position key (see `position.ts`). */
  readonly position: string
  readonly archived: boolean
  /** When the store last changed this list: a server ISO timestamp. */
  readonly modified: string
}

/** A card, in list `listId` at `position`. */
export type Card = {
  readonly id: CardId
  readonly boardId: BoardId
  readonly listId: ListId
  readonly title: string
  readonly description: string
  /** A fractional position key within its list (see `position.ts`). */
  readonly position: string
  readonly assignees: readonly Member[]
  /** A due date, `YYYY-MM-DD`, or `null` for none. */
  readonly due: string | null
  readonly archived: boolean
  /** When the store last changed this card: a server ISO timestamp. */
  readonly modified: string
}

/** A board with all its lists and cards, archived ones included. */
export type BoardData = {
  readonly board: Board
  readonly lists: readonly CardList[]
  readonly cards: readonly Card[]
}

type Placed = { readonly id: number; readonly position: string }

/**
 * Order by position key, then by id when two items share a key. Plain string
 * comparison is code-unit order, which is code-point order for position keys
 * (they are ASCII); `localeCompare` would not be.
 */
const byPosition = (a: Placed, b: Placed): number =>
  a.position < b.position ? -1 : a.position > b.position ? 1 : a.id - b.id

/** The board's unarchived lists, in position order. */
export const visibleLists = (data: BoardData): readonly CardList[] =>
  data.lists.filter((l) => !l.archived).sort(byPosition)

/** The unarchived cards in list `listId`, in position order. */
export const cardsInList = (data: BoardData, listId: ListId): readonly Card[] =>
  data.cards.filter((c) => c.listId === listId && !c.archived).sort(byPosition)

const last = (keys: readonly string[]): string | null => {
  let max: string | null = null
  for (const key of keys) if (max === null || key > max) max = key
  return max
}

/** A position after every list on the board, archived ones included. */
export const endOfLists = (data: BoardData): Either<PositionError, string> =>
  keyBetween(last(data.lists.map((l) => l.position)), null)

/** A position after every card in list `listId`, archived ones included. */
export const endOfList = (
  data: BoardData,
  listId: ListId
): Either<PositionError, string> =>
  keyBetween(
    last(data.cards.filter((c) => c.listId === listId).map((c) => c.position)),
    null
  )

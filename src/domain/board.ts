/**
 * A board as the store holds it: plain entities, one per SharePoint list item,
 * and pure helpers that turn them into what the UI shows.
 *
 * Ids, `modified` times and versions come from the store, never from the
 * app. Two copies of one item are ordered by `version`, not by `modified`
 * (which has whole-second resolution and can repeat). Lists and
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
  /**
   * The store's version of this board: 1 when created, higher after every
   * write. Of two copies, the higher version is the newer.
   */
  readonly version: number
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
  /**
   * The store's version of this list: 1 when created, higher after every
   * write. Of two copies, the higher version is the newer.
   */
  readonly version: number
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
  /**
   * The store's version of this card: 1 when created, higher after every
   * write. Of two copies, the higher version is the newer.
   */
  readonly version: number
}

/** A board with all its lists and cards, archived ones included. */
export type BoardData = {
  readonly board: Board
  readonly lists: readonly CardList[]
  readonly cards: readonly Card[]
}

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

/**
 * Whether `incoming` is a later write of an item than `current`: a higher
 * `version`. An equal version is the same write, so it is not newer.
 */
export const newer = (
  incoming: { readonly version: number },
  current: { readonly version: number }
): boolean => incoming.version > current.version

/**
 * `items` with `incoming` applied: an item with a known id replaces the one
 * there only when its `version` is higher; one with a new id is added at the
 * end. Within `incoming`, the highest version of an id wins.
 */
const mergeById = <T extends { readonly id: number; readonly version: number }>(
  items: readonly T[],
  incoming: readonly T[]
): readonly T[] => {
  if (incoming.length === 0) return items
  const byId = new Map<number, T>(items.map((item) => [item.id, item]))
  for (const item of incoming) {
    const current = byId.get(item.id)
    if (current === undefined || newer(item, current)) byId.set(item.id, item)
  }
  return [...byId.values()]
}

/**
 * `data` with `changes` applied, as a poll, a save or a create does: a board,
 * list or card with a higher `version` than the copy in `data` replaces it;
 * an equal or lower one is ignored (an equal version is the same write, so
 * the copy shown stays). Lists and cards with unknown ids are added. A
 * changed board with a different id is ignored. Applying the same changes
 * twice gives the same data. `changes.cursor` isn't used here.
 */
export const applyChanges = (
  data: BoardData,
  changes: BoardChanges
): BoardData => ({
  board:
    changes.board !== null &&
    changes.board.id === data.board.id &&
    newer(changes.board, data.board)
      ? changes.board
      : data.board,
  lists: mergeById(data.lists, changes.lists),
  cards: mergeById(data.cards, changes.cards),
})

/**
 * The newest `modified` in `data`, from the board, its lists and its cards:
 * where a poll with `changesSince` starts after a load.
 */
export const newestModified = (data: BoardData): string =>
  [...data.lists, ...data.cards].reduce(
    (max, item) =>
      Date.parse(item.modified) > Date.parse(max) ? item.modified : max,
    data.board.modified
  )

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

/**
 * The position key for an item dropped at `index` in `ordered`: the target
 * container's visible items, in display order, without the dragged item.
 * `index` runs from 0 (first) to `ordered.length` (last); one outside that is
 * clamped. The key sorts strictly between the new neighbours, so the item
 * shows at `index`.
 *
 * Fails with `NotOrdered` when the two neighbours share a key (no key fits
 * between them) until keys are rebalanced.
 *
 * @TODO: Rebalance a list's keys (a multi-item write) so a drop between tied
 * keys can succeed.
 */
export const positionAt = (
  ordered: readonly { readonly position: string }[],
  index: number
): Either<PositionError, string> => {
  const i = Math.max(0, Math.min(Math.trunc(index), ordered.length))
  return keyBetween(
    ordered[i - 1]?.position ?? null,
    ordered[i]?.position ?? null
  )
}

/** The board's archived lists, in position order. */
export const archivedLists = (data: BoardData): readonly CardList[] =>
  data.lists.filter((l) => l.archived).sort(byPosition)

/** A list and some of its cards. */
export type CardGroup = {
  readonly list: CardList
  readonly cards: readonly Card[]
}

/**
 * The board's archived cards, grouped by list, archived lists included. Groups
 * follow list position and leave out lists with no archived cards; each
 * group's cards are in position order. A card whose list isn't in `data` is
 * left out.
 */
export const archivedCards = (data: BoardData): readonly CardGroup[] =>
  [...data.lists].sort(byPosition).flatMap((list) => {
    const cards = data.cards
      .filter((c) => c.listId === list.id && c.archived)
      .sort(byPosition)
    return cards.length === 0 ? [] : [{ list, cards }]
  })

/**
 * Whether `card` is past due: it has a due date before `today` (a local
 * `YYYY-MM-DD` date) and isn't archived. ISO dates compare as strings.
 */
export const isOverdue = (card: Card, today: string): boolean =>
  card.due !== null && card.due < today && !card.archived

/**
 * Up to two capital letters for a member's avatar, from `name`: the first
 * letters of the first and last words ("Ann Lee" → "AL"), with a
 * "Last, First" name read as "First Last" ("Herndon, Chris" → "CH"). A single
 * word gives its first letter; a blank name gives the email's first letter.
 */
export const initials = (member: Member): string => {
  const [last = '', first = ''] = member.name.includes(',')
    ? member.name.split(',', 2)
    : ['', member.name]
  const words = `${first} ${last}`.trim().split(/\s+/).filter(Boolean)
  // One code point, even where uppercasing makes two ('ß' → 'SS').
  const letter = (word: string | undefined): string =>
    Array.from(Array.from(word ?? '')[0]?.toUpperCase() ?? '')[0] ?? ''
  if (words.length === 0) return letter(member.email)
  return words.length === 1
    ? letter(words[0])
    : letter(words[0]) + letter(words[words.length - 1])
}

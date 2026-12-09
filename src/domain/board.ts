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
import type { Background } from './background.js'
import type { BoardId, CardId, ListId, MemberId } from './ids.js'
import { keyBetween, spreadKeys, type PositionError } from './position.js'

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
  /** What the board shows behind its lists (see `background.ts`). New boards have none. */
  readonly background: Background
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

/** Anything with an id and a position key: a list or a card. */
export type Placed = { readonly id: number; readonly position: string }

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
 * between them); {@link placeDrop} rebalances the container then.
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

/** The longest key a drop writes before {@link placeDrop} rebalances instead. */
export const MAX_DROP_KEY_LENGTH = 32

/**
 * Where a dropped item goes. `single`: one new key for the dropped item.
 * `rebalance`: new keys for other items in its container (only those whose
 * key changed) as well as the dropped item's `position`.
 */
export type Rebalance =
  | { readonly kind: 'single'; readonly position: string }
  | {
      readonly kind: 'rebalance'
      readonly positions: ReadonlyMap<number, string>
      readonly position: string
    }

/**
 * Where item `draggedId`, dropped at `index` among `visible`, goes.
 *
 * `all` is every item in the target container (a board's lists, or one
 * list's cards), archived ones included; `visible` is its shown items in
 * display order. The dragged item is left out of both if it is there, so
 * `index` counts as in {@link positionAt}.
 *
 * The `single` answer is a key between the visible neighbour before `index`
 * and the next item of `all` after that one (archived included), so it never
 * equals any key in the container, archived ones included, and still shows
 * at `index`. When no key fits there (tied neighbours) or it would be longer
 * than {@link MAX_DROP_KEY_LENGTH} characters, every item in `all`, in its
 * current order (key, then id), gets a key from `spreadKeys`, and the
 * dragged item goes between the same two neighbours' new keys, so it ties
 * with nothing, archived items keep their place, and it still shows at
 * `index`.
 */
export const placeDrop = (
  all: readonly Placed[],
  visible: readonly Placed[],
  draggedId: number,
  index: number
): Either<PositionError, Rebalance> => {
  const shown = visible.filter((item) => item.id !== draggedId)
  const others = all.filter((item) => item.id !== draggedId).sort(byPosition)
  const i = Math.max(0, Math.min(Math.trunc(index), shown.length))
  const before = shown[i - 1]
  const at =
    before === undefined ? 0 : others.findIndex((o) => o.id === before.id) + 1
  const after = others[at]
  const single = keyBetween(before?.position ?? null, after?.position ?? null)
  if (
    single.isRight() &&
    single.getOrElse(() => '').length <= MAX_DROP_KEY_LENGTH
  )
    return single.map((position): Rebalance => ({ kind: 'single', position }))
  const keys = spreadKeys(others.length)
  const fresh = new Map<number, string>()
  others.forEach((item, k) => fresh.set(item.id, keys[k] ?? item.position))
  const positions = new Map<number, string>()
  for (const item of others) {
    const key = fresh.get(item.id)
    if (key !== undefined && key !== item.position) positions.set(item.id, key)
  }
  return keyBetween(
    before === undefined ? null : (fresh.get(before.id) ?? null),
    after === undefined ? null : (fresh.get(after.id) ?? null)
  ).map((position): Rebalance => ({ kind: 'rebalance', positions, position }))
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

/** Days from 1970-01-01 to the proleptic Gregorian date `y-m-d` (`m` from 1). */
const daysFromCivil = (y: number, m: number, d: number): number => {
  const year = m <= 2 ? y - 1 : y
  const era = Math.floor(year / 400)
  const yoe = year - era * 400
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy
  return era * 146097 + doe - 719468
}

/** The proleptic Gregorian date `days` days after 1970-01-01. */
const civilFromDays = (days: number): [number, number, number] => {
  const z = days + 719468
  const era = Math.floor(z / 146097)
  const doe = z - era * 146097
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365
  )
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100))
  const mp = Math.floor((5 * doy + 2) / 153)
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1
  const m = mp < 10 ? mp + 3 : mp - 9
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d]
}

const pad = (n: number, width: number): string => String(n).padStart(width, '0')

/**
 * The calendar date `days` days after `date` (before it when negative), both
 * `YYYY-MM-DD`: `addDays('2026-12-31', 1)` is `'2027-01-01'`. Pure calendar
 * arithmetic, so time zones and daylight saving can't shift it.
 */
export const addDays = (date: string, days: number): string => {
  const [y = 1970, m = 1, d = 1] = date.split('-').map(Number)
  const [year, month, day] = civilFromDays(daysFromCivil(y, m, d) + days)
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

/**
 * Where a card's due date stands against today: `overdue` before today,
 * `due-soon` today or tomorrow, `later` after that, and `none` with no due
 * date or when archived.
 */
export type DueStatus = 'overdue' | 'due-soon' | 'later' | 'none'

/** The {@link DueStatus} of `card` on `today` (a local `YYYY-MM-DD` date). */
export const dueStatus = (card: Card, today: string): DueStatus => {
  if (card.due === null || card.archived) return 'none'
  if (card.due < today) return 'overdue'
  return card.due <= addDays(today, 1) ? 'due-soon' : 'later'
}

/** A card assigned to someone, with the board and list it is on. */
export type AssignedCard = {
  readonly board: Board
  readonly list: CardList
  readonly card: Card
}

/**
 * The cards on `data`'s board assigned to `user` (by `userId`) that are
 * shown: the board, the card and its list all unarchived. In no particular
 * order; {@link groupByDue} sorts them. The store's `myCards` is this over
 * every board.
 */
export const assignedCards = (
  data: BoardData,
  user: Member
): readonly AssignedCard[] => {
  if (data.board.archived) return []
  const open = new Map(
    data.lists.filter((l) => !l.archived).map((l) => [l.id, l] as const)
  )
  return data.cards.flatMap((card) => {
    const list = open.get(card.listId)
    return list === undefined ||
      card.archived ||
      !card.assignees.some((m) => m.userId === user.userId)
      ? []
      : [{ board: data.board, list, card }]
  })
}

/** One group of the My cards screen: the cards with one {@link DueStatus}. */
export type DueGroup = {
  readonly status: DueStatus
  readonly cards: readonly AssignedCard[]
}

const DUE_ORDER: readonly DueStatus[] = ['overdue', 'due-soon', 'later', 'none']

const byDueThenPlace = (a: AssignedCard, b: AssignedCard): number => {
  const dueA = a.card.due ?? ''
  const dueB = b.card.due ?? ''
  if (dueA !== dueB) return dueA < dueB ? -1 : 1
  const title = a.board.title.localeCompare(b.board.title)
  if (title !== 0) return title
  if (a.board.id !== b.board.id) return a.board.id - b.board.id
  const list = byPosition(a.list, b.list)
  return list !== 0 ? list : byPosition(a.card, b.card)
}

/**
 * `cards` in groups by {@link dueStatus} on `today`: overdue, due soon, later,
 * then no due date (`none`), leaving out empty groups. Within a group: due
 * date, then board title, then list position, then card position.
 */
export const groupByDue = (
  cards: readonly AssignedCard[],
  today: string
): readonly DueGroup[] =>
  DUE_ORDER.flatMap((status) => {
    const group = cards
      .filter((c) => dueStatus(c.card, today) === status)
      .sort(byDueThenPlace)
    return group.length === 0 ? [] : [{ status, cards: group }]
  })

/** How many of `cards` are overdue or due soon on `today`: the board list's "n due". */
export const dueCount = (
  cards: readonly AssignedCard[],
  today: string
): number =>
  cards.filter((c) => {
    const status = dueStatus(c.card, today)
    return status === 'overdue' || status === 'due-soon'
  }).length

/**
 * How many of the board's cards have `member` assigned, archived ones
 * included: how many removing them from the board unassigns.
 */
export const assignedCount = (data: BoardData, member: Member): number =>
  data.cards.filter((c) => c.assignees.some((m) => m.userId === member.userId))
    .length

/**
 * A SharePoint display name split into first and last name. This farm often
 * gives names as "Last, First": the part before the **first** comma is the
 * last name, everything after it the first name (with any middle name or
 * later commas: "Smith, Jr., John" gives first "Jr., John"). Both parts are
 * trimmed. A name with no comma is all `first`, with `last` empty.
 */
export const nameParts = (name: string): { first: string; last: string } => {
  const comma = name.indexOf(',')
  return comma === -1
    ? { first: name.trim(), last: '' }
    : { first: name.slice(comma + 1).trim(), last: name.slice(0, comma).trim() }
}

/**
 * A member's name for people to read, as "First Last" ("Ito, Dee" → "Dee
 * Ito"; see {@link nameParts}). A name with no comma shows as it is; a blank
 * one falls back to the email. Display only: `Member.name` keeps SharePoint's
 * form, which the people search shows and sorts by.
 */
export const firstLast = (member: Member): string => {
  const { first, last } = nameParts(member.name)
  return `${first} ${last}`.trim() || member.name.trim() || member.email
}

/**
 * Up to two capital letters for a member's avatar, from `name`: the first
 * letters of the first and last words ("Ann Lee" → "AL"), with a
 * "Last, First" name read as "First Last" ("Herndon, Chris" → "CH"). A single
 * word gives its first letter; a blank name gives the email's first letter.
 * Only the first name up to a second comma counts ("Lee,,John" → "L").
 */
export const initials = (member: Member): string => {
  const { first, last } = nameParts(member.name)
  const words = `${first.split(',', 1)[0] ?? ''} ${last}`
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  // One code point, even where uppercasing makes two ('ß' → 'SS').
  const letter = (word: string | undefined): string =>
    Array.from(Array.from(word ?? '')[0]?.toUpperCase() ?? '')[0] ?? ''
  if (words.length === 0) return letter(member.email)
  return words.length === 1
    ? letter(words[0])
    : letter(words[0]) + letter(words[words.length - 1])
}

/**
 * The checks every adapter makes before it writes, so each one refuses the
 * same input with the same `invalid` error. An `undefined` value passes: it
 * means a patch doesn't touch that field. The business rules (assignees must
 * be members, no cards into archived lists, at least one member) live here
 * too, with the helpers both adapters use to unassign removed members.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { formatBackground, type Background } from '../domain/background.js'
import type { Member } from '../domain/board.js'
import { isoDate } from '../domain/json.js'
import { isValidKey } from '../domain/position.js'
import { FIELDS } from '../sharepoint/schema.js'
import type { StoreError } from './board-store.port.js'

type Result<A> = Either<StoreError, A>

const ok: Result<void> = Either.right<void, StoreError>(undefined)

/** An `invalid` error in a `Left`. */
export const invalid = <A>(message: string): Result<A> =>
  Either.left<StoreError, A>({ kind: 'invalid', message })

/** Refuse a title that is empty or only whitespace. */
export const checkTitle = (title: string | undefined): Result<void> =>
  title === undefined || title.trim().length > 0
    ? ok
    : invalid<void>('title is blank')

/** The most characters a position key may have: the `CairnPosition` field's limit. */
export const MAX_POSITION_LENGTH = FIELDS.position.maxLength

/**
 * Refuse a string that isn't a fractional position key, or is longer than
 * {@link MAX_POSITION_LENGTH} (keys grow when items keep landing in the same
 * gap).
 */
export const checkPosition = (position: string | undefined): Result<void> =>
  position === undefined
    ? ok
    : !isValidKey(position)
      ? invalid<void>(`not a position key: ${position}`)
      : position.length > MAX_POSITION_LENGTH
        ? invalid<void>(
            `position key is longer than ${MAX_POSITION_LENGTH} characters`
          )
        : ok

/** Refuse a due date that isn't a real `YYYY-MM-DD` date. `null` clears it. */
export const checkDue = (due: string | null | undefined): Result<void> =>
  due === undefined || due === null
    ? ok
    : isoDate(due, 'due').fold(
        () => invalid<void>(`due is not YYYY-MM-DD: ${due}`),
        () => ok
      )

/**
 * Refuse a background whose stored form doesn't fit the `CairnBackground`
 * field. Whether its image exists isn't checked: an image can be archived at
 * any moment, so readers treat a missing one as none.
 */
export const checkBackground = (bg: Background | undefined): Result<void> =>
  bg === undefined || formatBackground(bg).length <= FIELDS.background.maxLength
    ? ok
    : invalid<void>(
        `background is longer than ${FIELDS.background.maxLength} characters`
      )

/**
 * Refuse an assignee patch that adds someone who isn't a board member. Only
 * people added by `next` are checked: someone already in `current` may stay
 * assigned after leaving the board, so unassigning one person never fails
 * because of another. People are compared by `userId`.
 */
export const checkAssignees = (
  current: readonly Member[],
  next: readonly Member[] | undefined,
  members: readonly Member[]
): Result<void> => {
  if (next === undefined) return ok
  const allowed = new Set([...members, ...current].map((m) => m.userId))
  return next.every((m) => allowed.has(m.userId))
    ? ok
    : invalid<void>('Only board members can be assigned')
}

/** Refuse a card going into an archived list (created there, moved there, placed there or restored there). */
export const checkListOpen = (list: {
  readonly archived: boolean
}): Result<void> =>
  list.archived ? invalid<void>('That list is archived') : ok

/** Refuse a member patch that would leave a board with no members. */
export const checkMembers = (
  members: readonly Member[] | undefined
): Result<void> =>
  members !== undefined && members.length === 0
    ? invalid<void>('A board needs at least one member')
    : ok

/**
 * The people in `before` who aren't in `after` (by `userId`): who a member
 * patch takes off a board, and so who must be unassigned from its cards.
 */
export const removedMembers = (
  before: readonly Member[],
  after: readonly Member[]
): readonly Member[] => {
  const kept = new Set(after.map((m) => m.userId))
  return before.filter((m) => !kept.has(m.userId))
}

/**
 * `assignees` without anyone in `removed` (by `userId`), or `null` when none
 * of them is assigned, so the card needn't change.
 */
export const withoutPeople = (
  assignees: readonly Member[],
  removed: readonly Member[]
): readonly Member[] | null => {
  const gone = new Set(removed.map((m) => m.userId))
  const left = assignees.filter((m) => !gone.has(m.userId))
  return left.length === assignees.length ? null : left
}

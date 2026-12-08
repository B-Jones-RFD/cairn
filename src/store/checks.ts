/**
 * The checks every adapter makes before it writes, so each one refuses the
 * same input with the same `invalid` error. An `undefined` value passes: it
 * means a patch doesn't touch that field.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import { isoDate } from '../domain/json.js'
import { isValidKey } from '../domain/position.js'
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

/** Refuse a string that isn't a fractional position key. */
export const checkPosition = (position: string | undefined): Result<void> =>
  position === undefined || isValidKey(position)
    ? ok
    : invalid<void>(`not a position key: ${position}`)

/** Refuse a due date that isn't a real `YYYY-MM-DD` date. `null` clears it. */
export const checkDue = (due: string | null | undefined): Result<void> =>
  due === undefined || due === null
    ? ok
    : isoDate(due, 'due').fold(
        () => invalid<void>(`due is not YYYY-MM-DD: ${due}`),
        () => ok
      )

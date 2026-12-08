/**
 * Every failure the app shows. Effects turn each `Left` and each rejected
 * `AsyncIO` into one of these, and the error banner describes it.
 *
 * @module
 */

import type { DecodeError } from '../domain/json.js'
import type { PositionError } from '../domain/position.js'
import type { StoreError } from '../store/board-store.port.js'

/**
 * What went wrong.
 *
 * - `InvalidInput`: something the person typed was refused (`error.path` names the field).
 * - `Store`: the store refused a request or couldn't be reached.
 * - `Position`: no position key could be made after the board's existing ones.
 * - `Io`: an effect failed unexpectedly (a bug, or a store that rejected
 *   instead of returning a `Left`).
 */
export type AppError =
  | { readonly kind: 'InvalidInput'; readonly error: DecodeError }
  | { readonly kind: 'Store'; readonly error: StoreError }
  | { readonly kind: 'Position'; readonly error: PositionError }
  | { readonly kind: 'Io'; readonly message: string }

const FIELDS: Readonly<Record<string, string>> = {
  title: 'Enter a title.',
}

const describeStoreError = (error: StoreError): string => {
  switch (error.kind) {
    case 'not-found':
      return `That ${error.entity} no longer exists (ID ${error.id}).`
    case 'invalid':
      return `That change was refused: ${error.message}.`
    case 'unavailable':
      return `The board store can’t be reached: ${error.message}`
  }
}

/** A sentence for the error banner. */
export const describeError = (error: AppError): string => {
  switch (error.kind) {
    case 'InvalidInput':
      return (
        FIELDS[error.error.path] ??
        `${error.error.path}: expected ${error.error.expected}.`
      )
    case 'Store':
      return describeStoreError(error.error)
    case 'Position':
      return `Couldn’t place the new item (${error.error.kind}).`
    case 'Io':
      return `Unexpected error: ${error.message}`
  }
}

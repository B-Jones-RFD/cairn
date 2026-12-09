/**
 * The app's effects: tea-set `Task`s over an {@link AppEnv}, each a call or
 * two to the {@link BoardStore}.
 *
 * Every task fails with an {@link AppError}: a store `Left` becomes `Store`,
 * a refused title `InvalidInput`, and a rejected `AsyncIO` `Io`. Nothing is
 * swallowed. Inside a task, {@link must} unwraps an `Either` or stops the task
 * with the error; `Task.fromPromise` turns that stop back into an `Err`.
 *
 * Creates are not optimistic: a task resolves with what the store returned,
 * and only then does the program show it. Edits are: the program shows an
 * {@link Edit} at once, and {@link saveEdit} returns the store's version to
 * replace it with.
 *
 * @module
 */

import type { Either } from '@b-jones-rfd/func-help'
import { Task } from '@b-jones-rfd/tea-set'
import type { BackgroundImage } from '../domain/background.js'
import {
  endOfList,
  endOfLists,
  type AssignedCard,
  type Board,
  type BoardChanges,
  type BoardData,
  type Card,
  type CardList,
  type Member,
} from '../domain/board.js'
import type { BoardId, CardId, ListId } from '../domain/ids.js'
import { text } from '../domain/json.js'
import type {
  BoardPatch,
  CardPatch,
  ListPatch,
  PositionChanges,
  Repositioned,
  StoreResult,
} from '../store/board-store.port.js'
import type { AppEnv } from './env.js'
import type { AppError } from './errors.js'

/** Carries an {@link AppError} out of a task's promise. */
class Stop {
  constructor(readonly error: AppError) {}
}

const toAppError = (error: unknown): AppError =>
  error instanceof Stop
    ? error.error
    : {
        kind: 'Io',
        message: error instanceof Error ? error.message : String(error),
      }

/** A task from async work that may {@link must stop} with an `AppError`. */
const task = <A>(work: () => Promise<A>): Task<AppError, A> =>
  Task.fromPromise(() => work(), toAppError)

/** The `Right` of `either`, or stop the task with `toError` of its `Left`. */
const must = <L, R>(either: Either<L, R>, toError: (l: L) => AppError): R =>
  either.fold(
    (l) => {
      throw new Stop(toError(l))
    },
    (r) => r
  )

/** Run a store call; a `Left` stops the task with `Store`. */
const call = async <A>(io: StoreResult<A>): Promise<A> =>
  must(await io.run(), (error): AppError => ({ kind: 'Store', error }))

/** A title as typed, trimmed; stop with `InvalidInput` if it's blank. */
const checkTitle = (title: string): string =>
  must(text(title.trim(), 'title'), (error): AppError => ({
    kind: 'InvalidInput',
    error,
  }))

/** What the app loads at start: who is signed in, and the boards. */
export type Start = {
  readonly user: Member
  readonly boards: readonly Board[]
}

/** Load the current user and the boards. */
export const start = (env: AppEnv): Task<AppError, Start> =>
  task(async () => ({
    user: await call(env.store.currentUser()),
    boards: await call(env.store.listBoards()),
  }))

/** List the boards. */
export const listBoards = (env: AppEnv): Task<AppError, readonly Board[]> =>
  task(() => call(env.store.listBoards()))

/** The site's background images, for the board backgrounds and the picker. */
export const loadImages = (
  env: AppEnv
): Task<AppError, readonly BackgroundImage[]> =>
  task(() => call(env.store.backgrounds()))

/** The current user's shown cards on every board, for My cards and its count. */
export const myCards = (env: AppEnv): Task<AppError, readonly AssignedCard[]> =>
  task(() => call(env.store.myCards()))

/** What changed on board `id` after `cursor`, for a poll. */
export const pollBoard = (
  env: AppEnv,
  id: BoardId,
  cursor: string
): Task<AppError, BoardChanges> =>
  task(() => call(env.store.changesSince(id, cursor)))

/** Create a board titled `title`; it opens empty. */
export const createBoard = (
  env: AppEnv,
  title: string
): Task<AppError, BoardData> =>
  task(async () => {
    const board = await call(
      env.store.createBoard({ title: checkTitle(title) })
    )
    return { board, lists: [], cards: [] }
  })

/** Load board `id` with its lists and cards. */
export const openBoard = (
  env: AppEnv,
  id: BoardId
): Task<AppError, BoardData> => task(() => call(env.store.loadBoard(id)))

/** Add a list titled `title` after the board's others. */
export const addList = (
  env: AppEnv,
  data: BoardData,
  title: string
): Task<AppError, CardList> =>
  task(async () => {
    const checked = checkTitle(title)
    const position = must(endOfLists(data), (error): AppError => ({
      kind: 'Position',
      error,
    }))
    return call(
      env.store.createList({ boardId: data.board.id, title: checked, position })
    )
  })

/** Add a card titled `title` at the end of list `listId`. */
export const addCard = (
  env: AppEnv,
  data: BoardData,
  listId: ListId,
  title: string
): Task<AppError, Card> =>
  task(async () => {
    const checked = checkTitle(title)
    const position = must(endOfList(data, listId), (error): AppError => ({
      kind: 'Position',
      error,
    }))
    return call(
      env.store.createCard({
        boardId: data.board.id,
        listId,
        title: checked,
        position,
      })
    )
  })

/**
 * One change: a field patch for one board, list or card's `update*`, or a
 * `reorder` (a drop that rebalanced its container) for `setPositions` on
 * board `id`.
 */
export type Edit =
  | {
      readonly entity: 'board'
      readonly id: BoardId
      readonly patch: BoardPatch
    }
  | {
      readonly entity: 'list'
      readonly id: ListId
      readonly patch: ListPatch
    }
  | {
      readonly entity: 'card'
      readonly id: CardId
      readonly patch: CardPatch
    }
  | {
      readonly entity: 'reorder'
      readonly id: BoardId
      readonly changes: PositionChanges
    }

/** What the store returned for an {@link Edit}: the entity as it now is. */
export type Saved =
  | { readonly entity: 'board'; readonly value: Board }
  | { readonly entity: 'list'; readonly value: CardList }
  | { readonly entity: 'card'; readonly value: Card }
  | { readonly entity: 'reorder'; readonly value: Repositioned }

/**
 * Send `edit` to the store as it is: titles aren't checked here, so a blank
 * one gets the store's own `invalid` error.
 */
export const saveEdit = (env: AppEnv, edit: Edit): Task<AppError, Saved> =>
  task(async (): Promise<Saved> => {
    switch (edit.entity) {
      case 'board':
        return {
          entity: 'board',
          value: await call(env.store.updateBoard(edit.id, edit.patch)),
        }
      case 'list':
        return {
          entity: 'list',
          value: await call(env.store.updateList(edit.id, edit.patch)),
        }
      case 'card':
        return {
          entity: 'card',
          value: await call(env.store.updateCard(edit.id, edit.patch)),
        }
      case 'reorder':
        return {
          entity: 'reorder',
          value: await call(env.store.setPositions(edit.id, edit.changes)),
        }
    }
  })

/** The people who can be made members (the site's users). */
export const loadSiteUsers = (env: AppEnv): Task<AppError, readonly Member[]> =>
  task(() => call(env.store.siteUsers()))

/** Archive board `id`, then list the boards to return to. */
export const archiveBoard = (
  env: AppEnv,
  id: BoardId
): Task<AppError, readonly Board[]> =>
  task(async () => {
    await call(env.store.updateBoard(id, { archived: true }))
    return call(env.store.listBoards())
  })

/** Unarchive board `id`. */
export const restoreBoard = (env: AppEnv, id: BoardId): Task<AppError, Board> =>
  task(() => call(env.store.updateBoard(id, { archived: false })))

/**
 * The app as a tea-set program: the model, the messages and a pure `update`.
 * React only renders (see `views/`); every effect is a `Cmd` built from the
 * tasks in `effects.ts`, so `update` can be tested by running its commands
 * against an {@link AppEnv} over a `MemoryStore`.
 *
 * One effect runs at a time. While `busy`, requests from the screen are
 * ignored, so two new items are never placed from the same board data (they
 * would get the same position).
 *
 * @module
 */

import {
  Cmd,
  Sub,
  Task,
  assertNever,
  type Program,
  type Result,
} from '@b-jones-rfd/tea-set'
import type {
  Board,
  BoardData,
  Card,
  CardList,
  Member,
} from '../domain/board.js'
import type { BoardId, ListId } from '../domain/ids.js'
import {
  addCard,
  addList,
  createBoard,
  listBoards,
  openBoard,
  start,
  type Start,
} from './effects.js'
import type { AppEnv } from './env.js'
import type { AppError } from './errors.js'

/** Which screen is showing, and what it shows. `error` is the banner. */
export type Model =
  | { readonly screen: 'loading'; readonly error: AppError | null }
  | {
      readonly screen: 'boards'
      readonly user: Member
      readonly boards: readonly Board[]
      readonly busy: boolean
      readonly error: AppError | null
    }
  | {
      readonly screen: 'board'
      readonly user: Member
      readonly data: BoardData
      readonly busy: boolean
      readonly error: AppError | null
    }

/** Everything that can happen. Requests come from the screens; the rest are effect results. */
export type Msg =
  | { readonly kind: 'Started'; readonly result: Result<AppError, Start> }
  | {
      readonly kind: 'BoardsLoaded'
      readonly result: Result<AppError, readonly Board[]>
    }
  | { readonly kind: 'CreateRequested'; readonly title: string }
  | { readonly kind: 'OpenRequested'; readonly boardId: BoardId }
  | {
      readonly kind: 'BoardReady'
      readonly result: Result<AppError, BoardData>
    }
  | { readonly kind: 'BackRequested' }
  | { readonly kind: 'ListAdded'; readonly title: string }
  | {
      readonly kind: 'ListCreated'
      readonly result: Result<AppError, CardList>
    }
  | {
      readonly kind: 'CardAdded'
      readonly list: ListId
      readonly title: string
    }
  | { readonly kind: 'CardCreated'; readonly result: Result<AppError, Card> }
  | { readonly kind: 'ErrorDismissed' }
  /** A failure the runtime caught outside an effect's own error handling. */
  | { readonly kind: 'Failed'; readonly error: AppError }

/** The program without its view: `main.tsx` adds a React one, tests run it bare. */
export type AppProgram = Omit<Program<void, Model, Msg>, 'view'>

const none: Cmd<Msg> = Cmd.none

/** Build the program over `env`. */
export const appProgram = (env: AppEnv): AppProgram => {
  const loadBoards: Cmd<Msg> = Task.attempt(
    (result): Msg => ({ kind: 'BoardsLoaded', result }),
    listBoards(env)
  )
  const ready = (result: Result<AppError, BoardData>): Msg => ({
    kind: 'BoardReady',
    result,
  })

  const init = (): [Model, Cmd<Msg>] => [
    { screen: 'loading', error: null },
    Task.attempt((result): Msg => ({ kind: 'Started', result }), start(env)),
  ]

  const update = (msg: Msg, model: Model): [Model, Cmd<Msg>] => {
    switch (msg.kind) {
      case 'Started':
        if (model.screen !== 'loading') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ screen: 'loading', error: msg.result.error }, none]
        return [
          {
            screen: 'boards',
            user: msg.result.value.user,
            boards: msg.result.value.boards,
            busy: false,
            error: null,
          },
          none,
        ]

      case 'BoardsLoaded':
        if (model.screen !== 'boards') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [{ ...model, boards: msg.result.value, busy: false }, none]

      case 'CreateRequested':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(ready, createBoard(env, msg.title)),
        ]

      case 'OpenRequested':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(ready, openBoard(env, msg.boardId)),
        ]

      case 'BoardReady':
        if (model.screen !== 'boards') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                screen: 'board',
                user: model.user,
                data: msg.result.value,
                busy: false,
                error: null,
              },
              none,
            ]

      case 'BackRequested':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          {
            screen: 'boards',
            user: model.user,
            boards: [],
            busy: true,
            error: null,
          },
          loadBoards,
        ]

      case 'ListAdded':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            (result): Msg => ({ kind: 'ListCreated', result }),
            addList(env, model.data, msg.title)
          ),
        ]

      case 'ListCreated': {
        if (model.screen !== 'board') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, busy: false, error: msg.result.error }, none]
        const list = msg.result.value
        if (list.boardId !== model.data.board.id)
          return [{ ...model, busy: false }, none]
        const data = { ...model.data, lists: [...model.data.lists, list] }
        return [{ ...model, data, busy: false }, none]
      }

      case 'CardAdded':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            (result): Msg => ({ kind: 'CardCreated', result }),
            addCard(env, model.data, msg.list, msg.title)
          ),
        ]

      case 'CardCreated': {
        if (model.screen !== 'board') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, busy: false, error: msg.result.error }, none]
        const card = msg.result.value
        if (card.boardId !== model.data.board.id)
          return [{ ...model, busy: false }, none]
        const data = { ...model.data, cards: [...model.data.cards, card] }
        return [{ ...model, data, busy: false }, none]
      }

      case 'ErrorDismissed':
        return [{ ...model, error: null }, none]

      case 'Failed':
        return model.screen === 'loading'
          ? [{ ...model, error: msg.error }, none]
          : [{ ...model, busy: false, error: msg.error }, none]

      default:
        return assertNever(msg)
    }
  }

  return { init, update, subscriptions: () => Sub.none }
}

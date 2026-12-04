/**
 * The app as a tea-set program: the model, the messages and a pure `update`.
 * React only renders (see `views/`); every effect is a `Cmd` built from the
 * tasks in `effects.ts`, so `update` can be tested by running its commands
 * against a fake {@link AppEnv}.
 *
 * One effect runs at a time. While `busy`, requests from the screen are
 * ignored, so two changes are never recorded from the same replica (which
 * would reuse its clock and log position).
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
import type { BoardId, ListId } from '../domain/ids.js'
import type { Profile } from '../local/profile.js'
import type {
  SavedBoard,
  SavedBoards,
  SavedReplica,
} from '../local/replica-store.js'
import type { SyncReport } from '../sync/replica.js'
import {
  addCard,
  addList,
  createBoard,
  joinBoard,
  listBoards,
  openBoard,
  setUpProfile,
  start,
  syncBoard,
  type Opened,
  type Start,
} from './effects.js'
import type { AppEnv } from './env.js'
import type { AppError } from './errors.js'

/** Which screen is showing, and what it shows. `error` is the banner. */
export type Model =
  | { readonly screen: 'loading'; readonly error: AppError | null }
  | {
      readonly screen: 'profile'
      readonly busy: boolean
      readonly error: AppError | null
    }
  | {
      readonly screen: 'boards'
      readonly profile: Profile
      readonly boards: readonly SavedBoard[]
      readonly busy: boolean
      readonly error: AppError | null
    }
  | {
      readonly screen: 'board'
      readonly profile: Profile
      readonly saved: SavedReplica
      /** The last sync, `null` until the board has synced. */
      readonly report: SyncReport | null
      readonly busy: boolean
      readonly error: AppError | null
    }

/** Everything that can happen. Requests come from the screens; the rest are effect results. */
export type Msg =
  | { readonly kind: 'Started'; readonly result: Result<AppError, Start> }
  | {
      readonly kind: 'ProfileSubmitted'
      readonly email: string
      readonly name: string
    }
  | {
      readonly kind: 'ProfileSaved'
      readonly result: Result<AppError, Profile>
    }
  | {
      readonly kind: 'BoardsLoaded'
      readonly result: Result<AppError, SavedBoards>
    }
  | { readonly kind: 'CreateRequested'; readonly title: string }
  | { readonly kind: 'JoinRequested' }
  | { readonly kind: 'OpenRequested'; readonly boardId: BoardId }
  | {
      readonly kind: 'BoardReady'
      /** `Ok(null)`: the person cancelled the folder picker. */
      readonly result: Result<AppError, Opened | null>
    }
  | { readonly kind: 'BackRequested' }
  | { readonly kind: 'ListAdded'; readonly title: string }
  | {
      readonly kind: 'CardAdded'
      readonly list: ListId
      readonly title: string
    }
  | {
      readonly kind: 'Recorded'
      readonly result: Result<AppError, SavedReplica>
    }
  | { readonly kind: 'SyncRequested' }
  | { readonly kind: 'Synced'; readonly result: Result<AppError, Opened> }
  | { readonly kind: 'ErrorDismissed' }
  /** A failure the runtime caught outside an effect's own error handling. */
  | { readonly kind: 'Failed'; readonly error: AppError }

/** The program without its view: `main.tsx` adds a React one, tests run it bare. */
export type AppProgram = Omit<Program<void, Model, Msg>, 'view'>

const none: Cmd<Msg> = Cmd.none

/** Entries skipped while opening or syncing, as a banner error, or `null`. */
const skippedError = (opened: Opened): AppError | null =>
  opened.skipped.length === 0
    ? null
    : { kind: 'SkippedLines', errors: opened.skipped }

const boardsError = (boards: SavedBoards): AppError | null =>
  boards.errors.length === 0
    ? null
    : { kind: 'UnreadableBoards', files: boards.errors }

/** Build the program over the platform `env`. */
export const appProgram = (env: AppEnv): AppProgram => {
  const loadBoards: Cmd<Msg> = Task.attempt(
    (result): Msg => ({ kind: 'BoardsLoaded', result }),
    listBoards(env)
  )
  const ready = (result: Result<AppError, Opened | null>): Msg => ({
    kind: 'BoardReady',
    result,
  })
  const recorded = (result: Result<AppError, SavedReplica>): Msg => ({
    kind: 'Recorded',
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
        return msg.result.value.profile === null
          ? [{ screen: 'profile', busy: false, error: null }, none]
          : [
              {
                screen: 'boards',
                profile: msg.result.value.profile,
                boards: msg.result.value.boards.boards,
                busy: false,
                error: boardsError(msg.result.value.boards),
              },
              none,
            ]

      case 'ProfileSubmitted':
        if (model.screen !== 'profile' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            (result): Msg => ({ kind: 'ProfileSaved', result }),
            setUpProfile(env, msg.email, msg.name)
          ),
        ]

      case 'ProfileSaved':
        if (model.screen !== 'profile') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                screen: 'boards',
                profile: msg.result.value,
                boards: [],
                busy: true,
                error: null,
              },
              loadBoards,
            ]

      case 'BoardsLoaded':
        if (model.screen !== 'boards') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                ...model,
                boards: msg.result.value.boards,
                busy: false,
                error: boardsError(msg.result.value),
              },
              none,
            ]

      case 'CreateRequested':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(ready, createBoard(env, model.profile, msg.title)),
        ]

      case 'JoinRequested':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(ready, joinBoard(env, model.profile)),
        ]

      case 'OpenRequested':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(ready, openBoard(env, msg.boardId)),
        ]

      case 'BoardReady':
        if (model.screen !== 'boards') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, busy: false, error: msg.result.error }, none]
        if (msg.result.value === null) return [{ ...model, busy: false }, none]
        return [
          {
            screen: 'board',
            profile: model.profile,
            saved: msg.result.value.saved,
            report: msg.result.value.report,
            busy: false,
            error: skippedError(msg.result.value),
          },
          none,
        ]

      case 'BackRequested':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          {
            screen: 'boards',
            profile: model.profile,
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
          Task.attempt(recorded, addList(env, model.saved, msg.title)),
        ]

      case 'CardAdded':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            recorded,
            addCard(env, model.saved, msg.list, msg.title)
          ),
        ]

      case 'Recorded':
        if (model.screen !== 'board') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [{ ...model, saved: msg.result.value, busy: false }, none]

      case 'SyncRequested':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            (result): Msg => ({ kind: 'Synced', result }),
            syncBoard(env, model.saved)
          ),
        ]

      case 'Synced':
        if (model.screen !== 'board') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                ...model,
                saved: msg.result.value.saved,
                report: msg.result.value.report,
                busy: false,
                error: skippedError(msg.result.value),
              },
              none,
            ]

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

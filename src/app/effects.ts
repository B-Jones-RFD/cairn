/**
 * The app's effects: tea-set `Task`s over an {@link AppEnv}, built from the
 * existing `AsyncIO` functions in `src/local` and `src/sync`.
 *
 * Every task fails with an {@link AppError}: a `Left` from the domain becomes
 * its matching error, and a rejected `AsyncIO` becomes `Io`. Nothing is
 * swallowed. Inside a task, {@link must} unwraps an `Either` or stops the task
 * with the error; `Task.fromPromise` turns that stop back into an `Err`.
 *
 * Write order, as `src/local/replica-store.ts` asks: append to the shared
 * folder first, then save the replica locally. The replica is saved after
 * `recover`, after `sync` and after each successful `record`.
 *
 * @module
 */

import type { Either } from '@b-jones-rfd/func-help'
import { Task } from '@b-jones-rfd/tea-set'
import type { BoardState } from '../domain/board.js'
import { CardId, ListId, type BoardId, type MemberId } from '../domain/ids.js'
import { text } from '../domain/json.js'
import type { OpBody } from '../domain/ops.js'
import { keyBetween, type PositionError } from '../domain/position.js'
import {
  createProfile,
  loadProfile,
  saveProfile,
  type Profile,
} from '../local/profile.js'
import {
  listSavedBoards,
  loadReplica,
  saveReplica,
  type SavedBoards,
  type SavedReplica,
} from '../local/replica-store.js'
import { createBoardFile, readBoardFile } from '../sync/board-file.js'
import type { LineError } from '../sync/files.js'
import {
  newReplica,
  record,
  recover,
  sync,
  type Replica,
  type SyncReport,
} from '../sync/replica.js'
import { localEnv, syncEnv, type AppEnv } from './env.js'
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

/** A title as typed, trimmed; stop with `InvalidInput` if it's blank. */
const checkTitle = (title: string): string =>
  must(text(title.trim(), 'title'), (error): AppError => ({
    kind: 'InvalidInput',
    error,
  }))

/* --------------------------------------------------------------------------
 * Profile and saved boards
 * ----------------------------------------------------------------------- */

/** What the app finds at start: the profile (`null` on first run) and the saved boards. */
export type Start = {
  readonly profile: Profile | null
  readonly boards: SavedBoards
}

/** Load the profile and the saved boards. */
export const start = (env: AppEnv): Task<AppError, Start> =>
  task(async () => {
    const profile = must(
      await loadProfile().run(localEnv(env)).run(),
      (error): AppError => ({ kind: 'Unreadable', file: 'profile.json', error })
    )
    const boards =
      profile === null
        ? { boards: [], errors: [] }
        : await listSavedBoards().run(localEnv(env)).run()
    return { profile, boards }
  })

/** List the saved boards. Unreadable files come back in `errors`. */
export const listBoards = (env: AppEnv): Task<AppError, SavedBoards> =>
  task(() => listSavedBoards().run(localEnv(env)).run())

/** Create this install's profile from what the person typed, and save it. */
export const setUpProfile = (
  env: AppEnv,
  email: string,
  name: string
): Task<AppError, Profile> =>
  task(async () => {
    const profile = must(
      createProfile(email, name.trim()).run(localEnv(env)),
      (error): AppError => ({ kind: 'InvalidInput', error })
    )
    await saveProfile(profile).run(localEnv(env)).run()
    return profile
  })

/* --------------------------------------------------------------------------
 * Boards
 * ----------------------------------------------------------------------- */

/**
 * A board ready to show. `report` is the sync that opened it (`null` for a
 * board just created); `skipped` lists entries in the shared folder that
 * couldn't be read while recovering and syncing.
 */
export type Opened = {
  readonly saved: SavedReplica
  readonly report: SyncReport | null
  readonly skipped: readonly LineError[]
}

const save = (env: AppEnv, saved: SavedReplica): Promise<void> =>
  saveReplica(saved).run(localEnv(env)).run()

const isActive = (board: BoardState, member: MemberId): boolean =>
  board.members.get(member)?.active?.value === true

/** Record a change and save. A refused change stops the task with `Record`. */
const change = async (
  env: AppEnv,
  saved: SavedReplica,
  body: OpBody
): Promise<SavedReplica> => {
  const { replica } = must(
    await record(saved.replica, body).run(syncEnv(env, saved.folder)).run(),
    (error): AppError => ({ kind: 'Record', error })
  )
  const next = { ...saved, replica }
  await save(env, next)
  return next
}

/** Stop unless the folder still holds board `boardId`. */
const checkFolder = async (
  env: AppEnv,
  folder: string,
  boardId: BoardId
): Promise<void> => {
  const marker = await readBoardFile().run(syncEnv(env, folder)).run()
  const found = marker.fold(
    (): BoardId | null => null,
    (m) => m.id
  )
  if (found !== boardId) throw new Stop({ kind: 'FolderMoved', folder, found })
}

/**
 * Recover the replica from this device's own files, sync everyone else's,
 * and save after each. Unreadable entries are skipped and reported.
 */
const catchUp = async (
  env: AppEnv,
  replica: Replica,
  folder: string
): Promise<Opened> => {
  const senv = syncEnv(env, folder)
  const recovery = await recover(replica).run(senv).run()
  await save(env, { replica: recovery.replica, folder })
  const report = await sync(recovery.replica).run(senv).run()
  const saved = { replica: report.replica, folder }
  await save(env, saved)
  return {
    saved,
    report,
    skipped: [...recovery.errors, ...report.devices.flatMap((d) => d.errors)],
  }
}

/**
 * Ask for an empty folder and make it a new board titled `title`: write
 * `board.json`, record `BoardCreated` and `MemberJoined`, and save. `null` if
 * the person cancelled the picker.
 */
export const createBoard = (
  env: AppEnv,
  profile: Profile,
  title: string
): Task<AppError, Opened | null> =>
  task(async () => {
    const checked = checkTitle(title)
    const folder = await env.pickFolder()
    if (folder === null) return null
    const boardId = must(
      await createBoardFile()
        .run({ ...syncEnv(env, folder), newId: env.newId })
        .run(),
      (error): AppError => ({ kind: 'Board', error })
    )
    const empty: SavedReplica = {
      replica: newReplica(boardId, profile.device, profile.member),
      folder,
    }
    const created = await change(env, empty, {
      kind: 'BoardCreated',
      title: checked,
    })
    const joined = await change(env, created, {
      kind: 'MemberJoined',
      member: profile.member,
      name: profile.name,
    })
    return { saved: joined, report: null, skipped: [] }
  })

/**
 * Ask for a board's folder and join it: read `board.json`, catch up, and
 * record `MemberJoined` unless this member is already active. Joining a board
 * this install already has picks up its saved replica, under the new path.
 * `null` if the person cancelled the picker.
 */
export const joinBoard = (
  env: AppEnv,
  profile: Profile
): Task<AppError, Opened | null> =>
  task(async () => {
    const folder = await env.pickFolder()
    if (folder === null) return null
    const marker = must(
      await readBoardFile().run(syncEnv(env, folder)).run(),
      (error): AppError => ({ kind: 'Board', error })
    )
    const existing = must(
      await loadReplica(marker.id).run(localEnv(env)).run(),
      (error): AppError => ({
        kind: 'Unreadable',
        file: `boards/${marker.id}.json`,
        error,
      })
    )
    const replica =
      existing?.replica ?? newReplica(marker.id, profile.device, profile.member)
    const opened = await catchUp(env, replica, folder)
    if (isActive(opened.saved.replica.board, profile.member)) return opened
    const saved = await change(env, opened.saved, {
      kind: 'MemberJoined',
      member: profile.member,
      name: profile.name,
    })
    return { ...opened, saved }
  })

/** Open a saved board: check its folder, then recover, sync and save. */
export const openBoard = (
  env: AppEnv,
  boardId: BoardId
): Task<AppError, Opened> =>
  task(async () => {
    const saved = must(
      await loadReplica(boardId).run(localEnv(env)).run(),
      (error): AppError => ({
        kind: 'Unreadable',
        file: `boards/${boardId}.json`,
        error,
      })
    )
    if (saved === null) throw new Stop({ kind: 'NoSavedBoard', boardId })
    await checkFolder(env, saved.folder, boardId)
    return catchUp(env, saved.replica, saved.folder)
  })

/** Read everyone else's new changes into the board, and save. */
export const syncBoard = (
  env: AppEnv,
  saved: SavedReplica
): Task<AppError, Opened> =>
  task(async () => {
    await checkFolder(env, saved.folder, saved.replica.boardId)
    const report = await sync(saved.replica)
      .run(syncEnv(env, saved.folder))
      .run()
    const next = { ...saved, replica: report.replica }
    await save(env, next)
    return {
      saved: next,
      report,
      skipped: report.devices.flatMap((d) => d.errors),
    }
  })

/* --------------------------------------------------------------------------
 * Lists and cards
 * ----------------------------------------------------------------------- */

const last = (keys: Iterable<string>): string | null => {
  let max: string | null = null
  for (const key of keys) if (max === null || key > max) max = key
  return max
}

/** The position after every list on the board, archived ones included. */
export const endOfLists = (board: BoardState): Either<PositionError, string> =>
  keyBetween(
    last(
      [...board.lists.values()].flatMap((l) =>
        l.position === undefined ? [] : [l.position.value]
      )
    ),
    null
  )

/** The position after every card in `list`, archived ones included. */
export const endOfList = (
  board: BoardState,
  list: ListId
): Either<PositionError, string> =>
  keyBetween(
    last(
      [...board.cards.values()].flatMap((c) =>
        c.placement?.value.list === list ? [c.placement.value.position] : []
      )
    ),
    null
  )

/** Add a list titled `title` after the others. */
export const addList = (
  env: AppEnv,
  saved: SavedReplica,
  title: string
): Task<AppError, SavedReplica> =>
  task(async () => {
    const checked = checkTitle(title)
    const position = must(
      endOfLists(saved.replica.board),
      (error): AppError => ({ kind: 'Position', error })
    )
    await checkFolder(env, saved.folder, saved.replica.boardId)
    return change(env, saved, {
      kind: 'ListCreated',
      list: ListId(env.newId()),
      title: checked,
      position,
    })
  })

/** Add a card titled `title` at the end of `list`. */
export const addCard = (
  env: AppEnv,
  saved: SavedReplica,
  list: ListId,
  title: string
): Task<AppError, SavedReplica> =>
  task(async () => {
    const checked = checkTitle(title)
    const position = must(
      endOfList(saved.replica.board, list),
      (error): AppError => ({ kind: 'Position', error })
    )
    await checkFolder(env, saved.folder, saved.replica.boardId)
    return change(env, saved, {
      kind: 'CardCreated',
      card: CardId(env.newId()),
      list,
      position,
      title: checked,
    })
  })

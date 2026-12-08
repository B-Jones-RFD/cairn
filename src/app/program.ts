/**
 * The app as a tea-set program: the model, the messages and a pure `update`.
 * React only renders (see `views/`); every effect is a `Cmd` built from the
 * tasks in `effects.ts`, so `update` can be tested by running its commands
 * against an {@link AppEnv} over a `MemoryStore`.
 *
 * Two kinds of work:
 *
 * - **Loads and creates** run one at a time. While `busy`, requests from the
 *   screen are ignored, so two new items are never placed from the same board
 *   data (they would get the same position).
 * - **Edits** are optimistic. An `*Edited` message changes the model at once
 *   and joins the `saving` queue, which sends one edit at a time, in order.
 *   When the store answers, its version replaces the entity, and the edits
 *   still queued are laid over it again, so a slow answer never undoes a
 *   newer edit on screen. If the store fails, the banner shows the error, the
 *   queue is dropped and the board is reloaded: no per-edit undo.
 *
 * Edits are ignored while `busy`; creates and leaving the board wait for the
 * queue to empty.
 *
 * A drag-and-drop arrives as `CardDropped` or `ListDropped`: the target and an
 * index. The program works out the new position key from the board as it is
 * now and turns the drop into one `CardEdited` or `ListEdited`, so a drop is
 * an ordinary optimistic edit. A drop that changes nothing sends nothing.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import {
  Cmd,
  Sub,
  Task,
  assertNever,
  type Program,
  type Result,
} from '@b-jones-rfd/tea-set'
import {
  cardsInList,
  endOfList,
  positionAt,
  visibleLists,
  type Board,
  type BoardData,
  type Card,
  type CardList,
  type Member,
} from '../domain/board.js'
import type { BoardId, CardId, ListId } from '../domain/ids.js'
import type {
  BoardPatch,
  CardPatch,
  ListPatch,
} from '../store/board-store.port.js'
import {
  addCard,
  addList,
  archiveBoard,
  createBoard,
  listBoards,
  loadSiteUsers,
  openBoard,
  restoreBoard,
  saveEdit,
  start,
  type Edit,
  type Saved,
  type Start,
} from './effects.js'
import type { AppEnv } from './env.js'
import type { AppError } from './errors.js'

/** The dialog or panel open over a board, besides a card. */
export type Panel = 'members' | 'archived'

/** One board, open. */
export type BoardScreen = {
  readonly screen: 'board'
  readonly user: Member
  readonly data: BoardData
  /** Today's local date (`YYYY-MM-DD`) when the board was loaded, for overdue marks. */
  readonly today: string
  /** The card whose dialog is open. */
  readonly openCard: CardId | null
  readonly panel: Panel | null
  /**
   * The site's users for the member picker: `null` until the members dialog
   * first opens on this board, `'loading'` while they load.
   */
  readonly siteUsers: readonly Member[] | 'loading' | null
  /** Edits not yet saved, oldest first. The first is with the store. */
  readonly saving: readonly Edit[]
  readonly busy: boolean
  readonly error: AppError | null
}

/** Which screen is showing, and what it shows. `error` is the banner. */
export type Model =
  | { readonly screen: 'loading'; readonly error: AppError | null }
  | {
      readonly screen: 'boards'
      readonly user: Member
      /** Every board, archived ones included. */
      readonly boards: readonly Board[]
      readonly busy: boolean
      readonly error: AppError | null
    }
  | BoardScreen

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
  /** Change the open board's fields. */
  | { readonly kind: 'BoardEdited'; readonly patch: BoardPatch }
  /** Change a list's fields. */
  | {
      readonly kind: 'ListEdited'
      readonly list: ListId
      readonly patch: ListPatch
    }
  /**
   * Change a card's fields. A `listId` without a `position` moves the card to
   * the end of that list.
   */
  | {
      readonly kind: 'CardEdited'
      readonly card: CardId
      readonly patch: CardPatch
    }
  /**
   * A card dropped into list `list` at `index` among that list's visible
   * cards, not counting the card itself (0 is the top).
   */
  | {
      readonly kind: 'CardDropped'
      readonly card: CardId
      readonly list: ListId
      readonly index: number
    }
  /**
   * A list dropped at `index` among the board's visible lists, not counting
   * the list itself (0 is the left end).
   */
  | {
      readonly kind: 'ListDropped'
      readonly list: ListId
      readonly index: number
    }
  | { readonly kind: 'EditSaved'; readonly result: Result<AppError, Saved> }
  | {
      readonly kind: 'BoardReloaded'
      readonly result: Result<AppError, BoardData>
    }
  | { readonly kind: 'CardOpened'; readonly card: CardId }
  | { readonly kind: 'CardClosed' }
  | { readonly kind: 'PanelOpened'; readonly panel: Panel }
  | { readonly kind: 'PanelClosed' }
  | {
      readonly kind: 'SiteUsersLoaded'
      readonly result: Result<AppError, readonly Member[]>
    }
  /** Archive the open board and return to the board list. */
  | { readonly kind: 'BoardArchived' }
  | {
      readonly kind: 'BoardArchiveSaved'
      readonly result: Result<AppError, readonly Board[]>
    }
  /** Unarchive a board from the board list. */
  | { readonly kind: 'BoardRestored'; readonly boardId: BoardId }
  | {
      readonly kind: 'BoardRestoreSaved'
      readonly result: Result<AppError, Board>
    }
  | { readonly kind: 'ErrorDismissed' }
  /** A failure the runtime caught outside an effect's own error handling. */
  | { readonly kind: 'Failed'; readonly error: AppError }

/** The program without its view: `main.tsx` adds a React one, tests run it bare. */
export type AppProgram = Omit<Program<void, Model, Msg>, 'view'>

const none: Cmd<Msg> = Cmd.none

/** `patch` without a blank `title`, which the store will refuse: it isn't shown meanwhile. */
const shown = <P extends { readonly title?: string }>(patch: P): P => {
  if (patch.title === undefined || patch.title.trim() !== '') return patch
  const { title: _blank, ...rest } = patch
  return rest as P
}

/** `patch` with its `title`, if any, trimmed. */
const trimmed = <P extends { readonly title?: string }>(patch: P): P =>
  patch.title === undefined ? patch : { ...patch, title: patch.title.trim() }

/** `data` as it looks once `edit` is saved. */
const applyEdit = (data: BoardData, edit: Edit): BoardData => {
  switch (edit.entity) {
    case 'board':
      return edit.id === data.board.id
        ? { ...data, board: { ...data.board, ...shown(edit.patch) } }
        : data
    case 'list':
      return {
        ...data,
        lists: data.lists.map((l) =>
          l.id === edit.id ? { ...l, ...shown(edit.patch) } : l
        ),
      }
    case 'card':
      return {
        ...data,
        cards: data.cards.map((c) =>
          c.id === edit.id ? { ...c, ...shown(edit.patch) } : c
        ),
      }
  }
}

/** `data` with the store's version of an entity in place of the one shown. */
const replace = (data: BoardData, saved: Saved): BoardData => {
  switch (saved.entity) {
    case 'board':
      return saved.value.id === data.board.id
        ? { ...data, board: saved.value }
        : data
    case 'list':
      return {
        ...data,
        lists: data.lists.map((l) =>
          l.id === saved.value.id ? saved.value : l
        ),
      }
    case 'card':
      return {
        ...data,
        cards: data.cards.map((c) =>
          c.id === saved.value.id ? saved.value : c
        ),
      }
  }
}

/** An open card stays open only while it is shown on the board. */
const stillOpen = (data: BoardData, card: CardId | null): CardId | null => {
  if (card === null) return null
  const found = data.cards.find((c) => c.id === card)
  const list = data.lists.find((l) => l.id === found?.listId)
  return found !== undefined && !found.archived && list?.archived === false
    ? card
    : null
}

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
  const send = (edit: Edit): Cmd<Msg> =>
    Task.attempt(
      (result): Msg => ({ kind: 'EditSaved', result }),
      saveEdit(env, edit)
    )
  const reload = (boardId: BoardId): Cmd<Msg> =>
    Task.attempt(
      (result): Msg => ({ kind: 'BoardReloaded', result }),
      openBoard(env, boardId)
    )

  /**
   * Show `edit` at once and queue it; send it now if nothing else is saving.
   * An empty patch is ignored.
   */
  const enqueue = (model: BoardScreen, edit: Edit): [Model, Cmd<Msg>] => {
    if (Object.keys(edit.patch).length === 0) return [model, none]
    const data = applyEdit(model.data, edit)
    return [
      {
        ...model,
        data,
        openCard: stillOpen(data, model.openCard),
        saving: [...model.saving, edit],
        error: null,
      },
      model.saving.length === 0 ? send(edit) : none,
    ]
  }

  /**
   * The `CardEdited` patch to queue for `card`, or `null` to ignore the
   * request: restoring a card whose list is archived, or moving it to a list
   * that isn't shown on this board. A move without a position goes to the end
   * of the target list.
   */
  const cardEdit = (
    data: BoardData,
    card: Card,
    patch: CardPatch
  ): Either<AppError, CardPatch> | null => {
    const listOf = (id: ListId) => data.lists.find((l) => l.id === id)
    if (patch.archived === false && listOf(card.listId)?.archived !== false)
      return null
    if (patch.listId === undefined || patch.listId === card.listId)
      return Either.right<CardPatch, AppError>(withoutListId(patch))
    const target = listOf(patch.listId)
    if (target === undefined || target.archived) return null
    if (patch.position !== undefined)
      return Either.right<CardPatch, AppError>(patch)
    return endOfList(data, target.id)
      .mapLeft((error): AppError => ({ kind: 'Position', error }))
      .map((position): CardPatch => ({ ...patch, position }))
  }

  const init = (): [Model, Cmd<Msg>] => [
    { screen: 'loading', error: null },
    Task.attempt((result): Msg => ({ kind: 'Started', result }), start(env)),
  ]

  /** The board screen for freshly loaded `data`. */
  const boardScreen = (user: Member, data: BoardData): BoardScreen => ({
    screen: 'board',
    user,
    data,
    today: env.today(),
    openCard: null,
    panel: null,
    siteUsers: null,
    saving: [],
    busy: false,
    error: null,
  })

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
          : [boardScreen(model.user, msg.result.value), none]

      case 'BackRequested':
        if (model.screen !== 'board' || model.busy || model.saving.length > 0)
          return [model, none]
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

      case 'BoardEdited':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return enqueue(model, {
          entity: 'board',
          id: model.data.board.id,
          patch: trimmed(msg.patch),
        })

      case 'ListEdited':
        if (model.screen !== 'board' || model.busy) return [model, none]
        if (!model.data.lists.some((l) => l.id === msg.list))
          return [model, none]
        return enqueue(model, {
          entity: 'list',
          id: msg.list,
          patch: trimmed(msg.patch),
        })

      case 'CardEdited': {
        if (model.screen !== 'board' || model.busy) return [model, none]
        const card = model.data.cards.find((c) => c.id === msg.card)
        if (card === undefined) return [model, none]
        const patch = cardEdit(model.data, card, trimmed(msg.patch))
        if (patch === null) return [model, none]
        return patch.fold(
          (error): [Model, Cmd<Msg>] => [{ ...model, error }, none],
          (value) =>
            enqueue(model, { entity: 'card', id: card.id, patch: value })
        )
      }

      case 'CardDropped': {
        if (model.screen !== 'board' || model.busy) return [model, none]
        const card = model.data.cards.find((c) => c.id === msg.card)
        const target = model.data.lists.find((l) => l.id === msg.list)
        if (card === undefined || card.archived || target?.archived !== false)
          return [model, none]
        const shownCards = cardsInList(model.data, msg.list)
        const others = shownCards.filter((c) => c.id !== card.id)
        const index = clamp(msg.index, others.length)
        if (
          card.listId === msg.list &&
          shownCards.findIndex((c) => c.id === card.id) === index
        )
          return [model, none]
        return positionAt(others, index).fold(
          (error): [Model, Cmd<Msg>] => [
            { ...model, error: { kind: 'Position', error } },
            none,
          ],
          (position) =>
            update(
              {
                kind: 'CardEdited',
                card: card.id,
                patch:
                  card.listId === msg.list
                    ? { position }
                    : { listId: msg.list, position },
              },
              model
            )
        )
      }

      case 'ListDropped': {
        if (model.screen !== 'board' || model.busy) return [model, none]
        const shownLists = visibleLists(model.data)
        const current = shownLists.findIndex((l) => l.id === msg.list)
        if (current === -1) return [model, none]
        const others = shownLists.filter((l) => l.id !== msg.list)
        const index = clamp(msg.index, others.length)
        if (index === current) return [model, none]
        return positionAt(others, index).fold(
          (error): [Model, Cmd<Msg>] => [
            { ...model, error: { kind: 'Position', error } },
            none,
          ],
          (position) =>
            update(
              { kind: 'ListEdited', list: msg.list, patch: { position } },
              model
            )
        )
      }

      case 'EditSaved': {
        if (model.screen !== 'board' || model.saving.length === 0)
          return [model, none]
        if (msg.result.kind === 'Err')
          return [
            { ...model, saving: [], busy: true, error: msg.result.error },
            reload(model.data.board.id),
          ]
        const rest = model.saving.slice(1)
        const data = rest.reduce(
          applyEdit,
          replace(model.data, msg.result.value)
        )
        const next = rest[0]
        return [
          {
            ...model,
            data,
            openCard: stillOpen(data, model.openCard),
            saving: rest,
          },
          next === undefined ? none : send(next),
        ]
      }

      case 'BoardReloaded': {
        if (model.screen !== 'board') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, busy: false, error: msg.result.error }, none]
        const data = msg.result.value
        if (data.board.id !== model.data.board.id)
          return [{ ...model, busy: false }, none]
        return [
          {
            ...model,
            data,
            today: env.today(),
            openCard: stillOpen(data, model.openCard),
            busy: false,
          },
          none,
        ]
      }

      case 'CardOpened':
        if (model.screen !== 'board') return [model, none]
        return [
          {
            ...model,
            openCard: stillOpen(model.data, msg.card),
            panel: null,
          },
          none,
        ]

      case 'CardClosed':
        if (model.screen !== 'board') return [model, none]
        return [{ ...model, openCard: null }, none]

      case 'PanelOpened': {
        if (model.screen !== 'board') return [model, none]
        const opened: BoardScreen = {
          ...model,
          panel: msg.panel,
          openCard: null,
        }
        if (msg.panel !== 'members' || model.siteUsers !== null)
          return [opened, none]
        return [
          { ...opened, siteUsers: 'loading' },
          Task.attempt(
            (result): Msg => ({ kind: 'SiteUsersLoaded', result }),
            loadSiteUsers(env)
          ),
        ]
      }

      case 'PanelClosed':
        if (model.screen !== 'board') return [model, none]
        return [{ ...model, panel: null }, none]

      case 'SiteUsersLoaded':
        if (model.screen !== 'board' || model.siteUsers !== 'loading')
          return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, siteUsers: null, error: msg.result.error }, none]
          : [{ ...model, siteUsers: msg.result.value }, none]

      case 'BoardArchived':
        if (model.screen !== 'board' || model.busy || model.saving.length > 0)
          return [model, none]
        return [
          { ...model, busy: true, error: null },
          Task.attempt(
            (result): Msg => ({ kind: 'BoardArchiveSaved', result }),
            archiveBoard(env, model.data.board.id)
          ),
        ]

      case 'BoardArchiveSaved':
        if (model.screen !== 'board') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                screen: 'boards',
                user: model.user,
                boards: msg.result.value,
                busy: false,
                error: null,
              },
              none,
            ]

      case 'BoardRestored':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return [
          {
            ...model,
            boards: model.boards.map((b) =>
              b.id === msg.boardId ? { ...b, archived: false } : b
            ),
            busy: true,
            error: null,
          },
          Task.attempt(
            (result): Msg => ({ kind: 'BoardRestoreSaved', result }),
            restoreBoard(env, msg.boardId)
          ),
        ]

      case 'BoardRestoreSaved': {
        if (model.screen !== 'boards') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, error: msg.result.error }, loadBoards]
        const saved = msg.result.value
        return [
          {
            ...model,
            boards: model.boards.map((b) => (b.id === saved.id ? saved : b)),
            busy: false,
          },
          none,
        ]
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

/** `index` as a whole number from 0 to `max`. */
const clamp = (index: number, max: number): number =>
  Math.max(0, Math.min(Math.trunc(index), max))

/** `patch` without its `listId`: it names the card's own list, so nothing moves. */
const withoutListId = (patch: CardPatch): CardPatch => {
  if (patch.listId === undefined) return patch
  const { listId: _same, ...rest } = patch
  return rest
}

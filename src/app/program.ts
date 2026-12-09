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
 *   When the store answers, its copy replaces the entity if its `version` is
 *   higher than the one shown, and the edits still queued are laid over it
 *   again, so a slow answer never undoes a newer edit on screen. If the store
 *   fails, the banner shows the error, the queue is dropped and the board is
 *   reloaded: no per-edit undo.
 *
 * Edits are ignored while `busy`; creates and leaving the board wait for the
 * queue to empty.
 *
 * A drag-and-drop arrives as `CardDropped` or `ListDropped`: the target and an
 * index. The program works out the new position key from the board as it is
 * now (`placeDrop`) and turns the drop into one `CardEdited` or `ListEdited`,
 * so a drop is an ordinary optimistic edit. When no short key fits (tied
 * neighbours, or keys grown long), the drop rebalances its container instead:
 * one `reorder` edit with fresh keys for the container's items and the
 * dropped one, queued and shown like any other edit and saved with
 * `setPositions`. A drop that changes nothing sends nothing.
 *
 * **Polling** brings in other people's changes while the tab is visible (see
 * `subs.ts` for the timer). Each `PollTick` starts one poll, unless one is in
 * flight or the screen is `busy`. The board list re-reads every board and
 * merges by id (a board shown at a higher or equal `version` stays); a
 * board asks `changesSince` its `cursor`, merges what comes back (a higher
 * `version` replaces; an equal or lower one is ignored, so a poll read just
 * before a save can't undo it, even in the same second) and lays the queued
 * edits over it again, as a save does. Creates merge the same way. A failed
 * poll never shows the banner: it counts a failure, and enough of them in a
 * row show a "retrying" note and slow the timer, until a poll succeeds. A
 * board that is no longer found returns to the board list.
 *
 * **Members.** Removing a member unassigns them from the board's cards (the
 * store does it, as part of the board update). When they have cards, the
 * removal waits in `removing` until the user confirms it; the last member
 * can't be removed. Once any member change is saved, the board polls at once
 * (or again as soon as a poll in flight returns), so the unassigned cards
 * show.
 *
 * **My cards** lists the current user's cards on every board, grouped by due
 * date (see `groupByDue`). It loads with `myCards` when opened and re-reads
 * it every 60 seconds while visible (see `subs.ts`), with the same failure
 * count and back-off as the other screens. Opening a card from it opens the
 * card's board, then the card's dialog once the board has loaded; Back from
 * that board returns to My cards. The board list shows how many of those
 * cards are overdue or due soon ("3 due"): it counts with `myCards` when the
 * list is shown and again every 60 seconds of its polls, and a failed count
 * just leaves the number out, with no banner and no failure counted.
 *
 * **Background images** (the site's library) are read quietly, outside the
 * polls: when the app starts, on entering the board list and when the
 * background dialog opens, one read at a time. Every screen keeps them
 * (`images`, `null` until a read first succeeds, so "no images" and "not
 * known yet" stay apart). A failed read changes nothing else: no banner, no failure
 * counted; boards just show no image until a read succeeds. Picking a
 * background is an ordinary board edit; picking the one the board has sends
 * nothing.
 *
 * @module
 */

import { Either } from '@b-jones-rfd/func-help'
import {
  Cmd,
  Task,
  assertNever,
  type Program,
  type Result,
} from '@b-jones-rfd/tea-set'
import { sameBackground, type BackgroundImage } from '../domain/background.js'
import {
  applyChanges,
  assignedCount,
  cardsInList,
  dueCount,
  endOfList,
  newer,
  newestModified,
  placeDrop,
  visibleLists,
  type AssignedCard,
  type Board,
  type BoardChanges,
  type BoardData,
  type Card,
  type CardList,
  type Member,
} from '../domain/board.js'
import { CardId, ListId, type BoardId } from '../domain/ids.js'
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
  loadImages,
  loadSiteUsers,
  myCards,
  openBoard,
  pollBoard,
  restoreBoard,
  saveEdit,
  start,
  type Edit,
  type Saved,
  type Start,
} from './effects.js'
import type { AppEnv } from './env.js'
import type { AppError } from './errors.js'
import { COUNT_EVERY_MS, pollInterval, subscriptions } from './subs.js'

/** The dialog or panel open over a board, besides a card. */
export type Panel = 'members' | 'archived' | 'background'

/** The site's background images, which every screen keeps. */
export type Backgrounds = {
  /**
   * The images, as last read, or `null` until a read first succeeds (not
   * known yet, as against an empty library). A failed read leaves them as
   * they were.
   */
  readonly images: readonly BackgroundImage[] | null
  /** Whether a read is in flight. */
  readonly loadingImages: boolean
}

/** Where polling stands, on the board list and on a board. */
export type Polling = {
  /** Whether the tab is visible: polls run only then. */
  readonly visible: boolean
  /** Whether a poll is in flight. */
  readonly polling: boolean
  /** How many polls in a row have failed: 0 after a success. */
  readonly failures: number
}

/** One board, open. */
export type BoardScreen = Polling &
  Backgrounds & {
    readonly screen: 'board'
    readonly user: Member
    readonly data: BoardData
    /**
     * Where the next poll's `changesSince` starts: the newest `modified` when the
     * board was loaded, then each poll's returned cursor.
     */
    readonly cursor: string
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
    /** A member whose removal (which unassigns them from cards) waits for the user to confirm. */
    readonly removing: Member | null
    /**
     * Whether to poll again as soon as the poll in flight returns: a member
     * change was saved after it started, so it may have missed the cards that
     * change unassigned.
     */
    readonly pollAgain: boolean
    /** Where Back goes: the board list, or My cards when the board was opened from there. */
    readonly back: 'boards' | 'mine'
    readonly busy: boolean
    readonly error: AppError | null
  }

/** The board list. */
export type BoardsScreen = Polling &
  Backgrounds & {
    readonly screen: 'boards'
    readonly user: Member
    /** Every board, archived ones included. */
    readonly boards: readonly Board[]
    /**
     * How many of the user's cards are overdue or due soon, shown beside My
     * cards: `null` until counted, or when the last count failed.
     */
    readonly due: number | null
    /** Whether a count is in flight. */
    readonly counting: boolean
    /** Milliseconds of poll ticks since the last count started. */
    readonly countAge: number
    readonly busy: boolean
    readonly error: AppError | null
  }

/** My cards: the current user's cards on every board. */
export type MineScreen = Polling &
  Backgrounds & {
    readonly screen: 'mine'
    readonly user: Member
    /** The user's shown cards, or `null` until they first load. */
    readonly cards: readonly AssignedCard[] | null
    /** Today's local date (`YYYY-MM-DD`) when the cards were last read, for the groups. */
    readonly today: string
    /** The card to open once its board has loaded, while `busy` opening it. */
    readonly opening: CardId | null
    readonly busy: boolean
    readonly error: AppError | null
  }

/** Which screen is showing, and what it shows. `error` is the banner. */
export type Model =
  | (Backgrounds & {
      readonly screen: 'loading'
      /** Whether the tab is visible, kept for the screen that follows. */
      readonly visible: boolean
      readonly error: AppError | null
    })
  | BoardsScreen
  | MineScreen
  | BoardScreen

/**
 * The browser tab's title for `model`: the page's name, with no "cairn"
 * suffix (the favicon tells cairn's tabs apart). "cairn" while the app
 * starts, "Boards" on the board list, "My cards", and the board's title on a
 * board, which follows renames, yours or a poll's. Opening a board keeps the
 * screen it was opened from (and so its title) until the board has loaded.
 * `main.tsx` sets it before each render.
 */
export const pageTitle = (model: Model): string => {
  switch (model.screen) {
    case 'loading':
      return 'cairn'
    case 'boards':
      return 'Boards'
    case 'mine':
      return 'My cards'
    case 'board':
      return model.data.board.title
  }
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
  /** Leave a board (for the board list or My cards) or My cards (for the board list). */
  | { readonly kind: 'BackRequested' }
  /** Open My cards from the board list. */
  | { readonly kind: 'MyCardsOpened' }
  | {
      readonly kind: 'MyCardsLoaded'
      readonly result: Result<AppError, readonly AssignedCard[]>
    }
  | {
      readonly kind: 'MyCardsPolled'
      readonly result: Result<AppError, readonly AssignedCard[]>
    }
  /** The board list's count of overdue and due-soon cards came back. */
  | {
      readonly kind: 'DueCounted'
      readonly result: Result<AppError, readonly AssignedCard[]>
    }
  /** Open card `card` on board `boardId` from My cards. */
  | {
      readonly kind: 'CardOpenedFromMine'
      readonly boardId: BoardId
      readonly card: CardId
    }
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
  /**
   * Remove `member` from the open board. Ignored for the last member; asks
   * first (`removing`) when they are assigned to any card.
   */
  | { readonly kind: 'MemberRemoveRequested'; readonly member: Member }
  /** Go ahead with the removal waiting in `removing`. */
  | { readonly kind: 'MemberRemoveConfirmed' }
  /** Drop the removal waiting in `removing`. */
  | { readonly kind: 'MemberRemoveCancelled' }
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
  /** The tab was shown or hidden (also sent once at start). Shown again polls at once. */
  | { readonly kind: 'VisibilityChanged'; readonly visible: boolean }
  /** Time to poll for other people's changes. */
  | { readonly kind: 'PollTick' }
  | {
      readonly kind: 'BoardPolled'
      readonly boardId: BoardId
      readonly result: Result<AppError, BoardChanges>
    }
  | {
      readonly kind: 'BoardsPolled'
      readonly result: Result<AppError, readonly Board[]>
    }
  /** The site's background images came back. */
  | {
      readonly kind: 'ImagesLoaded'
      readonly result: Result<AppError, readonly BackgroundImage[]>
    }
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
    case 'reorder': {
      if (edit.id !== data.board.id) return data
      const lists = new Map(
        (edit.changes.lists ?? []).map((l) => [l.id, l] as const)
      )
      const cards = new Map(
        (edit.changes.cards ?? []).map((c) => [c.id, c] as const)
      )
      return {
        ...data,
        lists: data.lists.map((l) => {
          const change = lists.get(l.id)
          return change === undefined ? l : { ...l, position: change.position }
        }),
        cards: data.cards.map((c) => {
          const change = cards.get(c.id)
          return change === undefined
            ? c
            : {
                ...c,
                position: change.position,
                listId: change.listId ?? c.listId,
              }
        }),
      }
    }
  }
}

/** Whether `edit` changes nothing, so it isn't queued. */
const isEmpty = (edit: Edit): boolean =>
  edit.entity === 'reorder'
    ? (edit.changes.lists ?? []).length === 0 &&
      (edit.changes.cards ?? []).length === 0
    : Object.keys(edit.patch).length === 0

/**
 * `data` with the store's copy of a saved entity in place of the one shown,
 * when the saved copy is {@link newer} (a higher `version`). A copy that a
 * poll has already overtaken is ignored.
 */
const replace = (data: BoardData, saved: Saved): BoardData => {
  switch (saved.entity) {
    case 'board':
      return saved.value.id === data.board.id && newer(saved.value, data.board)
        ? { ...data, board: saved.value }
        : data
    case 'list':
      return {
        ...data,
        lists: data.lists.map((l) =>
          l.id === saved.value.id && newer(saved.value, l) ? saved.value : l
        ),
      }
    case 'card':
      return {
        ...data,
        cards: data.cards.map((c) =>
          c.id === saved.value.id && newer(saved.value, c) ? saved.value : c
        ),
      }
    case 'reorder':
      return applyChanges(data, {
        board: null,
        lists: saved.value.lists.filter((l) => l.boardId === data.board.id),
        cards: saved.value.cards.filter((c) => c.boardId === data.board.id),
        cursor: '',
      })
  }
}

/**
 * The board list after a poll: `polled`, in its order, except that a board
 * shown at a version at least as high as the polled copy stays as shown (a
 * poll read before a restore can't undo it). Boards the poll didn't return
 * are dropped.
 */
const mergeBoards = (
  shown: readonly Board[],
  polled: readonly Board[]
): readonly Board[] => {
  const byId = new Map(shown.map((b) => [b.id, b] as const))
  return polled.map((b) => {
    const current = byId.get(b.id)
    return current === undefined || newer(b, current) ? b : current
  })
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

/**
 * The open card once `before` has become `after` by the user's own change:
 * closed if that change hid it, otherwise left as it is, so a card someone
 * else archived stays open until the user closes it.
 */
const keepOpen = (
  before: BoardData,
  after: BoardData,
  card: CardId | null
): CardId | null =>
  stillOpen(before, card) !== null && stillOpen(after, card) === null
    ? null
    : card

/** What a screen hands on to the next one: the user, polling and the images. */
type Carried = Polling & Backgrounds & { readonly user: Member }

/** `patch` without a `background` equal to `current`: picking the board's own background sends nothing. */
const changedBackground = (patch: BoardPatch, current: Board): BoardPatch => {
  if (
    patch.background === undefined ||
    !sameBackground(patch.background, current.background)
  )
    return patch
  const { background: _same, ...rest } = patch
  return rest
}

/** No poll in flight and no failures, seen from a tab that is `visible`. */
const idle = (visible: boolean): Polling => ({
  visible,
  polling: false,
  failures: 0,
})

/** Whether `error` says board `id` no longer exists. */
const boardGone = (error: AppError, id: BoardId): boolean =>
  error.kind === 'Store' &&
  error.error.kind === 'not-found' &&
  error.error.entity === 'board' &&
  error.error.id === id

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
    if (isEmpty(edit)) return [model, none]
    const data = applyEdit(model.data, edit)
    return [
      {
        ...model,
        data,
        openCard: keepOpen(model.data, data, model.openCard),
        saving: [...model.saving, edit],
        error: null,
      },
      model.saving.length === 0 ? send(edit) : none,
    ]
  }

  const loadMine: Cmd<Msg> = Task.attempt(
    (result): Msg => ({ kind: 'MyCardsLoaded', result }),
    myCards(env)
  )
  const countDue: Cmd<Msg> = Task.attempt(
    (result): Msg => ({ kind: 'DueCounted', result }),
    myCards(env)
  )
  const readImages: Cmd<Msg> = Task.attempt(
    (result): Msg => ({ kind: 'ImagesLoaded', result }),
    loadImages(env)
  )

  /** `model` reading the images, unless a read is already in flight. */
  const withImages = <M extends Model>(model: M): [M, Cmd<Msg>] =>
    model.loadingImages
      ? [model, none]
      : [{ ...model, loadingImages: true }, readImages]

  /**
   * The board list showing `boards`, entered from `from` with `cmd` to run;
   * it counts the due cards at once, and reads the images unless `reread` is
   * false (at startup, which has its own read).
   */
  const toBoards = (
    from: Carried,
    boards: readonly Board[],
    busy: boolean,
    error: AppError | null,
    cmd: Cmd<Msg>,
    reread = true
  ): [Model, Cmd<Msg>] => {
    const entered: BoardsScreen = {
      screen: 'boards',
      user: from.user,
      boards,
      due: null,
      counting: true,
      countAge: 0,
      busy,
      error,
      visible: from.visible,
      polling: false,
      failures: from.failures,
      images: from.images,
      loadingImages: from.loadingImages,
    }
    const [model, imagesCmd] = reread ? withImages(entered) : [entered, none]
    return [model, Cmd.batch(cmd, countDue, imagesCmd)]
  }

  /** The board list, loading, as left from a board or My cards. */
  const backToBoards = (
    model: BoardScreen | MineScreen,
    error: AppError | null
  ): [Model, Cmd<Msg>] => toBoards(model, [], true, error, loadBoards)

  /** My cards, loading, entered from `from`. */
  const toMine = (from: Carried): [Model, Cmd<Msg>] => [
    {
      screen: 'mine',
      user: from.user,
      cards: null,
      today: env.today(),
      opening: null,
      busy: true,
      error: null,
      visible: from.visible,
      polling: false,
      failures: from.failures,
      images: from.images,
      loadingImages: from.loadingImages,
    },
    loadMine,
  ]

  /** Start a poll for `model`'s screen. */
  const poll = (model: Model): Cmd<Msg> => {
    switch (model.screen) {
      case 'loading':
        return none
      case 'boards':
        return Task.attempt(
          (result): Msg => ({ kind: 'BoardsPolled', result }),
          listBoards(env)
        )
      case 'mine':
        return Task.attempt(
          (result): Msg => ({ kind: 'MyCardsPolled', result }),
          myCards(env)
        )
      case 'board': {
        const boardId = model.data.board.id
        return Task.attempt(
          (result): Msg => ({ kind: 'BoardPolled', boardId, result }),
          pollBoard(env, boardId, model.cursor)
        )
      }
    }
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
    {
      screen: 'loading',
      visible: true,
      error: null,
      images: null,
      loadingImages: true,
    },
    Cmd.batch(
      Task.attempt((result): Msg => ({ kind: 'Started', result }), start(env)),
      readImages
    ),
  ]

  /**
   * The board screen for freshly loaded `data`, opened from `from`, with Back
   * going to `back` and card `open`'s dialog open if it is shown.
   */
  const boardScreen = (
    from: Carried,
    data: BoardData,
    back: BoardScreen['back'] = 'boards',
    open: CardId | null = null
  ): BoardScreen => ({
    screen: 'board',
    user: from.user,
    data,
    cursor: newestModified(data),
    visible: from.visible,
    polling: false,
    failures: from.failures,
    today: env.today(),
    openCard: stillOpen(data, open),
    panel: null,
    siteUsers: null,
    saving: [],
    removing: null,
    pollAgain: false,
    back,
    busy: false,
    error: null,
    images: from.images,
    loadingImages: from.loadingImages,
  })

  const update = (msg: Msg, model: Model): [Model, Cmd<Msg>] => {
    switch (msg.kind) {
      case 'Started':
        if (model.screen !== 'loading') return [model, none]
        if (msg.result.kind === 'Err')
          return [{ ...model, error: msg.result.error }, none]
        return toBoards(
          {
            user: msg.result.value.user,
            ...idle(model.visible),
            images: model.images,
            loadingImages: model.loadingImages,
          },
          msg.result.value.boards,
          false,
          null,
          none,
          false
        )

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
        if (model.screen === 'mine')
          return msg.result.kind === 'Err'
            ? [
                {
                  ...model,
                  busy: false,
                  opening: null,
                  error: msg.result.error,
                },
                none,
              ]
            : [
                boardScreen(model, msg.result.value, 'mine', model.opening),
                none,
              ]
        if (model.screen !== 'boards') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [boardScreen(model, msg.result.value), none]

      case 'BackRequested':
        if (model.screen === 'mine')
          return model.busy ? [model, none] : backToBoards(model, null)
        if (model.screen !== 'board' || model.busy || model.saving.length > 0)
          return [model, none]
        return model.back === 'mine' ? toMine(model) : backToBoards(model, null)

      case 'MyCardsOpened':
        if (model.screen !== 'boards' || model.busy) return [model, none]
        return toMine(model)

      case 'MyCardsLoaded':
        if (model.screen !== 'mine') return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [
              {
                ...model,
                cards: msg.result.value,
                today: env.today(),
                busy: false,
              },
              none,
            ]

      case 'MyCardsPolled':
        if (model.screen !== 'mine' || !model.polling) return [model, none]
        return msg.result.kind === 'Err'
          ? [{ ...model, polling: false, failures: model.failures + 1 }, none]
          : [
              {
                ...model,
                cards: msg.result.value,
                today: env.today(),
                polling: false,
                failures: 0,
              },
              none,
            ]

      case 'DueCounted':
        if (model.screen !== 'boards' || !model.counting) return [model, none]
        return [
          {
            ...model,
            due:
              msg.result.kind === 'Err'
                ? null
                : dueCount(msg.result.value, env.today()),
            counting: false,
          },
          none,
        ]

      case 'CardOpenedFromMine':
        if (model.screen !== 'mine' || model.busy) return [model, none]
        return [
          { ...model, busy: true, opening: msg.card, error: null },
          Task.attempt(ready, openBoard(env, msg.boardId)),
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
        // A poll may have brought it in already: merge, don't append.
        const data = applyChanges(model.data, {
          board: null,
          lists: [list],
          cards: [],
          cursor: model.cursor,
        })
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
        // A poll may have brought it in already: merge, don't append.
        const data = applyChanges(model.data, {
          board: null,
          lists: [],
          cards: [card],
          cursor: model.cursor,
        })
        return [{ ...model, data, busy: false }, none]
      }

      case 'BoardEdited':
        if (model.screen !== 'board' || model.busy) return [model, none]
        return enqueue(model, {
          entity: 'board',
          id: model.data.board.id,
          patch: changedBackground(trimmed(msg.patch), model.data.board),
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
        const all = model.data.cards.filter((c) => c.listId === msg.list)
        return placeDrop(all, others, card.id, index).fold(
          (error): [Model, Cmd<Msg>] => [
            { ...model, error: { kind: 'Position', error } },
            none,
          ],
          (placed) => {
            const moved = card.listId === msg.list ? {} : { listId: msg.list }
            if (placed.kind === 'single')
              return update(
                {
                  kind: 'CardEdited',
                  card: card.id,
                  patch: { ...moved, position: placed.position },
                },
                model
              )
            return enqueue(model, {
              entity: 'reorder',
              id: model.data.board.id,
              changes: {
                cards: [
                  ...[...placed.positions].map(([id, position]) => ({
                    id: CardId(id),
                    position,
                  })),
                  { id: card.id, position: placed.position, ...moved },
                ],
              },
            })
          }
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
        return placeDrop(model.data.lists, others, msg.list, index).fold(
          (error): [Model, Cmd<Msg>] => [
            { ...model, error: { kind: 'Position', error } },
            none,
          ],
          (placed): [Model, Cmd<Msg>] =>
            placed.kind === 'single'
              ? update(
                  {
                    kind: 'ListEdited',
                    list: msg.list,
                    patch: { position: placed.position },
                  },
                  model
                )
              : enqueue(model, {
                  entity: 'reorder',
                  id: model.data.board.id,
                  changes: {
                    lists: [
                      ...[...placed.positions].map(([id, position]) => ({
                        id: ListId(id),
                        position,
                      })),
                      { id: msg.list, position: placed.position },
                    ],
                  },
                })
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
        const saved: BoardScreen = {
          ...model,
          data,
          openCard: keepOpen(model.data, data, model.openCard),
          saving: rest,
        }
        const sendNext = next === undefined ? none : send(next)
        const done = model.saving[0]
        if (done?.entity !== 'board' || done.patch.members === undefined)
          return [saved, sendNext]
        // A member change may have unassigned cards: fetch them now.
        if (saved.polling) return [{ ...saved, pollAgain: true }, sendNext]
        const [polled, pollCmd] = update({ kind: 'PollTick' }, saved)
        return [polled, Cmd.batch(sendNext, pollCmd)]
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
            cursor: newestModified(data),
            today: env.today(),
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
          removing: null,
        }
        if (msg.panel === 'background') return withImages(opened)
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
        return [{ ...model, panel: null, removing: null }, none]

      case 'MemberRemoveRequested': {
        if (model.screen !== 'board' || model.busy) return [model, none]
        const { members } = model.data.board
        const { userId } = msg.member
        if (members.length <= 1 || !members.some((m) => m.userId === userId))
          return [model, none]
        if (assignedCount(model.data, msg.member) > 0)
          return [{ ...model, removing: msg.member }, none]
        return update(
          {
            kind: 'BoardEdited',
            patch: { members: members.filter((m) => m.userId !== userId) },
          },
          model
        )
      }

      case 'MemberRemoveConfirmed': {
        if (model.screen !== 'board' || model.removing === null)
          return [model, none]
        const { userId } = model.removing
        const { members } = model.data.board
        const cleared: BoardScreen = { ...model, removing: null }
        if (members.length <= 1 || !members.some((m) => m.userId === userId))
          return [cleared, none]
        return update(
          {
            kind: 'BoardEdited',
            patch: { members: members.filter((m) => m.userId !== userId) },
          },
          cleared
        )
      }

      case 'MemberRemoveCancelled':
        if (model.screen !== 'board') return [model, none]
        return [{ ...model, removing: null }, none]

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
          : toBoards(model, msg.result.value, false, null, none)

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
            boards: model.boards.map((b) =>
              b.id === saved.id && newer(saved, b) ? saved : b
            ),
            busy: false,
          },
          none,
        ]
      }

      case 'ErrorDismissed':
        return [{ ...model, error: null }, none]

      case 'VisibilityChanged': {
        const seen: Model = { ...model, visible: msg.visible }
        return msg.visible && !model.visible
          ? update({ kind: 'PollTick' }, seen)
          : [seen, none]
      }

      case 'PollTick': {
        if (
          model.screen === 'loading' ||
          !model.visible ||
          model.polling ||
          model.busy
        )
          return [model, none]
        if (model.screen !== 'boards')
          return [{ ...model, polling: true }, poll(model)]
        // The board list also counts the due cards, every COUNT_EVERY_MS of ticks.
        const countAge = model.countAge + pollInterval(model.failures)
        return countAge < COUNT_EVERY_MS || model.counting
          ? [{ ...model, polling: true, countAge }, poll(model)]
          : [
              { ...model, polling: true, counting: true, countAge: 0 },
              Cmd.batch(poll(model), countDue),
            ]
      }

      case 'BoardsPolled': {
        if (model.screen !== 'boards' || !model.polling) return [model, none]
        if (msg.result.kind === 'Err')
          return [
            { ...model, polling: false, failures: model.failures + 1 },
            none,
          ]
        // While busy, the load, create or restore under way sets the boards.
        return [
          {
            ...model,
            boards: model.busy
              ? model.boards
              : mergeBoards(model.boards, msg.result.value),
            polling: false,
            failures: 0,
          },
          none,
        ]
      }

      case 'BoardPolled': {
        if (
          model.screen !== 'board' ||
          !model.polling ||
          msg.boardId !== model.data.board.id
        )
          return [model, none]
        if (msg.result.kind === 'Err')
          return boardGone(msg.result.error, msg.boardId)
            ? backToBoards({ ...model, failures: 0 }, msg.result.error)
            : [
                {
                  ...model,
                  polling: false,
                  pollAgain: false,
                  failures: model.failures + 1,
                },
                none,
              ]
        const changes = msg.result.value
        // Queued edits go back over the store's versions, as after a save.
        const data = model.saving.reduce(
          applyEdit,
          applyChanges(model.data, changes)
        )
        const polled: BoardScreen = {
          ...model,
          data,
          cursor: changes.cursor,
          polling: false,
          pollAgain: false,
          failures: 0,
        }
        return model.pollAgain
          ? update({ kind: 'PollTick' }, polled)
          : [polled, none]
      }

      case 'ImagesLoaded':
        return msg.result.kind === 'Err'
          ? [{ ...model, loadingImages: false }, none]
          : [{ ...model, images: msg.result.value, loadingImages: false }, none]

      case 'Failed':
        return model.screen === 'loading'
          ? [{ ...model, error: msg.error }, none]
          : [{ ...model, busy: false, polling: false, error: msg.error }, none]

      default:
        return assertNever(msg)
    }
  }

  return {
    init,
    update,
    subscriptions: (model) => subscriptions(env.page, model),
  }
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

/**
 * The {@link BoardStore} on SharePoint: boards, lists and cards are items in
 * the three Cairn lists (`src/sharepoint/schema.ts`), read and written through
 * an {@link SpClient} as the signed-in person, with `odata=nometadata`.
 *
 * - Ids are the item IDs and `modified` is the item's `Modified`, as
 *   SharePoint returns it (whole seconds, so two writes can share a time).
 * - `version` is the item's `owshiddenversion`, which SharePoint sets to 1 on
 *   create and raises on every update, with or without list versioning. An
 *   item read without a positive one is a decode failure.
 * - Every write is followed by a read of the item with the same `$select` and
 *   `$expand` as a load, because neither a create nor a `MERGE` returns the
 *   expanded person fields (a `MERGE` returns no body at all).
 * - Updates `MERGE` only the patch's fields, with `If-Match: *`.
 * - `setPositions` checks everything first, sends every position in one
 *   `$batch` changeset (each part a verbose `MERGE` naming the list's item
 *   entity type, read once per list and cached), then re-reads the board's
 *   lists or cards to return the changed ones.
 * - Before writing it makes the same checks as `MemoryStore` (blank titles,
 *   position keys, due dates, a list on the board named, and the rules in
 *   `checks.ts`: assignees must be members, no cards into archived lists, at
 *   least one member), so both adapters give the same `invalid` errors.
 * - `updateBoard` with a `members` patch that removes people first unassigns
 *   them from every card on the board that has them, archived ones included,
 *   in one `$batch`, and then `MERGE`s the board. Cards first: if the board
 *   write then fails, the people are unassigned but still members, which
 *   breaks no rule. Not atomic: a failed part fails the call.
 * - Reads page through `odata.nextLink`, 5000 items at a time.
 * - `myCards` lists the boards, then reads each unarchived board's lists and
 *   cards with the same indexed `CairnBoard eq <id>` queries as `loadBoard`,
 *   {@link MY_CARDS_BOARDS_AT_ONCE} boards at a time, and filters in the
 *   browser. It never filters on assignees: a multi-person field can't be
 *   indexed, so that query would fail once the cards list passes the 5,000-item
 *   list view threshold.
 * - `siteUsers` reads `_api/web/siteusers` (users only, hidden ones left out)
 *   in one request of up to 5000.
 * - `changesSince` looks 5 seconds behind the cursor ({@link OVERLAP_MS}), so
 *   it may repeat items the caller has seen, but never misses one stamped in
 *   the cursor's own second.
 * - A board's `CairnBackground` is read with `parseBackground`, so a missing,
 *   `null` or malformed value is none rather than a decode failure.
 * - `backgrounds` reads the `CairnBackgrounds` Picture Library in one request
 *   of up to {@link MAX_IMAGES} files, keeps JPG and PNG only, and builds
 *   each image's URLs: the file's own (made absolute with the client's
 *   origin) and the library's small and web-sized copies when SharePoint has
 *   made them, all with `?v=<version>`.
 *
 * Every failure is a `StoreError` in a `Left`: a 404 on an item is
 * `not-found`, any other SharePoint, network or decode failure `unavailable`.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import {
  byImageTitle,
  formatBackground,
  imageTitle,
  isImageType,
  parseBackground,
  withVersion,
  type Background,
  type BackgroundImage,
} from '../domain/background.js'
import {
  assignedCards,
  type AssignedCard,
  type Board,
  type BoardData,
  type Card,
  type CardList,
  type Member,
} from '../domain/board.js'
import { BoardId, CardId, ImageId, ListId, MemberId } from '../domain/ids.js'
import {
  array,
  at,
  boolean,
  count,
  fail,
  field,
  id,
  isoDate,
  nullable,
  object,
  ok,
  optional,
  positionKey,
  string,
  text,
  type Decoder,
  type DecodeError,
  type Obj,
} from '../domain/json.js'
import {
  decodeWith,
  type SpClient,
  type SpError,
} from '../sharepoint/client.js'
import {
  FIELDS,
  LISTS,
  restName,
  SCHEMA,
  type FieldDef,
  type ListDef,
  type ListKey,
} from '../sharepoint/schema.js'
import type {
  BoardChanges,
  BoardPatch,
  BoardStore,
  CardPatch,
  ListPatch,
  Repositioned,
  StoreError,
  StoreResult,
} from './board-store.port.js'
import {
  checkAssignees,
  checkBackground,
  checkDue,
  checkListOpen,
  checkMembers,
  checkPosition,
  checkTitle,
  invalid,
  removedMembers,
  withoutPeople,
} from './checks.js'

/**
 * Why {@link openSharePointStore} couldn't open the store.
 *
 * - `not-set-up`: some of cairn's lists, its library or their fields don't
 *   exist on the site; `missing` names them, a list or library by its title
 *   (`CairnBackgrounds`) and a field as `<list title> › <display name>`
 *   (`CairnBoards › Background`). The setup page creates them.
 * - `unavailable`: SharePoint couldn't be reached or answered with something
 *   unreadable.
 */
export type OpenError =
  | { readonly kind: 'not-set-up'; readonly missing: readonly string[] }
  | { readonly kind: 'unavailable'; readonly message: string }

/**
 * How far behind the cursor `changesSince` looks. It covers writes stamped in
 * the cursor's own second, and a write whose transaction commits a moment
 * after a later-stamped one.
 */
export const OVERLAP_MS = 5000

/**
 * How many boards `myCards` reads at once. Each board is two indexed queries
 * (its lists and its cards), so this caps the requests in flight at twice it.
 */
export const MY_CARDS_BOARDS_AT_ONCE = 4

/** The most items SharePoint returns in one page. */
const PAGE_SIZE = 5000

/** The most files `backgrounds` reads from the library, in one request. */
export const MAX_IMAGES = 500

type Entity = 'board' | 'list' | 'card'

/** What a 404 means for one call: this entity and id don't exist. */
type About = { readonly entity: Entity; readonly id: number } | null

/** Carries a {@link StoreError} out of the async work below. */
class Stop {
  constructor(readonly error: StoreError) {}
}

/** The `Right` of `either`, or stop with its `Left`. */
const must = <A>(either: Either<StoreError, A>): A =>
  either.fold(
    (error) => {
      throw new Stop(error)
    },
    (value) => value
  )

/** Run `work`; a {@link Stop} becomes its error in a `Left`. */
const guard = <A>(work: () => Promise<A>): StoreResult<A> =>
  AsyncIO.from(async () => {
    try {
      return Either.right<A, StoreError>(await work())
    } catch (error) {
      if (error instanceof Stop) return Either.left<StoreError, A>(error.error)
      throw error
    }
  })

/** A sentence for a SharePoint failure. */
const describeSp = (error: SpError): string => {
  switch (error.kind) {
    case 'http':
      return `SharePoint answered ${error.status}: ${error.message}`
    case 'network':
      return `SharePoint can’t be reached: ${error.message}`
    case 'decode':
      return `SharePoint sent something unexpected: ${error.message}`
    case 'no-web':
      return error.message
  }
}

const toStoreError = (error: SpError, about: About): StoreError =>
  error.kind === 'http' && error.status === 404 && about !== null
    ? { kind: 'not-found', entity: about.entity, id: about.id }
    : { kind: 'unavailable', message: describeSp(error) }

// --- Decoding ---------------------------------------------------------------

/** A string `Date.parse` can read. */
const timestamp: Decoder<string> = (input, path) =>
  string(input, path).bind((s) =>
    Number.isNaN(Date.parse(s)) ? fail(path, 'timestamp') : ok(s)
  )

/** A note field: `null` (never set) reads as `''`. */
const note: Decoder<string> = (input, path) =>
  input === null ? ok('') : string(input, path)

/** A board's background: anything that doesn't parse, `null` included, reads as none. */
const backgroundField: Decoder<Background> = (input) =>
  ok(parseBackground(typeof input === 'string' ? input : null))

/** A due date: `null` or `''` reads as no date. */
const dueDate: Decoder<string | null> = (input, path) =>
  input === null || input === '' ? ok(null) : isoDate(input, path)

/** The account part of a claims login name: `i:0#.w|domain\user` → `domain\user`. */
const accountName = (login: string): string =>
  login.slice(login.lastIndexOf('|') + 1).trim()

/**
 * A member from a user's id, name, email and login name. The email is
 * lowercased; a user with no email gets the account part of the login name,
 * so every member has an id to compare on.
 */
const toMember = (
  userId: number,
  name: string,
  email: string | null | undefined,
  login: string,
  path: string
): Either<DecodeError, Member> => {
  const address =
    email !== null && email !== undefined && email.trim() !== ''
      ? email
      : accountName(login)
  return address === ''
    ? fail<Member>(path, 'an email or a login name')
    : ok<Member>({ userId, email: MemberId(address), name })
}

/** One expanded person: `{ Id, Title, EMail, Name }`. */
const person: Decoder<Member> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', count, path),
      field(o, 'Title', string, path),
      field(o, 'EMail', optional(nullable(string)), path),
      field(o, 'Name', string, path),
    ]).bind(([userId, name, email, login]) =>
      toMember(userId, name, email, login, path)
    )
  )

/**
 * Multi-person field `f` of item `o`, read through its `$expand`. When nobody
 * is set, SharePoint leaves the expanded property out and sends only
 * `<Field>Id: []` (and `<Field>StringId: []`), so a missing or `null`
 * expansion reads as nobody, but only if the id field agrees (missing, `null`
 * or empty). Ids without their expansion are a decode failure.
 */
const peopleOf = (
  o: Obj,
  f: FieldDef,
  path: string
): Either<DecodeError, readonly Member[]> => {
  const where = at(path, f.internalName)
  const expanded = o[f.internalName]
  if (expanded !== undefined && expanded !== null)
    return array(person)(expanded, where)
  const ids = o[restName(f)]
  return ids === undefined ||
    ids === null ||
    (Array.isArray(ids) && ids.length === 0)
    ? ok<readonly Member[]>([])
    : fail<readonly Member[]>(where, `expanded people for ${restName(f)}`)
}

/**
 * A site user, as `_api/web/currentuser` and `_api/web/siteusers` return
 * them: `{ Id, Title, Email, LoginName }`.
 */
const siteUserDecoder: Decoder<Member> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', count, path),
      field(o, 'Title', string, path),
      field(o, 'Email', optional(nullable(string)), path),
      field(o, 'LoginName', string, path),
    ]).bind(([userId, name, email, login]) =>
      toMember(userId, name, email, login, path)
    )
  )

/**
 * The built-in item field holding the item's version: 1 on create, raised by
 * every update whether or not the list keeps versions (`_UIVersion` moves
 * only with versioning on, so it can't be used).
 */
const VERSION = 'owshiddenversion'

/** An item version: a positive integer. */
const itemVersion: Decoder<number> = (input, path) =>
  count(input, path).bind((n) =>
    n > 0 ? ok(n) : fail<number>(path, 'item version (positive integer)')
  )

const name = (f: FieldDef): string => f.internalName
const rest = (f: FieldDef): string => restName(f)

const boardDecoder: Decoder<Board> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', id(BoardId), path),
      field(o, 'Title', string, path),
      field(o, rest(FIELDS.description), note, path),
      peopleOf(o, FIELDS.members, path),
      field(o, rest(FIELDS.archived), boolean, path),
      field(o, rest(FIELDS.background), backgroundField, path),
      field(o, 'Modified', timestamp, path),
      field(o, VERSION, itemVersion, path),
    ]).map(
      ([
        boardId,
        title,
        description,
        members,
        archived,
        background,
        modified,
        version,
      ]): Board => ({
        id: boardId,
        title,
        description,
        members,
        archived,
        background,
        modified,
        version,
      })
    )
  )

const listDecoder: Decoder<CardList> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', id(ListId), path),
      field(o, rest(FIELDS.board), id(BoardId), path),
      field(o, 'Title', string, path),
      field(o, rest(FIELDS.position), positionKey, path),
      field(o, rest(FIELDS.archived), boolean, path),
      field(o, 'Modified', timestamp, path),
      field(o, VERSION, itemVersion, path),
    ]).map(
      ([
        listId,
        boardId,
        title,
        position,
        archived,
        modified,
        version,
      ]): CardList => ({
        id: listId,
        boardId,
        title,
        position,
        archived,
        modified,
        version,
      })
    )
  )

const cardDecoder: Decoder<Card> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', id(CardId), path),
      field(o, rest(FIELDS.board), id(BoardId), path),
      field(o, rest(FIELDS.list), id(ListId), path),
      field(o, 'Title', string, path),
      field(o, rest(FIELDS.description), note, path),
      field(o, rest(FIELDS.position), positionKey, path),
      peopleOf(o, FIELDS.assignees, path),
      field(o, rest(FIELDS.due), dueDate, path),
      field(o, rest(FIELDS.archived), boolean, path),
      field(o, 'Modified', timestamp, path),
      field(o, VERSION, itemVersion, path),
    ]).map(
      ([
        cardId,
        boardId,
        listId,
        title,
        description,
        position,
        assignees,
        due,
        archived,
        modified,
        version,
      ]): Card => ({
        id: cardId,
        boardId,
        listId,
        title,
        description,
        position,
        assignees,
        due,
        archived,
        modified,
        version,
      })
    )
  )

type Page<A> = { readonly items: readonly A[]; readonly next: string | null }

/** One page of items: `{ value: [...], 'odata.nextLink'?: url }`. */
const pageOf =
  <A>(item: Decoder<A>): Decoder<Page<A>> =>
  (input, path) =>
    object(input, path).bind((o) =>
      Either.sequence([
        field(o, 'value', array(item), path),
        field(o, 'odata.nextLink', optional(string), path),
      ]).map(([items, next]): Page<A> => ({ items, next: next ?? null }))
    )

/** `_api/web/siteusers`: `{ value: [user, …] }`. */
const siteUsersDecoder: Decoder<readonly Member[]> = (input, path) =>
  object(input, path).bind((o) =>
    field(o, 'value', array(siteUserDecoder), path)
  )

const createdId: Decoder<number> = (input, path) =>
  object(input, path).bind((o) => field(o, 'Id', count, path))

/** `{ value: [{ <key>: string }, …] }`: each item's `key`. */
const stringsOf =
  (key: string): Decoder<readonly string[]> =>
  (input, path) =>
    object(input, path).bind((o) =>
      field(
        o,
        'value',
        array((item, p) =>
          object(item, p).bind((x) => field(x, key, string, p))
        ),
        path
      )
    )

const listTitles = stringsOf('Title')
const fieldNames = stringsOf('InternalName')

/**
 * A byte count. SharePoint sends `File/Length` as a numeric string
 * (`"30627"`); a number is accepted too.
 */
const byteCount: Decoder<number> = (input, path) =>
  typeof input === 'string' && /^[0-9]+$/.test(input)
    ? count(Number(input), path)
    : count(input, path)

/** One file of the backgrounds library, as REST sends it. */
type LibraryFile = {
  readonly id: ImageId
  readonly title: string
  /** Server-relative, not encoded: `/sites/dev/CairnBackgrounds/harbour.jpg`. */
  readonly fileRef: string
  readonly fileName: string
  /** The extension, without the dot: `jpg`, `PNG`… */
  readonly type: string
  readonly bytes: number
  readonly version: number
  readonly credit: string
  /** Whether the library has made the small and web-sized copies. */
  readonly thumbnails: boolean
  /** The small copy's absolute, encoded URL. */
  readonly thumbUrl: string | null
  /** The web-sized copy's absolute, encoded URL. */
  readonly webImgUrl: string | null
}

const libraryFile: Decoder<LibraryFile> = (input, path) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', id(ImageId), path),
      field(o, 'Title', note, path),
      field(o, 'FileRef', text, path),
      field(o, 'FileLeafRef', string, path),
      field(o, 'File_x0020_Type', note, path),
      field(o, 'File', object, path).bind((file) =>
        field(file, 'Length', byteCount, at(path, 'File'))
      ),
      field(o, VERSION, itemVersion, path),
      field(o, rest(FIELDS.credit), note, path),
      field(o, 'ThumbnailExists', optional(nullable(boolean)), path),
      field(o, 'EncodedAbsThumbnailUrl', optional(nullable(string)), path),
      field(o, 'EncodedAbsWebImgUrl', optional(nullable(string)), path),
    ]).map(
      ([
        imageId,
        title,
        fileRef,
        fileName,
        type,
        bytes,
        version,
        credit,
        thumbnails,
        thumbUrl,
        webImgUrl,
      ]): LibraryFile => ({
        id: imageId,
        title,
        fileRef,
        fileName,
        type,
        bytes,
        version,
        credit: credit.trim(),
        thumbnails: thumbnails === true,
        thumbUrl: thumbUrl ?? null,
        webImgUrl: webImgUrl ?? null,
      })
    )
  )

const libraryFiles: Decoder<readonly LibraryFile[]> = (input, path) =>
  object(input, path).bind((o) => field(o, 'value', array(libraryFile), path))

/** A server-relative path with each segment URI-encoded. */
const encodePath = (p: string): string =>
  p.split('/').map(encodeURIComponent).join('/')

/**
 * `file` as the app shows it, with every URL absolute and carrying
 * `?v=<version>`. Without the library's copies (`thumbnails` false, or a URL
 * missing), the small and picker URLs are the full image.
 */
const toImage = (file: LibraryFile, origin: string): BackgroundImage => {
  const v = (url: string) => withVersion(url, file.version)
  const url = v(`${origin}${encodePath(file.fileRef)}`)
  const copy = (copyUrl: string | null) =>
    file.thumbnails && copyUrl !== null && copyUrl !== '' ? v(copyUrl) : url
  return {
    id: file.id,
    title: imageTitle(file.title, file.fileName),
    url,
    thumbUrl: copy(file.thumbUrl),
    pickerUrl: copy(file.webImgUrl),
    credit: file.credit,
    bytes: file.bytes,
    version: file.version,
  }
}

// --- Queries ----------------------------------------------------------------

/** The `$select` entries that expand person field `f`. */
const personSelect = (f: FieldDef): string[] =>
  ['Id', 'Title', 'EMail', 'Name'].map((sub) => `${f.internalName}/${sub}`)

type Shape = { readonly select: readonly string[]; readonly expand?: string }

/** The lists boards, lists and cards are items in (not the backgrounds library). */
type ItemList = Exclude<ListKey, 'backgrounds'>

/** What each list's items are read with. */
const SHAPE: Readonly<Record<ItemList, Shape>> = {
  boards: {
    select: [
      'Id',
      'Title',
      rest(FIELDS.description),
      ...personSelect(FIELDS.members),
      rest(FIELDS.archived),
      rest(FIELDS.background),
      'Modified',
      VERSION,
    ],
    expand: name(FIELDS.members),
  },
  lists: {
    select: [
      'Id',
      'Title',
      rest(FIELDS.board),
      rest(FIELDS.position),
      rest(FIELDS.archived),
      'Modified',
      VERSION,
    ],
  },
  cards: {
    select: [
      'Id',
      'Title',
      rest(FIELDS.board),
      rest(FIELDS.list),
      rest(FIELDS.position),
      rest(FIELDS.description),
      ...personSelect(FIELDS.assignees),
      rest(FIELDS.due),
      rest(FIELDS.archived),
      'Modified',
      VERSION,
    ],
    expand: name(FIELDS.assignees),
  },
}

/** `_api/web/lists/getbytitle('…')/items` for one of cairn's lists. */
const itemsPath = (key: ListKey): string =>
  `_api/web/lists/getbytitle('${LISTS[key].title}')/items`

/** A query string from OData options, each value URI-encoded. */
const query = (params: Readonly<Record<string, string | undefined>>): string =>
  Object.entries(params)
    .flatMap(([k, v]) =>
      v === undefined ? [] : [`${k}=${encodeURIComponent(v)}`]
    )
    .join('&')

const shapeQuery = (key: ItemList, extra: Record<string, string> = {}) =>
  query({
    $select: SHAPE[key].select.join(','),
    $expand: SHAPE[key].expand,
    ...extra,
  })

/** `_api/web/lists/getbytitle('…')`'s item entity type, for `$batch` bodies. */
const entityTypePath = (key: ListKey): string =>
  `_api/web/lists/getbytitle('${LISTS[key].title}')?${query({
    $select: 'ListItemEntityTypeFullName',
  })}`

const entityTypeDecoder: Decoder<string> = (input, path) =>
  object(input, path).bind((o) =>
    field(o, 'ListItemEntityTypeFullName', string, path)
  )

/** `CairnBoardId eq <id>`, from the schema. */
const onBoard = (boardId: BoardId): string =>
  `${rest(FIELDS.board)} eq ${boardId}`

/** A time as an OData `datetime'…'` literal, in whole seconds (UTC). */
const datetime = (ms: number): string =>
  `datetime'${new Date(ms).toISOString().slice(0, 19)}Z'`

/**
 * The web-relative path of an `odata.nextLink` (absolute or server-relative),
 * or `null` if it points outside the web.
 */
const webRelative = (webUrl: string, link: string): string | null => {
  let url: URL
  try {
    url = new URL(link, 'http://web.invalid')
  } catch {
    return null
  }
  const full = decodeURI(url.pathname) + url.search
  const prefix = `${webUrl}/`
  return full.toLowerCase().startsWith(prefix.toLowerCase())
    ? full.slice(prefix.length)
    : null
}

/**
 * People who can be made members: users (`PrincipalType` 1, not groups) that
 * aren't hidden, which leaves out system accounts.
 */
const SITE_USERS = `_api/web/siteusers?${query({
  $filter: 'PrincipalType eq 1 and IsHiddenInUI eq false',
  $select: 'Id,Title,Email,LoginName',
  $top: String(PAGE_SIZE),
})}`

const titleFilter = SCHEMA.map((l) => `Title eq '${l.title}'`).join(' or ')

/**
 * The library's files that aren't archived (`FSObjType eq 0` leaves out
 * folders), with what {@link libraryFile} reads, in one request.
 */
const BACKGROUNDS = `${itemsPath('backgrounds')}?${query({
  $select: [
    'Id',
    'Title',
    'FileRef',
    'FileLeafRef',
    'File_x0020_Type',
    'File/Length',
    VERSION,
    rest(FIELDS.credit),
    'ThumbnailExists',
    'EncodedAbsThumbnailUrl',
    'EncodedAbsWebImgUrl',
  ].join(','),
  $expand: 'File',
  $filter: `FSObjType eq 0 and ${rest(FIELDS.archived)} ne 1`,
  $top: String(MAX_IMAGES),
})}`

const newest = (stamps: readonly string[], fallback: string): string =>
  stamps.reduce(
    (max, s) => (Date.parse(s) > Date.parse(max) ? s : max),
    fallback
  )

// --- Writes -----------------------------------------------------------------

type Fields = Record<string, unknown>

const boardFields = (patch: BoardPatch): Fields => {
  const out: Fields = {}
  if (patch.title !== undefined) out['Title'] = patch.title
  if (patch.description !== undefined)
    out[rest(FIELDS.description)] = patch.description
  if (patch.members !== undefined)
    out[rest(FIELDS.members)] = patch.members.map((m) => m.userId)
  if (patch.archived !== undefined) out[rest(FIELDS.archived)] = patch.archived
  if (patch.background !== undefined)
    out[rest(FIELDS.background)] = formatBackground(patch.background)
  return out
}

const listFields = (patch: ListPatch): Fields => {
  const out: Fields = {}
  if (patch.title !== undefined) out['Title'] = patch.title
  if (patch.position !== undefined) out[rest(FIELDS.position)] = patch.position
  if (patch.archived !== undefined) out[rest(FIELDS.archived)] = patch.archived
  return out
}

const cardFields = (patch: CardPatch): Fields => {
  const out: Fields = {}
  if (patch.listId !== undefined) out[rest(FIELDS.list)] = patch.listId
  if (patch.title !== undefined) out['Title'] = patch.title
  if (patch.description !== undefined)
    out[rest(FIELDS.description)] = patch.description
  if (patch.position !== undefined) out[rest(FIELDS.position)] = patch.position
  if (patch.assignees !== undefined)
    out[rest(FIELDS.assignees)] = patch.assignees.map((m) => m.userId)
  if (patch.due !== undefined) out[rest(FIELDS.due)] = patch.due
  if (patch.archived !== undefined) out[rest(FIELDS.archived)] = patch.archived
  return out
}

// --- The adapter ------------------------------------------------------------

const sharePointStore = (client: SpClient): BoardStore => {
  /** GET `path`; a failure stops the call. */
  const get = async (path: string, about: About): Promise<unknown> =>
    must((await client.get(path).run()).mapLeft((e) => toStoreError(e, about)))

  /** POST `body` to `path`, optionally as a `MERGE`; a failure stops the call. */
  const post = async (
    path: string,
    body: Fields,
    about: About,
    merge = false
  ): Promise<unknown> =>
    must(
      (
        await client.post(path, body, merge ? { method: 'MERGE' } : {}).run()
      ).mapLeft((e) => toStoreError(e, about))
    )

  /** Decode a body; a decode failure stops the call as `unavailable`. */
  const decode = <A>(body: unknown, decoder: Decoder<A>): A =>
    must(
      decodeWith(body, decoder).mapLeft((e): StoreError => ({
        kind: 'unavailable',
        message: describeSp(e),
      }))
    )

  /** Every item of list `key` matching `filter`, following `odata.nextLink`. */
  const readAll = async <A>(
    key: ItemList,
    decoder: Decoder<A>,
    filter?: string
  ): Promise<A[]> => {
    const out: A[] = []
    let next: string | null = `${itemsPath(key)}?${shapeQuery(key, {
      ...(filter === undefined ? {} : { $filter: filter }),
      $top: String(PAGE_SIZE),
    })}`
    while (next !== null) {
      const page: Page<A> = decode(await get(next, null), pageOf(decoder))
      out.push(...page.items)
      if (page.next === null) next = null
      else {
        next = webRelative(client.webUrl, page.next)
        if (next === null)
          throw new Stop({
            kind: 'unavailable',
            message: `SharePoint’s next-page link is outside this site: ${page.next}`,
          })
      }
    }
    return out
  }

  /** Item `itemId` of list `key`; a 404 is `not-found` for `entity`. */
  const readItem = async <A>(
    key: ItemList,
    entity: Entity,
    itemId: number,
    decoder: Decoder<A>
  ): Promise<A> =>
    decode(
      await get(`${itemsPath(key)}(${itemId})?${shapeQuery(key)}`, {
        entity,
        id: itemId,
      }),
      decoder
    )

  const readBoard = (boardId: BoardId) =>
    readItem('boards', 'board', boardId, boardDecoder)
  const readList = (listId: ListId) =>
    readItem('lists', 'list', listId, listDecoder)
  const readCard = (cardId: CardId) =>
    readItem('cards', 'card', cardId, cardDecoder)

  /** Create an item in list `key`; its new item ID. */
  const create = async (key: ItemList, fields: Fields): Promise<number> =>
    decode(await post(itemsPath(key), fields, null), createdId)

  /** `MERGE` `fields` into item `itemId` of list `key`. */
  const merge = async (
    key: ItemList,
    entity: Entity,
    itemId: number,
    fields: Fields
  ): Promise<void> => {
    await post(
      `${itemsPath(key)}(${itemId})`,
      fields,
      { entity, id: itemId },
      true
    )
  }

  /** List `listId`, if it is on board `boardId`. */
  const listOn = async (
    boardId: BoardId,
    listId: ListId
  ): Promise<CardList> => {
    const list = await readList(listId)
    if (list.boardId !== boardId)
      must(invalid<void>(`list ${listId} is not on board ${boardId}`))
    return list
  }

  const entityTypes = new Map<ItemList, string>()
  /** List `key`'s `ListItemEntityTypeFullName`, read once and then cached. */
  const entityType = async (key: ItemList): Promise<string> => {
    const known = entityTypes.get(key)
    if (known !== undefined) return known
    const type = decode(await get(entityTypePath(key), null), entityTypeDecoder)
    entityTypes.set(key, type)
    return type
  }

  /**
   * Stop unless item `id` is in `onBoard` (the board's items of one kind):
   * `not-found` if it doesn't exist at all, `invalid` if it is on another board.
   */
  const requireOn = async (
    onBoard: ReadonlySet<number>,
    boardId: BoardId,
    entity: 'list' | 'card',
    id: number
  ): Promise<void> => {
    if (onBoard.has(id)) return
    await (entity === 'list' ? readList(ListId(id)) : readCard(CardId(id)))
    must(invalid<void>(`${entity} ${id} is not on board ${boardId}`))
  }

  /**
   * Take `removed` off every card on board `boardId` that has any of them,
   * archived ones included: one `$batch` of `MERGE`s for the cards that
   * change, none if no card does.
   */
  const unassign = async (
    boardId: BoardId,
    removed: readonly Member[]
  ): Promise<void> => {
    const changes = (await readAll('cards', cardDecoder, onBoard(boardId)))
      .map((c) => ({
        id: c.id,
        assignees: withoutPeople(c.assignees, removed),
      }))
      .flatMap(({ id, assignees }) =>
        assignees === null ? [] : [{ id, assignees }]
      )
    if (changes.length === 0) return
    const cardType = await entityType('cards')
    must(
      (
        await client
          .batch(
            changes.map(({ id, assignees }) => ({
              path: `${itemsPath('cards')}(${id})`,
              entityType: cardType,
              // Batch parts are verbose, where a multi-person field takes `{ results }`.
              body: {
                [rest(FIELDS.assignees)]: {
                  results: assignees.map((m) => m.userId),
                },
              },
            }))
          )
          .run()
      ).mapLeft((e) => toStoreError(e, null))
    )
  }

  let me: Member | null = null
  const currentUser = async (): Promise<Member> => {
    if (me === null)
      me = decode(
        await get(
          `_api/web/currentuser?${query({ $select: 'Id,Title,Email,LoginName' })}`,
          null
        ),
        siteUserDecoder
      )
    return me
  }

  return {
    currentUser: () => guard(currentUser),

    backgrounds: () =>
      guard(async () =>
        decode(await get(BACKGROUNDS, null), libraryFiles)
          .filter((file) => isImageType(file.type))
          .map((file) => toImage(file, client.origin))
          .sort(byImageTitle)
      ),

    backgroundsLibraryUrl: () =>
      `${client.origin}${encodePath(`${client.webUrl}/${LISTS.backgrounds.title}`)}`,

    siteUsers: () =>
      guard(async () =>
        [...decode(await get(SITE_USERS, null), siteUsersDecoder)].sort(
          (a, b) => a.name.localeCompare(b.name)
        )
      ),

    listBoards: () => guard(() => readAll('boards', boardDecoder)),

    myCards: () =>
      guard(async () => {
        const user = await currentUser()
        const open = (await readAll('boards', boardDecoder)).filter(
          (b) => !b.archived
        )
        const found: AssignedCard[][] = open.map(() => [])
        let next = 0
        let failed = false
        // A few workers, each taking the next board until none are left or
        // one has failed (the call fails with the first error).
        const worker = async (): Promise<void> => {
          while (!failed && next < open.length) {
            const i = next++
            const board = open[i]
            if (board === undefined) return
            try {
              const filter = onBoard(board.id)
              const lists = await readAll('lists', listDecoder, filter)
              const cards = await readAll('cards', cardDecoder, filter)
              found[i] = [...assignedCards({ board, lists, cards }, user)]
            } catch (error) {
              failed = true
              throw error
            }
          }
        }
        await Promise.all(
          Array.from(
            { length: Math.min(MY_CARDS_BOARDS_AT_ONCE, open.length) },
            worker
          )
        )
        return found.flat()
      }),

    loadBoard: (boardId) =>
      guard(async (): Promise<BoardData> => {
        const board = await readBoard(boardId)
        const lists = await readAll('lists', listDecoder, onBoard(boardId))
        const cards = await readAll('cards', cardDecoder, onBoard(boardId))
        return { board, lists, cards }
      }),

    createBoard: ({ title, description = '' }) =>
      guard(async () => {
        must(checkTitle(title))
        const user = await currentUser()
        const created = await create('boards', {
          Title: title,
          [rest(FIELDS.description)]: description,
          [rest(FIELDS.members)]: [user.userId],
          [rest(FIELDS.archived)]: false,
        })
        return readBoard(BoardId(created))
      }),

    createList: ({ boardId, title, position }) =>
      guard(async () => {
        await readBoard(boardId)
        must(checkTitle(title).bind(() => checkPosition(position)))
        const created = await create('lists', {
          Title: title,
          [rest(FIELDS.board)]: boardId,
          [rest(FIELDS.position)]: position,
          [rest(FIELDS.archived)]: false,
        })
        return readList(ListId(created))
      }),

    createCard: ({ boardId, listId, title, position }) =>
      guard(async () => {
        await readBoard(boardId)
        must(checkListOpen(await listOn(boardId, listId)))
        must(checkTitle(title).bind(() => checkPosition(position)))
        const created = await create('cards', {
          Title: title,
          [rest(FIELDS.board)]: boardId,
          [rest(FIELDS.list)]: listId,
          [rest(FIELDS.position)]: position,
          [rest(FIELDS.archived)]: false,
        })
        return readCard(CardId(created))
      }),

    updateBoard: (boardId, patch) =>
      guard(async () => {
        must(
          checkTitle(patch.title)
            .bind(() => checkMembers(patch.members))
            .bind(() => checkBackground(patch.background))
        )
        if (patch.members !== undefined) {
          const removed = removedMembers(
            (await readBoard(boardId)).members,
            patch.members
          )
          if (removed.length > 0) await unassign(boardId, removed)
        }
        await merge('boards', 'board', boardId, boardFields(patch))
        return readBoard(boardId)
      }),

    updateList: (listId, patch) =>
      guard(async () => {
        must(checkTitle(patch.title).bind(() => checkPosition(patch.position)))
        await merge('lists', 'list', listId, listFields(patch))
        return readList(listId)
      }),

    updateCard: (cardId, patch) =>
      guard(async () => {
        const restoring = patch.archived === false
        if (
          patch.listId !== undefined ||
          patch.assignees !== undefined ||
          restoring
        ) {
          const card = await readCard(cardId)
          // A card goes into (or is restored into) an open list: its new one, or the one it is in.
          if (patch.listId !== undefined || restoring)
            must(
              checkListOpen(
                await listOn(card.boardId, patch.listId ?? card.listId)
              )
            )
          if (patch.assignees !== undefined) {
            const board = await readBoard(card.boardId)
            must(checkAssignees(card.assignees, patch.assignees, board.members))
          }
        }
        must(
          checkTitle(patch.title)
            .bind(() => checkPosition(patch.position))
            .bind(() => checkDue(patch.due))
        )
        await merge('cards', 'card', cardId, cardFields(patch))
        return readCard(cardId)
      }),

    setPositions: (boardId, changes) =>
      guard(async (): Promise<Repositioned> => {
        const listChanges = changes.lists ?? []
        const cardChanges = changes.cards ?? []
        for (const c of [...listChanges, ...cardChanges])
          must(checkPosition(c.position))
        await readBoard(boardId)
        const targets = cardChanges.flatMap((c) =>
          c.listId === undefined ? [] : [c.listId]
        )
        const lists =
          listChanges.length > 0 || cardChanges.length > 0
            ? await readAll('lists', listDecoder, onBoard(boardId))
            : []
        const cards =
          cardChanges.length > 0
            ? await readAll('cards', cardDecoder, onBoard(boardId))
            : []
        const listIds = new Set<number>(lists.map((l) => l.id))
        const cardIds = new Set<number>(cards.map((c) => c.id))
        for (const { id } of listChanges)
          await requireOn(listIds, boardId, 'list', id)
        for (const { id } of cardChanges)
          await requireOn(cardIds, boardId, 'card', id)
        for (const listId of targets)
          await requireOn(listIds, boardId, 'list', listId)
        // Every card lands in an open list: its new one, or the one it is in.
        const listById = new Map<number, CardList>(lists.map((l) => [l.id, l]))
        const cardById = new Map<number, Card>(cards.map((c) => [c.id, c]))
        for (const c of cardChanges) {
          const target = listById.get(
            c.listId ?? cardById.get(c.id)?.listId ?? -1
          )
          if (target !== undefined) must(checkListOpen(target))
        }
        if (listChanges.length === 0 && cardChanges.length === 0)
          return { lists: [], cards: [] }

        const listType = listChanges.length > 0 ? await entityType('lists') : ''
        const cardType = cardChanges.length > 0 ? await entityType('cards') : ''
        must(
          (
            await client
              .batch([
                ...listChanges.map((c) => ({
                  path: `${itemsPath('lists')}(${c.id})`,
                  entityType: listType,
                  body: listFields({ position: c.position }),
                })),
                ...cardChanges.map((c) => ({
                  path: `${itemsPath('cards')}(${c.id})`,
                  entityType: cardType,
                  body: cardFields(
                    c.listId === undefined
                      ? { position: c.position }
                      : { position: c.position, listId: c.listId }
                  ),
                })),
              ])
              .run()
          ).mapLeft((e) => toStoreError(e, null))
        )

        const changedLists = new Set<number>(listChanges.map((c) => c.id))
        const changedCards = new Set<number>(cardChanges.map((c) => c.id))
        return {
          lists:
            listChanges.length === 0
              ? []
              : (await readAll('lists', listDecoder, onBoard(boardId))).filter(
                  (l) => changedLists.has(l.id)
                ),
          cards:
            cardChanges.length === 0
              ? []
              : (await readAll('cards', cardDecoder, onBoard(boardId))).filter(
                  (c) => changedCards.has(c.id)
                ),
        }
      }),

    changesSince: (boardId, cursor) =>
      guard(async (): Promise<BoardChanges> => {
        const since = Date.parse(cursor)
        if (Number.isNaN(since))
          must(invalid<void>(`not an ISO timestamp: ${cursor}`))
        // Whole seconds, as SharePoint stamps them; flooring only widens the window.
        const from = Math.floor((since - OVERLAP_MS) / 1000) * 1000
        const filter = `${onBoard(boardId)} and Modified ge ${datetime(from)}`
        const current = await readBoard(boardId)
        const lists = await readAll('lists', listDecoder, filter)
        const cards = await readAll('cards', cardDecoder, filter)
        const board = Date.parse(current.modified) >= from ? current : null
        return {
          board,
          lists,
          cards,
          cursor: newest(
            [
              ...(board === null ? [] : [board.modified]),
              ...lists.map((l) => l.modified),
              ...cards.map((c) => c.modified),
            ],
            cursor
          ),
        }
      }),
  }
}

/** Carries an {@link OpenError} out of {@link openSharePointStore}'s checks. */
class OpenStop {
  constructor(readonly error: OpenError) {}
}

/** `list`'s fields, by internal name. */
const fieldsPath = (list: ListDef): string =>
  `_api/web/lists/getbytitle('${list.title}')/fields?${query({ $select: 'InternalName' })}`

/**
 * Open the store on the client's web: check that cairn's lists and library
 * exist (by title) and have every `Cairn` field the store reads and writes
 * (by internal name), then return the store. `not-set-up` names what is
 * missing, in schema order: a list or library by its title, a field as
 * `<list title> › <display name>`. Field types aren't checked: that's the
 * setup page's job, and a wrong one shows up later as an `unavailable`
 * decode failure.
 */
export const openSharePointStore = (
  client: SpClient
): AsyncIO<Either<OpenError, BoardStore>> =>
  AsyncIO.from(async () => {
    const read = async <A>(path: string, decoder: Decoder<A>): Promise<A> =>
      (await client.get(path).run())
        .bind((body) => decodeWith(body, decoder))
        .fold(
          (e) => {
            throw new OpenStop({ kind: 'unavailable', message: describeSp(e) })
          },
          (value) => value
        )
    try {
      const titles = await read(
        `_api/web/lists?${query({ $select: 'Title', $filter: titleFilter })}`,
        listTitles
      )
      const missing = (
        await Promise.all(
          SCHEMA.map(async (list): Promise<readonly string[]> => {
            if (!titles.includes(list.title)) return [list.title]
            const names = await read(fieldsPath(list), fieldNames)
            return list.fields
              .filter((f) => !names.includes(f.internalName))
              .map((f) => `${list.title} › ${f.displayName}`)
          })
        )
      ).flat()
      return missing.length > 0
        ? Either.left<OpenError, BoardStore>({ kind: 'not-set-up', missing })
        : Either.right<BoardStore, OpenError>(sharePointStore(client))
    } catch (error) {
      if (error instanceof OpenStop)
        return Either.left<OpenError, BoardStore>(error.error)
      throw error
    }
  })

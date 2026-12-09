/**
 * Setting cairn up on a site: check which of its lists, its library and their
 * fields exist, create whatever is missing, and send them to the recycle bin.
 * The library (board background images) is handled as a list made from
 * another template. Only the setup page imports this; the app never carries
 * it.
 *
 * Everything goes through an {@link SpClient}, so tests run it against a
 * fake site. Create is idempotent: it creates only what the report says is
 * missing, and leaves a field that exists with the wrong type alone (the
 * report shows it; fixing it is manual).
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import {
  array,
  boolean,
  count,
  field,
  object,
  optional,
  string,
  text,
  type DecodeError,
} from '../domain/json.js'
import {
  decodeWeb,
  decodeWith,
  WEB_PATH,
  type SpClient,
  type SpError,
  type SpResult,
  type WebInfo,
} from './client.js'
import {
  fieldXml,
  isLibrary,
  SCHEMA,
  type FieldDef,
  type FieldKind,
  type ListDef,
  type ListKey,
} from './schema.js'

/**
 * How a field compares with its definition.
 *
 * - `ok`: there, with the right type (and index, if it needs one).
 * - `missing`: no field has the internal name. A renamed one (`CairnDue0`)
 *   counts as missing, and is named in `actual`.
 * - `wrong-type`: there, but a different type, single where it should allow
 *   many, or a lookup to the wrong list. `actual` says what it is.
 * - `not-indexed`: right type, but it should be indexed and isn't.
 */
export type FieldStatus = 'ok' | 'missing' | 'wrong-type' | 'not-indexed'

/** One field's check. */
export type FieldCheck = {
  readonly def: FieldDef
  readonly status: FieldStatus
  /** What was found instead, for `wrong-type` and a renamed `missing`. */
  readonly actual?: string
}

/** One list's (or the library's) check. `itemCount` counts a library's files. */
export type ListStatus =
  | { readonly key: ListKey; readonly title: string; readonly state: 'missing' }
  | {
      readonly key: ListKey
      readonly title: string
      readonly state: 'present'
      /** The list's GUID, without braces, lowercased. */
      readonly id: string
      readonly itemCount: number
      readonly fields: readonly FieldCheck[]
    }

/** What is set up on a web. */
export type SetupReport = {
  readonly web: WebInfo
  /** Whether the signed-in person may create and delete lists here. */
  readonly canManageLists: boolean
  /** Every cairn list and the library, in creation order. */
  readonly lists: readonly ListStatus[]
  /** Every list and the library present, and every field `ok`. */
  readonly complete: boolean
}

/** One change made to the site, for the page's log. */
export type SetupStep =
  | { readonly kind: 'list-created'; readonly list: string }
  | {
      readonly kind: 'field-created'
      readonly list: string
      readonly field: string
    }
  | {
      readonly kind: 'field-indexed'
      readonly list: string
      readonly field: string
    }
  | { readonly kind: 'list-recycled'; readonly list: string }

/**
 * Why setup failed: a SharePoint call, or `schema` when a lookup's target
 * list has no id (only possible if `SCHEMA` is out of creation order).
 */
export type SetupError =
  SpError | { readonly kind: 'schema'; readonly message: string }

/** A run that stopped at its first failure, with the steps made before it. */
export type SetupFailure = {
  readonly error: SetupError
  readonly steps: readonly SetupStep[]
}

/** "list" or "library", for the list titled `title`. */
const noun = (title: string): string => {
  const def = SCHEMA.find((l) => l.title === title)
  return def !== undefined && isLibrary(def) ? 'library' : 'list'
}

/** A sentence for one step. */
export const describeStep = (step: SetupStep): string => {
  switch (step.kind) {
    case 'list-created':
      return `Created ${noun(step.list)} ${step.list}`
    case 'field-created':
      return `Created field ${step.field} on ${step.list}`
    case 'field-indexed':
      return `Indexed field ${step.field} on ${step.list}`
    case 'list-recycled':
      return `Sent ${noun(step.list)} ${step.list} to the recycle bin`
  }
}

/** Whether Create has something to do: a list or field missing, or an index. */
export const needsCreate = (report: SetupReport): boolean =>
  report.lists.some(
    (l) =>
      l.state === 'missing' ||
      l.fields.some((f) => f.status === 'missing' || f.status === 'not-indexed')
  )

/** Whether any cairn list or the library exists, so there is something to delete. */
export const hasLists = (report: SetupReport): boolean =>
  report.lists.some((l) => l.state === 'present')

/** The ManageLists permission: bit 11 of `effectivebasepermissions.Low`. */
const MANAGE_LISTS = 1 << 11

/** Carries a {@link SetupError} out of the async work below. */
class Halt {
  constructor(readonly error: SetupError) {}
}

/** The `Right` of `either`, or halt with its `Left`. */
const must = <A>(either: Either<SetupError, A>): A =>
  either.fold(
    (error) => {
      throw new Halt(error)
    },
    (a) => a
  )

/** Run a client call; a `Left` halts. */
const call = async <A>(io: SpResult<A>): Promise<A> => must(await io.run())

/** Call, then decode the body; either failing halts. */
const read = async <A>(
  io: SpResult<unknown>,
  decoder: (input: unknown, path: string) => Either<DecodeError, A>
): Promise<A> => must(decodeWith(await call(io), decoder))

/** A list id as `_api/web/lists(guid'…')` and field XML compare it. */
const normalizeId = (id: string): string =>
  id.replace(/[{}]/g, '').toLowerCase()

const listPath = (id: string): string => `_api/web/lists(guid'${id}')`

type RemoteList = {
  readonly id: string
  readonly title: string
  readonly itemCount: number
}

type RemoteField = {
  readonly internalName: string
  readonly type: string
  readonly indexed: boolean
  readonly multi: boolean
  readonly lookupList: string | null
}

/** `{ value: [...] }`, each item decoded with `item`. */
const valueOf =
  <A>(item: (input: unknown, path: string) => Either<DecodeError, A>) =>
  (input: unknown, path: string): Either<DecodeError, A[]> =>
    object(input, path).bind((o) => field(o, 'value', array(item), path))

const decodeList = (input: unknown, path: string) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Id', text, path),
      field(o, 'Title', string, path),
      field(o, 'ItemCount', count, path),
    ]).map(([id, title, itemCount]): RemoteList => ({
      id: normalizeId(id),
      title,
      itemCount,
    }))
  )

const decodeField = (input: unknown, path: string) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'InternalName', string, path),
      field(o, 'TypeAsString', string, path),
      field(o, 'Indexed', optional(boolean), path),
      field(o, 'AllowMultipleValues', optional(boolean), path),
      field(o, 'LookupList', optional(string), path),
    ]).map(([internalName, type, indexed, multi, lookupList]): RemoteField => ({
      internalName,
      type,
      indexed: indexed ?? false,
      multi: multi ?? false,
      lookupList:
        lookupList === undefined || lookupList === ''
          ? null
          : normalizeId(lookupList),
    }))
  )

/** `Low` comes as a string (an Edm.Int64) or, from some servers, a number. */
const decodePermissions = (input: unknown, path: string) =>
  object(input, path).bind((o) => {
    const low = o['Low']
    const n = typeof low === 'string' ? Number(low) : low
    return typeof n === 'number' && Number.isFinite(n)
      ? Either.right<boolean, DecodeError>((n & MANAGE_LISTS) !== 0)
      : Either.left<DecodeError, boolean>({
          kind: 'DecodeError',
          path: path === '' ? 'Low' : `${path}.Low`,
          expected: 'permission bits',
        })
  })

const TYPE_NAME: Readonly<Record<FieldKind, string>> = {
  Text: 'Text',
  Note: 'Note',
  Boolean: 'Boolean',
  Lookup: 'Lookup',
  User: 'User',
  UserMulti: 'UserMulti',
}

const escapeRegExp = (s: string): string =>
  s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Compare field `def` with the list's fields. `listIds` are the cairn lists found. */
const checkField = (
  def: FieldDef,
  fields: readonly RemoteField[],
  listIds: Partial<Record<ListKey, string>>
): FieldCheck => {
  const found = fields.find((f) => f.internalName === def.internalName)
  if (found === undefined) {
    const renamed = new RegExp(`^${escapeRegExp(def.internalName)}\\d+$`)
    const twin = fields.find((f) => renamed.test(f.internalName))
    return twin === undefined
      ? { def, status: 'missing' }
      : { def, status: 'missing', actual: twin.internalName }
  }
  const wrong = (actual: string): FieldCheck => ({
    def,
    status: 'wrong-type',
    actual,
  })
  if (found.type !== TYPE_NAME[def.kind]) return wrong(found.type)
  if (def.kind === 'UserMulti' && !found.multi) return wrong('User (single)')
  if (def.kind === 'User' && found.multi) return wrong('User (multiple)')
  if (def.kind === 'Lookup') {
    const target =
      def.lookupList === undefined ? undefined : listIds[def.lookupList]
    if (target === undefined || found.lookupList !== target)
      return wrong(`Lookup to list ${found.lookupList ?? '(none)'}`)
  }
  if (def.indexed === true && !found.indexed)
    return { def, status: 'not-indexed' }
  return { def, status: 'ok' }
}

const isComplete = (lists: readonly ListStatus[]): boolean =>
  lists.every(
    (l) => l.state === 'present' && l.fields.every((f) => f.status === 'ok')
  )

/** Run `work`; a {@link Halt} becomes its error in a `Left`. */
const guard = <A>(work: () => Promise<A>): AsyncIO<Either<SetupError, A>> =>
  AsyncIO.from(async () => {
    try {
      return Either.right<A, SetupError>(await work())
    } catch (error) {
      if (error instanceof Halt) return Either.left<SetupError, A>(error.error)
      throw error
    }
  })

/**
 * Run `work`, which records each change in the `steps` it is given. A
 * {@link Halt} becomes a {@link SetupFailure} with the steps so far. Each run
 * starts a fresh log.
 */
const logged = (
  work: (steps: SetupStep[]) => Promise<void>
): AsyncIO<Either<SetupFailure, readonly SetupStep[]>> =>
  AsyncIO.from(async () => {
    const steps: SetupStep[] = []
    try {
      await work(steps)
      return Either.right<readonly SetupStep[], SetupFailure>(steps)
    } catch (error) {
      if (error instanceof Halt)
        return Either.left<SetupFailure, readonly SetupStep[]>({
          error: error.error,
          steps,
        })
      throw error
    }
  })

const titleFilter = SCHEMA.map((l) => `Title eq '${l.title}'`).join(' or ')

/**
 * Check what is set up on the client's web: the web itself, whether the
 * signed-in person can manage lists, and each cairn list and field.
 */
export const checkSetup = (
  client: SpClient
): AsyncIO<Either<SetupError, SetupReport>> =>
  guard(async () => {
    const web = await read(client.get(WEB_PATH), decodeWeb)
    const canManageLists = await read(
      client.get('_api/web/effectivebasepermissions'),
      decodePermissions
    )
    const remote = await read(
      client.get(
        `_api/web/lists?$select=Id,Title,ItemCount&$filter=${encodeURIComponent(titleFilter)}`
      ),
      valueOf(decodeList)
    )
    const found = new Map<ListKey, RemoteList>()
    for (const def of SCHEMA) {
      const list = remote.find((r) => r.title === def.title)
      if (list !== undefined) found.set(def.key, list)
    }
    const listIds: Partial<Record<ListKey, string>> = {}
    for (const [key, list] of found) listIds[key] = list.id

    const lists: ListStatus[] = []
    for (const def of SCHEMA) {
      const list = found.get(def.key)
      if (list === undefined) {
        lists.push({ key: def.key, title: def.title, state: 'missing' })
        continue
      }
      const fields = await read(
        client.get(`${listPath(list.id)}/fields`),
        valueOf(decodeField)
      )
      lists.push({
        key: def.key,
        title: def.title,
        state: 'present',
        id: list.id,
        itemCount: list.itemCount,
        fields: def.fields.map((f) => checkField(f, fields, listIds)),
      })
    }
    return { web, canManageLists, lists, complete: isComplete(lists) }
  })

const decodeCreatedList = (input: unknown, path: string) =>
  object(input, path).bind((o) => field(o, 'Id', text, path))

/** Create the list or library `def` describes, from its template; its id. */
const createList = async (client: SpClient, def: ListDef): Promise<string> =>
  normalizeId(
    await read(
      client.post('_api/web/lists', {
        Title: def.title,
        Description: def.description,
        BaseTemplate: def.baseTemplate,
      }),
      decodeCreatedList
    )
  )

/** Create field `def` on list `listId`. */
const createField = async (
  client: SpClient,
  listId: string,
  def: FieldDef,
  listIds: Partial<Record<ListKey, string>>
): Promise<void> => {
  const xml = must(
    fieldXml(def, listIds).mapLeft((missing): SetupError => ({
      kind: 'schema',
      message: `${def.internalName} looks up the ${missing} list, which has no id yet`,
    }))
  )
  await call(
    client.post(
      `${listPath(listId)}/fields/createfieldasxml`,
      {
        parameters: {
          __metadata: { type: 'SP.XmlSchemaFieldCreationInformation' },
          SchemaXml: xml,
          // AddFieldInternalNameHint: keep the internal name from the XML.
          Options: 8,
        },
      },
      { verbose: true }
    )
  )
}

/**
 * Create what `report` says is missing, in creation order: missing lists
 * with all their fields, missing fields on lists that exist, and indexes on
 * fields that need one. A field with the wrong type is left alone. On a
 * complete report it makes no calls.
 *
 * Stops at the first failure; the `Left` carries the steps made before it.
 */
export const createMissing = (
  client: SpClient,
  report: SetupReport
): AsyncIO<Either<SetupFailure, readonly SetupStep[]>> =>
  logged(async (steps) => {
    const listIds: Partial<Record<ListKey, string>> = {}
    for (const l of report.lists)
      if (l.state === 'present') listIds[l.key] = l.id

    for (const def of SCHEMA) {
      const status = report.lists.find((l) => l.key === def.key)
      let listId: string
      let create: readonly FieldDef[]
      let index: readonly FieldDef[] = []
      if (status === undefined || status.state === 'missing') {
        listId = await createList(client, def)
        listIds[def.key] = listId
        steps.push({ kind: 'list-created', list: def.title })
        create = def.fields
      } else {
        listId = status.id
        create = status.fields
          .filter((f) => f.status === 'missing')
          .map((f) => f.def)
        index = status.fields
          .filter((f) => f.status === 'not-indexed')
          .map((f) => f.def)
      }
      for (const f of create) {
        await createField(client, listId, f, listIds)
        steps.push({
          kind: 'field-created',
          list: def.title,
          field: f.internalName,
        })
      }
      for (const f of index) {
        await call(
          client.post(
            `${listPath(listId)}/fields/getbyinternalnameortitle('${f.internalName}')`,
            { Indexed: true },
            { method: 'MERGE' }
          )
        )
        steps.push({
          kind: 'field-indexed',
          list: def.title,
          field: f.internalName,
        })
      }
    }
  })

/**
 * The order {@link recycleLists} goes in: the lists in reverse creation order
 * (lists that look up others go first), then the library.
 */
const RECYCLE_ORDER: readonly ListDef[] = [
  ...SCHEMA.filter((l) => !isLibrary(l)).reverse(),
  ...SCHEMA.filter(isLibrary),
]

/**
 * Send every cairn list that exists, then the library, to the site's recycle
 * bin (see {@link RECYCLE_ORDER}). Recoverable from the recycle bin. Stops at
 * the first failure, as {@link createMissing} does.
 */
export const recycleLists = (
  client: SpClient,
  report: SetupReport
): AsyncIO<Either<SetupFailure, readonly SetupStep[]>> =>
  logged(async (steps) => {
    for (const def of RECYCLE_ORDER) {
      const status = report.lists.find((l) => l.key === def.key)
      if (status === undefined || status.state === 'missing') continue
      await call(
        client.post(`_api/web/lists/getbytitle('${def.title}')/recycle()`)
      )
      steps.push({ kind: 'list-recycled', list: def.title })
    }
  })

/**
 * A fake SharePoint web behind the {@link SpClient} interface, for the setup
 * tests and the `SharePointStore` tests. It answers only the calls
 * `setup.ts` and `sharepoint-store.ts` make, keeps lists, fields, items and
 * users in memory, and logs every write.
 *
 * Items behave as SharePoint's do, as far as the store relies on them: item
 * IDs increase per list from 1, `Modified` is stamped in whole seconds from
 * the injected clock, `owshiddenversion` starts at 1 and goes up by one on
 * each `MERGE`, `$select` and `$expand` shape what comes back (an
 * unset field reads as `null`; an expanded object field such as a file's
 * `File` gives the sub-fields selected), `$filter` understands
 * `<field> eq|ne <number>` (a Yes/No field compares as 0 or 1),
 * `<field> eq <true|false>` and `<field> ge datetime'…'` joined by `and`, and `$top` pages with an
 * absolute `odata.nextLink`. `_api/web/siteusers` honours the same `$filter`
 * (with `true`/`false` literals too) over each user's `PrincipalType` and
 * `IsHiddenInUI`. An expanded multi-person field with nobody set is
 * left out, with only `<Field>Id: []` and `<Field>StringId: []` in its place,
 * as the dev site does. `batch` logs one write to `_api/$batch` (its body the
 * merges) and runs the `MERGE`s in order, stopping at the first that fails
 * without undoing the ones before, as SharePoint does; each must name its
 * list's `ListItemEntityTypeFullName` (`SP.Data.<Title>ListItem`), which
 * `_api/web/lists/getbytitle('…')?$select=ListItemEntityTypeFullName` reads.
 * Batch parts are verbose, so a multi-value field must come as
 * `{ results: [...] }` (stored as the array); a bare array is refused.
 *
 * A list remembers the `BaseTemplate` it was created with (100 when added
 * with `addList`); {@link addFile} puts a file into a library as SharePoint
 * lists it. `_api/web/lists/getbytitle('…')/fields` reads a list's fields by
 * title, as the store's startup check does.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type {
  BatchMerge,
  SpClient,
  SpError,
  WebInfo,
} from '../../src/sharepoint/client.js'

/** A field as the fake stores it (the properties `checkSetup` reads). */
export type FakeField = {
  InternalName: string
  TypeAsString: string
  Indexed: boolean
  AllowMultipleValues?: boolean
  LookupList?: string
}

/** A list item as the fake stores it: REST field names to values. */
export type FakeItem = {
  Id: number
  Modified: string
  /** The item's version: 1 on create, one more after each `MERGE`. */
  owshiddenversion: number
  [field: string]: unknown
}

/** A list as the fake stores it. */
export type FakeList = {
  Id: string
  Title: string
  /** 100 for a generic list, 109 for a Picture Library. */
  BaseTemplate: number
  ItemCount: number
  fields: FakeField[]
  items: FakeItem[]
  /** The last item ID handed out; IDs aren't reused. */
  lastItemId: number
}

/**
 * A site user, as `_api/web/currentuser`, `_api/web/siteusers` and expanded
 * person fields show them. `PrincipalType` defaults to 1 (a user; groups are
 * 4 and up) and `IsHiddenInUI` to `false`.
 */
export type FakeUser = {
  Id: number
  Title: string
  Email: string
  LoginName: string
  PrincipalType?: number
  IsHiddenInUI?: boolean
}

/** One write the fake received. */
export type Write = {
  readonly path: string
  readonly body: unknown
  readonly verbose: boolean
  readonly method: 'MERGE' | 'DELETE' | undefined
}

/** A fake web, its state and its write log. */
export type FakeSite = {
  readonly client: SpClient
  readonly web: WebInfo
  readonly lists: FakeList[]
  readonly writes: Write[]
  /** Everyone on the site. */
  readonly users: FakeUser[]
  /** Who `_api/web/currentuser` is. */
  currentUserId: number
  /** Make every request whose path contains `fragment` fail with `error`. */
  failOn: { fragment: string; error: SpError } | null
  canManageLists: boolean
  /** The most items one page returns, whatever `$top` asks for (SharePoint's cap is 5000). */
  pageLimit: number
  /** Add an empty list titled `title` (without fields), from template `baseTemplate` (default 100), and return it. */
  readonly addList: (title: string, baseTemplate?: number) => FakeList
}

/** A file in a library, for {@link addFile}. */
export type FakeFile = {
  /** The file name, such as `harbour.jpg`. */
  readonly name: string
  readonly title?: string | null
  readonly credit?: string | null
  readonly archived?: boolean
  /** The size, which SharePoint sends as a string. Defaults to `'1000'`. */
  readonly length?: string
  /** Whether the library has made the small and web-sized copies. Defaults to true for JPG and PNG. */
  readonly thumbnails?: boolean
}

/** How to build a {@link fakeSite}. */
export type FakeSiteOptions = {
  readonly web?: WebInfo
  /** The clock `Modified` is stamped from, in milliseconds. Defaults to `Date.now`. */
  readonly now?: () => number
}

/** The user the fake signs in as, unless a test changes `currentUserId`. */
export const ANN: FakeUser = {
  Id: 7,
  Title: 'Ann Lee',
  Email: 'Ann.Lee@Example.com',
  LoginName: 'i:0#.w|corp\\ann',
}

/** Built-in fields every generic list has. */
const builtIns = (): FakeField[] => [
  { InternalName: 'Title', TypeAsString: 'Text', Indexed: false },
  { InternalName: 'ID', TypeAsString: 'Counter', Indexed: false },
  { InternalName: 'Modified', TypeAsString: 'DateTime', Indexed: false },
]

/** Where `batch` logs its write. */
export const BATCH = '_api/$batch'

/** A list's `ListItemEntityTypeFullName`, as SharePoint names it. */
export const entityTypeOf = (list: { readonly Title: string }): string =>
  `SP.Data.${list.Title}ListItem`

const attr = (xml: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1]

const ok = (value: unknown) => AsyncIO.of(Either.right<unknown, SpError>(value))
const fail = (error: SpError) =>
  AsyncIO.of(Either.left<SpError, unknown>(error))
const notFound = (path: string) =>
  fail({ kind: 'http', status: 404, code: null, message: `no route ${path}` })
const badRequest = (message: string) =>
  fail({ kind: 'http', status: 400, code: null, message })

/** `Modified` as SharePoint writes it: UTC, whole seconds, no fraction. */
const wholeSeconds = (ms: number): string =>
  `${new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19)}Z`

/** Whether `item` passes `filter`, or `null` if the fake can't read it. */
const matches = (
  item: Readonly<Record<string, unknown>>,
  filter: string
): boolean | null => {
  for (const clause of filter.split(' and ')) {
    const m =
      /^(\w+) (eq|ne|ge) (?:datetime'([^']+)'|(\d+)|(true|false))$/.exec(
        clause.trim()
      )
    if (m === null) return null
    const [, name = '', op, date, num, bool] = m
    const raw = item[name]
    // A Yes/No field compares with numbers as 0 or 1.
    const value = typeof raw === 'boolean' && num !== undefined ? +raw : raw
    if (op === 'eq' && num !== undefined) {
      if (value !== Number(num)) return false
    } else if (op === 'ne' && num !== undefined) {
      if (value === Number(num)) return false
    } else if (op === 'eq' && bool !== undefined) {
      if (value !== (bool === 'true')) return false
    } else if (op === 'ge' && date !== undefined) {
      if (typeof value !== 'string' || Date.parse(value) < Date.parse(date))
        return false
    } else return null
  }
  return true
}

/** A new fake web with no cairn lists. */
export const fakeSite = ({
  web = {
    title: 'Dev Site',
    url: 'https://sp.example.com/sites/dev',
    serverRelativeUrl: '/sites/dev',
  },
  now = Date.now,
}: FakeSiteOptions = {}): FakeSite => {
  let nextGuid = 1
  const guid = (): string =>
    `00000000-0000-0000-0000-${String(nextGuid++).padStart(12, '0')}`

  const newList = (Title: string, BaseTemplate: number): FakeList => ({
    Id: guid(),
    Title,
    BaseTemplate,
    ItemCount: 0,
    fields: builtIns(),
    items: [],
    lastItemId: 0,
  })

  const site: FakeSite = {
    web,
    lists: [],
    writes: [],
    users: [{ ...ANN }],
    currentUserId: ANN.Id,
    failOn: null,
    canManageLists: true,
    pageLimit: 5000,
    addList: (title, baseTemplate = 100) => {
      const list = newList(title, baseTemplate)
      site.lists.push(list)
      return list
    },
    client: {
      webUrl: web.serverRelativeUrl,
      origin: new URL(web.url).origin,
      get: (path) => respond('GET', path),
      post: (path, body, options = {}) => {
        site.writes.push({
          path,
          body,
          verbose: options.verbose === true,
          method: options.method,
        })
        return respond('POST', path, body, options.method)
      },
      batch: (merges) =>
        AsyncIO.from(async () => {
          if (merges.length === 0) return Either.right<void, SpError>(undefined)
          site.writes.push({
            path: BATCH,
            body: merges,
            verbose: true,
            method: undefined,
          })
          for (const merge of merges) {
            const result = await batchPart(merge).run()
            if (result.isLeft()) return result.map((): void => undefined)
          }
          return Either.right<void, SpError>(undefined)
        }),
    },
  }

  /** One `MERGE` of a `$batch`. */
  const batchPart = (merge: BatchMerge) => {
    if (site.failOn !== null && BATCH.includes(site.failOn.fragment))
      return fail(site.failOn.error)
    const items = ITEMS.exec(merge.path)
    if (items === null || items[2] === undefined)
      return badRequest(`not an item: ${merge.path}`)
    const list = byTitle(items[1] ?? '')
    if (list === undefined) return notFound(`List ${items[1]} does not exist`)
    if (merge.entityType !== entityTypeOf(list))
      return badRequest(`wrong entity type ${merge.entityType}`)
    const body: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(merge.body)) {
      if (Array.isArray(value))
        return badRequest(`${key}: a verbose multi-value needs { results }`)
      const results =
        typeof value === 'object' && value !== null
          ? (value as { results?: unknown }).results
          : undefined
      body[key] = Array.isArray(results) ? results : value
    }
    return respond('POST', merge.path, body, 'MERGE')
  }

  const byId = (id: string): FakeList | undefined =>
    site.lists.find((l) => l.Id === id)

  const byTitle = (title: string): FakeList | undefined =>
    site.lists.find((l) => l.Title.toLowerCase() === title.toLowerCase())

  /** A site user as `currentuser` and `siteusers` return them. */
  const userView = ({ Id, Title, Email, LoginName }: FakeUser) => ({
    Id,
    Title,
    Email,
    LoginName,
  })

  /** A person as `$expand` shows them, with the `subs` selected. */
  const personView = (userId: unknown, subs: readonly string[]) => {
    const user = site.users.find((u) => u.Id === userId)
    if (user === undefined) return null
    const all: Record<string, unknown> = {
      Id: user.Id,
      Title: user.Title,
      EMail: user.Email,
      Name: user.LoginName,
    }
    return Object.fromEntries(subs.map((sub) => [sub, all[sub] ?? null]))
  }

  /**
   * `item` as `$select` and `$expand` shape it, or a `string` naming a
   * selection SharePoint would refuse (a sub-field of a field not expanded).
   */
  const project = (
    item: FakeItem,
    params: URLSearchParams
  ): Record<string, unknown> | string => {
    const select = (params.get('$select') ?? '').split(',').filter(Boolean)
    const expand = (params.get('$expand') ?? '').split(',').filter(Boolean)
    if (select.length === 0) return { ...item }
    const out: Record<string, unknown> = {}
    const subs = new Map<string, string[]>()
    for (const name of select) {
      const [head = '', sub] = name.split('/')
      if (sub === undefined) out[head] = item[head] ?? null
      else if (!expand.includes(head)) return `${head} is not expanded`
      else subs.set(head, [...(subs.get(head) ?? []), sub])
    }
    for (const [head, picked] of subs) {
      const nested = item[head]
      if (typeof nested === 'object' && nested !== null) {
        const from = nested as Record<string, unknown>
        out[head] = Object.fromEntries(
          picked.map((sub) => [sub, from[sub] ?? null])
        )
        continue
      }
      const ids = item[`${head}Id`]
      // As SharePoint does: with nobody set, the expanded property is left
      // out and only the (unselected) id arrays come back.
      if (Array.isArray(ids) && ids.length > 0)
        out[head] = ids
          .map((u) => personView(u, picked))
          .filter((p) => p !== null)
      else {
        out[`${head}Id`] = []
        out[`${head}StringId`] = []
      }
    }
    return out
  }

  /** GET on a list's items: one item, or a page of the matching ones. */
  const readItems = (
    list: FakeList,
    itemId: number | null,
    query: string,
    path: string
  ) => {
    const params = new URLSearchParams(query)
    if (itemId !== null) {
      const item = list.items.find((i) => i.Id === itemId)
      if (item === undefined)
        return notFound(`Item ${itemId} does not exist in ${list.Title}`)
      const shaped = project(item, params)
      return typeof shaped === 'string' ? badRequest(shaped) : ok(shaped)
    }
    const filter = params.get('$filter')
    const after = /p_ID=(\d+)/.exec(params.get('$skiptoken') ?? '')?.[1]
    const top = Math.min(Number(params.get('$top') ?? '100'), site.pageLimit)
    const matching: FakeItem[] = []
    for (const item of [...list.items].sort((a, b) => a.Id - b.Id)) {
      if (after !== undefined && item.Id <= Number(after)) continue
      if (filter !== null) {
        const pass = matches(item, filter)
        if (pass === null) return badRequest(`can't read $filter ${filter}`)
        if (!pass) continue
      }
      matching.push(item)
    }
    const page = matching.slice(0, top)
    const value: Record<string, unknown>[] = []
    for (const item of page) {
      const shaped = project(item, params)
      if (typeof shaped === 'string') return badRequest(shaped)
      value.push(shaped)
    }
    const last = page[page.length - 1]
    if (matching.length <= top || last === undefined) return ok({ value })
    const nextParams = new URLSearchParams(params)
    nextParams.set('$skiptoken', `Paged=TRUE&p_ID=${last.Id}`)
    const base = path.split('?')[0] ?? path
    return ok({
      value,
      'odata.nextLink': `${web.url}/${base}?${nextParams.toString()}`,
    })
  }

  /** POST on a list's items: create one, or `MERGE` into one. */
  const writeItems = (
    list: FakeList,
    itemId: number | null,
    body: unknown,
    method: 'MERGE' | 'DELETE' | undefined
  ) => {
    const fields = { ...(body as Record<string, unknown>) }
    if (itemId === null) {
      if (method !== undefined) return badRequest(`${method} on a collection`)
      const item: FakeItem = {
        ...fields,
        Id: ++list.lastItemId,
        Modified: wholeSeconds(now()),
        owshiddenversion: 1,
      }
      list.items.push(item)
      list.ItemCount = list.items.length
      return ok({ ...item })
    }
    const item = list.items.find((i) => i.Id === itemId)
    if (item === undefined)
      return notFound(`Item ${itemId} does not exist in ${list.Title}`)
    if (method !== 'MERGE') return badRequest('only MERGE is faked on an item')
    Object.assign(item, fields, {
      Id: item.Id,
      Modified: wholeSeconds(now()),
      owshiddenversion: item.owshiddenversion + 1,
    })
    return ok(null)
  }

  const ITEMS =
    /^_api\/web\/lists\/getbytitle\('([^']+)'\)\/items(?:\((\d+)\))?(?:\?(.*))?$/i

  const respond = (
    verb: 'GET' | 'POST',
    path: string,
    body?: unknown,
    method?: 'MERGE' | 'DELETE'
  ) => {
    if (site.failOn !== null && path.includes(site.failOn.fragment))
      return fail(site.failOn.error)

    const items = ITEMS.exec(path)
    if (items !== null) {
      const list = byTitle(items[1] ?? '')
      if (list === undefined) return notFound(`List ${items[1]} does not exist`)
      const itemId = items[2] === undefined ? null : Number(items[2])
      return verb === 'GET'
        ? readItems(list, itemId, items[3] ?? '', path)
        : writeItems(list, itemId, body, method)
    }

    if (verb === 'GET') {
      if (path.startsWith('_api/web/currentuser')) {
        const me = site.users.find((u) => u.Id === site.currentUserId)
        return me === undefined ? notFound(path) : ok(userView(me))
      }
      if (path.startsWith('_api/web/siteusers')) {
        const params = new URLSearchParams(path.split('?')[1] ?? '')
        const filter = params.get('$filter')
        const value = []
        for (const user of site.users) {
          const full = { PrincipalType: 1, IsHiddenInUI: false, ...user }
          if (filter !== null) {
            const pass = matches(full, filter)
            if (pass === null) return badRequest(`can't read $filter ${filter}`)
            if (!pass) continue
          }
          value.push(userView(user))
        }
        return ok({ value })
      }
      const typeOf =
        /^_api\/web\/lists\/getbytitle\('([^']+)'\)\?\$select=ListItemEntityTypeFullName$/.exec(
          path
        )
      if (typeOf !== null) {
        const list = byTitle(typeOf[1] ?? '')
        return list === undefined
          ? notFound(path)
          : ok({ ListItemEntityTypeFullName: entityTypeOf(list) })
      }
      if (path.startsWith('_api/web?'))
        return ok({
          Title: web.title,
          Url: web.url,
          ServerRelativeUrl: web.serverRelativeUrl,
        })
      if (path === '_api/web/effectivebasepermissions')
        return ok({
          High: '432',
          Low: site.canManageLists ? '2147483647' : '0',
        })
      if (path.startsWith('_api/web/lists?'))
        return ok({
          value: site.lists.map(({ Id, Title, ItemCount }) => ({
            Id,
            Title,
            ItemCount,
          })),
        })
      const fields = /^_api\/web\/lists\(guid'([^']+)'\)\/fields$/.exec(path)
      if (fields !== null) {
        const list = byId(fields[1] ?? '')
        return list === undefined ? notFound(path) : ok({ value: list.fields })
      }
      const fieldsByTitle =
        /^_api\/web\/lists\/getbytitle\('([^']+)'\)\/fields(?:\?.*)?$/.exec(
          path
        )
      if (fieldsByTitle !== null) {
        const list = byTitle(fieldsByTitle[1] ?? '')
        return list === undefined ? notFound(path) : ok({ value: list.fields })
      }
      return notFound(path)
    }

    if (path === '_api/web/lists') {
      const { Title, BaseTemplate } = body as {
        Title: string
        BaseTemplate: number
      }
      const list = site.addList(Title, BaseTemplate)
      return ok({ Id: list.Id, Title })
    }
    const create =
      /^_api\/web\/lists\(guid'([^']+)'\)\/fields\/createfieldasxml$/.exec(path)
    if (create !== null) {
      const list = byId(create[1] ?? '')
      if (list === undefined) return notFound(path)
      const xml = (body as { parameters: { SchemaXml: string } }).parameters
        .SchemaXml
      const type = attr(xml, 'Type') ?? ''
      const multi = attr(xml, 'Mult') === 'TRUE'
      const lookup = attr(xml, 'List')
      const name = attr(xml, 'Name') ?? ''
      list.fields.push({
        InternalName: name,
        TypeAsString: type === 'User' && multi ? 'UserMulti' : type,
        Indexed: attr(xml, 'Indexed') === 'TRUE',
        ...(type === 'User' || type === 'UserMulti'
          ? { AllowMultipleValues: multi }
          : {}),
        ...(lookup === undefined ? {} : { LookupList: lookup.toUpperCase() }),
      })
      return ok({ InternalName: name })
    }
    const index =
      /^_api\/web\/lists\(guid'([^']+)'\)\/fields\/getbyinternalnameortitle\('([^']+)'\)$/.exec(
        path
      )
    if (index !== null) {
      const f = byId(index[1] ?? '')?.fields.find(
        (x) => x.InternalName === index[2]
      )
      if (f === undefined) return notFound(path)
      Object.assign(f, body)
      return ok(null)
    }
    const recycle =
      /^_api\/web\/lists\/getbytitle\('([^']+)'\)\/recycle\(\)$/.exec(path)
    if (recycle !== null) {
      const at = site.lists.findIndex((l) => l.Title === recycle[1])
      if (at < 0) return notFound(path)
      const [gone] = site.lists.splice(at, 1)
      return ok(gone?.Id ?? null)
    }
    return notFound(path)
  }

  return site
}

/**
 * Put `file` into `library` as SharePoint lists a library's file: a new item
 * at version 1 with its file fields (`FileRef` under the web's library
 * folder, `File/Length` as a string) and, when it has them, the absolute
 * URLs of the small (`_t`) and web-sized (`_w`) copies. Returns the item.
 */
export const addFile = (
  site: FakeSite,
  library: FakeList,
  file: FakeFile
): FakeItem => {
  const dot = file.name.lastIndexOf('.')
  const stem = dot > 0 ? file.name.slice(0, dot) : file.name
  const type = dot > 0 ? file.name.slice(dot + 1) : ''
  const folder = `${site.web.serverRelativeUrl}/${library.Title}`
  const thumbnails =
    file.thumbnails ?? ['jpg', 'jpeg', 'png'].includes(type.toLowerCase())
  const copy = (kind: string) =>
    `${site.web.url}/${library.Title}/${kind}/${encodeURIComponent(stem)}_${type}.jpg`
  const item: FakeItem = {
    Id: ++library.lastItemId,
    Modified: '2026-12-09T00:00:00Z',
    owshiddenversion: 1,
    FSObjType: 0,
    Title: file.title ?? null,
    FileRef: `${folder}/${file.name}`,
    FileLeafRef: file.name,
    File_x0020_Type: type,
    File: { Length: file.length ?? '1000' },
    CairnCredit: file.credit ?? null,
    CairnArchived: file.archived ?? false,
    ThumbnailExists: thumbnails,
    EncodedAbsThumbnailUrl: thumbnails
      ? copy('_t')
      : `${site.web.url}/_layouts/images/icgen.gif`,
    EncodedAbsWebImgUrl: thumbnails
      ? copy('_w')
      : `${site.web.url}/_layouts/images/icgen.gif`,
  }
  library.items.push(item)
  library.ItemCount = library.items.length
  return item
}

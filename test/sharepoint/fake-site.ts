/**
 * A fake SharePoint web behind the {@link SpClient} interface, for the setup
 * logic and setup page tests. It answers only the calls `setup.ts` makes,
 * keeps lists and fields in memory, and logs every write.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import type { SpClient, SpError, WebInfo } from '../../src/sharepoint/client.js'

/** A field as the fake stores it (the properties `checkSetup` reads). */
export type FakeField = {
  InternalName: string
  TypeAsString: string
  Indexed: boolean
  AllowMultipleValues?: boolean
  LookupList?: string
}

/** A list as the fake stores it. */
export type FakeList = {
  Id: string
  Title: string
  ItemCount: number
  fields: FakeField[]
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
  /** Make every request whose path contains `fragment` fail with `error`. */
  failOn: { fragment: string; error: SpError } | null
  canManageLists: boolean
}

/** Built-in fields every generic list has. */
const builtIns = (): FakeField[] => [
  { InternalName: 'Title', TypeAsString: 'Text', Indexed: false },
  { InternalName: 'ID', TypeAsString: 'Counter', Indexed: false },
  { InternalName: 'Modified', TypeAsString: 'DateTime', Indexed: false },
]

const attr = (xml: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1]

const ok = (value: unknown) => AsyncIO.of(Either.right<unknown, SpError>(value))
const fail = (error: SpError) =>
  AsyncIO.of(Either.left<SpError, unknown>(error))
const notFound = (path: string) =>
  fail({ kind: 'http', status: 404, code: null, message: `no route ${path}` })

/** A new fake web with no cairn lists. */
export const fakeSite = (
  web: WebInfo = {
    title: 'Dev Site',
    url: 'https://sp.example.com/sites/dev',
    serverRelativeUrl: '/sites/dev',
  }
): FakeSite => {
  let nextGuid = 1
  const guid = (): string =>
    `00000000-0000-0000-0000-${String(nextGuid++).padStart(12, '0')}`

  const site: FakeSite = {
    web,
    lists: [],
    writes: [],
    failOn: null,
    canManageLists: true,
    client: {
      webUrl: web.serverRelativeUrl,
      get: (path) => respond('GET', path),
      post: (path, body, options = {}) => {
        site.writes.push({
          path,
          body,
          verbose: options.verbose === true,
          method: options.method,
        })
        return respond('POST', path, body)
      },
    },
  }

  const byId = (id: string): FakeList | undefined =>
    site.lists.find((l) => l.Id === id)

  const respond = (verb: 'GET' | 'POST', path: string, body?: unknown) => {
    if (site.failOn !== null && path.includes(site.failOn.fragment))
      return fail(site.failOn.error)

    if (verb === 'GET') {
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
      return notFound(path)
    }

    if (path === '_api/web/lists') {
      const { Title } = body as { Title: string }
      const list: FakeList = {
        Id: guid(),
        Title,
        ItemCount: 0,
        fields: builtIns(),
      }
      site.lists.push(list)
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

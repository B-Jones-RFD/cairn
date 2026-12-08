import type { Either } from '@b-jones-rfd/func-help'
import { describe, expect, it } from 'vitest'
import {
  createClient,
  discoverWeb,
  parseErrorBody,
  webFromLocation,
  type SpError,
} from '../../src/sharepoint/client.js'

type Call = { url: string; init: RequestInit }

const ORIGIN = 'https://sp.example.com'

/** A fake `fetch` that records calls and answers with `reply(url, init)`. */
const fakeFetch = (
  reply: (url: string, init: RequestInit) => Response | Promise<Response>
) => {
  const calls: Call[] = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    return reply(url, init ?? {})
  }) as typeof fetch
  return { fetcher, calls }
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const header = (call: Call | undefined, name: string): string | undefined =>
  (call?.init.headers as Record<string, string> | undefined)?.[name]

const digestReply = (seconds = 1800) =>
  json({ FormDigestValue: 'DIGEST', FormDigestTimeoutSeconds: seconds })

/** A site whose contextinfo returns a digest and every other call `{}`. */
const site = () =>
  fakeFetch((url) =>
    url.endsWith('/_api/contextinfo') ? digestReply() : json({ ok: true })
  )

/** The `Left` of `result`, or `null`. */
const left = <A>(result: Either<SpError, A>): SpError | null =>
  result.fold<SpError | null>(
    (e) => e,
    () => null
  )

describe('webFromLocation', () => {
  it('takes the path before /SiteAssets/', () => {
    expect(
      webFromLocation({
        pathname: '/sites/dev/SiteAssets/cairn-setup/index.aspx',
        search: '',
      })
    ).toBe('/sites/dev')
  })

  it('matches SiteAssets in any case, and gives "" for the root web', () => {
    expect(
      webFromLocation({ pathname: '/siteassets/cairn/index.aspx', search: '' })
    ).toBe('')
  })

  it('prefers ?web=, trimming a trailing slash', () => {
    expect(
      webFromLocation({
        pathname: '/sites/dev/SiteAssets/cairn/index.aspx',
        search: '?web=/sites/other/',
      })
    ).toBe('/sites/other')
  })

  it('is null when neither says', () => {
    expect(webFromLocation({ pathname: '/index.html', search: '' })).toBe(null)
  })
})

describe('discoverWeb', () => {
  it('reads the web found from a SiteAssets path', async () => {
    const { fetcher, calls } = fakeFetch(() =>
      json({
        Title: 'Dev',
        Url: 'https://sp/sites/dev',
        ServerRelativeUrl: '/sites/dev',
      })
    )
    const result = await discoverWeb({
      fetch: fetcher,
      location: { pathname: '/sites/dev/SiteAssets/x/index.aspx', search: '' },
    }).run()
    expect(
      result.fold<unknown>(
        (e) => e,
        (web) => web
      )
    ).toEqual({
      title: 'Dev',
      url: 'https://sp/sites/dev',
      serverRelativeUrl: '/sites/dev',
    })
    expect(calls[0]?.url).toBe(
      '/sites/dev/_api/web?$select=Title,Url,ServerRelativeUrl'
    )
    expect(calls[0]?.init.credentials).toBe('same-origin')
  })

  it('reads the web named by ?web=', async () => {
    const { fetcher, calls } = fakeFetch(() =>
      json({ Title: 'Other', Url: 'https://sp/o', ServerRelativeUrl: '/o' })
    )
    await discoverWeb({
      fetch: fetcher,
      location: { pathname: '/whatever.aspx', search: '?web=%2Fo' },
    }).run()
    expect(calls[0]?.url.startsWith('/o/_api/web?')).toBe(true)
  })

  it('is no-web, without a request, when the location says nothing', async () => {
    const { fetcher, calls } = fakeFetch(() => json({}))
    const result = await discoverWeb({
      fetch: fetcher,
      location: { pathname: '/page.aspx', search: '' },
    }).run()
    expect(left(result)).toMatchObject({ kind: 'no-web' })
    expect(calls).toEqual([])
  })
})

describe('createClient', () => {
  it('gets with nometadata, relative to the web', async () => {
    const { fetcher, calls } = site()
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      '/sites/dev/'
    )
    expect(client.webUrl).toBe('/sites/dev')
    const result = await client.get('_api/web/lists').run()
    expect(result.getOrElse(() => null)).toEqual({ ok: true })
    expect(calls[0]?.url).toBe('/sites/dev/_api/web/lists')
    expect(header(calls[0], 'Accept')).toBe('application/json;odata=nometadata')
  })

  it('fetches the digest once and reuses it', async () => {
    const { fetcher, calls } = site()
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    await client.post('_api/a', { x: 1 }).run()
    await client.post('_api/b').run()
    expect(calls.map((c) => c.url)).toEqual([
      '/_api/contextinfo',
      '/_api/a',
      '/_api/b',
    ])
    expect(header(calls[1], 'X-RequestDigest')).toBe('DIGEST')
    expect(header(calls[1], 'Content-Type')).toBe(
      'application/json;odata=nometadata'
    )
    expect(calls[1]?.init.body).toBe('{"x":1}')
    expect(header(calls[2], 'Content-Type')).toBeUndefined()
  })

  it('refreshes the digest when less than a minute is left', async () => {
    const { fetcher, calls } = site()
    let t = 0
    const client = createClient(
      { fetch: fetcher, now: () => t, origin: ORIGIN },
      ''
    )
    await client.post('_api/a').run()
    t = (1800 - 61) * 1000
    await client.post('_api/b').run()
    t = (1800 - 59) * 1000
    await client.post('_api/c').run()
    expect(calls.map((c) => c.url)).toEqual([
      '/_api/contextinfo',
      '/_api/a',
      '/_api/b',
      '/_api/contextinfo',
      '/_api/c',
    ])
  })

  it('tunnels MERGE and DELETE through POST with IF-MATCH: *', async () => {
    const { fetcher, calls } = site()
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    await client.post('_api/m', { Indexed: true }, { method: 'MERGE' }).run()
    await client.post('_api/d', undefined, { method: 'DELETE' }).run()
    expect(calls[1]?.init.method).toBe('POST')
    expect(header(calls[1], 'X-HTTP-Method')).toBe('MERGE')
    expect(header(calls[1], 'IF-MATCH')).toBe('*')
    expect(header(calls[2], 'X-HTTP-Method')).toBe('DELETE')
    expect(header(calls[2], 'IF-MATCH')).toBe('*')
  })

  it('sends verbose JSON when asked', async () => {
    const { fetcher, calls } = site()
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    await client.post('_api/v', { a: 1 }, { verbose: true }).run()
    expect(header(calls[1], 'Accept')).toBe('application/json;odata=verbose')
    expect(header(calls[1], 'Content-Type')).toBe(
      'application/json;odata=verbose'
    )
  })

  it('answers an empty 2xx body with null', async () => {
    const { fetcher } = fakeFetch((url) =>
      url.endsWith('contextinfo')
        ? digestReply()
        : new Response(null, { status: 204 })
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    const result = await client.post('_api/x', {}, { method: 'MERGE' }).run()
    expect(result.isRight()).toBe(true)
    expect(result.getOrElse(() => 'left')).toBe(null)
  })

  it('turns a nometadata error body into an http SpError', async () => {
    const { fetcher } = fakeFetch(() =>
      json(
        {
          'odata.error': {
            code: '-2130575338, Microsoft.SharePoint.SPException',
            message: { lang: 'en-US', value: 'List does not exist.' },
          },
        },
        404
      )
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.get('_api/x').run())).toEqual({
      kind: 'http',
      status: 404,
      code: '-2130575338, Microsoft.SharePoint.SPException',
      message: 'List does not exist.',
    })
  })

  it('turns a verbose error body into an http SpError', async () => {
    const { fetcher } = fakeFetch(() =>
      json({ error: { code: 'X', message: { value: 'Access denied.' } } }, 403)
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.get('_api/x').run())).toEqual({
      kind: 'http',
      status: 403,
      code: 'X',
      message: 'Access denied.',
    })
  })

  it('falls back to the status text for a body that is not an error', () => {
    expect(parseErrorBody(500, 'Server Error', '<html>')).toEqual({
      kind: 'http',
      status: 500,
      code: null,
      message: 'Server Error',
    })
    expect(parseErrorBody(502, '', '')).toMatchObject({ message: 'HTTP 502' })
  })

  it('makes a network failure a Left, not a rejection', async () => {
    const { fetcher } = fakeFetch(() =>
      Promise.reject(new TypeError('offline'))
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.get('_api/x').run())).toEqual({
      kind: 'network',
      message: 'offline',
    })
    expect(left(await client.post('_api/x').run())).toEqual({
      kind: 'network',
      message: 'offline',
    })
  })

  it('makes a non-JSON 2xx body a decode Left', async () => {
    const { fetcher } = fakeFetch(() => new Response('<html>', { status: 200 }))
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.get('_api/x').run())).toMatchObject({
      kind: 'decode',
    })
  })

  it('stops a write when the digest call fails', async () => {
    const { fetcher, calls } = fakeFetch(() => json({}, 401))
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.post('_api/x').run())).toMatchObject({
      kind: 'http',
      status: 401,
    })
    expect(calls).toHaveLength(1)
  })
})

describe('batch', () => {
  const CARDS = "_api/web/lists/getbytitle('CairnCards')/items"
  const merges = [
    {
      path: `${CARDS}(1)`,
      entityType: 'SP.Data.CairnCardsListItem',
      body: { CairnPosition: 'V' },
    },
    {
      path: `${CARDS}(2)`,
      entityType: 'SP.Data.CairnCardsListItem',
      body: { CairnPosition: 'k', CairnListId: 3 },
    },
  ]

  /** A `$batch` response with one part per status. */
  const batchReply = (parts: readonly [number, string, string?][]): Response =>
    new Response(
      [
        ...parts.flatMap(([status, text, body = '']) => [
          '--batchresponse_1',
          'Content-Type: application/http',
          'Content-Transfer-Encoding: binary',
          '',
          `HTTP/1.1 ${status} ${text}`,
          'CONTENT-TYPE: application/json;odata=verbose;charset=utf-8',
          '',
          body,
        ]),
        '--batchresponse_1--',
        '',
      ].join('\r\n'),
      {
        status: 200,
        headers: {
          'Content-Type': 'multipart/mixed; boundary=batchresponse_1',
        },
      }
    )

  const batchSite = (reply: () => Response) =>
    fakeFetch((url) =>
      url.endsWith('/_api/contextinfo') ? digestReply() : reply()
    )

  it('sends one changeset of verbose MERGEs to $batch', async () => {
    const { fetcher, calls } = batchSite(() =>
      batchReply([
        [204, 'No Content'],
        [204, 'No Content'],
      ])
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: `${ORIGIN}/` },
      '/sites/dev'
    )
    const result = await client.batch(merges).run()
    expect(result.isRight()).toBe(true)
    expect(calls.map((c) => c.url)).toEqual([
      '/sites/dev/_api/contextinfo',
      '/sites/dev/_api/$batch',
    ])
    const call = calls[1]
    expect(call?.init.method).toBe('POST')
    expect(header(call, 'X-RequestDigest')).toBe('DIGEST')
    const batchId = /^multipart\/mixed; boundary=(batch_\S+)$/.exec(
      header(call, 'Content-Type') ?? ''
    )?.[1]
    expect(batchId).toBeDefined()
    const body = String(call?.init.body)
    expect(
      body
        .split('\n')
        .every((line, i, all) => i === all.length - 1 || line.endsWith('\r'))
    ).toBe(true)
    const lines = body.split('\r\n')
    expect(lines[0]).toBe(`--${batchId}`)
    const changesetId = /boundary=(changeset_\S+)$/.exec(lines[1] ?? '')?.[1]
    expect(changesetId).toBeDefined()
    expect(changesetId).not.toBe(batchId)
    expect(lines.filter((l) => l === `--${changesetId}`)).toHaveLength(2)
    expect(lines).toContain(`--${changesetId}--`)
    expect(lines.at(-2)).toBe(`--${batchId}--`)
    expect(lines.filter((l) => l.startsWith('MERGE '))).toEqual([
      `MERGE ${ORIGIN}/sites/dev/${CARDS}(1) HTTP/1.1`,
      `MERGE ${ORIGIN}/sites/dev/${CARDS}(2) HTTP/1.1`,
    ])
    expect(lines.filter((l) => l === 'IF-MATCH: *')).toHaveLength(2)
    expect(
      lines.filter((l) => l === 'Content-Type: application/json;odata=verbose')
    ).toHaveLength(2)
    expect(
      lines.filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))
    ).toEqual([
      {
        __metadata: { type: 'SP.Data.CairnCardsListItem' },
        CairnPosition: 'V',
      },
      {
        __metadata: { type: 'SP.Data.CairnCardsListItem' },
        CairnPosition: 'k',
        CairnListId: 3,
      },
    ])
  })

  it('uses a new boundary for each batch', async () => {
    const { fetcher, calls } = batchSite(() =>
      batchReply([
        [204, 'No Content'],
        [204, 'No Content'],
      ])
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    await client.batch(merges).run()
    await client.batch(merges).run()
    const types = calls
      .filter((c) => c.url.endsWith('$batch'))
      .map((c) => header(c, 'Content-Type'))
    expect(new Set(types).size).toBe(2)
  })

  it('is a Left with the status of the first failed part', async () => {
    const { fetcher } = batchSite(() =>
      batchReply([
        [204, 'No Content'],
        [
          412,
          'Precondition Failed',
          JSON.stringify({
            error: { code: '-1, x', message: { value: 'Item changed' } },
          }),
        ],
      ])
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    const result = await client.batch(merges).run()
    expect(left(result)).toEqual({
      kind: 'http',
      status: 412,
      code: '-1, x',
      message: 'Item changed',
    })
  })

  it('is a Left when the whole request fails', async () => {
    const { fetcher } = batchSite(
      () => new Response('', { status: 403, statusText: 'Forbidden' })
    )
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.batch(merges).run())).toMatchObject({
      kind: 'http',
      status: 403,
    })
  })

  it('is a Left when parts are missing from the answer', async () => {
    const { fetcher } = batchSite(() => batchReply([[204, 'No Content']]))
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    expect(left(await client.batch(merges).run())).toMatchObject({
      kind: 'decode',
    })
  })

  it('sends nothing for an empty batch', async () => {
    const { fetcher, calls } = site()
    const client = createClient(
      { fetch: fetcher, now: () => 0, origin: ORIGIN },
      ''
    )
    const result = await client.batch([]).run()
    expect(result.isRight()).toBe(true)
    expect(calls).toEqual([])
  })
})

/**
 * A small same-origin client for SharePoint's REST API, for code running in a
 * page on the site itself: the browser sends the signed-in person's
 * credentials, so there is no auth to manage beyond the request digest that
 * writes need.
 *
 * Shared code: the setup page and `SharePointStore` both use it. It knows
 * nothing of cairn's lists.
 *
 * Every call is an `AsyncIO` of an `Either`: a failed request, an unreachable
 * server or an unreadable body is an {@link SpError} in a `Left`, never a
 * rejection. Bodies come back as `unknown`; callers decode them with the
 * decoders in `src/domain/json.ts`.
 *
 * @module
 */

import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import {
  count,
  field,
  object,
  parseJson,
  string,
  text,
  type DecodeError,
} from '../domain/json.js'

/**
 * Why a SharePoint call failed.
 *
 * - `http`: SharePoint answered with a non-2xx status. `code` is SharePoint's
 *   error code when the body carried one.
 * - `network`: the request never got an answer.
 * - `decode`: SharePoint answered, but with something unreadable.
 * - `no-web`: the page couldn't tell which SharePoint site (web) it is on.
 */
export type SpError =
  | {
      readonly kind: 'http'
      readonly status: number
      readonly code: string | null
      readonly message: string
    }
  | { readonly kind: 'network'; readonly message: string }
  | { readonly kind: 'decode'; readonly message: string }
  | { readonly kind: 'no-web'; readonly message: string }

/** A SharePoint call's result, run on demand. */
export type SpResult<A> = AsyncIO<Either<SpError, A>>

/** The site (web) a page is on. */
export type WebInfo = {
  readonly title: string
  /** The absolute URL, such as `https://sp.example.com/sites/dev`. */
  readonly url: string
  /** The server-relative URL, `''` for the root web (never a trailing `/`). */
  readonly serverRelativeUrl: string
}

/** Options for {@link SpClient.post}. */
export type PostOptions = {
  /** Send and accept `odata=verbose` JSON instead of `odata=nometadata`. */
  readonly verbose?: boolean
  /** Tunnel this method through the POST with `X-HTTP-Method` (and `IF-MATCH: *`). */
  readonly method?: 'MERGE' | 'DELETE'
}

/**
 * One `MERGE` in a {@link SpClient.batch}: `body`'s fields into the item at
 * `path` (relative to the web, such as
 * `_api/web/lists/getbytitle('CairnCards')/items(3)`), whose list item
 * entity type is `entityType` (the list's `ListItemEntityTypeFullName`).
 */
export type BatchMerge = {
  readonly path: string
  readonly entityType: string
  readonly body: Readonly<Record<string, unknown>>
}

/**
 * REST calls against one web. Paths are relative to the web, such as
 * `_api/web/lists`. A successful body is parsed JSON, or `null` if empty.
 */
export type SpClient = {
  /** The web's server-relative URL, `''` for the root web. */
  readonly webUrl: string
  /**
   * The page's origin, such as `https://sp.example.com`, with no trailing
   * `/`: with {@link webUrl} or a server-relative file URL it makes an
   * absolute address.
   */
  readonly origin: string
  readonly get: (path: string) => SpResult<unknown>
  /** A write. The request digest is fetched and refreshed as needed. */
  readonly post: (
    path: string,
    body?: unknown,
    options?: PostOptions
  ) => SpResult<unknown>
  /**
   * Several `MERGE`s in one `$batch` request, as one changeset, each with
   * `IF-MATCH: *`. SharePoint runs the parts in order but doesn't roll back:
   * a `Left` (the first part that wasn't 2xx) can leave earlier parts saved.
   * An empty list sends nothing.
   */
  readonly batch: (merges: readonly BatchMerge[]) => SpResult<void>
}

/** What the client needs from the browser, injected so tests can fake it. */
export type ClientEnv = {
  readonly fetch: typeof fetch
  /** Milliseconds since the epoch, for digest expiry. */
  readonly now: () => number
  /**
   * The page's origin, such as `https://sp.example.com`: a `$batch` part
   * names its item with an absolute URL.
   */
  readonly origin: string
}

/** Where the page is, for {@link discoverWeb}. */
export type PageLocation = {
  readonly pathname: string
  readonly search: string
}

const NOMETADATA = 'application/json;odata=nometadata'
const VERBOSE = 'application/json;odata=verbose'

/** Refresh the digest when less than this is left of its lifetime. */
const DIGEST_MARGIN_MS = 60_000

const left = <A>(error: SpError): Either<SpError, A> =>
  Either.left<SpError, A>(error)
const right = <A>(value: A): Either<SpError, A> =>
  Either.right<A, SpError>(value)

const describe = (error: DecodeError): string =>
  `${error.path === '' ? '$' : error.path}: expected ${error.expected}`

/** Decode with `decoder`, turning a `DecodeError` into an `SpError`. */
export const decodeWith = <T>(
  input: unknown,
  decoder: (input: unknown, path: string) => Either<DecodeError, T>
): Either<SpError, T> =>
  decoder(input, '').mapLeft((e): SpError => ({
    kind: 'decode',
    message: describe(e),
  }))

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * SharePoint's error from a failed response's body: `odata.error` (nometadata)
 * or `error` (verbose), each `{ code, message: { value } }`. Anything else
 * falls back to the status text.
 */
export const parseErrorBody = (
  status: number,
  statusText: string,
  body: string
): SpError => {
  const fallback: SpError = {
    kind: 'http',
    status,
    code: null,
    message: statusText === '' ? `HTTP ${status}` : statusText,
  }
  return parseJson(body)
    .bind((json) => object(json, '$'))
    .fold(
      () => fallback,
      (json) => {
        const raw = json['odata.error'] ?? json['error']
        return object(raw, 'error').fold(
          () => fallback,
          (e): SpError => {
            const code = string(e['code'], 'code').fold<string | null>(
              () => null,
              (c) => c
            )
            const msg = e['message']
            const message = string(msg, 'message').fold(
              () =>
                object(msg, 'message')
                  .bind((m) => field(m, 'value', string))
                  .fold(
                    () => fallback.message,
                    (v) => v
                  ),
              (m) => m
            )
            return { kind: 'http', status, code, message }
          }
        )
      }
    )
}

/** One request: never rejects. A 2xx body is parsed JSON, or `null` if empty. */
const request = async (
  fetcher: typeof fetch,
  url: string,
  init: RequestInit
): Promise<Either<SpError, unknown>> => {
  let response: Response
  let body: string
  try {
    response = await fetcher(url, { credentials: 'same-origin', ...init })
    body = await response.text()
  } catch (error) {
    return left({ kind: 'network', message: messageOf(error) })
  }
  if (!response.ok)
    return left(parseErrorBody(response.status, response.statusText, body))
  if (body.trim() === '') return right(null)
  return parseJson(body).mapLeft((): SpError => ({
    kind: 'decode',
    message: 'response is not JSON',
  }))
}

/** `webUrl` + `/` + `path`, without doubling the slash. */
const join = (webUrl: string, path: string): string =>
  `${webUrl}/${path.replace(/^\/+/, '')}`

/** A web's server-relative URL without a trailing slash (`''` for the root). */
const trimWeb = (url: string): string => url.replace(/\/+$/, '')

/**
 * Which web the page is on, from where it is served: the `?web=` query
 * parameter if given, else the path before `/SiteAssets/` (any case).
 * `null` if neither says.
 */
export const webFromLocation = (location: PageLocation): string | null => {
  const param = new URLSearchParams(location.search).get('web')
  if (param !== null && param.trim() !== '') {
    const web = trimWeb(param.trim())
    return web === '' || web.startsWith('/') ? web : `/${web}`
  }
  const at = location.pathname.toLowerCase().indexOf('/siteassets/')
  return at < 0 ? null : trimWeb(location.pathname.slice(0, at))
}

/** Decode `_api/web?$select=Title,Url,ServerRelativeUrl` into a {@link WebInfo}. */
export const decodeWeb = (
  input: unknown,
  path: string
): Either<DecodeError, WebInfo> =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'Title', string, path),
      field(o, 'Url', text, path),
      field(o, 'ServerRelativeUrl', text, path),
    ]).map(([title, url, serverRelativeUrl]): WebInfo => ({
      title,
      url,
      serverRelativeUrl: trimWeb(serverRelativeUrl),
    }))
  )

/** The path, relative to a web, that {@link decodeWeb} reads. */
export const WEB_PATH = '_api/web?$select=Title,Url,ServerRelativeUrl'

/** Read the title and URLs of the web at `webUrl`. */
export const readWeb = (
  fetcher: typeof fetch,
  webUrl: string
): SpResult<WebInfo> =>
  AsyncIO.from(async () =>
    (
      await request(fetcher, join(webUrl, WEB_PATH), {
        headers: { Accept: NOMETADATA },
      })
    ).bind((body) => decodeWith(body, decodeWeb))
  )

/**
 * Find the web the page is on (see {@link webFromLocation}) and read it.
 * `no-web` if the location doesn't say.
 */
export const discoverWeb = (env: {
  readonly fetch: typeof fetch
  readonly location: PageLocation
}): SpResult<WebInfo> => {
  const webUrl = webFromLocation(env.location)
  return webUrl === null
    ? AsyncIO.of(
        left<WebInfo>({
          kind: 'no-web',
          message:
            'this page isn’t under a SiteAssets folder; add ?web=/sites/your-site to the address',
        })
      )
    : readWeb(env.fetch, webUrl)
}

const CRLF = '\r\n'

/**
 * The body of a `$batch` request: one changeset of verbose `MERGE`s, each to
 * `base` + `/` + its path, with CRLF line endings.
 */
export const batchBody = (
  base: string,
  batchId: string,
  changesetId: string,
  merges: readonly BatchMerge[]
): string => {
  const lines: string[] = [
    `--${batchId}`,
    `Content-Type: multipart/mixed; boundary=${changesetId}`,
    '',
  ]
  for (const merge of merges)
    lines.push(
      `--${changesetId}`,
      'Content-Type: application/http',
      'Content-Transfer-Encoding: binary',
      '',
      `MERGE ${join(base, merge.path)} HTTP/1.1`,
      `Content-Type: ${VERBOSE}`,
      `Accept: ${VERBOSE}`,
      'IF-MATCH: *',
      '',
      JSON.stringify({ __metadata: { type: merge.entityType }, ...merge.body }),
      ''
    )
  lines.push(`--${changesetId}--`, '', `--${batchId}--`, '')
  return lines.join(CRLF)
}

/**
 * Read a `$batch` response: every part's `HTTP/1.1 <status>` line, in order.
 * The first part that isn't 2xx is an `http` error with its status and
 * SharePoint's message from its body. A response with fewer parts than
 * `sent` and no failure is a `decode` error.
 */
export const parseBatchResponse = (
  text: string,
  sent: number
): Either<SpError, void> => {
  const lines = text.split(/\r?\n/)
  let parts = 0
  for (let i = 0; i < lines.length; i++) {
    const status = /^HTTP\/1\.1 (\d{3})(?: (.*))?$/.exec(lines[i] ?? '')
    if (status === null) continue
    parts++
    const code = Number(status[1])
    if (code >= 200 && code < 300) continue
    // The part's body: after its headers' blank line, up to the next boundary.
    let j = i + 1
    while (j < lines.length && (lines[j] ?? '').trim() !== '') j++
    const body: string[] = []
    for (j++; j < lines.length && !(lines[j] ?? '').startsWith('--'); j++)
      body.push(lines[j] ?? '')
    return left(parseErrorBody(code, status[2] ?? '', body.join('\n')))
  }
  return parts >= sent
    ? right(undefined)
    : left({
        kind: 'decode',
        message: `$batch answered ${parts} of ${sent} parts`,
      })
}

type Digest = { readonly value: string; readonly expires: number }

const decodeDigest = (input: unknown, path: string) =>
  object(input, path).bind((o) =>
    Either.sequence([
      field(o, 'FormDigestValue', text, path),
      field(o, 'FormDigestTimeoutSeconds', count, path),
    ])
  )

/**
 * A client for the web at `webUrl` (server-relative, `''` for the root web).
 * The request digest is fetched from `_api/contextinfo` on the first write,
 * reused, and fetched again once less than a minute of it is left.
 */
export const createClient = (env: ClientEnv, webUrl: string): SpClient => {
  const web = trimWeb(webUrl)
  const origin = env.origin.replace(/\/+$/, '')
  let digest: Digest | null = null

  const freshDigest = async (): Promise<Either<SpError, string>> => {
    if (digest !== null && digest.expires - env.now() > DIGEST_MARGIN_MS)
      return right(digest.value)
    const requested = env.now()
    const body = await request(env.fetch, join(web, '_api/contextinfo'), {
      method: 'POST',
      headers: { Accept: NOMETADATA },
    })
    return body
      .bind((b) => decodeWith(b, decodeDigest))
      .map(([value, seconds]) => {
        digest = { value, expires: requested + seconds * 1000 }
        return value
      })
  }

  const get = (path: string): SpResult<unknown> =>
    AsyncIO.from(() =>
      request(env.fetch, join(web, path), { headers: { Accept: NOMETADATA } })
    )

  const post = (
    path: string,
    body?: unknown,
    options: PostOptions = {}
  ): SpResult<unknown> =>
    AsyncIO.from(async () =>
      (await freshDigest()).fold(
        (error) => Promise.resolve(left<unknown>(error)),
        (token) => {
          const type = options.verbose === true ? VERBOSE : NOMETADATA
          const headers: Record<string, string> = {
            Accept: type,
            'X-RequestDigest': token,
          }
          if (body !== undefined) headers['Content-Type'] = type
          if (options.method !== undefined) {
            headers['X-HTTP-Method'] = options.method
            headers['IF-MATCH'] = '*'
          }
          return request(env.fetch, join(web, path), {
            method: 'POST',
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          })
        }
      )
    )

  let batches = 0

  const batch = (merges: readonly BatchMerge[]): SpResult<void> =>
    AsyncIO.from(async () => {
      if (merges.length === 0) return right<void>(undefined)
      const token = await freshDigest()
      if (token.isLeft()) return token.map((): void => undefined)
      const id = `${env.now().toString(36)}_${++batches}`
      const batchId = `batch_${id}`
      const body = batchBody(
        `${origin}${web}`,
        batchId,
        `changeset_${id}`,
        merges
      )
      let response: Response
      let text: string
      try {
        response = await env.fetch(join(web, '_api/$batch'), {
          credentials: 'same-origin',
          method: 'POST',
          headers: {
            Accept: VERBOSE,
            'Content-Type': `multipart/mixed; boundary=${batchId}`,
            'X-RequestDigest': token.getOrElse(() => ''),
          },
          body,
        })
        text = await response.text()
      } catch (error) {
        return left<void>({ kind: 'network', message: messageOf(error) })
      }
      return response.ok
        ? parseBatchResponse(text, merges.length)
        : left<void>(parseErrorBody(response.status, response.statusText, text))
    })

  return { webUrl: web, origin, get, post, batch }
}

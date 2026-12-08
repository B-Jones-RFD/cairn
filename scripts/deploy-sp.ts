/**
 * Upload a build to the SharePoint site's Site Assets library (with pnpm or
 * npm: `pnpm deploy:sp app` and `npm run deploy:sp app` are the same):
 *
 * - `deploy:sp app` uploads `dist/app` to `SiteAssets/cairn`.
 * - `deploy:sp setup` uploads `dist/setup` to `SiteAssets/cairn-setup`.
 *
 * Each folder the build has is created if missing. Assets go up first and
 * `index.html` last, as `index.aspx`; then remote files the build no longer
 * has are deleted (see `plan-deploy.ts`). Stops at the first failure.
 *
 * Reads the site and credentials from `.env` (see `.env.example`): `SP_SITE`,
 * `SP_SITE_PATH`, `SP_USERNAME`, `SP_PASSWORD`, and optionally `SP_DOMAIN` and
 * `SP_PROTOCOL` (default `https`). Runs on Node's TypeScript type stripping.
 *
 * @module
 */

import {
  createSiteConnection,
  type Result,
  type SiteConnection,
} from '@b-jones-rfd/sp-rest-connect'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { planDeploy } from './plan-deploy.ts'

const TARGETS = {
  app: { build: 'dist/app', folder: 'SiteAssets/cairn' },
  setup: { build: 'dist/setup', folder: 'SiteAssets/cairn-setup' },
} as const

type TargetName = keyof typeof TARGETS

const isTarget = (name: string | undefined): name is TargetName =>
  name === 'app' || name === 'setup'

/** Print `message` and stop with a failing exit code. */
const die = (message: string): never => {
  console.error(`deploy:sp: ${message}`)
  process.exit(1)
}

const required = (name: string): string => {
  const value = process.env[name]
  return value === undefined || value.trim() === ''
    ? die(`${name} is not set (copy .env.example to .env and fill it in)`)
    : value.trim()
}

const optional = (name: string): string | undefined => {
  const value = process.env[name]
  return value === undefined || value.trim() === '' ? undefined : value.trim()
}

/** Every file under `dir`, relative to it, `/`-separated. */
const walk = async (dir: string, prefix = ''): Promise<string[]> => {
  const files: string[] = []
  for (const entry of await readdir(join(dir, prefix), {
    withFileTypes: true,
  })) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(...(await walk(dir, rel)))
    else if (entry.isFile()) files.push(rel)
  }
  return files
}

/** The data of a successful sp-rest-connect result; on a failure, print it and stop. */
const check = <T>(what: string, result: Result<T>): T =>
  result.success
    ? result.data
    : die(
        `${what} failed (${result.code}${result.status === undefined ? '' : ` ${result.status}`}): ${result.details?.message ?? result.error}`
      )

/** `base` and `dir` joined, without an empty segment. */
const inFolder = (base: string, dir: string): string =>
  dir === '' || dir === '.' ? base : `${base}/${dir}`

const remoteFiles = async (
  sp: SiteConnection,
  base: string,
  dirs: readonly string[]
): Promise<string[]> => {
  const files: string[] = []
  for (const dir of dirs) {
    const names = check(
      `listing ${inFolder(base, dir)}`,
      await sp.getAllFolderContents<string>({
        folder: inFolder(base, dir),
        params: new URLSearchParams({ $select: 'Name' }),
        parse: (item) => {
          const name = (item as { Name?: unknown } | null)?.Name
          if (typeof name !== 'string') throw new Error('file has no Name')
          return name
        },
      })
    )
    for (const name of names)
      files.push(dir === '' || dir === '.' ? name : `${dir}/${name}`)
  }
  return files
}

const main = async (): Promise<void> => {
  const name = process.argv[2]
  if (!isTarget(name))
    return die(
      'usage: deploy:sp app|setup (pnpm deploy:sp … or npm run deploy:sp …)'
    )
  const target = TARGETS[name]
  if (!existsSync(target.build))
    return die(
      `${target.build} doesn't exist; run the build${name === 'setup' ? ':setup' : ''} script first`
    )

  const site = required('SP_SITE')
  const sitePath = required('SP_SITE_PATH').replace(/\/+$/, '')
  const protocolValue = optional('SP_PROTOCOL') ?? 'https'
  if (protocolValue !== 'https' && protocolValue !== 'http')
    return die('SP_PROTOCOL must be https or http')
  const domain = optional('SP_DOMAIN')

  const sp = createSiteConnection({
    site,
    serverRelativeUrl: sitePath === '' ? '/' : sitePath,
    username: required('SP_USERNAME'),
    password: required('SP_PASSWORD'),
    protocol: protocolValue,
    ...(domain === undefined ? {} : { domain }),
  })

  const local = await walk(target.build)
  const dirs = [...new Set(local.map((f) => posix.dirname(f)))]
    .map((d) => (d === '.' ? '' : d))
    .toSorted()
  for (const dir of dirs) {
    const folder = inFolder(target.folder, dir)
    check(`creating ${folder}`, await sp.ensureFolderInLibrary({ folder }))
  }

  const plan = planDeploy(local, await remoteFiles(sp, target.folder, dirs))

  for (const upload of plan.uploads) {
    const remoteDir = posix.dirname(upload.remote)
    const folder = inFolder(target.folder, remoteDir)
    const fileName = posix.basename(upload.remote)
    check(
      `uploading ${upload.remote}`,
      await sp.addDocumentToLibrary({
        folder,
        fileName,
        payload: await readFile(join(target.build, upload.local)),
      })
    )
    console.log(`uploaded ${folder}/${fileName}`)
  }

  for (const stale of plan.deletes) {
    const folder = inFolder(target.folder, posix.dirname(stale))
    const fileName = posix.basename(stale)
    check(
      `deleting ${stale}`,
      await sp.deleteDocumentFromLibrary({ folder, fileName })
    )
    console.log(`deleted ${folder}/${fileName}`)
  }

  console.log(
    `\n${protocolValue}://${site}${sitePath}/${target.folder}/index.aspx`
  )
}

await main()

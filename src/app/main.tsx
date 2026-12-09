/**
 * The app's entry: build the store, start the tea-set program, and render
 * each model with React.
 *
 * - `pnpm dev` (`import.meta.env.DEV`) runs on `MemoryStore` with the sample
 *   boards from `src/dev/seed.ts`. Both are imported dynamically inside the
 *   dev branch, so a production build carries neither.
 * - The theme starts first (`startWindowTheme`), outside the program.
 * - A production build runs on SharePoint: find the web the page is served
 *   from, open `SharePointStore` on it, and start. If cairn's lists, its
 *   library or their fields are missing, show the not-set-up screen with a
 *   link to the setup page instead.
 *
 * @module
 */

import { element, type Running } from '@b-jones-rfd/tea-set'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { localDate, type AppEnv } from '@/app/env'
import { describeError } from '@/app/errors'
import { appProgram, pageTitle, type Msg } from '@/app/program'
import { browserPage } from '@/app/subs'
import { startWindowTheme } from '@/app/theme-window'
import { App } from '@/app/views/App'
import { NotSetUp } from '@/app/views/NotSetUp'
import { createClient, discoverWeb } from '@/sharepoint/client'
import type { BoardStore, StoreResult } from '@/store/board-store.port'
import { openSharePointStore } from '@/store/sharepoint-store'

import './styles.css'

// Before anything renders. The pre-paint script in `<head>` already set the
// class; this keeps it in step with the OS and other tabs from here on.
const theme = startWindowTheme()

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root')
const root = createRoot(container)

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const fail = (text: string) =>
  root.render(
    <p className='p-6 text-destructive'>cairn couldn’t start: {text}</p>
  )

const run = (env: AppEnv) => {
  const libraryUrl = env.store.backgroundsLibraryUrl()
  let running: Running<Msg> | null = null
  running = element({
    program: {
      ...appProgram(env),
      view: (model, dispatch) => {
        document.title = pageTitle(model)
        root.render(
          <StrictMode>
            <App
              model={model}
              dispatch={dispatch}
              theme={theme}
              libraryUrl={libraryUrl}
            />
          </StrictMode>
        )
      },
    },
    // Effects report their own failures as messages; this catches bugs. Only
    // async steps are reported back into the program, so a failing update or
    // view can't loop.
    onError: (error, { step }) => {
      console.error(`cairn: ${step} failed`, error)
      if (step === 'perform' || step === 'attempt' || step === 'effect')
        running?.dispatch({
          kind: 'Failed',
          error: { kind: 'Io', message: message(error) },
        })
    },
  })
}

/** Today's local date, for overdue and due-soon marks. */
const today = () => localDate(new Date())

const page = browserPage(document)

/** Dev: run on `store` once `seed` has filled it. */
const startDev = async (
  store: BoardStore,
  seed: (s: BoardStore, today: string) => StoreResult<void>
) =>
  (await seed(store, today()).run()).fold(
    (error) => fail(describeError({ kind: 'Store', error })),
    () => run({ store, today, page })
  )

/** The not-set-up screen, for a site where `missing` (lists, the library, fields) are missing. */
const showNotSetUp = (missing: readonly string[]) => {
  document.title = 'cairn isn’t set up'
  root.render(
    <NotSetUp
      missing={missing}
      setupHref={`../cairn-setup/index.aspx${window.location.search}`}
    />
  )
}

// `fetch` must be called with `window` as `this`, so pass a wrapper, not the method.
const browserFetch: typeof fetch = (input, init) => window.fetch(input, init)

/** Production: `SharePointStore` on the web the page is served from. */
const startSharePoint = async () => {
  const web = await discoverWeb({
    fetch: browserFetch,
    location: window.location,
  }).run()
  await web.fold(
    async (error) => fail(error.message),
    async ({ serverRelativeUrl }) => {
      const client = createClient(
        { fetch: browserFetch, now: Date.now, origin: window.location.origin },
        serverRelativeUrl
      )
      ;(await openSharePointStore(client).run()).fold(
        (error) =>
          error.kind === 'not-set-up'
            ? showNotSetUp(error.missing)
            : fail(error.message),
        (store) => run({ store, today, page })
      )
    }
  )
}

// The dev modules are imported only in the dev branch, which a production
// build removes (`import.meta.env.DEV` is replaced with `false`).
;(import.meta.env.DEV
  ? Promise.all([import('@/store/memory-store'), import('@/dev/seed')]).then(
      ([{ memoryStore }, { devUser, devSiteUsers, devImages, seed }]) =>
        startDev(
          memoryStore({
            user: devUser,
            users: devSiteUsers,
            images: devImages,
          }),
          seed
        )
    )
  : startSharePoint()
).catch((error: unknown) => fail(message(error)))

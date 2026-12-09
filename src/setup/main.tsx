/**
 * The setup page's entry: build the {@link SetupEnv} over the browser, start
 * the tea-set program, and render each model with React. Served from
 * `SiteAssets/cairn-setup/index.aspx` on the site it sets up.
 *
 * @module
 */

import { element, type Running } from '@b-jones-rfd/tea-set'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { startWindowTheme } from '@/app/theme-window'
import { createClient, discoverWeb, type SpClient } from '@/sharepoint/client'
import type { SetupEnv } from '@/setup/env'
import { setupProgram, type Msg } from '@/setup/program'
import { SetupPage } from '@/setup/views/SetupPage'

import './styles.css'

// The app's saved theme, followed live; the setup page has no control of its own.
startWindowTheme()

const container = document.getElementById('root')
if (container === null) throw new Error('index.html has no #root')
const root = createRoot(container)

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// `fetch` must be called with `window` as `this`, so pass a wrapper, not the method.
const browserFetch: typeof fetch = (input, init) => window.fetch(input, init)

const clients = new Map<string, SpClient>()

const env: SetupEnv = {
  discover: () =>
    discoverWeb({ fetch: browserFetch, location: window.location }),
  client: (webUrl) => {
    const existing = clients.get(webUrl)
    if (existing !== undefined) return existing
    const client = createClient(
      { fetch: browserFetch, now: Date.now, origin: window.location.origin },
      webUrl
    )
    clients.set(webUrl, client)
    return client
  },
}

let running: Running<Msg> | null = null
running = element({
  program: {
    ...setupProgram(env),
    view: (model, dispatch) =>
      root.render(
        <StrictMode>
          <SetupPage model={model} dispatch={dispatch} />
        </StrictMode>
      ),
  },
  // Effects report their own failures as messages; this catches bugs. Only
  // async steps are reported back into the program, so a failing update or
  // view can't loop.
  onError: (error, { step }) => {
    console.error(`cairn setup: ${step} failed`, error)
    if (step === 'perform' || step === 'attempt' || step === 'effect')
      running?.dispatch({
        kind: 'Failed',
        error: { kind: 'Io', message: message(error) },
      })
  },
})

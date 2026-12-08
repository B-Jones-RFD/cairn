/**
 * The app's entry: build the store, seed it, start the tea-set program, and
 * render each model with React.
 *
 * @TODO: Switch to `SharePointStore` in production builds (brief
 * `sharepoint-store`). Until it exists, every build runs on `MemoryStore`
 * with the sample boards from `src/dev/seed.ts`.
 *
 * @module
 */

import { element, type Running } from '@b-jones-rfd/tea-set'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import type { AppEnv } from '@/app/env'
import { describeError } from '@/app/errors'
import { appProgram, type Msg } from '@/app/program'
import { App } from '@/app/views/App'
import { devUser, seed } from '@/dev/seed'
import { memoryStore } from '@/store/memory-store'

import './styles.css'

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
  let running: Running<Msg> | null = null
  running = element({
    program: {
      ...appProgram(env),
      view: (model, dispatch) =>
        root.render(
          <StrictMode>
            <App model={model} dispatch={dispatch} />
          </StrictMode>
        ),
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

const store = memoryStore({ user: devUser })
seed(store)
  .run()
  .then(
    (seeded) =>
      seeded.fold(
        (error) => fail(describeError({ kind: 'Store', error })),
        () => run({ store })
      ),
    (error: unknown) => fail(message(error))
  )

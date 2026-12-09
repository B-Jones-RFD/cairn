/**
 * The setup page as a tea-set program: the model, the messages and a pure
 * `update`. React only renders (see `views/`); every effect is a `Cmd` built
 * from the tasks in `effects.ts`, so `update` can be tested against a fake
 * site.
 *
 * The page discovers its web, checks it, and shows the report. Create and
 * delete each run, log their steps, then check again. One effect runs at a
 * time; while `busy`, requests are ignored.
 *
 * @module
 */

import {
  Cmd,
  Sub,
  Task,
  assertNever,
  type Program,
  type Result,
} from '@b-jones-rfd/tea-set'
import type { WebInfo } from '../sharepoint/client.js'
import {
  hasLists,
  needsCreate,
  type SetupReport,
  type SetupStep,
} from '../sharepoint/setup.js'
import { check, create, discover, recycle, type Run } from './effects.js'
import type { SetupEnv } from './env.js'
import type { PageError } from './errors.js'

/** The page's state. */
export type Model = {
  /** The web the page is on, once discovered. */
  readonly web: WebInfo | null
  /** The latest check, or `null` before the first one finishes. */
  readonly report: SetupReport | null
  /** An effect is running. */
  readonly busy: boolean
  /** The steps of the last create or delete, for the log. */
  readonly steps: readonly SetupStep[]
  /** The delete dialog, when open: what has been typed into its confirm field. */
  readonly confirm: { readonly typed: string } | null
  /** The banner. */
  readonly error: PageError | null
}

/** Everything that can happen. Requests come from the page; the rest are effect results. */
export type Msg =
  | { readonly kind: 'Discovered'; readonly result: Result<PageError, WebInfo> }
  | {
      readonly kind: 'Checked'
      readonly result: Result<PageError, SetupReport>
    }
  | { readonly kind: 'CheckRequested' }
  | { readonly kind: 'CreateRequested' }
  | { readonly kind: 'DeleteOpened' }
  | { readonly kind: 'DeleteTyped'; readonly text: string }
  | { readonly kind: 'DeleteCancelled' }
  | { readonly kind: 'DeleteConfirmed' }
  | { readonly kind: 'RunFinished'; readonly result: Result<PageError, Run> }
  | { readonly kind: 'ErrorDismissed' }
  /** A failure the runtime caught outside an effect's own error handling. */
  | { readonly kind: 'Failed'; readonly error: PageError }

/** The program without its view: `main.tsx` adds a React one, tests run it bare. */
export type SetupProgram = Omit<Program<void, Model, Msg>, 'view'>

/** Whether Create can run: something is missing and the person may manage lists. */
export const canCreate = (model: Model): boolean =>
  !model.busy &&
  model.report !== null &&
  model.report.canManageLists &&
  needsCreate(model.report)

/** Whether Delete can be opened: some cairn list, or the library, exists. */
export const canDelete = (model: Model): boolean =>
  !model.busy && model.report !== null && hasLists(model.report)

/** Whether the delete dialog's confirm button is enabled: the site title typed exactly. */
export const canConfirmDelete = (model: Model): boolean =>
  canDelete(model) &&
  model.confirm !== null &&
  model.report !== null &&
  model.confirm.typed === model.report.web.title

const none: Cmd<Msg> = Cmd.none

/** Build the program over `env`. */
export const setupProgram = (env: SetupEnv): SetupProgram => {
  const discovered = (result: Result<PageError, WebInfo>): Msg => ({
    kind: 'Discovered',
    result,
  })
  const checked = (result: Result<PageError, SetupReport>): Msg => ({
    kind: 'Checked',
    result,
  })
  const finished = (result: Result<PageError, Run>): Msg => ({
    kind: 'RunFinished',
    result,
  })
  const checkWeb = (web: WebInfo): Cmd<Msg> =>
    Task.attempt(checked, check(env, web.serverRelativeUrl))

  const init = (): [Model, Cmd<Msg>] => [
    {
      web: null,
      report: null,
      busy: true,
      steps: [],
      confirm: null,
      error: null,
    },
    Task.attempt(discovered, discover(env)),
  ]

  const update = (msg: Msg, model: Model): [Model, Cmd<Msg>] => {
    switch (msg.kind) {
      case 'Discovered':
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [{ ...model, web: msg.result.value }, checkWeb(msg.result.value)]

      case 'Checked':
        return msg.result.kind === 'Err'
          ? [{ ...model, busy: false, error: msg.result.error }, none]
          : [{ ...model, busy: false, report: msg.result.value }, none]

      case 'CheckRequested':
        if (model.busy) return [model, none]
        return [
          { ...model, busy: true, error: null },
          model.web === null
            ? Task.attempt(discovered, discover(env))
            : checkWeb(model.web),
        ]

      case 'CreateRequested':
        if (!canCreate(model) || model.report === null) return [model, none]
        return [
          { ...model, busy: true, steps: [], error: null },
          Task.attempt(finished, create(env, model.report)),
        ]

      case 'DeleteOpened':
        if (!canDelete(model)) return [model, none]
        return [{ ...model, confirm: { typed: '' } }, none]

      case 'DeleteTyped':
        if (model.confirm === null) return [model, none]
        return [{ ...model, confirm: { typed: msg.text } }, none]

      case 'DeleteCancelled':
        return [{ ...model, confirm: null }, none]

      case 'DeleteConfirmed':
        if (!canConfirmDelete(model) || model.report === null)
          return [model, none]
        return [
          { ...model, busy: true, confirm: null, steps: [], error: null },
          Task.attempt(finished, recycle(env, model.report)),
        ]

      case 'RunFinished': {
        if (msg.result.kind === 'Err')
          return [{ ...model, busy: false, error: msg.result.error }, none]
        const { steps, error } = msg.result.value
        const next: Model = { ...model, steps, error }
        // Check again whatever happened, so the report shows what changed.
        return model.web === null
          ? [{ ...next, busy: false }, none]
          : [next, checkWeb(model.web)]
      }

      case 'ErrorDismissed':
        return [{ ...model, error: null }, none]

      case 'Failed':
        return [{ ...model, busy: false, error: msg.error }, none]

      default:
        return assertNever(msg)
    }
  }

  return { init, update, subscriptions: () => Sub.none }
}

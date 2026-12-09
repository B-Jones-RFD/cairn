import { AsyncIO, Either } from '@b-jones-rfd/func-help'
import { Cmd, runCmd } from '@b-jones-rfd/tea-set'
import { describe, expect, it } from 'vitest'
import type { SpError, WebInfo } from '../../src/sharepoint/client.js'
import type { SetupEnv } from '../../src/setup/env.js'
import {
  canConfirmDelete,
  canCreate,
  setupProgram,
  type Model,
  type Msg,
  type SetupProgram,
} from '../../src/setup/program.js'
import { fakeSite, type FakeSite } from '../sharepoint/fake-site.js'

type Page = {
  readonly program: SetupProgram
  readonly site: FakeSite
  model: Model
}

const envFor = (
  site: FakeSite,
  discovered?: Either<SpError, WebInfo>
): SetupEnv => ({
  discover: () =>
    AsyncIO.of(discovered ?? Either.right<WebInfo, SpError>(site.web)),
  client: () => site.client,
})

const send = async (page: Page, msg: Msg): Promise<void> => {
  const [model, cmd] = page.program.update(msg, page.model)
  page.model = model
  await settle(page, cmd)
}

const settle = async (page: Page, cmd: Cmd<Msg>): Promise<void> => {
  for (const msg of await runCmd(cmd)) await send(page, msg)
}

/** Open the page on `site`, as on load, and wait for the first check. */
const open = async (
  site: FakeSite = fakeSite(),
  discovered?: Either<SpError, WebInfo>
): Promise<Page> => {
  const program = setupProgram(envFor(site, discovered))
  const [model, cmd] = program.init()
  const page: Page = { program, site, model }
  await settle(page, cmd)
  return page
}

const report = (page: Page) => {
  if (page.model.report === null) throw new Error('no report')
  return page.model.report
}

const forbidden: SpError = {
  kind: 'http',
  status: 403,
  code: null,
  message: 'Access denied.',
}

describe('start', () => {
  it('discovers the web and shows a report', async () => {
    const page = await open()
    expect(page.model.web?.title).toBe('Dev Site')
    expect(page.model.busy).toBe(false)
    expect(report(page).lists.map((l) => l.state)).toEqual([
      'missing',
      'missing',
      'missing',
      'missing',
    ])
    expect(canCreate(page.model)).toBe(true)
  })

  it('shows a page that is not under SiteAssets in the banner', async () => {
    const noWeb: SpError = { kind: 'no-web', message: 'nowhere' }
    const page = await open(fakeSite(), Either.left<SpError, WebInfo>(noWeb))
    expect(page.model.report).toBe(null)
    expect(page.model.busy).toBe(false)
    expect(page.model.error).toEqual({ kind: 'Setup', error: noWeb })
  })

  it('shows a failed check in the banner', async () => {
    const site = fakeSite()
    site.failOn = { fragment: 'effectivebasepermissions', error: forbidden }
    const page = await open(site)
    expect(page.model.error).toEqual({ kind: 'Setup', error: forbidden })
    expect(page.model.busy).toBe(false)

    site.failOn = null
    await send(page, { kind: 'CheckRequested' })
    expect(page.model.error).toBe(null)
    expect(page.model.report).not.toBe(null)
  })
})

describe('create', () => {
  it('runs, logs the steps, then shows a fresh report', async () => {
    const page = await open()
    await send(page, { kind: 'CreateRequested' })
    expect(page.model.steps).toHaveLength(20)
    expect(page.model.steps[0]).toEqual({
      kind: 'list-created',
      list: 'CairnBoards',
    })
    expect(report(page).complete).toBe(true)
    expect(page.model.busy).toBe(false)
    expect(canCreate(page.model)).toBe(false)
  })

  it('is disabled for someone who cannot manage lists', async () => {
    const site = fakeSite()
    site.canManageLists = false
    const page = await open(site)
    expect(canCreate(page.model)).toBe(false)
    await send(page, { kind: 'CreateRequested' })
    expect(site.writes).toEqual([])
  })

  it('shows a failure in the banner, with the steps before it, and checks again', async () => {
    const site = fakeSite()
    const page = await open(site)
    site.failOn = { fragment: 'createfieldasxml', error: forbidden }
    await send(page, { kind: 'CreateRequested' })
    expect(page.model.error).toEqual({ kind: 'Setup', error: forbidden })
    expect(page.model.steps).toEqual([
      { kind: 'list-created', list: 'CairnBoards' },
    ])
    expect(report(page).lists[0]?.state).toBe('present')
    expect(page.model.busy).toBe(false)
  })

  it('ignores requests while busy', async () => {
    const page = await open()
    const busy: Model = { ...page.model, busy: true }
    const [model, cmd] = page.program.update({ kind: 'CreateRequested' }, busy)
    expect(model).toBe(busy)
    expect(cmd).toEqual(Cmd.none)
  })
})

describe('delete', () => {
  const setUp = async (): Promise<Page> => {
    const page = await open()
    await send(page, { kind: 'CreateRequested' })
    return page
  }

  it('can only open when a list exists', async () => {
    const page = await open()
    await send(page, { kind: 'DeleteOpened' })
    expect(page.model.confirm).toBe(null)
  })

  it('keeps confirm disabled until the site title is typed exactly', async () => {
    const page = await setUp()
    await send(page, { kind: 'DeleteOpened' })
    expect(page.model.confirm).toEqual({ typed: '' })
    expect(canConfirmDelete(page.model)).toBe(false)

    for (const typed of ['Dev', 'dev site', 'Dev Site ']) {
      await send(page, { kind: 'DeleteTyped', text: typed })
      expect(canConfirmDelete(page.model)).toBe(false)
      await send(page, { kind: 'DeleteConfirmed' })
      expect(page.model.confirm).toEqual({ typed })
      expect(page.site.lists).toHaveLength(4)
    }

    await send(page, { kind: 'DeleteTyped', text: 'Dev Site' })
    expect(canConfirmDelete(page.model)).toBe(true)
  })

  it('recycles the lists, logs it, and checks again', async () => {
    const page = await setUp()
    await send(page, { kind: 'DeleteOpened' })
    await send(page, { kind: 'DeleteTyped', text: 'Dev Site' })
    await send(page, { kind: 'DeleteConfirmed' })
    expect(page.model.confirm).toBe(null)
    expect(page.model.steps.map((s) => s.list)).toEqual([
      'CairnCards',
      'CairnLists',
      'CairnBoards',
      'CairnBackgrounds',
    ])
    expect(page.site.lists).toEqual([])
    expect(report(page).lists.every((l) => l.state === 'missing')).toBe(true)
  })

  it('closes without deleting on cancel', async () => {
    const page = await setUp()
    await send(page, { kind: 'DeleteOpened' })
    await send(page, { kind: 'DeleteTyped', text: 'Dev Site' })
    await send(page, { kind: 'DeleteCancelled' })
    expect(page.model.confirm).toBe(null)
    await send(page, { kind: 'DeleteConfirmed' })
    expect(page.site.lists).toHaveLength(4)
  })

  it('shows a failed recycle in the banner', async () => {
    const page = await setUp()
    page.site.failOn = { fragment: 'recycle()', error: forbidden }
    await send(page, { kind: 'DeleteOpened' })
    await send(page, { kind: 'DeleteTyped', text: 'Dev Site' })
    await send(page, { kind: 'DeleteConfirmed' })
    expect(page.model.error).toEqual({ kind: 'Setup', error: forbidden })
    expect(page.model.steps).toEqual([])
  })
})

describe('errors', () => {
  it('dismisses the banner', async () => {
    const site = fakeSite()
    site.failOn = { fragment: '_api/web?', error: forbidden }
    const page = await open(site)
    await send(page, { kind: 'ErrorDismissed' })
    expect(page.model.error).toBe(null)
  })

  it('shows a rejected effect as Io', async () => {
    const site = fakeSite()
    const env: SetupEnv = {
      ...envFor(site),
      discover: () => AsyncIO.from(() => Promise.reject(new Error('boom'))),
    }
    const program = setupProgram(env)
    const [model, cmd] = program.init()
    const page: Page = { program, site, model }
    await settle(page, cmd)
    expect(page.model.error).toEqual({ kind: 'Io', message: 'boom' })
  })
})

import { Cmd, runCmd } from '@b-jones-rfd/tea-set'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppEnv } from '../../src/app/env.js'
import {
  appProgram,
  type AppProgram,
  type Model,
  type Msg,
} from '../../src/app/program.js'
import { boardView } from '../../src/domain/board.js'
import type { DeviceId } from '../../src/domain/ids.js'
import { loadReplica } from '../../src/local/replica-store.js'
import { nodeFolder } from '../../src/sync/node-folder.js'
import { defaultLimits } from '../../src/sync/replica.js'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-app-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** One install: its program over a fake platform, and its current model. */
type App = {
  readonly program: AppProgram
  readonly env: AppEnv
  readonly local: string
  /** Answers for the folder picker, in order; `null` (or none left) is a cancel. */
  readonly picks: (string | null)[]
  model: Model
}

const install = (name: string): App => {
  const local = join(root, `local-${name}`)
  const picks: (string | null)[] = []
  let n = 0
  let t = 1_000
  const env: AppEnv = {
    local: nodeFolder(local),
    boardFolder: nodeFolder,
    pickFolder: async () => picks.shift() ?? null,
    newId: () => `${name}-${++n}`,
    now: () => ++t,
    limits: defaultLimits,
  }
  return {
    program: appProgram(env),
    env,
    local,
    picks,
    model: { screen: 'loading', error: null },
  }
}

/** Run `cmd` and feed every message it produces back through `update`. */
const settle = async (app: App, cmd: Cmd<Msg>): Promise<void> => {
  for (const msg of await runCmd(cmd)) await send(app, msg)
}

/** Dispatch `msg` and wait until every effect it starts has finished. */
const send = async (app: App, msg: Msg): Promise<void> => {
  const [model, cmd] = app.program.update(msg, app.model)
  app.model = model
  await settle(app, cmd)
}

/** Start the program, as on launch. */
const launch = async (app: App): Promise<App> => {
  const [model, cmd] = app.program.init()
  app.model = model
  await settle(app, cmd)
  return app
}

/** A launched install with a profile. */
const signedIn = async (
  name: string,
  email: string,
  display: string
): Promise<App> => {
  const app = await launch(install(name))
  await send(app, { kind: 'ProfileSubmitted', email, name: display })
  return app
}

type Screen<S extends Model['screen']> = Extract<Model, { screen: S }>

const screen = <S extends Model['screen']>(app: App, s: S): Screen<S> => {
  expect(app.model.screen).toBe(s)
  return app.model as Screen<S>
}

const newFolder = async (name: string): Promise<string> => {
  const path = join(root, name)
  await mkdir(path, { recursive: true })
  return path
}

const view = (app: App) => boardView(screen(app, 'board').saved.replica.board)

const titles = (app: App) =>
  view(app).lists.map((l) => ({
    title: l.title,
    cards: l.cards.map((c) => c.title),
  }))

/** The kinds of every op a device has written to the board folder, in order. */
const kindsWritten = async (
  folder: string,
  device: DeviceId
): Promise<string[]> => {
  const dir = join(folder, 'devices', device)
  const names = (await readdir(dir)).filter((n) => n.endsWith('.jsonl')).sort()
  const kinds: string[] = []
  for (const name of names)
    for (const line of (await readFile(join(dir, name), 'utf8'))
      .split('\n')
      .filter((l) => l !== ''))
      kinds.push((JSON.parse(line) as { kind: string }).kind)
  return kinds
}

const create = async (app: App, title: string, folder: string) => {
  app.picks.push(folder)
  await send(app, { kind: 'CreateRequested', title })
}

const joinFolder = async (app: App, folder: string) => {
  app.picks.push(folder)
  await send(app, { kind: 'JoinRequested' })
}

describe('profile', () => {
  it('asks for a profile on first run', async () => {
    const app = await launch(install('a'))
    expect(screen(app, 'profile').error).toBe(null)
  })

  it('shows an error there for a bad email', async () => {
    const app = await launch(install('a'))
    await send(app, {
      kind: 'ProfileSubmitted',
      email: 'not-an-email',
      name: 'Ann',
    })
    const model = screen(app, 'profile')
    expect(model.busy).toBe(false)
    expect(model.error).toMatchObject({
      kind: 'InvalidInput',
      error: { path: 'member' },
    })
  })

  it('goes straight to the boards on the next launch', async () => {
    await signedIn('a', 'Ann@Example.com', 'Ann')
    const again = await launch(install('a'))
    expect(screen(again, 'boards').profile).toMatchObject({
      member: 'ann@example.com',
      name: 'Ann',
    })
  })
})

describe('creating a board', () => {
  it('writes board.json, records BoardCreated and MemberJoined, saves and lists it', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    const folder = await newFolder('shared')
    await create(app, ' Plans ', folder)

    const model = screen(app, 'board')
    expect(model.error).toBe(null)
    expect(existsSync(join(folder, 'board.json'))).toBe(true)
    expect(await kindsWritten(folder, model.profile.device)).toEqual([
      'BoardCreated',
      'MemberJoined',
    ])
    expect(view(app)).toMatchObject({
      title: 'Plans',
      members: [{ id: 'ann@example.com', name: 'Ann', active: true }],
      lists: [],
    })
    const boardId = model.saved.replica.boardId
    expect(existsSync(join(app.local, 'boards', `${boardId}.json`))).toBe(true)

    await send(app, { kind: 'BackRequested' })
    expect(screen(app, 'boards').boards).toEqual([
      { boardId, title: 'Plans', folder },
    ])
  })

  it('refuses a folder that already holds a board', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    const folder = await newFolder('shared')
    await create(app, 'First', folder)
    await send(app, { kind: 'BackRequested' })
    await create(app, 'Second', folder)

    const model = screen(app, 'boards')
    expect(model.busy).toBe(false)
    expect(model.error).toMatchObject({
      kind: 'Board',
      error: { kind: 'AlreadyABoard' },
    })
    expect(model.boards.map((b) => b.title)).toEqual(['First'])
  })

  it('refuses a blank title before asking for a folder', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    const folder = await newFolder('shared')
    await create(app, '   ', folder)

    expect(screen(app, 'boards').error).toMatchObject({
      kind: 'InvalidInput',
      error: { path: 'title' },
    })
    expect(app.picks).toEqual([folder])
    expect(await readdir(folder)).toEqual([])
  })

  it('does nothing when the picker is cancelled', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    await send(app, { kind: 'CreateRequested', title: 'Plans' })
    const model = screen(app, 'boards')
    expect(model.busy).toBe(false)
    expect(model.error).toBe(null)
  })
})

describe('joining a board', () => {
  it('refuses a folder that is not a board', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    await joinFolder(app, await newFolder('empty'))
    expect(screen(app, 'boards').error).toMatchObject({
      kind: 'Board',
      error: { kind: 'NotABoard' },
    })
  })

  it('sees the board, appears as a member after the creator syncs, and joins only once', async () => {
    const folder = await newFolder('shared')
    const ann = await signedIn('a', 'ann@example.com', 'Ann')
    await create(ann, 'Plans', folder)
    await send(ann, { kind: 'ListAdded', title: 'To do' })
    const list = view(ann).lists[0]?.id
    if (list === undefined) throw new Error('no list')
    await send(ann, { kind: 'CardAdded', list, title: 'Book room' })

    const bob = await signedIn('b', 'bob@example.com', 'Bob')
    await joinFolder(bob, folder)
    expect(screen(bob, 'board').error).toBe(null)
    expect(view(bob).title).toBe('Plans')
    expect(titles(bob)).toEqual([{ title: 'To do', cards: ['Book room'] }])

    await send(ann, { kind: 'SyncRequested' })
    expect(view(ann).members.map((m) => m.name)).toEqual(['Ann', 'Bob'])

    // Joining again, and opening from the list, don't record MemberJoined again.
    await send(bob, { kind: 'BackRequested' })
    await joinFolder(bob, folder)
    await send(bob, { kind: 'BackRequested' })
    const boardId = screen(bob, 'boards').boards[0]?.boardId
    if (boardId === undefined) throw new Error('not listed')
    await send(bob, { kind: 'OpenRequested', boardId })
    expect(
      await kindsWritten(folder, screen(bob, 'board').profile.device)
    ).toEqual(['MemberJoined'])
    expect(screen(bob, 'board').saved.folder).toBe(folder)
  })
})

describe('on a board', () => {
  it('adds lists and cards at the end and saves after each', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    await create(app, 'Plans', await newFolder('shared'))
    await send(app, { kind: 'ListAdded', title: 'To do' })
    await send(app, { kind: 'ListAdded', title: 'Done' })
    const first = view(app).lists[0]?.id
    if (first === undefined) throw new Error('no list')
    await send(app, { kind: 'CardAdded', list: first, title: 'One' })
    await send(app, { kind: 'CardAdded', list: first, title: 'Two' })
    await send(app, { kind: 'CardAdded', list: first, title: 'Three' })

    expect(titles(app)).toEqual([
      { title: 'To do', cards: ['One', 'Two', 'Three'] },
      { title: 'Done', cards: [] },
    ])
    const { saved } = screen(app, 'board')
    const onDisk = (
      await loadReplica(saved.replica.boardId)
        .run({ local: app.env.local, newId: app.env.newId })
        .run()
    ).getOrElse(() => null)
    expect(onDisk?.replica.own).toEqual(saved.replica.own)
    expect(boardView(onDisk?.replica.board ?? saved.replica.board)).toEqual(
      view(app)
    )
  })

  it('ignores requests while an effect is running', () => {
    const app = install('a')
    const busy: Model = {
      screen: 'profile',
      busy: true,
      error: null,
    }
    const [model, cmd] = app.program.update(
      { kind: 'ProfileSubmitted', email: 'ann@example.com', name: 'Ann' },
      busy
    )
    expect(model).toBe(busy)
    expect(cmd).toEqual(Cmd.none)
  })

  it('shows FolderMoved when the board folder has gone', async () => {
    const app = await signedIn('a', 'ann@example.com', 'Ann')
    const folder = await newFolder('shared')
    await create(app, 'Plans', folder)
    await rename(folder, join(root, 'moved'))

    await send(app, { kind: 'ListAdded', title: 'To do' })
    expect(screen(app, 'board').error).toEqual({
      kind: 'FolderMoved',
      folder,
      found: null,
    })
    expect(existsSync(folder)).toBe(false)
  })

  it('restores the board after a restart', async () => {
    const before = await signedIn('a', 'ann@example.com', 'Ann')
    await create(before, 'Plans', await newFolder('shared'))
    await send(before, { kind: 'ListAdded', title: 'To do' })
    const expected = view(before)

    const after = await launch(install('a'))
    const listed = screen(after, 'boards').boards
    expect(listed.map((b) => b.title)).toEqual(['Plans'])
    const boardId = listed[0]?.boardId
    if (boardId === undefined) throw new Error('not listed')
    await send(after, { kind: 'OpenRequested', boardId })
    expect(screen(after, 'board').error).toBe(null)
    expect(view(after)).toEqual(expected)
  })
})

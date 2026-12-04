import type { AsyncIO, Reader } from '@b-jones-rfd/func-help'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LocalEnv } from '../src/local/env.js'
import {
  createProfile,
  loadProfile,
  saveProfile,
  type Profile,
} from '../src/local/profile.js'
import { nodeFolder } from '../src/sync/node-folder.js'

let root = ''
let env: LocalEnv
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cairn-local-'))
  let n = 0
  env = { local: nodeFolder(root), newId: () => `dev-${++n}` }
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const run = <A>(r: Reader<LocalEnv, AsyncIO<A>>): Promise<A> => r.run(env).run()

const create = (email: string, name: string): Profile =>
  createProfile(email, name)
    .run(env)
    .getOrElse((e) => {
      throw new Error(JSON.stringify(e))
    })

describe('profile', () => {
  it('is null before one is saved', async () => {
    expect((await run(loadProfile())).getOrElse(() => undefined as never)).toBe(
      null
    )
  })

  it('round-trips through the local folder', async () => {
    const profile = create('ann@example.com', 'Ann')
    expect(profile.device).toBe('dev-1')
    await run(saveProfile(profile))
    expect(
      (await run(loadProfile())).getOrElse((e) => {
        throw new Error(JSON.stringify(e))
      })
    ).toEqual(profile)
  })

  it('stores the email lowercased', async () => {
    await run(saveProfile(create('  Ann@Example.COM ', 'Ann')))
    const saved = JSON.parse(
      await readFile(join(root, 'profile.json'), 'utf8')
    ) as { member: string }
    expect(saved.member).toBe('ann@example.com')
  })

  it('refuses an email or name that would not load back', () => {
    expect(createProfile('not an email', 'Ann').run(env).isLeft()).toBe(true)
    expect(createProfile('ann@example.com', '  ').run(env).isLeft()).toBe(true)
  })

  it('reports a corrupt file as a Left', async () => {
    await writeFile(join(root, 'profile.json'), '{"format":"cairn-profile"')
    expect((await run(loadProfile())).isLeft()).toBe(true)
  })
})

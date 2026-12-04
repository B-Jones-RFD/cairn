/**
 * The behaviour every {@link FolderPort} adapter must have. Each adapter's test
 * file calls {@link folderPortContract} with a way to build the adapter on a
 * fresh temp folder.
 *
 * @module
 */

import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { FolderPort } from '../src/sync/folder.port.js'

/** Every file under `dir`, as `/`-separated paths relative to it. */
const walk = async (dir: string, prefix = ''): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((e) =>
      e.isDirectory()
        ? walk(join(dir, e.name), `${prefix}${e.name}/`)
        : Promise.resolve([`${prefix}${e.name}`])
    )
  )
  return nested.flat().sort()
}

/** Run the shared contract against the adapter `make` builds on an absolute root. */
export const folderPortContract = (
  name: string,
  make: (root: string) => FolderPort
): void => {
  describe(`${name} (FolderPort contract)`, () => {
    let root = ''
    let folder: FolderPort
    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), 'cairn-port-'))
      folder = make(root)
    })
    afterEach(async () => {
      await rm(root, { recursive: true, force: true })
    })

    it('lists a missing folder as empty', async () => {
      expect(await folder.list('devices/nobody').run()).toEqual([])
    })

    it('lists files and folders by name', async () => {
      await folder.write('board.json', '{}').run()
      await folder.append('devices/a/seg-000001.jsonl', 'x\n').run()
      expect([...(await folder.list('').run())].sort()).toEqual([
        'board.json',
        'devices',
      ])
      expect(await folder.list('devices/a').run()).toEqual(['seg-000001.jsonl'])
    })

    it('appends, creating folders, and never overwrites', async () => {
      const path = 'devices/a/seg-000001.jsonl'
      await folder.append(path, 'one\n').run()
      await folder.append(path, 'two\n').run()
      await folder.append(path, 'é ✓\n').run()
      expect(await folder.read(path).run()).toBe('one\ntwo\né ✓\n')
    })

    it('reads back what was written', async () => {
      await folder.write('boards/b.json', '{"a":1}').run()
      expect(await folder.read('boards/b.json').run()).toBe('{"a":1}')
    })

    it('replaces a file on write and leaves no temp files', async () => {
      await folder.write('profile.json', 'first').run()
      await folder.write('profile.json', 'second').run()
      expect(await folder.read('profile.json').run()).toBe('second')
      expect(await walk(root)).toEqual(['profile.json'])
    })

    it('removes a file', async () => {
      await folder.write('devices/a/snap-000001.json', '{}').run()
      await folder.remove('devices/a/snap-000001.json').run()
      expect(await folder.list('devices/a').run()).toEqual([])
    })

    it('removes a missing file without error', async () => {
      await expect(folder.remove('devices/a/gone.json').run()).resolves.toBe(
        undefined
      )
    })

    it('rejects reading a missing file', async () => {
      await expect(folder.read('nope.json').run()).rejects.toBeDefined()
    })
  })
}

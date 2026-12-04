/**
 * {@link FolderPort} on the local file system, for the spike and its tests.
 *
 * @module
 */

import { AsyncIO } from '@b-jones-rfd/func-help'
import { randomUUID } from 'node:crypto'
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FolderPort } from './folder.port.js'

const isMissing = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === 'ENOENT'

/** A folder port rooted at `root`. */
export const nodeFolder = (root: string): FolderPort => {
  const full = (path: string) => join(root, ...path.split('/'))
  return {
    list: (dir) =>
      AsyncIO.from(async () => {
        try {
          const items = await readdir(full(dir), { withFileTypes: true })
          return items
            .filter((d) => d.isFile() || d.isDirectory())
            .map((d) => d.name)
        } catch (error) {
          if (isMissing(error)) return []
          throw error
        }
      }),
    read: (path) => AsyncIO.from(() => readFile(full(path), 'utf8')),
    append: (path, text) =>
      AsyncIO.from(async () => {
        await mkdir(dirname(full(path)), { recursive: true })
        await appendFile(full(path), text, 'utf8')
      }),
    write: (path, text) =>
      AsyncIO.from(async () => {
        const target = full(path)
        const temp = `${target}.tmp-${randomUUID()}`
        await mkdir(dirname(target), { recursive: true })
        await writeFile(temp, text, 'utf8')
        await rename(temp, target)
      }),
    remove: (path) => AsyncIO.from(() => rm(full(path), { force: true })),
  }
}

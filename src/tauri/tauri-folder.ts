/**
 * {@link FolderPort} over `@tauri-apps/plugin-fs`, for the app. One adapter
 * serves both the local data folder and every board's shared folder: it is
 * rooted at an absolute path and every call is checked against the window's fs
 * scope (see `src-tauri/capabilities/default.json`).
 *
 * Plugin calls reject with plain strings whose wording differs by platform, so
 * "is it missing?" is answered with `exists` rather than by parsing errors.
 *
 * @module
 */

import { AsyncIO } from '@b-jones-rfd/func-help'
import {
  exists,
  mkdir,
  open,
  readDir,
  readTextFile,
  remove,
  rename,
  writeTextFile,
} from '@tauri-apps/plugin-fs'
import type { FolderPort } from '../sync/folder.port.js'

/** The folder part of a `/`-separated relative path: `''` for a file at the root. */
const parentOf = (path: string): string => {
  const cut = path.lastIndexOf('/')
  return cut === -1 ? '' : path.slice(0, cut)
}

/**
 * A folder port rooted at the absolute path `root`. Relative paths use `/`;
 * they are joined with the separator `root` already uses, so a Windows path
 * stays all backslashes.
 */
export const tauriFolder = (root: string): FolderPort => {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  const base = root.endsWith(sep) ? root.slice(0, -1) : root
  const full = (path: string): string =>
    path === '' ? base : [base, ...path.split('/')].join(sep)
  const ensureParent = (path: string): Promise<void> =>
    mkdir(full(parentOf(path)), { recursive: true })

  return {
    list: (dir) =>
      AsyncIO.from(async () => {
        try {
          const entries = await readDir(full(dir))
          return entries
            .filter((e) => e.isFile || e.isDirectory)
            .map((e) => e.name)
        } catch (error) {
          if (!(await exists(full(dir)))) return []
          throw error
        }
      }),

    read: (path) => AsyncIO.from(() => readTextFile(full(path))),

    // A real append (the file is opened in append mode), never read-then-rewrite,
    // so another reader never sees this device's log shrink or change.
    append: (path, text) =>
      AsyncIO.from(async () => {
        await ensureParent(path)
        const file = await open(full(path), { append: true, create: true })
        try {
          const bytes = new TextEncoder().encode(text)
          let written = 0
          while (written < bytes.length)
            written += await file.write(bytes.subarray(written))
        } finally {
          await file.close()
        }
      }),

    write: (path, text) =>
      AsyncIO.from(async () => {
        const target = full(path)
        const temp = `${target}.tmp-${crypto.randomUUID()}`
        await ensureParent(path)
        await writeTextFile(temp, text)
        await rename(temp, target)
      }),

    remove: (path) =>
      AsyncIO.from(async () => {
        try {
          await remove(full(path))
        } catch (error) {
          if (await exists(full(path))) throw error
        }
      }),
  }
}

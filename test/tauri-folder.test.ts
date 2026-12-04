import * as fs from 'node:fs/promises'
import { vi } from 'vitest'
import { tauriFolder } from '../src/tauri/tauri-folder.js'
import { folderPortContract } from './folder-port.contract.js'

/**
 * `@tauri-apps/plugin-fs` over `node:fs`. Like the real plugin, failures reject
 * with a plain string, and a file handle may write fewer bytes than asked.
 */
vi.mock('@tauri-apps/plugin-fs', () => {
  const asTauri = async <A>(work: () => Promise<A>): Promise<A> => {
    try {
      return await work()
    } catch (error) {
      throw `failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  return {
    readDir: (path: string) =>
      asTauri(async () =>
        (await fs.readdir(path, { withFileTypes: true })).map((d) => ({
          name: d.name,
          isFile: d.isFile(),
          isDirectory: d.isDirectory(),
          isSymlink: d.isSymbolicLink(),
        }))
      ),
    readTextFile: (path: string) => asTauri(() => fs.readFile(path, 'utf8')),
    writeTextFile: (path: string, data: string) =>
      asTauri(() => fs.writeFile(path, data, 'utf8')),
    mkdir: (path: string, options?: { recursive?: boolean }) =>
      asTauri(async () => {
        await fs.mkdir(path, { recursive: options?.recursive ?? false })
      }),
    rename: (from: string, to: string) => asTauri(() => fs.rename(from, to)),
    remove: (path: string) => asTauri(() => fs.rm(path)),
    exists: (path: string) =>
      fs.access(path).then(
        () => true,
        () => false
      ),
    open: (path: string, options: { append?: boolean; create?: boolean }) =>
      asTauri(async () => {
        if (options.append !== true) throw new Error('expected append mode')
        const handle = await fs.open(path, options.create === true ? 'a' : 'r+')
        return {
          write: (data: Uint8Array) =>
            asTauri(async () => {
              const { bytesWritten } = await handle.write(data.subarray(0, 3))
              return bytesWritten
            }),
          close: () => handle.close(),
        }
      }),
  }
})

folderPortContract('tauriFolder', tauriFolder)

/**
 * The real {@link AppEnv}, over Tauri.
 *
 * Board folders stay reachable across restarts without any Rust code: the
 * folder picker opens with `recursive: true`, which adds the folder and
 * everything under it to the fs scope, and the persisted-scope plugin saves
 * that scope and restores it on the next launch (checked by the Phase 2 spike
 * in brief tauri-shell). The static scope covers only `$APPDATA`.
 *
 * @module
 */

import { appDataDir } from '@tauri-apps/api/path'
import { open } from '@tauri-apps/plugin-dialog'
import type { AppEnv } from '../app/env.js'
import { defaultLimits } from '../sync/replica.js'
import { tauriFolder } from './tauri-folder.js'

/** Build the platform: the app data folder, board folders, the folder picker, ids and time. */
export const platform = async (): Promise<AppEnv> => ({
  local: tauriFolder(await appDataDir()),
  boardFolder: tauriFolder,
  pickFolder: async () => {
    const picked = await open({
      directory: true,
      recursive: true,
      title: 'Choose a board folder',
    })
    return typeof picked === 'string' ? picked : null
  },
  newId: () => crypto.randomUUID(),
  now: () => Date.now(),
  limits: defaultLimits,
})

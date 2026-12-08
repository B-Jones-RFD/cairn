/**
 * Everything the setup page needs from outside, injected so its program can
 * run against a fake site in tests. `main.tsx` builds the real one over the
 * browser's `fetch` and `location`.
 *
 * @module
 */

import type { SpClient, SpResult, WebInfo } from '../sharepoint/client.js'

/** The setup page's dependencies, as its effects see them. */
export type SetupEnv = {
  /** Find and read the web the page is served from. */
  readonly discover: () => SpResult<WebInfo>
  /** A client for the web at `webUrl` (the same one each time, so its digest is reused). */
  readonly client: (webUrl: string) => SpClient
}

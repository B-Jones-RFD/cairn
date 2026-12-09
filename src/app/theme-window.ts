/**
 * The theme over the real browser window, for the app's and the setup page's
 * `main.tsx`. Kept apart from `theme-dom.ts` so that module stays free of DOM
 * types for its tests.
 *
 * @module
 */

import { browserTheme, type BrowserTheme } from '@/app/theme-dom'

/**
 * Build the theme over `window` and start it: apply the saved choice and
 * follow the OS setting and other tabs for the page's lifetime. Call before
 * the first render.
 */
export const startWindowTheme = (): BrowserTheme => {
  const theme = browserTheme({
    // Read `localStorage` on each call: the getter itself can throw.
    storage: {
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    },
    matchMedia: (query) => window.matchMedia(query),
    classList: document.documentElement.classList,
    addEventListener: (type, listener) =>
      window.addEventListener(type, listener),
    removeEventListener: (type, listener) =>
      window.removeEventListener(type, listener),
  })
  theme.start()
  return theme
}

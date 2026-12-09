/**
 * The Vite plugin that puts the theme's pre-paint script at the top of
 * `<head>`, in both builds (`vite.config.ts` and `vite.setup.config.ts`), so
 * the dark class is on `<html>` before the stylesheet applies and a dark page
 * never flashes light. The script's source comes from `src/theme/theme.ts`,
 * so it isn't copied by hand into the two HTML files.
 *
 * @module
 */

import type { Plugin } from 'vite'

import { noFlashScript } from './src/theme/theme.js'

/** `html` with the pre-paint script as the first element of its `<head>`. */
export const injectThemeScript = (html: string): string =>
  html.replace(
    /<head(\s[^>]*)?>/i,
    (head) => `${head}\n    <script>${noFlashScript()}</script>`
  )

/** The plugin: `transformIndexHtml` runs {@link injectThemeScript}. */
export const themeHtml = (): Plugin => ({
  name: 'cairn-theme-html',
  transformIndexHtml: (html) => injectThemeScript(html),
})

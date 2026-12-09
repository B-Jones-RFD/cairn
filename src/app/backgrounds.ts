/**
 * How the board backgrounds look: the preset colours as Tailwind classes, and
 * a safe CSS `url()` for an image. The colours are light tints in Light and
 * deep shades in Dark; each class is written out in full so Tailwind finds it.
 *
 * @module
 */

import { COLOR_KEYS, type ColorKey } from '../domain/background.js'

/** One preset colour: its stored key, its name, and the classes that paint it. */
export type ColorEntry = {
  readonly key: ColorKey
  readonly label: string
  readonly className: string
}

/** The preset colours, in {@link COLOR_KEYS} order. Blue is the brand's. */
export const COLORS: readonly ColorEntry[] = [
  { key: 'blue', label: 'Blue', className: 'bg-blue-100 dark:bg-blue-950' },
  { key: 'teal', label: 'Teal', className: 'bg-teal-100 dark:bg-teal-950' },
  {
    key: 'green',
    label: 'Green',
    className: 'bg-green-100 dark:bg-green-950',
  },
  {
    key: 'amber',
    label: 'Amber',
    className: 'bg-amber-100 dark:bg-amber-950',
  },
  { key: 'rose', label: 'Rose', className: 'bg-rose-100 dark:bg-rose-950' },
  {
    key: 'slate',
    label: 'Slate',
    className: 'bg-slate-200 dark:bg-slate-900',
  },
]

/** The classes that paint colour `key`. */
export const colorClass = (key: ColorKey): string =>
  COLORS.find((c) => c.key === key)?.className ?? ''

/** `url` as a CSS `url("…")`, with quotes, backslashes and line breaks escaped. */
export const cssUrl = (url: string): string =>
  `url("${url.replace(/["\\\n\r]/g, (ch) => `\\${ch === '\n' ? 'a ' : ch === '\r' ? 'd ' : ch}`)}")`

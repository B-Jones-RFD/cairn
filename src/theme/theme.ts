/**
 * The colour theme, as pure data and functions: the three choices a person can
 * make, how a choice and the OS setting give the theme the page shows, and the
 * pre-paint script that applies it before the first paint.
 *
 * The choice is saved per browser in `localStorage` under {@link THEME_KEY};
 * the app and the setup page share it, since they're on the same origin. The
 * DOM side lives in `src/app/theme-dom.ts`; the Vite plugin in
 * `theme-html.ts` injects {@link noFlashScript} into both HTML entries.
 *
 * No DOM types and no I/O here.
 *
 * @module
 */

/** What a person picks: follow the OS, or force light or dark. */
export type ThemeChoice = 'system' | 'light' | 'dark'

/** What the page actually shows. */
export type Theme = 'light' | 'dark'

/** The `localStorage` key the choice is saved under. */
export const THEME_KEY = 'cairn.theme'

/** The media query that's true when the OS is set to dark. */
export const DARK_QUERY = '(prefers-color-scheme: dark)'

/** The class on `<html>` that turns on the dark tokens and `dark:` variants. */
export const DARK_CLASS = 'dark'

/** The choice after `choice` when the theme button is clicked: System → Light → Dark → System. */
export const nextChoice = (choice: ThemeChoice): ThemeChoice =>
  choice === 'system' ? 'light' : choice === 'light' ? 'dark' : 'system'

/** A saved value as a choice. A missing or unknown value means `'system'`. */
export const parseChoice = (raw: string | null): ThemeChoice =>
  raw === 'light' || raw === 'dark' ? raw : 'system'

/** The theme `choice` shows, given whether the OS is set to dark. */
export const resolveTheme = (
  choice: ThemeChoice,
  systemDark: boolean
): Theme => (choice === 'system' ? (systemDark ? 'dark' : 'light') : choice)

/**
 * The source of the pre-paint script: a self-contained IIFE that reads the
 * saved choice, resolves it as {@link parseChoice} and {@link resolveTheme}
 * do, and sets or clears {@link DARK_CLASS} on `<html>`. It uses only the
 * globals `localStorage`, `matchMedia` and `document`, and never throws: when
 * storage or the media query is unavailable it falls back to System, then
 * light.
 */
export const noFlashScript = (): string => {
  const s = JSON.stringify
  return (
    `(function(){var d=false;try{var c=null;try{c=localStorage.getItem(${s(THEME_KEY)})}catch(e){}` +
    `d=c==="dark"||(c!=="light"&&typeof matchMedia==="function"&&!!matchMedia(${s(DARK_QUERY)}).matches)}catch(e){}` +
    `try{document.documentElement.classList.toggle(${s(DARK_CLASS)},d)}catch(e){}})()`
  )
}

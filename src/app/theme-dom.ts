/**
 * The theme in the browser: the current choice, saving a new one, applying
 * it to `<html>`, and following the OS setting and other tabs.
 *
 * The theme lives outside the tea-set program (the one exception to "the
 * program owns the app state"): the pre-paint script applies it before the
 * program starts, the setup page shares it, and it never touches the store.
 * Views read it with `useSyncExternalStore` through {@link BrowserTheme}.
 *
 * It reaches the browser only through a {@link ThemeHost}, so tests can use
 * plain fakes. No DOM types: the tests type-check it without the DOM library.
 * `src/app/theme-window.ts` builds the host over `window`.
 *
 * @module
 */

import {
  DARK_CLASS,
  DARK_QUERY,
  THEME_KEY,
  parseChoice,
  resolveTheme,
  type ThemeChoice,
} from '../theme/theme.js'

/** The part of a `MediaQueryList` the theme uses. */
export type ThemeMediaQuery = {
  readonly matches: boolean
  addEventListener(type: 'change', listener: () => void): void
  removeEventListener(type: 'change', listener: () => void): void
}

/** The part of a `StorageEvent` the theme uses. */
export type ThemeStorageEvent = { readonly key: string | null }

/** The browser, as far as the theme needs it. */
export type ThemeHost = {
  /** `localStorage`, or anything like it. Either call may throw. */
  readonly storage: {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
  }
  /** `window.matchMedia`. */
  readonly matchMedia: (query: string) => ThemeMediaQuery
  /** The root element's `classList`. */
  readonly classList: { toggle(token: string, force: boolean): unknown }
  /** `window.addEventListener` for `storage`, which other tabs' writes fire. */
  addEventListener(
    type: 'storage',
    listener: (event: ThemeStorageEvent) => void
  ): void
  /** `window.removeEventListener` for `storage`. */
  removeEventListener(
    type: 'storage',
    listener: (event: ThemeStorageEvent) => void
  ): void
}

/** The theme as a small external store, in the shape `useSyncExternalStore` takes. */
export type BrowserTheme = {
  /** The current choice. */
  readonly choice: () => ThemeChoice
  /** Save `choice`, apply it, and notify subscribers. Applies even when saving fails. */
  readonly choose: (choice: ThemeChoice) => void
  /** Call `listener` whenever the choice changes; returns the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void
  /**
   * Apply the current choice once, then follow the OS setting (while the
   * choice is System) and changes from other tabs. Returns the stop function.
   */
  readonly start: () => () => void
}

/** The theme over `host`, starting from the saved choice. */
export const browserTheme = (host: ThemeHost): BrowserTheme => {
  const read = (): string | null => {
    try {
      return host.storage.getItem(THEME_KEY)
    } catch {
      return null
    }
  }
  const query = host.matchMedia(DARK_QUERY)
  const listeners = new Set<() => void>()
  let current = parseChoice(read())

  const apply = () =>
    void host.classList.toggle(
      DARK_CLASS,
      resolveTheme(current, query.matches) === 'dark'
    )
  const notify = () => {
    for (const listener of listeners) listener()
  }

  return {
    choice: () => current,
    choose: (choice) => {
      current = choice
      try {
        host.storage.setItem(THEME_KEY, choice)
      } catch {
        // Storage is off or full: the choice still holds for this page.
      }
      apply()
      notify()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    start: () => {
      apply()
      const onSystem = () => {
        if (current === 'system') apply()
      }
      const onStorage = (event: ThemeStorageEvent) => {
        if (event.key !== THEME_KEY) return
        current = parseChoice(read())
        apply()
        notify()
      }
      query.addEventListener('change', onSystem)
      host.addEventListener('storage', onStorage)
      return () => {
        query.removeEventListener('change', onSystem)
        host.removeEventListener('storage', onStorage)
      }
    },
  }
}

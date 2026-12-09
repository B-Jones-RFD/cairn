import { describe, expect, it } from 'vitest'
import {
  browserTheme,
  type ThemeHost,
  type ThemeStorageEvent,
} from '../../src/app/theme-dom.js'
import { DARK_CLASS, THEME_KEY } from '../../src/theme/theme.js'

/** A browser the test drives: storage, the OS setting, the root's classes and `storage` events. */
const fakeHost = ({
  saved = null,
  systemDark = false,
  setItemThrows = false,
}: {
  saved?: string | null
  systemDark?: boolean
  setItemThrows?: boolean
} = {}) => {
  const store = new Map<string, string>()
  if (saved !== null) store.set(THEME_KEY, saved)
  const classes = new Set<string>()
  const mediaListeners = new Set<() => void>()
  const storageListeners = new Set<(event: ThemeStorageEvent) => void>()
  const state = { systemDark }
  const host: ThemeHost = {
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => {
        if (setItemThrows) throw new Error('quota')
        store.set(key, value)
      },
    },
    matchMedia: () => ({
      get matches() {
        return state.systemDark
      },
      addEventListener: (_type, listener) => void mediaListeners.add(listener),
      removeEventListener: (_type, listener) =>
        void mediaListeners.delete(listener),
    }),
    classList: {
      toggle: (token, force) => {
        if (force) classes.add(token)
        else classes.delete(token)
        return force
      },
    },
    addEventListener: (_type, listener) => void storageListeners.add(listener),
    removeEventListener: (_type, listener) =>
      void storageListeners.delete(listener),
  }
  const setSystemDark = (dark: boolean) => {
    state.systemDark = dark
    for (const listener of mediaListeners) listener()
  }
  /** Another tab wrote `value` under `key`. */
  const otherTab = (key: string, value: string) => {
    store.set(key, value)
    for (const listener of storageListeners) listener({ key })
  }
  const isDark = () => classes.has(DARK_CLASS)
  return {
    host,
    store,
    isDark,
    setSystemDark,
    otherTab,
    mediaListeners,
    storageListeners,
  }
}

describe('browserTheme', () => {
  it('starts from the saved choice, and System for none', () => {
    expect(browserTheme(fakeHost({ saved: 'dark' }).host).choice()).toBe('dark')
    expect(browserTheme(fakeHost().host).choice()).toBe('system')
    expect(browserTheme(fakeHost({ saved: 'junk' }).host).choice()).toBe(
      'system'
    )
  })

  it('applies the choice on start', () => {
    const fake = fakeHost({ saved: 'system', systemDark: true })
    browserTheme(fake.host).start()
    expect(fake.isDark()).toBe(true)
  })

  it('choose saves, toggles the class and notifies', () => {
    const fake = fakeHost()
    const theme = browserTheme(fake.host)
    let calls = 0
    theme.subscribe(() => calls++)
    theme.choose('dark')
    expect(fake.store.get(THEME_KEY)).toBe('dark')
    expect(fake.isDark()).toBe(true)
    expect(theme.choice()).toBe('dark')
    expect(calls).toBe(1)
    theme.choose('light')
    expect(fake.store.get(THEME_KEY)).toBe('light')
    expect(fake.isDark()).toBe(false)
    expect(calls).toBe(2)
  })

  it('stops notifying after unsubscribe', () => {
    const theme = browserTheme(fakeHost().host)
    let calls = 0
    const unsubscribe = theme.subscribe(() => calls++)
    unsubscribe()
    theme.choose('dark')
    expect(calls).toBe(0)
  })

  it('still applies when setItem throws', () => {
    const fake = fakeHost({ setItemThrows: true })
    const theme = browserTheme(fake.host)
    expect(() => theme.choose('dark')).not.toThrow()
    expect(fake.isDark()).toBe(true)
    expect(theme.choice()).toBe('dark')
  })

  it('re-applies on an OS change while the choice is System', () => {
    const fake = fakeHost()
    browserTheme(fake.host).start()
    expect(fake.isDark()).toBe(false)
    fake.setSystemDark(true)
    expect(fake.isDark()).toBe(true)
    fake.setSystemDark(false)
    expect(fake.isDark()).toBe(false)
  })

  it.each(['light', 'dark'] as const)(
    'ignores an OS change while the choice is %s',
    (choice) => {
      const fake = fakeHost({ saved: choice, systemDark: choice === 'light' })
      browserTheme(fake.host).start()
      const before = fake.isDark()
      fake.setSystemDark(choice !== 'light')
      expect(fake.isDark()).toBe(before)
    }
  )

  it('follows another tab through the storage event, and notifies', () => {
    const fake = fakeHost()
    const theme = browserTheme(fake.host)
    let calls = 0
    theme.subscribe(() => calls++)
    theme.start()
    fake.otherTab(THEME_KEY, 'dark')
    expect(theme.choice()).toBe('dark')
    expect(fake.isDark()).toBe(true)
    expect(calls).toBe(1)
  })

  it('ignores storage events for other keys', () => {
    const fake = fakeHost()
    const theme = browserTheme(fake.host)
    let calls = 0
    theme.subscribe(() => calls++)
    theme.start()
    fake.otherTab('something.else', 'dark')
    expect(theme.choice()).toBe('system')
    expect(fake.isDark()).toBe(false)
    expect(calls).toBe(0)
  })

  it("start's stop function removes both listeners", () => {
    const fake = fakeHost()
    const stop = browserTheme(fake.host).start()
    expect(fake.mediaListeners.size).toBe(1)
    expect(fake.storageListeners.size).toBe(1)
    stop()
    expect(fake.mediaListeners.size).toBe(0)
    expect(fake.storageListeners.size).toBe(0)
  })
})

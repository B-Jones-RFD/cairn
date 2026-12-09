import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DARK_CLASS,
  DARK_QUERY,
  THEME_KEY,
  nextChoice,
  noFlashScript,
  parseChoice,
  resolveTheme,
  type ThemeChoice,
} from '../src/theme/theme.js'

const choices: readonly ThemeChoice[] = ['system', 'light', 'dark']
const choice = fc.constantFrom(...choices)

describe('nextChoice', () => {
  it('cycles System → Light → Dark → System', () => {
    expect(nextChoice('system')).toBe('light')
    expect(nextChoice('light')).toBe('dark')
    expect(nextChoice('dark')).toBe('system')
  })

  it('returns to the start after three steps', () => {
    fc.assert(
      fc.property(choice, (c) => {
        expect(nextChoice(nextChoice(nextChoice(c)))).toBe(c)
      })
    )
  })
})

describe('parseChoice', () => {
  it.each(choices)('keeps %s', (c) => {
    expect(parseChoice(c)).toBe(c)
  })

  it.each([null, '', 'junk', 'Dark', ' light'])('reads %j as system', (raw) => {
    expect(parseChoice(raw)).toBe('system')
  })

  it('always gives a valid choice', () => {
    fc.assert(
      fc.property(fc.option(fc.string(), { nil: null }), (raw) => {
        expect(choices).toContain(parseChoice(raw))
      })
    )
  })
})

describe('resolveTheme', () => {
  it.each([
    ['system', false, 'light'],
    ['system', true, 'dark'],
    ['light', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['dark', true, 'dark'],
  ] as const)('%s with system dark %s is %s', (c, systemDark, theme) => {
    expect(resolveTheme(c, systemDark)).toBe(theme)
  })
})

/** Run the pre-paint script over fakes; returns the class list's final state. */
const runScript = ({
  saved = null,
  systemDark = false,
  getItemThrows = false,
  matchMedia = true,
  startDark = false,
}: {
  saved?: string | null
  systemDark?: boolean
  getItemThrows?: boolean
  matchMedia?: boolean
  startDark?: boolean
}) => {
  const classes = new Set<string>(startDark ? [DARK_CLASS] : [])
  const queries: string[] = []
  const localStorage = {
    getItem: (key: string) => {
      if (getItemThrows) throw new Error('storage is off')
      return key === THEME_KEY ? saved : null
    },
  }
  const media = (query: string) => {
    queries.push(query)
    return { matches: query === DARK_QUERY && systemDark }
  }
  const document = {
    documentElement: {
      classList: {
        toggle: (token: string, force: boolean) => {
          if (force) classes.add(token)
          else classes.delete(token)
          return force
        },
      },
    },
  }
  const script = new Function(
    'localStorage',
    'matchMedia',
    'document',
    noFlashScript()
  )
  script(localStorage, matchMedia ? media : undefined, document)
  return { dark: classes.has(DARK_CLASS), queries }
}

describe('noFlashScript', () => {
  it('sets the class for dark and clears it for light', () => {
    expect(runScript({ saved: 'dark' }).dark).toBe(true)
    expect(
      runScript({ saved: 'light', systemDark: true, startDark: true }).dark
    ).toBe(false)
  })

  it('follows the OS query for System', () => {
    expect(runScript({ saved: 'system', systemDark: true }).dark).toBe(true)
    expect(runScript({ saved: 'system', systemDark: false }).dark).toBe(false)
    expect(runScript({ saved: null, systemDark: true }).queries).toEqual([
      DARK_QUERY,
    ])
    expect(runScript({ saved: 'junk', systemDark: true }).dark).toBe(true)
  })

  it('falls back to System when getItem throws', () => {
    expect(() => runScript({ getItemThrows: true })).not.toThrow()
    expect(runScript({ getItemThrows: true, systemDark: true }).dark).toBe(true)
  })

  it('falls back to light when matchMedia is missing', () => {
    expect(() => runScript({ matchMedia: false })).not.toThrow()
    expect(runScript({ matchMedia: false, startDark: true }).dark).toBe(false)
    expect(runScript({ saved: 'dark', matchMedia: false }).dark).toBe(true)
  })

  it('agrees with parseChoice and resolveTheme', () => {
    fc.assert(
      fc.property(
        fc.option(fc.oneof(choice, fc.string()), { nil: null }),
        fc.boolean(),
        (saved, systemDark) => {
          expect(runScript({ saved, systemDark }).dark).toBe(
            resolveTheme(parseChoice(saved), systemDark) === 'dark'
          )
        }
      )
    )
  })

  it('stays small', () => {
    expect(noFlashScript().length).toBeLessThan(400)
  })
})

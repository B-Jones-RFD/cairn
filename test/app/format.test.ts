import { describe, expect, it } from 'vitest'
import { matches } from '../../src/app/views/format.js'
import { MemberId } from '../../src/domain/ids.js'

describe('matches', () => {
  const dee = {
    userId: 1,
    email: MemberId('dee.ito@example.com'),
    name: 'Ito, Dee',
  }

  it('finds a person by SharePoint name, shown name, part of a name or email', () => {
    for (const q of ['Dee Ito', 'Ito, Dee', 'ito', 'dee.ito@example.com']) {
      expect(matches(dee, q)).toBe(true)
    }
  })

  it('ignores case and surrounding spaces, and a blank query finds everyone', () => {
    expect(matches(dee, '  DEE ito ')).toBe(true)
    expect(matches(dee, '')).toBe(true)
    expect(matches(dee, 'Ann')).toBe(false)
  })
})

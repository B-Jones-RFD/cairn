import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MARK, markSvg } from '../src/brand/mark.js'

/** A file in the repo, by its path from the root. */
const repo = (path: string): string =>
  fileURLToPath(new URL(`../${path}`, import.meta.url))

const bytes = (path: string): Buffer => readFileSync(repo(path))

describe('the icon files', () => {
  it('public/favicon.svg is markSvg("favicon"), byte for byte', () => {
    expect(bytes('public/favicon.svg').toString('utf8')).toBe(
      markSvg('favicon')
    )
  })

  it('the setup page’s favicons are copies of the app’s', () => {
    expect(bytes('setup/public/favicon.svg')).toEqual(
      bytes('public/favicon.svg')
    )
    expect(bytes('setup/public/favicon.ico')).toEqual(
      bytes('public/favicon.ico')
    )
  })

  it('the manifest parses and every icon it names is in public/', () => {
    const manifest = JSON.parse(
      bytes('public/manifest.json').toString('utf8')
    ) as { icons: { src: string }[] }
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const { src } of manifest.icons)
      expect(existsSync(repo(`public/${src}`)), src).toBe(true)
  })
})

describe('markSvg', () => {
  it('fills the favicon blue-600, and blue-400 in the dark colour scheme', () => {
    const svg = markSvg('favicon')
    expect(svg).toContain(`g{fill:${MARK.light}}`)
    expect(svg).toContain(
      `@media (prefers-color-scheme:dark){g{fill:${MARK.dark}}}`
    )
    expect(MARK.light).toBe('#155dfc')
    expect(MARK.dark).toBe('#51a2ff')
  })

  it('rounds the tile and leaves the square full bleed', () => {
    expect(markSvg('tile')).toContain(
      `<rect width="100" height="100" rx="22" fill="${MARK.light}"/>`
    )
    expect(markSvg('square')).toContain(
      `<rect width="100" height="100" fill="${MARK.light}"/>`
    )
    expect(markSvg('square')).not.toMatch(/<rect width="100"[^>]* rx=/)
  })

  it('keeps every home-screen bar inside the maskable safe zone (radius 40 around the centre)', () => {
    const { scale, offset } = MARK.home
    const centre = MARK.size / 2
    const safe = MARK.size * 0.4
    for (const { x, y, width, height } of MARK.bars)
      for (const cx of [x, x + width])
        for (const cy of [y, y + height]) {
          const px = offset.x + cx * scale
          const py = offset.y + cy * scale
          expect(Math.hypot(px - centre, py - centre)).toBeLessThanOrEqual(safe)
        }
  })
})

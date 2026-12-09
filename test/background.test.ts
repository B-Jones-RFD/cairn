import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { COLORS, colorClass, cssUrl } from '../src/app/backgrounds.js'
import {
  byImageTitle,
  COLOR_KEYS,
  formatBackground,
  imageTitle,
  isImageType,
  isLarge,
  LARGE_IMAGE_BYTES,
  NO_BACKGROUND,
  parseBackground,
  resolveBackground,
  sameBackground,
  withVersion,
  type Background,
  type BackgroundImage,
} from '../src/domain/background.js'
import { ImageId } from '../src/domain/ids.js'
import { FIELDS } from '../src/sharepoint/schema.js'
import { checkBackground } from '../src/store/checks.js'

const background: fc.Arbitrary<Background> = fc.oneof(
  fc.constant(NO_BACKGROUND),
  fc
    .integer({ min: 1, max: Number.MAX_SAFE_INTEGER })
    .map((n): Background => ({ kind: 'image', id: ImageId(n) })),
  fc
    .constantFrom(...COLOR_KEYS)
    .map((key): Background => ({ kind: 'color', key }))
)

const image = (id: number, title: string, bytes = 1000): BackgroundImage => ({
  id: ImageId(id),
  title,
  url: `https://example.com/${id}.jpg?v=1`,
  thumbUrl: `https://example.com/_t/${id}.jpg?v=1`,
  pickerUrl: `https://example.com/_w/${id}.jpg?v=1`,
  credit: '',
  bytes,
  version: 1,
})

describe('parseBackground and formatBackground', () => {
  it('round-trip every valid background', () => {
    fc.assert(
      fc.property(background, (bg) => {
        expect(parseBackground(formatBackground(bg))).toEqual(bg)
      })
    )
  })

  it('format every background to fit the CairnBackground field', () => {
    fc.assert(
      fc.property(background, (bg) => {
        expect(formatBackground(bg).length).toBeLessThanOrEqual(
          FIELDS.background.maxLength
        )
      })
    )
  })

  it('format none as an empty string', () => {
    expect(formatBackground(NO_BACKGROUND)).toBe('')
  })

  it('read anything malformed as none', () => {
    for (const raw of [
      '',
      null,
      undefined,
      'image:',
      'image:abc',
      'image:-1',
      'image:0',
      'image:01',
      'image:1.5',
      'image:99999999999999999999',
      ' image:3',
      'color:',
      'color:nope',
      'color:Blue',
      'photo:x',
      'none',
      'junk',
    ])
      expect(parseBackground(raw)).toEqual(NO_BACKGROUND)
  })

  it('never throw, whatever the text', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const bg = parseBackground(raw)
        expect(['none', 'image', 'color']).toContain(bg.kind)
      })
    )
  })
})

describe('sameBackground', () => {
  it('compares by value', () => {
    expect(
      sameBackground(
        { kind: 'image', id: ImageId(3) },
        { kind: 'image', id: ImageId(3) }
      )
    ).toBe(true)
    expect(
      sameBackground(
        { kind: 'image', id: ImageId(3) },
        { kind: 'image', id: ImageId(4) }
      )
    ).toBe(false)
    expect(sameBackground(NO_BACKGROUND, { kind: 'color', key: 'blue' })).toBe(
      false
    )
  })
})

describe('resolveBackground', () => {
  const images = [image(1, 'One'), image(2, 'Two')]

  it('finds an image in the library', () => {
    expect(
      resolveBackground({ kind: 'image', id: ImageId(2) }, images)
    ).toEqual({ kind: 'image', image: images[1] })
  })

  it('draws nothing for an image that is not in the library', () => {
    expect(
      resolveBackground({ kind: 'image', id: ImageId(9) }, images)
    ).toEqual(NO_BACKGROUND)
  })

  it('passes a colour and none through', () => {
    expect(resolveBackground({ kind: 'color', key: 'amber' }, images)).toEqual({
      kind: 'color',
      key: 'amber',
    })
    expect(resolveBackground(NO_BACKGROUND, images)).toEqual(NO_BACKGROUND)
  })
})

describe('images', () => {
  it('uses JPG and PNG only, ignoring case', () => {
    for (const ext of ['jpg', 'JPG', 'jpeg', 'Jpeg', 'png', 'PNG'])
      expect(isImageType(ext)).toBe(true)
    for (const ext of ['webp', 'svg', 'gif', 'txt', ''])
      expect(isImageType(ext)).toBe(false)
  })

  it('labels an image by its title, or its file name without the extension', () => {
    expect(imageTitle(' Harbour ', 'harbour.jpg')).toBe('Harbour')
    expect(imageTitle('', 'harbour at dusk.jpg')).toBe('harbour at dusk')
    expect(imageTitle('  ', 'archive.tar.png')).toBe('archive.tar')
    expect(imageTitle('', 'noext')).toBe('noext')
  })

  it('adds the version to a URL with or without a query', () => {
    expect(withVersion('https://x/a.jpg', 3)).toBe('https://x/a.jpg?v=3')
    expect(withVersion('https://x/a.jpg?w=1', 3)).toBe(
      'https://x/a.jpg?w=1&v=3'
    )
  })

  it('marks images over 1 MiB as large', () => {
    expect(isLarge(image(1, 'A', LARGE_IMAGE_BYTES))).toBe(false)
    expect(isLarge(image(1, 'A', LARGE_IMAGE_BYTES + 1))).toBe(true)
  })

  it('orders by title ignoring case, then by id', () => {
    const sorted = [
      image(3, 'beta'),
      image(5, 'alpha'),
      image(2, 'Alpha'),
      image(1, 'Beta'),
    ].sort(byImageTitle)
    expect(sorted.map((i) => i.id)).toEqual([2, 5, 1, 3])
  })
})

describe('COLORS', () => {
  it('has one entry per colour key, in key order, with no duplicates', () => {
    expect(COLORS.map((c) => c.key)).toEqual([...COLOR_KEYS])
    expect(new Set(COLORS.map((c) => c.key)).size).toBe(COLORS.length)
    for (const c of COLORS) {
      expect(colorClass(c.key)).toBe(c.className)
      expect(c.className).toMatch(/^bg-\S+ dark:bg-\S+$/)
    }
  })
})

describe('cssUrl', () => {
  it('quotes a URL and escapes what would end the string', () => {
    expect(cssUrl('https://x/a b.jpg')).toBe('url("https://x/a b.jpg")')
    expect(cssUrl('a"b\\c')).toBe('url("a\\"b\\\\c")')
  })
})

describe('checkBackground', () => {
  it('passes undefined and every formatted background', () => {
    expect(checkBackground(undefined).isRight()).toBe(true)
    fc.assert(
      fc.property(background, (bg) => {
        expect(checkBackground(bg).isRight()).toBe(true)
      })
    )
  })
})

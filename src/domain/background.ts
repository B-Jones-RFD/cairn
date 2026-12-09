/**
 * A board's background: one of the site's library images, one of a few preset
 * colours, or none. A board stores it as text (`image:<id>`, `color:<key>` or
 * `''`); anything that doesn't parse, and an image that isn't in the library,
 * reads as none, so a board never fails to load because of its background.
 *
 * The images themselves live in a SharePoint library on each site (people add
 * them there, not in cairn); {@link BackgroundImage} is one of them as the app
 * shows it.
 *
 * @module
 */

import { ImageId } from './ids.js'

/** The preset colours, by the key a board stores. Keys are permanent. */
export const COLOR_KEYS = [
  'blue',
  'teal',
  'green',
  'amber',
  'rose',
  'slate',
] as const

/** One of {@link COLOR_KEYS}. */
export type ColorKey = (typeof COLOR_KEYS)[number]

/** What a board shows behind its lists. */
export type Background =
  | { readonly kind: 'none' }
  | { readonly kind: 'image'; readonly id: ImageId }
  | { readonly kind: 'color'; readonly key: ColorKey }

/** One image in the site's library, as the app shows it. */
export type BackgroundImage = {
  readonly id: ImageId
  /** The library item's Title, or its file name without the extension when that is blank. */
  readonly title: string
  /** The full image, with `?v=<version>`. */
  readonly url: string
  /** A small copy (fits 160 px) for the board list, or {@link url} when there is none; with `?v=`. */
  readonly thumbUrl: string
  /** A web-sized copy (fits 640 px) for the picker, or {@link url} when there is none; with `?v=`. */
  readonly pickerUrl: string
  /** Who to credit for the image, `''` when blank. */
  readonly credit: string
  /** The full image's size in bytes. */
  readonly bytes: number
  /** The library item's version; any edit or replace raises it. */
  readonly version: number
}

/** No background: the board looks as it always has. */
export const NO_BACKGROUND: Background = { kind: 'none' }

const IMAGE = /^image:([1-9][0-9]*)$/
const COLOR = /^color:(.*)$/

const isColorKey = (key: string): key is ColorKey =>
  (COLOR_KEYS as readonly string[]).includes(key)

/**
 * A stored background. `''`, `null`, `undefined` and anything malformed (an
 * unknown tag, an unknown colour, an id that isn't a positive whole number)
 * read as none.
 */
export const parseBackground = (raw: string | null | undefined): Background => {
  if (raw === null || raw === undefined) return NO_BACKGROUND
  const image = IMAGE.exec(raw)
  if (image !== null) {
    const id = Number(image[1])
    return Number.isSafeInteger(id)
      ? { kind: 'image', id: ImageId(id) }
      : NO_BACKGROUND
  }
  const key = COLOR.exec(raw)?.[1]
  return key !== undefined && isColorKey(key)
    ? { kind: 'color', key }
    : NO_BACKGROUND
}

/** A background as a board stores it: none is `''`. {@link parseBackground} reads it back. */
export const formatBackground = (bg: Background): string => {
  switch (bg.kind) {
    case 'none':
      return ''
    case 'image':
      return `image:${bg.id}`
    case 'color':
      return `color:${bg.key}`
  }
}

/** Whether `a` and `b` are the same background. */
export const sameBackground = (a: Background, b: Background): boolean =>
  formatBackground(a) === formatBackground(b)

/** What to draw for a background. */
export type ResolvedBackground =
  | { readonly kind: 'none' }
  | { readonly kind: 'image'; readonly image: BackgroundImage }
  | { readonly kind: 'color'; readonly key: ColorKey }

/**
 * What to draw for `bg`: the image, the colour, or nothing. An image id that
 * isn't in `images` (removed, archived, or not loaded yet) draws nothing.
 */
export const resolveBackground = (
  bg: Background,
  images: readonly BackgroundImage[]
): ResolvedBackground => {
  if (bg.kind !== 'image') return bg
  const image = images.find((i) => i.id === bg.id)
  return image === undefined ? NO_BACKGROUND : { kind: 'image', image }
}

/** The file types the library makes small copies of, and so the only ones used. */
export const IMAGE_TYPES: readonly string[] = ['jpg', 'jpeg', 'png']

/** Whether a file of type `ext` (`JPG`, `png`…) is used, ignoring case. */
export const isImageType = (ext: string): boolean =>
  IMAGE_TYPES.includes(ext.trim().toLowerCase())

/** Images bigger than this many bytes (1 MiB) are marked as slow to load. */
export const LARGE_IMAGE_BYTES = 1024 * 1024

/** Whether `image` is big enough to mark as slow to load. */
export const isLarge = (image: BackgroundImage): boolean =>
  image.bytes > LARGE_IMAGE_BYTES

/**
 * An image's label: its `title` trimmed, or, when that is blank, `fileName`
 * without its extension (replacing a file in SharePoint clears its Title).
 */
export const imageTitle = (title: string, fileName: string): string => {
  const trimmed = title.trim()
  if (trimmed !== '') return trimmed
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

/**
 * `url` with `v=<version>` added to its query, so an image already on the page
 * changes as soon as the file's version does.
 */
export const withVersion = (url: string, version: number): string =>
  `${url}${url.includes('?') ? '&' : '?'}v=${version}`

/** Library order: by title, ignoring case, then by id. */
export const byImageTitle = (a: BackgroundImage, b: BackgroundImage): number =>
  a.title.localeCompare(b.title, undefined, { sensitivity: 'accent' }) ||
  a.id - b.id

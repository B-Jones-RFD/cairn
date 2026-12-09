/**
 * The cairn mark: three stacked rounded bars, widest at the bottom and sharing
 * a right edge, in a 100-unit box, as data. The one source for the artwork:
 * `markSvg` renders the icon files' SVGs from it and the app's `CairnMark`
 * component draws the same bars, and a test checks `public/favicon.svg` against `markSvg('favicon')`.
 *
 * The bars have no tile of their own: blue-600 on light, blue-400 on dark. The
 * home-screen icons put them, white and scaled down, on a blue-600 tile,
 * because launchers need a solid background.
 *
 * To change the artwork, change `MARK`, write `markSvg('favicon')` to
 * `public/favicon.svg` (and its copy in `setup/public/`), and re-render the
 * PNGs from `markSvg('tile')` and `markSvg('square')` and the ICO from the
 * bars in the light colour (`rsvg-convert` and ImageMagick). Icon files keep
 * fixed names, so a changed icon also needs new file names to get past
 * SharePoint's caching.
 *
 * @module
 */

/** One bar: a rectangle at (`x`, `y`) with corner radius `rx`. */
export type Bar = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly rx: number
}

/** The mark's shapes, colours and home-screen settings. */
export type Mark = {
  /** The width and height of the square `viewBox`. */
  readonly size: number
  /** The bars, bottom to top. */
  readonly bars: readonly Bar[]
  /** The bars' colour on light: blue-600, the app's `--primary`. Also the home-screen tile's colour. */
  readonly light: string
  /** The bars' colour on dark: Tailwind's blue-400. */
  readonly dark: string
  /** The home-screen icons: the bars, white, scaled and moved onto a blue-600 tile. */
  readonly home: {
    /** The rounded tile's corner radius. */
    readonly radius: number
    /** The bars' scale: small enough to sit inside the maskable safe zone. */
    readonly scale: number
    /** Where the scaled bars' box starts, so they sit centred on the tile. */
    readonly offset: { readonly x: number; readonly y: number }
    /** The bars' colour on the tile. */
    readonly fill: string
  }
}

/** The mark. */
export const MARK: Mark = {
  size: 100,
  bars: [
    { x: 10, y: 66, width: 80, height: 20, rx: 10 },
    { x: 32, y: 41, width: 58, height: 20, rx: 10 },
    { x: 54, y: 16, width: 36, height: 20, rx: 10 },
  ],
  light: '#155dfc',
  dark: '#51a2ff',
  home: { radius: 22, scale: 0.62, offset: { x: 19, y: 18.38 }, fill: '#fff' },
}

/**
 * Which SVG to render:
 *
 * - `'favicon'`: the bars alone, blue-600, switching to blue-400 under
 *   `prefers-color-scheme: dark` (a favicon follows the browser's theme);
 * - `'tile'`: white bars on a rounded blue-600 tile, for the manifest's "any"
 *   icons;
 * - `'square'`: white bars on a full-bleed blue-600 square, for iOS (which
 *   rounds it itself) and maskable launchers.
 */
export type MarkVariant = 'favicon' | 'tile' | 'square'

/** The bars as `<rect>` elements, with no fill of their own. */
const barsSvg = (): string =>
  MARK.bars
    .map(
      (b) =>
        `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="${b.rx}"/>`
    )
    .join('')

/**
 * The mark as a one-line SVG document with a trailing newline, exactly as
 * `public/favicon.svg` holds it for `'favicon'`.
 */
export const markSvg = (variant: MarkVariant): string => {
  const { size, light, dark, home } = MARK
  const open = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">`
  const close = '</svg>\n'
  if (variant === 'favicon')
    return `${open}<style>g{fill:${light}}@media (prefers-color-scheme:dark){g{fill:${dark}}}</style><g>${barsSvg()}</g>${close}`
  const rx = variant === 'tile' ? ` rx="${home.radius}"` : ''
  const { x, y } = home.offset
  return `${open}<rect width="${size}" height="${size}"${rx} fill="${light}"/><g fill="${home.fill}" transform="translate(${x} ${y}) scale(${home.scale})">${barsSvg()}</g>${close}`
}

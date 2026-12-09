/**
 * The cairn mark as inline SVG, drawn from the same bars as the favicon
 * (`src/brand/mark.ts`). Inline, so it costs no request and doesn't depend on
 * how SharePoint serves `.svg` files.
 *
 * @module
 */

import { cn } from 'cn'

import { MARK } from '@/brand/mark'

/**
 * The mark, placed just before a page's title. It fills with `currentColor`:
 * blue-600, or blue-400 under cairn's `dark` theme. Decorative
 * (`aria-hidden`): the title beside it names the page. `className` is merged
 * over the defaults, to size it (`size-7` by default, beside a `text-2xl`
 * heading) or align it.
 */
export function CairnMark({ className }: { className?: string }) {
  const { size, bars } = MARK
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      fill='currentColor'
      aria-hidden='true'
      focusable='false'
      className={cn(
        'size-7 shrink-0 text-blue-600 dark:text-blue-400',
        className
      )}
    >
      {bars.map((b) => (
        <rect
          key={b.y}
          x={b.x}
          y={b.y}
          width={b.width}
          height={b.height}
          rx={b.rx}
        />
      ))}
    </svg>
  )
}

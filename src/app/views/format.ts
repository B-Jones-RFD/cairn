/**
 * Small display helpers shared by the views.
 *
 * @module
 */

/** A `YYYY-MM-DD` date for people, such as "20 Mar 2026", in the browser's locale. */
export const showDate = (date: string): string => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

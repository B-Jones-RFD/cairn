/**
 * Small display helpers shared by the views.
 *
 * @module
 */

import { firstLast, type Member } from '../../domain/board.js'

/**
 * Whether the people search's `query` finds `person`: their name as
 * SharePoint gives it ("Ito, Dee"), as cairn shows it ("Dee Ito") or their
 * email contains it, ignoring case. A blank query finds everyone.
 */
export const matches = (person: Member, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return (
    q === '' ||
    person.name.toLowerCase().includes(q) ||
    firstLast(person).toLowerCase().includes(q) ||
    person.email.includes(q)
  )
}

/** A `YYYY-MM-DD` date for people, such as "20 Mar 2026", in the browser's locale. */
export const showDate = (date: string): string => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

import { cn } from 'cn'
import { CalendarIcon } from 'lucide-react'

import { showDate } from '@/app/views/format'
import { dueStatus, type Card, type DueStatus } from '@/domain/board'

/** The mark style for each due status: overdue red, due soon amber, otherwise plain. */
const MARK: Readonly<Record<DueStatus, string>> = {
  overdue:
    'rounded-md bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive',
  'due-soon':
    'rounded-md bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-700 dark:text-amber-400',
  later: 'text-muted-foreground',
  none: 'text-muted-foreground',
}

/** What a screen reader hears after the date, for the marked statuses. */
const SPOKEN: Readonly<Partial<Record<DueStatus, string>>> = {
  overdue: '(overdue)',
  'due-soon': '(due soon)',
}

/** The words the card dialog shows beside "Due date", and their colour, for the marked statuses. */
const LABEL: Readonly<
  Partial<
    Record<DueStatus, { readonly text: string; readonly className: string }>
  >
> = {
  overdue: { text: 'Overdue', className: 'text-destructive' },
  'due-soon': {
    text: 'Due soon',
    className: 'text-amber-700 dark:text-amber-400',
  },
}

/**
 * "Overdue" or "Due soon" for the card dialog's due date label, coloured as
 * {@link DueDate} marks it; nothing otherwise.
 */
export function DueLabel({ card, today }: { card: Card; today: string }) {
  const label = LABEL[dueStatus(card, today)]
  if (label === undefined) return null
  return (
    <span className={cn('text-xs font-normal', label.className)}>
      {label.text}
    </span>
  )
}

/**
 * A card's due date with a calendar icon, marked when it is overdue or due
 * soon (today or tomorrow). Nothing for a card with no due date.
 */
export function DueDate({ card, today }: { card: Card; today: string }) {
  if (card.due === null) return null
  const status = dueStatus(card, today)
  const spoken = SPOKEN[status]
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-xs', MARK[status])}
    >
      <CalendarIcon className='size-3' />
      {showDate(card.due)}
      {spoken === undefined ? null : <span className='sr-only'>{spoken}</span>}
    </span>
  )
}

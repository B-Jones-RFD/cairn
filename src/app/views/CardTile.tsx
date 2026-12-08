import type { Dispatch } from '@b-jones-rfd/tea-set'
import { CalendarIcon } from 'lucide-react'

import type { Msg } from '@/app/program'
import { showDate } from '@/app/views/format'
import { Initials } from '@/app/views/Initials'
import { isOverdue, type Card } from '@/domain/board'

/** A card on its list: title, due date (marked when overdue) and assignees. Click to open it. */
export function CardTile({
  card,
  today,
  dispatch,
}: {
  card: Card
  today: string
  dispatch: Dispatch<Msg>
}) {
  const overdue = isOverdue(card, today)
  return (
    <li>
      <button
        type='button'
        className='flex w-full flex-col gap-2 rounded-lg bg-card p-2 text-left text-sm shadow-xs ring-1 ring-foreground/10 hover:ring-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none'
        onClick={() => dispatch({ kind: 'CardOpened', card: card.id })}
      >
        <span>{card.title}</span>
        {card.due === null && card.assignees.length === 0 ? null : (
          <span className='flex items-center justify-between gap-2'>
            {card.due === null ? (
              <span />
            ) : (
              <span
                className={
                  overdue
                    ? 'inline-flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive'
                    : 'inline-flex items-center gap-1 text-xs text-muted-foreground'
                }
              >
                <CalendarIcon className='size-3' />
                {showDate(card.due)}
                {overdue ? <span className='sr-only'>(overdue)</span> : null}
              </span>
            )}
            <span className='flex -space-x-1'>
              {card.assignees.map((m) => (
                <Initials key={m.userId} member={m} />
              ))}
            </span>
          </span>
        )}
      </button>
    </li>
  )
}

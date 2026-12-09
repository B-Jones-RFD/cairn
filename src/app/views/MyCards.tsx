import type { Dispatch } from '@b-jones-rfd/tea-set'
import { ArrowLeftIcon } from 'lucide-react'

import { CairnMark } from '@/app/components/CairnMark'
import { Button } from '@/app/components/ui/button'
import type { MineScreen, Msg } from '@/app/program'
import { DueDate } from '@/app/views/DueDate'
import { groupByDue, type DueStatus } from '@/domain/board'

/** Each group's heading. */
const HEADING: Readonly<Record<DueStatus, string>> = {
  overdue: 'Overdue',
  'due-soon': 'Due soon',
  later: 'Later',
  none: 'No due date',
}

/**
 * My cards: the current user's cards on every unarchived board, in the
 * groups Overdue, Due soon, Later and No due date (empty ones hidden), each
 * card with its board and list. Clicking a card opens its board with the
 * card's dialog open.
 */
export function MyCards({
  model,
  dispatch,
}: {
  model: MineScreen
  dispatch: Dispatch<Msg>
}) {
  const { cards, today, busy } = model
  const groups = cards === null ? [] : groupByDue(cards, today)
  return (
    <div className='mx-auto flex w-full max-w-2xl flex-col gap-6'>
      <header className='flex items-center gap-3'>
        <Button
          variant='ghost'
          size='icon'
          aria-label='Back to boards'
          disabled={busy}
          onClick={() => dispatch({ kind: 'BackRequested' })}
        >
          <ArrowLeftIcon />
        </Button>
        <CairnMark className='size-7' />
        <h1 className='text-2xl font-semibold'>My cards</h1>
      </header>

      {cards === null ? (
        <p className='text-muted-foreground'>
          {busy ? 'Loading…' : 'Your cards couldn’t be loaded.'}
        </p>
      ) : groups.length === 0 ? (
        <p className='text-muted-foreground'>
          Nothing is assigned to you on any open board.
        </p>
      ) : (
        groups.map((group) => (
          <section key={group.status} className='flex flex-col gap-2'>
            <h2 className='text-sm font-semibold text-muted-foreground'>
              {HEADING[group.status]} ({group.cards.length})
            </h2>
            <ul className='flex flex-col gap-2'>
              {group.cards.map(({ board, list, card }) => (
                <li key={card.id}>
                  <button
                    type='button'
                    disabled={busy}
                    className='flex w-full items-center justify-between gap-4 rounded-lg border p-3 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50'
                    onClick={() =>
                      dispatch({
                        kind: 'CardOpenedFromMine',
                        boardId: board.id,
                        card: card.id,
                      })
                    }
                  >
                    <span className='flex min-w-0 flex-col'>
                      <span className='truncate font-medium'>{card.title}</span>
                      <span className='truncate text-xs text-muted-foreground'>
                        {board.title} · {list.title}
                      </span>
                    </span>
                    <DueDate card={card} today={today} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}

import type { Dispatch } from '@b-jones-rfd/tea-set'
import { ArrowLeftIcon } from 'lucide-react'

import { Button } from '@/app/components/ui/button'
import type { Msg } from '@/app/program'
import { TextForm } from '@/app/views/TextForm'
import { cardsInList, visibleLists, type BoardData } from '@/domain/board'

/** One board: its lists and cards, and adding either. */
export function BoardView({
  data,
  busy,
  dispatch,
}: {
  data: BoardData
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const { board } = data
  return (
    <div className='flex h-full flex-col gap-4'>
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
        <div className='min-w-0 flex-1'>
          <h1 className='truncate text-xl font-semibold'>{board.title}</h1>
          <p className='truncate text-xs text-muted-foreground'>
            {board.members.map((m) => m.name).join(', ')}
          </p>
        </div>
      </header>

      <div className='flex flex-1 items-start gap-4 overflow-x-auto pb-4'>
        {visibleLists(data).map((list) => (
          <section
            key={list.id}
            className='flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted p-3'
          >
            <h2 className='px-1 font-medium'>{list.title}</h2>
            <ul className='flex flex-col gap-2'>
              {cardsInList(data, list.id).map((card) => (
                <li
                  key={card.id}
                  className='rounded-lg bg-card p-2 text-sm shadow-xs ring-1 ring-foreground/10'
                >
                  {card.title}
                </li>
              ))}
            </ul>
            <TextForm
              placeholder='Card title'
              label='Add'
              disabled={busy}
              onSubmit={(title) =>
                dispatch({ kind: 'CardAdded', list: list.id, title })
              }
            />
          </section>
        ))}
        <section className='w-72 shrink-0 rounded-xl border border-dashed p-3'>
          <TextForm
            placeholder='List title'
            label='Add list'
            disabled={busy}
            onSubmit={(title) => dispatch({ kind: 'ListAdded', title })}
          />
        </section>
      </div>
    </div>
  )
}

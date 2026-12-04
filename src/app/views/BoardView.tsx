import type { Dispatch } from '@b-jones-rfd/tea-set'
import { ArrowLeftIcon, RefreshCwIcon } from 'lucide-react'

import { Button } from '@/app/components/ui/button'
import type { Msg } from '@/app/program'
import { TextForm } from '@/app/views/TextForm'
import { boardView } from '@/domain/board'
import type { SavedReplica } from '@/local/replica-store'
import type { SyncReport } from '@/sync/replica'

const syncSummary = (report: SyncReport | null): string => {
  if (report === null) return 'Not synced yet'
  const applied = report.devices.reduce((n, d) => n + d.applied, 0)
  const waiting = report.devices.filter((d) => d.status === 'waiting').length
  const parts = [
    `Last sync: ${applied} change${applied === 1 ? '' : 's'} from ${report.devices.length} other device${report.devices.length === 1 ? '' : 's'}`,
  ]
  if (waiting > 0) parts.push(`${waiting} still arriving`)
  return parts.join(', ')
}

/** One board: its lists and cards, adding either, and Sync now. */
export function BoardView({
  saved,
  report,
  busy,
  dispatch,
}: {
  saved: SavedReplica
  report: SyncReport | null
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const view = boardView(saved.replica.board)
  const members = view.members.filter((m) => m.active)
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
          <h1 className='truncate text-xl font-semibold'>
            {view.title || 'Untitled'}
          </h1>
          <p className='truncate text-xs text-muted-foreground'>
            {members.map((m) => m.name).join(', ')} · {syncSummary(report)}
          </p>
        </div>
        <Button
          variant='outline'
          disabled={busy}
          onClick={() => dispatch({ kind: 'SyncRequested' })}
        >
          <RefreshCwIcon className={busy ? 'animate-spin' : ''} />
          Sync now
        </Button>
      </header>

      <div className='flex flex-1 items-start gap-4 overflow-x-auto pb-4'>
        {view.lists.map((list) => (
          <section
            key={list.id}
            className='flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted p-3'
          >
            <h2 className='px-1 font-medium'>{list.title}</h2>
            <ul className='flex flex-col gap-2'>
              {list.cards.map((card) => (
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

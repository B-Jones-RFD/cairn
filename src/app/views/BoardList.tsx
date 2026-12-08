import type { Dispatch } from '@b-jones-rfd/tea-set'
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/app/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/app/components/ui/card'
import type { Msg } from '@/app/program'
import { TextForm } from '@/app/views/TextForm'
import type { Board, Member } from '@/domain/board'

/**
 * The unarchived boards, creating one, and an **Archived boards** section
 * (collapsed at first) to restore archived ones.
 */
export function BoardList({
  user,
  boards,
  busy,
  dispatch,
}: {
  user: Member
  boards: readonly Board[]
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const shown = boards.filter((b) => !b.archived)
  const archived = boards.filter((b) => b.archived)
  const [showArchived, setShowArchived] = useState(false)
  return (
    <div className='mx-auto flex w-full max-w-2xl flex-col gap-6'>
      <header className='flex items-baseline justify-between'>
        <h1 className='text-2xl font-semibold'>Boards</h1>
        <p className='text-sm text-muted-foreground'>
          {user.name} · {user.email}
        </p>
      </header>

      {shown.length === 0 ? (
        <p className='text-muted-foreground'>
          {busy ? 'Loading…' : 'No boards yet. Create one below.'}
        </p>
      ) : (
        <ul className='flex flex-col gap-2'>
          {shown.map((board) => (
            <li
              key={board.id}
              className='flex items-center justify-between gap-4 rounded-lg border p-3'
            >
              <div className='min-w-0'>
                <p className='font-medium'>{board.title}</p>
                {board.description === '' ? null : (
                  <p className='truncate text-xs text-muted-foreground'>
                    {board.description}
                  </p>
                )}
              </div>
              <Button
                disabled={busy}
                onClick={() =>
                  dispatch({ kind: 'OpenRequested', boardId: board.id })
                }
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Create a board</CardTitle>
          <CardDescription>You’ll be its first member.</CardDescription>
        </CardHeader>
        <CardContent>
          <TextForm
            placeholder='Board title'
            label='Create'
            disabled={busy}
            onSubmit={(title) => dispatch({ kind: 'CreateRequested', title })}
          />
        </CardContent>
      </Card>

      {archived.length === 0 ? null : (
        <section className='flex flex-col gap-2'>
          <Button
            variant='ghost'
            className='self-start'
            aria-expanded={showArchived}
            onClick={() => setShowArchived(!showArchived)}
          >
            {showArchived ? (
              <ChevronDownIcon data-icon='inline-start' />
            ) : (
              <ChevronRightIcon data-icon='inline-start' />
            )}
            Archived boards ({archived.length})
          </Button>
          {showArchived ? (
            <ul className='flex flex-col gap-2'>
              {archived.map((board) => (
                <li
                  key={board.id}
                  className='flex items-center justify-between gap-4 rounded-lg border border-dashed p-3'
                >
                  <p className='min-w-0 truncate text-muted-foreground'>
                    {board.title}
                  </p>
                  <Button
                    variant='secondary'
                    disabled={busy}
                    onClick={() =>
                      dispatch({ kind: 'BoardRestored', boardId: board.id })
                    }
                  >
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      )}
    </div>
  )
}

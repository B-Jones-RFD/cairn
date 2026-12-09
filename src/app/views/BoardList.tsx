import type { Dispatch } from '@b-jones-rfd/tea-set'
import { cn } from 'cn'
import { ChevronDownIcon, ChevronRightIcon, ListChecksIcon } from 'lucide-react'
import { useState } from 'react'

import { colorClass } from '@/app/backgrounds'
import { CairnMark } from '@/app/components/CairnMark'
import { Button } from '@/app/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/app/components/ui/card'
import type { Msg } from '@/app/program'
import type { BrowserTheme } from '@/app/theme-dom'
import { TextForm } from '@/app/views/TextForm'
import { ThemeToggle } from '@/app/views/ThemeToggle'
import {
  resolveBackground,
  type Background,
  type BackgroundImage,
} from '@/domain/background'
import { firstLast, type Board, type Member } from '@/domain/board'

/**
 * The unarchived boards, a **My cards** button with how many of your cards
 * are overdue or due soon ("3 due", left out when unknown or none), creating
 * a board, and an **Archived boards** section (collapsed at first) to restore
 * archived ones. The header shows the user's name and the theme button.
 * Every board row starts with a thumbnail of its background.
 */
export function BoardList({
  user,
  boards,
  images,
  due,
  busy,
  dispatch,
  theme,
}: {
  user: Member
  boards: readonly Board[]
  /** The site's background images, for the thumbnails. */
  images: readonly BackgroundImage[]
  /** Overdue and due-soon cards assigned to `user`, or `null` when unknown. */
  due: number | null
  busy: boolean
  dispatch: Dispatch<Msg>
  /** The theme, for the theme button. */
  theme: BrowserTheme
}) {
  const shown = boards.filter((b) => !b.archived)
  const archived = boards.filter((b) => b.archived)
  const [showArchived, setShowArchived] = useState(false)
  return (
    <div className='mx-auto flex w-full max-w-2xl flex-col gap-6'>
      <header className='flex items-baseline justify-between'>
        {/* Baseline-aligned through the heading, so the user line stays on its baseline. */}
        <div className='flex items-baseline gap-2'>
          <CairnMark className='size-7 self-center' />
          <h1 className='text-2xl font-semibold'>Boards</h1>
        </div>
        {/* Centred with each other; the name gives this group its baseline. */}
        <div className='flex items-center gap-1'>
          <p className='text-sm text-muted-foreground'>{firstLast(user)}</p>
          <ThemeToggle theme={theme} />
        </div>
      </header>

      <Button
        variant='outline'
        className='self-start'
        disabled={busy}
        onClick={() => dispatch({ kind: 'MyCardsOpened' })}
      >
        <ListChecksIcon data-icon='inline-start' />
        My cards
        {due === null || due === 0 ? null : (
          <span className='rounded-full bg-amber-500/15 px-2 text-xs font-medium text-amber-700 dark:text-amber-400'>
            {due} due
          </span>
        )}
      </Button>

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
              <div className='flex min-w-0 items-center gap-3'>
                <BoardThumb background={board.background} images={images} />
                <div className='min-w-0'>
                  <p className='font-medium'>{board.title}</p>
                  {board.description === '' ? null : (
                    <p className='truncate text-xs text-muted-foreground'>
                      {board.description}
                    </p>
                  )}
                </div>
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
                  <div className='flex min-w-0 items-center gap-3'>
                    <BoardThumb background={board.background} images={images} />
                    <p className='min-w-0 truncate text-muted-foreground'>
                      {board.title}
                    </p>
                  </div>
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

/**
 * A board's background, small: the image's small copy, the colour, or a
 * plain muted box for none, so rows stay aligned. Decorative.
 */
function BoardThumb({
  background,
  images,
}: {
  background: Background
  images: readonly BackgroundImage[]
}) {
  const shown = resolveBackground(background, images)
  return (
    <span
      aria-hidden
      className={cn(
        'block h-10 w-16 shrink-0 overflow-hidden rounded-md ring-1 ring-foreground/10',
        shown.kind === 'color'
          ? colorClass(shown.key)
          : shown.kind === 'none'
            ? 'bg-muted'
            : null
      )}
    >
      {shown.kind === 'image' ? (
        <img
          src={shown.image.thumbUrl}
          alt=''
          loading='lazy'
          decoding='async'
          className='size-full object-cover'
        />
      ) : null}
    </span>
  )
}

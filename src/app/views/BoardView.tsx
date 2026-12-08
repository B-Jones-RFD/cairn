import type { Dispatch } from '@b-jones-rfd/tea-set'
import {
  ArchiveIcon,
  ArrowLeftIcon,
  EllipsisIcon,
  UsersIcon,
} from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/app/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/app/components/ui/dropdown-menu'
import type { BoardScreen, Msg } from '@/app/program'
import { ArchiveBoardDialog } from '@/app/views/ArchiveBoardDialog'
import { ArchivedPanel } from '@/app/views/ArchivedPanel'
import { CardDialog } from '@/app/views/CardDialog'
import { CardTile } from '@/app/views/CardTile'
import { InlineText } from '@/app/views/InlineText'
import { MembersDialog } from '@/app/views/MembersDialog'
import { TextForm } from '@/app/views/TextForm'
import { cardsInList, visibleLists, type CardList } from '@/domain/board'

/**
 * One board: its header (title, description, members, archived items,
 * archiving the board), its lists and cards, and whichever dialog is open.
 */
export function BoardView({
  model,
  dispatch,
}: {
  model: BoardScreen
  dispatch: Dispatch<Msg>
}) {
  const { data, busy, today } = model
  const { board } = data
  const saving = model.saving.length > 0
  const [confirming, setConfirming] = useState(false)
  const openCard =
    model.openCard === null
      ? undefined
      : data.cards.find((c) => c.id === model.openCard)

  return (
    <div className='flex h-full flex-col gap-4'>
      <header className='flex items-start gap-3'>
        <Button
          variant='ghost'
          size='icon'
          aria-label='Back to boards'
          disabled={busy || saving}
          onClick={() => dispatch({ kind: 'BackRequested' })}
        >
          <ArrowLeftIcon />
        </Button>
        <div className='flex min-w-0 flex-1 flex-col items-start gap-0.5'>
          <InlineText
            value={board.title}
            label='Board title'
            disabled={busy}
            className='text-xl font-semibold'
            onSave={(title) =>
              dispatch({ kind: 'BoardEdited', patch: { title } })
            }
          />
          <InlineText
            value={board.description}
            label='Board description'
            placeholder='Add a description'
            disabled={busy}
            className='text-sm text-muted-foreground'
            onSave={(description) =>
              dispatch({ kind: 'BoardEdited', patch: { description } })
            }
          />
        </div>
        <div className='flex items-center gap-1'>
          <Button
            variant='outline'
            onClick={() => dispatch({ kind: 'PanelOpened', panel: 'members' })}
          >
            <UsersIcon data-icon='inline-start' />
            Members ({board.members.length})
          </Button>
          <Button
            variant='outline'
            onClick={() => dispatch({ kind: 'PanelOpened', panel: 'archived' })}
          >
            <ArchiveIcon data-icon='inline-start' />
            Archived
          </Button>
          <Button
            variant='destructive'
            disabled={busy || saving}
            onClick={() => setConfirming(true)}
          >
            Archive board
          </Button>
        </div>
      </header>

      <div className='flex flex-1 items-start gap-4 overflow-x-auto pb-4'>
        {visibleLists(data).map((list) => (
          <section
            key={list.id}
            className='flex w-72 shrink-0 flex-col gap-2 rounded-xl bg-muted p-3'
          >
            <ListHeader list={list} busy={busy} dispatch={dispatch} />
            <ul className='flex flex-col gap-2'>
              {cardsInList(data, list.id).map((card) => (
                <CardTile
                  key={card.id}
                  card={card}
                  today={today}
                  dispatch={dispatch}
                />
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

      {openCard === undefined ? null : (
        <CardDialog
          data={data}
          card={openCard}
          today={today}
          busy={busy}
          dispatch={dispatch}
        />
      )}
      {model.panel === 'members' ? (
        <MembersDialog
          board={board}
          siteUsers={model.siteUsers}
          busy={busy}
          dispatch={dispatch}
        />
      ) : null}
      {model.panel === 'archived' ? (
        <ArchivedPanel data={data} busy={busy} dispatch={dispatch} />
      ) : null}
      {confirming ? (
        <ArchiveBoardDialog
          title={board.title}
          busy={busy || saving}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            dispatch({ kind: 'BoardArchived' })
          }}
        />
      ) : null}
    </div>
  )
}

/** A list's title (click to edit) and its menu. */
function ListHeader({
  list,
  busy,
  dispatch,
}: {
  list: CardList
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  return (
    <div className='flex items-center gap-1'>
      <div className='min-w-0 flex-1'>
        <InlineText
          value={list.title}
          label='List title'
          disabled={busy}
          className='font-medium'
          onSave={(title) =>
            dispatch({ kind: 'ListEdited', list: list.id, patch: { title } })
          }
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant='ghost'
              size='icon-sm'
              aria-label={`Actions for ${list.title}`}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem
            variant='destructive'
            disabled={busy}
            onClick={() =>
              dispatch({
                kind: 'ListEdited',
                list: list.id,
                patch: { archived: true },
              })
            }
          >
            <ArchiveIcon />
            Archive list
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

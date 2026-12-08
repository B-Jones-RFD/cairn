import type { Dispatch } from '@b-jones-rfd/tea-set'
import { ArchiveIcon } from 'lucide-react'

import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import type { Msg } from '@/app/program'
import { SavedText } from '@/app/views/SavedText'
import {
  isOverdue,
  visibleLists,
  type BoardData,
  type Card,
  type Member,
} from '@/domain/board'
import type { CardPatch } from '@/store/board-store.port'

const selectClass =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30'

/**
 * The open card. Each field saves on its own, as one `CardEdited` with only
 * that field: text when you leave it (or press Enter on the title), pickers
 * when they change. It shows the card from the model, so a saved edit shows
 * the store's version, and a poll's: if someone else archives the card, it
 * stays open, marked archived.
 */
export function CardDialog({
  data,
  card,
  today,
  busy,
  dispatch,
}: {
  data: BoardData
  card: Card
  today: string
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const edit = (patch: CardPatch) =>
    dispatch({ kind: 'CardEdited', card: card.id, patch })
  const list = data.lists.find((l) => l.id === card.listId)
  const archived = card.archived || list?.archived !== false
  const assigned = new Set(card.assignees.map((m) => m.userId))
  // Members, then anyone still assigned who is no longer a member, so they
  // can be unassigned.
  const people: readonly Member[] = [
    ...data.board.members,
    ...card.assignees.filter(
      (a) => !data.board.members.some((m) => m.userId === a.userId)
    ),
  ]
  const toggle = (person: Member) =>
    edit({
      assignees: assigned.has(person.userId)
        ? card.assignees.filter((m) => m.userId !== person.userId)
        : [...card.assignees, person],
    })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dispatch({ kind: 'CardClosed' })
      }}
    >
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>Card</DialogTitle>
          <DialogDescription>
            In <strong>{list?.title ?? 'an unknown list'}</strong>. Changes save
            as you make them.
            {archived
              ? ' This card is archived; restore it from the Archived panel.'
              : null}
          </DialogDescription>
        </DialogHeader>

        <div className='flex flex-col gap-1.5'>
          <Label>Title</Label>
          <SavedText
            value={card.title}
            label='Title'
            disabled={busy}
            onSave={(title) => edit({ title })}
          />
        </div>

        <div className='flex flex-col gap-1.5'>
          <Label>Description</Label>
          <SavedText
            value={card.description}
            label='Description'
            placeholder='Add more detail…'
            multiline
            disabled={busy}
            onSave={(description) => edit({ description })}
          />
        </div>

        <fieldset className='flex flex-col gap-1.5'>
          <legend className='mb-1.5 text-sm font-medium'>Assignees</legend>
          {people.length === 0 ? (
            <p className='text-muted-foreground'>The board has no members.</p>
          ) : (
            <ul className='flex flex-col gap-1'>
              {people.map((person) => (
                <li key={person.userId}>
                  <label className='flex items-center gap-2'>
                    <input
                      type='checkbox'
                      className='size-4 accent-primary'
                      checked={assigned.has(person.userId)}
                      disabled={busy}
                      onChange={() => toggle(person)}
                    />
                    {person.name}
                    <span className='text-xs text-muted-foreground'>
                      {person.email}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <div className='grid grid-cols-2 gap-3'>
          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='card-due'>
              Due date
              {isOverdue(card, today) ? (
                <span className='text-xs font-normal text-destructive'>
                  Overdue
                </span>
              ) : null}
            </Label>
            <div className='flex gap-1'>
              <Input
                id='card-due'
                type='date'
                value={card.due ?? ''}
                disabled={busy}
                onChange={(e) => {
                  const due = e.target.value === '' ? null : e.target.value
                  if (due !== card.due) edit({ due })
                }}
              />
              {card.due === null ? null : (
                <Button
                  variant='ghost'
                  disabled={busy}
                  onClick={() => edit({ due: null })}
                >
                  Clear
                </Button>
              )}
            </div>
          </div>

          <div className='flex flex-col gap-1.5'>
            <Label htmlFor='card-list'>Move to list</Label>
            <select
              id='card-list'
              className={selectClass}
              value={card.listId}
              disabled={busy}
              onChange={(e) => {
                const target = visibleLists(data).find(
                  (l) => String(l.id) === e.target.value
                )
                if (target !== undefined) edit({ listId: target.id })
              }}
            >
              {visibleLists(data).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant='destructive'
            disabled={busy || card.archived}
            onClick={() => edit({ archived: true })}
          >
            <ArchiveIcon data-icon='inline-start' />
            Archive card
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

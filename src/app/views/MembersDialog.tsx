import type { Dispatch } from '@b-jones-rfd/tea-set'
import { useState } from 'react'

import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { Input } from '@/app/components/ui/input'
import type { Msg } from '@/app/program'
import { Initials } from '@/app/views/Initials'
import { assignedCount, type BoardData, type Member } from '@/domain/board'

/** The most search results shown at once. */
const SHOWN = 20

/** Whether `person`'s name or email contains `query`, ignoring case. */
const matches = (person: Member, query: string): boolean => {
  const q = query.trim().toLowerCase()
  return (
    q === '' ||
    person.name.toLowerCase().includes(q) ||
    person.email.includes(q)
  )
}

/** "1 card" or "3 cards". */
const cardCount = (n: number): string => (n === 1 ? '1 card' : `${n} cards`)

/**
 * The board's members, and adding people from the site's users. The site's
 * users load the first time this opens on a board; search filters them here.
 * Removing a member unassigns them from the board's cards: when they have
 * any, the dialog asks first (`removing`, the member waiting for that
 * answer). The last member can't be removed.
 */
export function MembersDialog({
  data,
  removing,
  siteUsers,
  busy,
  dispatch,
}: {
  data: BoardData
  removing: Member | null
  siteUsers: readonly Member[] | 'loading' | null
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const { board } = data
  const [query, setQuery] = useState('')
  const isMember = (person: Member) =>
    board.members.some((m) => m.userId === person.userId)
  const setMembers = (members: readonly Member[]) =>
    dispatch({ kind: 'BoardEdited', patch: { members } })
  const last = board.members.length <= 1

  const candidates =
    siteUsers === null || siteUsers === 'loading'
      ? []
      : siteUsers.filter((u) => !isMember(u) && matches(u, query))

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dispatch({ kind: 'PanelClosed' })
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>Members</DialogTitle>
          <DialogDescription>
            Members can be assigned to cards. Removing a member unassigns them
            from this board’s cards. A board keeps at least one member.
          </DialogDescription>
        </DialogHeader>

        <ul className='flex flex-col gap-1'>
          {board.members.map((m) =>
            removing?.userId === m.userId ? (
              <li
                key={m.userId}
                role='alert'
                className='flex flex-col gap-2 rounded-md border p-2'
              >
                <span>
                  Removing {m.name} will unassign them from{' '}
                  {cardCount(assignedCount(data, m))}.
                </span>
                <span className='flex justify-end gap-2'>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => dispatch({ kind: 'MemberRemoveCancelled' })}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant='destructive'
                    size='sm'
                    disabled={busy || last}
                    onClick={() => dispatch({ kind: 'MemberRemoveConfirmed' })}
                  >
                    Remove
                  </Button>
                </span>
              </li>
            ) : (
              <li key={m.userId} className='flex items-center gap-2'>
                <Initials member={m} />
                <span className='min-w-0 flex-1 truncate'>
                  {m.name}{' '}
                  <span className='text-xs text-muted-foreground'>
                    {m.email}
                  </span>
                </span>
                <Button
                  variant='ghost'
                  size='sm'
                  disabled={busy || last}
                  title={last ? 'A board needs at least one member' : undefined}
                  onClick={() =>
                    dispatch({ kind: 'MemberRemoveRequested', member: m })
                  }
                >
                  Remove
                </Button>
              </li>
            )
          )}
        </ul>

        <div className='flex flex-col gap-2 border-t pt-3'>
          <Input
            value={query}
            placeholder='Search people by name or email'
            aria-label='Search people'
            onChange={(e) => setQuery(e.target.value)}
          />
          {siteUsers === 'loading' ? (
            <p className='text-muted-foreground'>Loading people…</p>
          ) : siteUsers === null ? (
            <p className='text-muted-foreground'>
              Couldn’t load the site’s people.{' '}
              <Button
                variant='link'
                className='h-auto p-0'
                onClick={() =>
                  dispatch({ kind: 'PanelOpened', panel: 'members' })
                }
              >
                Try again
              </Button>
            </p>
          ) : candidates.length === 0 ? (
            <p className='text-muted-foreground'>No one else matches.</p>
          ) : (
            <ul className='flex max-h-64 flex-col gap-1 overflow-y-auto'>
              {candidates.slice(0, SHOWN).map((u) => (
                <li key={u.userId} className='flex items-center gap-2'>
                  <span className='min-w-0 flex-1 truncate'>
                    {u.name}{' '}
                    <span className='text-xs text-muted-foreground'>
                      {u.email}
                    </span>
                  </span>
                  <Button
                    variant='secondary'
                    size='sm'
                    disabled={busy}
                    onClick={() => setMembers([...board.members, u])}
                  >
                    Add
                  </Button>
                </li>
              ))}
              {candidates.length > SHOWN ? (
                <li className='text-xs text-muted-foreground'>
                  {candidates.length - SHOWN} more: refine the search.
                </li>
              ) : null}
            </ul>
          )}
          <p className='text-xs text-muted-foreground'>
            Only people who have visited this SharePoint site are listed.
            Someone with access through a group appears once they’ve opened the
            site.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}

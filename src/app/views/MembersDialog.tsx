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
import type { Board, Member } from '@/domain/board'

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

/**
 * The board's members, and adding people from the site's users. The site's
 * users load the first time this opens on a board; search filters them here.
 */
export function MembersDialog({
  board,
  siteUsers,
  busy,
  dispatch,
}: {
  board: Board
  siteUsers: readonly Member[] | 'loading' | null
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const [query, setQuery] = useState('')
  const isMember = (person: Member) =>
    board.members.some((m) => m.userId === person.userId)
  const setMembers = (members: readonly Member[]) =>
    dispatch({ kind: 'BoardEdited', patch: { members } })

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
            Members can be assigned to cards. Removing a member doesn’t unassign
            them.
          </DialogDescription>
        </DialogHeader>

        <ul className='flex flex-col gap-1'>
          {board.members.map((m) => (
            <li key={m.userId} className='flex items-center gap-2'>
              <Initials member={m} />
              <span className='min-w-0 flex-1 truncate'>
                {m.name}{' '}
                <span className='text-xs text-muted-foreground'>{m.email}</span>
              </span>
              <Button
                variant='ghost'
                size='sm'
                disabled={busy}
                onClick={() =>
                  setMembers(board.members.filter((x) => x.userId !== m.userId))
                }
              >
                Remove
              </Button>
            </li>
          ))}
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

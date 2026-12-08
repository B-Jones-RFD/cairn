import type { Dispatch } from '@b-jones-rfd/tea-set'

import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import type { Msg } from '@/app/program'
import { archivedCards, archivedLists, type BoardData } from '@/domain/board'

/**
 * The board's archived lists and cards, with **Restore**. A card whose list is
 * archived can't be restored until the list is.
 */
export function ArchivedPanel({
  data,
  busy,
  dispatch,
}: {
  data: BoardData
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const lists = archivedLists(data)
  const groups = archivedCards(data)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dispatch({ kind: 'PanelClosed' })
      }}
    >
      <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>Archived</DialogTitle>
          <DialogDescription>
            Restoring a list brings back its cards that aren’t archived
            themselves.
          </DialogDescription>
        </DialogHeader>

        <section className='flex flex-col gap-2'>
          <h3 className='font-medium'>Lists</h3>
          {lists.length === 0 ? (
            <p className='text-muted-foreground'>No archived lists.</p>
          ) : (
            <ul className='flex flex-col gap-1'>
              {lists.map((l) => (
                <li key={l.id} className='flex items-center gap-2'>
                  <span className='min-w-0 flex-1 truncate'>{l.title}</span>
                  <Button
                    variant='secondary'
                    size='sm'
                    disabled={busy}
                    onClick={() =>
                      dispatch({
                        kind: 'ListEdited',
                        list: l.id,
                        patch: { archived: false },
                      })
                    }
                  >
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className='flex flex-col gap-2'>
          <h3 className='font-medium'>Cards</h3>
          {groups.length === 0 ? (
            <p className='text-muted-foreground'>No archived cards.</p>
          ) : (
            groups.map(({ list, cards }) => (
              <div key={list.id} className='flex flex-col gap-1'>
                <p className='text-xs text-muted-foreground'>
                  In {list.title}
                  {list.archived ? ' (archived): restore the list first' : ''}
                </p>
                <ul className='flex flex-col gap-1'>
                  {cards.map((c) => (
                    <li key={c.id} className='flex items-center gap-2'>
                      <span className='min-w-0 flex-1 truncate'>{c.title}</span>
                      <Button
                        variant='secondary'
                        size='sm'
                        disabled={busy || list.archived}
                        title={
                          list.archived ? 'Restore the list first' : undefined
                        }
                        onClick={() =>
                          dispatch({
                            kind: 'CardEdited',
                            card: c.id,
                            patch: { archived: false },
                          })
                        }
                      >
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </DialogContent>
    </Dialog>
  )
}

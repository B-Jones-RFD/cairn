import type { Dispatch } from '@b-jones-rfd/tea-set'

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
import type { SetupReport } from '@/sharepoint/setup'
import { canConfirmDelete, type Model, type Msg } from '@/setup/program'
import { countText } from '@/setup/views/ListReport'

/**
 * Confirms sending the lists and the library to the recycle bin. Names each
 * one with its item (or file) count; the confirm button stays disabled until
 * the site title is typed.
 */
export function DeleteDialog({
  model,
  report,
  dispatch,
}: {
  model: Model
  report: SetupReport
  dispatch: Dispatch<Msg>
}) {
  const present = report.lists.filter((l) => l.state === 'present')
  return (
    <Dialog
      open={model.confirm !== null}
      onOpenChange={(open) => {
        if (!open) dispatch({ kind: 'DeleteCancelled' })
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete cairn’s lists and library?</DialogTitle>
          <DialogDescription>
            These lists and the backgrounds library, with every board, list,
            card and image in them, go to the site’s recycle bin:
          </DialogDescription>
        </DialogHeader>
        <ul className='list-disc pl-5'>
          {present.map((l) => (
            <li key={l.key}>
              {l.title} · {l.state === 'present' ? countText(l) : ''}
            </li>
          ))}
        </ul>
        <form
          className='flex flex-col gap-2'
          onSubmit={(e) => {
            e.preventDefault()
            dispatch({ kind: 'DeleteConfirmed' })
          }}
        >
          <Label htmlFor='confirm-title'>
            Type the site title, {report.web.title}, to confirm
          </Label>
          <Input
            id='confirm-title'
            autoComplete='off'
            value={model.confirm?.typed ?? ''}
            onChange={(e) =>
              dispatch({ kind: 'DeleteTyped', text: e.target.value })
            }
          />
          <DialogFooter className='mt-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => dispatch({ kind: 'DeleteCancelled' })}
            >
              Cancel
            </Button>
            <Button
              type='submit'
              variant='destructive'
              disabled={!canConfirmDelete(model)}
            >
              Delete lists
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

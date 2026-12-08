import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'

/** Asks before archiving a board. `onConfirm` archives it; closing cancels. */
export function ArchiveBoardDialog({
  title,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string
  busy: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive “{title}”?</DialogTitle>
          <DialogDescription>
            It leaves the board list. You can restore it from{' '}
            <strong>Archived boards</strong>.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant='outline' />}>
            Cancel
          </DialogClose>
          <Button variant='destructive' disabled={busy} onClick={onConfirm}>
            Archive board
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

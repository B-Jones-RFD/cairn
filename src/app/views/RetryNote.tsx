import { retrying } from '@/app/subs'

/**
 * A small note while polls keep failing: "Can't reach SharePoint, retrying".
 * It goes away when a poll succeeds.
 */
export function RetryNote({ failures }: { failures: number }) {
  if (!retrying(failures)) return null
  return (
    <p role='status' className='mb-2 text-xs text-muted-foreground'>
      Can’t reach SharePoint, retrying
    </p>
  )
}

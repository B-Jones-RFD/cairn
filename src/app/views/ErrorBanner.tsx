import type { Dispatch } from '@b-jones-rfd/tea-set'
import { XIcon } from 'lucide-react'

import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/app/components/ui/alert'
import { Button } from '@/app/components/ui/button'
import { describeError, type AppError } from '@/app/errors'
import type { Msg } from '@/app/program'

/** The current error, if any, with a dismiss button. */
export function ErrorBanner({
  error,
  dispatch,
}: {
  error: AppError | null
  dispatch: Dispatch<Msg>
}) {
  if (error === null) return null
  return (
    <Alert variant='destructive' className='mb-4'>
      <AlertTitle>Something went wrong</AlertTitle>
      <AlertDescription>{describeError(error)}</AlertDescription>
      <AlertAction>
        <Button
          variant='ghost'
          size='icon-sm'
          aria-label='Dismiss'
          onClick={() => dispatch({ kind: 'ErrorDismissed' })}
        >
          <XIcon />
        </Button>
      </AlertAction>
    </Alert>
  )
}

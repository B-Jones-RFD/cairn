import type { Dispatch } from '@b-jones-rfd/tea-set'

import { Button } from '@/app/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/app/components/ui/card'
import type { Msg } from '@/app/program'
import { TextForm } from '@/app/views/TextForm'
import type { Profile } from '@/local/profile'
import type { SavedBoard } from '@/local/replica-store'

/** The saved boards, and creating or joining one. */
export function BoardList({
  profile,
  boards,
  busy,
  dispatch,
}: {
  profile: Profile
  boards: readonly SavedBoard[]
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  return (
    <div className='mx-auto flex w-full max-w-2xl flex-col gap-6'>
      <header className='flex items-baseline justify-between'>
        <h1 className='text-2xl font-semibold'>Boards</h1>
        <p className='text-sm text-muted-foreground'>
          {profile.name} · {profile.member}
        </p>
      </header>

      {boards.length === 0 ? (
        <p className='text-muted-foreground'>
          {busy ? 'Loading…' : 'No boards yet. Create one or join one below.'}
        </p>
      ) : (
        <ul className='flex flex-col gap-2'>
          {boards.map((board) => (
            <li
              key={board.boardId}
              className='flex items-center justify-between gap-4 rounded-lg border p-3'
            >
              <div className='min-w-0'>
                <p className='font-medium'>{board.title ?? 'Untitled'}</p>
                <p className='truncate text-xs text-muted-foreground'>
                  {board.folder}
                </p>
              </div>
              <Button
                disabled={busy}
                onClick={() =>
                  dispatch({ kind: 'OpenRequested', boardId: board.boardId })
                }
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className='grid gap-4 sm:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle>Create a board</CardTitle>
            <CardDescription>
              Pick an empty folder that everyone on the board can reach, such as
              a shared OneDrive folder.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <TextForm
              placeholder='Board title'
              label='Choose folder…'
              disabled={busy}
              onSubmit={(title) => dispatch({ kind: 'CreateRequested', title })}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Join a board</CardTitle>
            <CardDescription>
              Pick the shared folder someone else created the board in.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              variant='secondary'
              disabled={busy}
              onClick={() => dispatch({ kind: 'JoinRequested' })}
            >
              Choose folder…
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

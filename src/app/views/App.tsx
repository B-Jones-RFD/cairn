import type { Dispatch } from '@b-jones-rfd/tea-set'

import type { Model, Msg } from '@/app/program'
import { BoardList } from '@/app/views/BoardList'
import { BoardView } from '@/app/views/BoardView'
import { ErrorBanner } from '@/app/views/ErrorBanner'
import { ProfileSetup } from '@/app/views/ProfileSetup'

/** The whole window: the error banner over the current screen. */
export function App({
  model,
  dispatch,
}: {
  model: Model
  dispatch: Dispatch<Msg>
}) {
  return (
    <main className='flex h-screen flex-col p-6'>
      <ErrorBanner error={model.error} dispatch={dispatch} />
      {model.screen === 'loading' ? (
        <p className='text-muted-foreground'>Loading…</p>
      ) : model.screen === 'profile' ? (
        <ProfileSetup busy={model.busy} dispatch={dispatch} />
      ) : model.screen === 'boards' ? (
        <BoardList
          profile={model.profile}
          boards={model.boards}
          busy={model.busy}
          dispatch={dispatch}
        />
      ) : (
        <BoardView
          saved={model.saved}
          report={model.report}
          busy={model.busy}
          dispatch={dispatch}
        />
      )}
    </main>
  )
}

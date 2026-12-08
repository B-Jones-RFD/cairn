import type { Dispatch } from '@b-jones-rfd/tea-set'

import type { Model, Msg } from '@/app/program'
import { BoardList } from '@/app/views/BoardList'
import { BoardView } from '@/app/views/BoardView'
import { ErrorBanner } from '@/app/views/ErrorBanner'
import { MyCards } from '@/app/views/MyCards'
import { RetryNote } from '@/app/views/RetryNote'

/** The whole page: the error banner and the retry note over the current screen. */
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
      {model.screen === 'loading' ? null : (
        <RetryNote failures={model.failures} />
      )}
      {model.screen === 'loading' ? (
        <p className='text-muted-foreground'>Loading…</p>
      ) : model.screen === 'boards' ? (
        <BoardList
          user={model.user}
          boards={model.boards}
          due={model.due}
          busy={model.busy}
          dispatch={dispatch}
        />
      ) : model.screen === 'mine' ? (
        <MyCards model={model} dispatch={dispatch} />
      ) : (
        <BoardView model={model} dispatch={dispatch} />
      )}
    </main>
  )
}

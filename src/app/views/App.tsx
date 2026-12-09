import type { Dispatch } from '@b-jones-rfd/tea-set'
import { lazy, Suspense } from 'react'

import type { Model, Msg } from '@/app/program'
import type { BrowserTheme } from '@/app/theme-dom'
import { BoardList } from '@/app/views/BoardList'
import { ChunkBoundary } from '@/app/views/ChunkBoundary'
import { ErrorBanner } from '@/app/views/ErrorBanner'
import { RetryNote } from '@/app/views/RetryNote'

// The board screen (with dnd-kit) and My cards load on first use, so the board
// list doesn't wait for code it doesn't need.
const BoardView = lazy(() =>
  import('@/app/views/BoardView').then((m) => ({ default: m.BoardView }))
)
const MyCards = lazy(() =>
  import('@/app/views/MyCards').then((m) => ({ default: m.MyCards }))
)

const loading = <p className='text-muted-foreground'>Loading…</p>

/** The whole page: the error banner and the retry note over the current screen. */
export function App({
  model,
  dispatch,
  theme,
  libraryUrl,
}: {
  model: Model
  dispatch: Dispatch<Msg>
  /** The theme, for the board list's theme button. */
  theme: BrowserTheme
  /** The backgrounds library's page in SharePoint, for the background dialog. */
  libraryUrl: string
}) {
  return (
    <main className='flex h-screen flex-col p-6'>
      <ErrorBanner error={model.error} dispatch={dispatch} />
      {model.screen === 'loading' ? null : (
        <RetryNote failures={model.failures} />
      )}
      {model.screen === 'loading' ? (
        loading
      ) : model.screen === 'boards' ? (
        <BoardList
          user={model.user}
          boards={model.boards}
          images={model.images ?? []}
          due={model.due}
          busy={model.busy}
          dispatch={dispatch}
          theme={theme}
        />
      ) : (
        <ChunkBoundary>
          <Suspense fallback={loading}>
            {model.screen === 'mine' ? (
              <MyCards model={model} dispatch={dispatch} />
            ) : (
              <BoardView
                model={model}
                libraryUrl={libraryUrl}
                dispatch={dispatch}
              />
            )}
          </Suspense>
        </ChunkBoundary>
      )}
    </main>
  )
}

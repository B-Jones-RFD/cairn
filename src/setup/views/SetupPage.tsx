import type { Dispatch } from '@b-jones-rfd/tea-set'

import { CairnMark } from '@/app/components/CairnMark'
import { Button } from '@/app/components/ui/button'
import { describeStep } from '@/sharepoint/setup'
import { canCreate, canDelete, type Model, type Msg } from '@/setup/program'
import { DeleteDialog } from '@/setup/views/DeleteDialog'
import { ErrorBanner } from '@/setup/views/ErrorBanner'
import { ListReport } from '@/setup/views/ListReport'

/** The whole page: the site, the report, the actions and the last run's log. */
export function SetupPage({
  model,
  dispatch,
}: {
  model: Model
  dispatch: Dispatch<Msg>
}) {
  const { report } = model
  return (
    <main className='mx-auto flex w-full max-w-3xl flex-col gap-6 p-6'>
      <header className='flex flex-col gap-1'>
        <div className='flex items-center gap-2'>
          <CairnMark className='size-7' />
          <h1 className='text-2xl font-semibold'>cairn setup</h1>
        </div>
        {model.web === null ? null : (
          <p className='text-sm text-muted-foreground'>
            {model.web.title} · {model.web.url}
          </p>
        )}
      </header>

      <ErrorBanner error={model.error} dispatch={dispatch} />

      {report === null ? (
        <p className='text-muted-foreground'>
          {model.busy ? 'Checking the site…' : 'The site hasn’t been checked.'}
        </p>
      ) : (
        <>
          <section className='flex flex-col gap-1 text-sm'>
            <p>
              {report.complete
                ? 'cairn is set up on this site.'
                : 'cairn isn’t fully set up on this site.'}
            </p>
            <p className='text-muted-foreground'>
              {report.canManageLists
                ? 'You can create and delete lists and libraries here.'
                : 'You can’t create or delete lists and libraries here; ask a site owner.'}
            </p>
          </section>

          <div className='flex flex-wrap gap-2'>
            <Button
              disabled={!canCreate(model)}
              onClick={() => dispatch({ kind: 'CreateRequested' })}
            >
              Create missing
            </Button>
            <Button
              variant='outline'
              disabled={model.busy}
              onClick={() => dispatch({ kind: 'CheckRequested' })}
            >
              Check again
            </Button>
            <Button
              variant='destructive'
              disabled={!canDelete(model)}
              onClick={() => dispatch({ kind: 'DeleteOpened' })}
            >
              Delete lists
            </Button>
            {model.busy ? (
              <span className='self-center text-sm text-muted-foreground'>
                Working…
              </span>
            ) : null}
          </div>

          <div className='flex flex-col gap-4'>
            {report.lists.map((list) => (
              <ListReport key={list.key} list={list} />
            ))}
          </div>

          <DeleteDialog model={model} report={report} dispatch={dispatch} />
        </>
      )}

      {report === null && !model.busy ? (
        <div>
          <Button
            variant='outline'
            onClick={() => dispatch({ kind: 'CheckRequested' })}
          >
            Try again
          </Button>
        </div>
      ) : null}

      {model.steps.length === 0 ? null : (
        <section className='flex flex-col gap-1'>
          <h2 className='text-sm font-medium'>Last run</h2>
          <ol className='list-decimal pl-5 text-sm text-muted-foreground'>
            {model.steps.map((step, i) => (
              <li key={i}>{describeStep(step)}</li>
            ))}
          </ol>
        </section>
      )}
    </main>
  )
}

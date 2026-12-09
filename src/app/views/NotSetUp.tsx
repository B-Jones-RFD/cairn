/**
 * What the app shows when it starts on a site whose cairn lists don't exist:
 * which lists are missing and a link to the setup page, which is deployed
 * beside the app (`SiteAssets/cairn-setup`).
 *
 * @module
 */

import { CairnMark } from '@/app/components/CairnMark'

/** The not-set-up screen. `setupHref` is the setup page's address. */
export function NotSetUp({
  missing,
  setupHref,
}: {
  missing: readonly string[]
  setupHref: string
}) {
  return (
    <main className='mx-auto flex max-w-xl flex-col gap-4 p-6'>
      <div className='flex items-center gap-2'>
        <CairnMark className='size-6' />
        <h1 className='text-xl font-semibold'>
          cairn isn’t set up on this site
        </h1>
      </div>
      <p>
        These lists are missing:{' '}
        {missing.map((title, i) => (
          <span key={title}>
            {i > 0 ? ', ' : ''}
            <code>{title}</code>
          </span>
        ))}
        .
      </p>
      <p>
        <a className='underline' href={setupHref}>
          Open the setup page
        </a>{' '}
        to create them. Setting cairn up needs permission to manage lists on the
        site.
      </p>
    </main>
  )
}

import { cn } from 'cn'

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/app/components/ui/card'
import { isLibrary, LISTS } from '@/sharepoint/schema'
import type { FieldCheck, ListStatus } from '@/sharepoint/setup'

const STATUS: Record<FieldCheck['status'], string> = {
  ok: 'OK',
  missing: 'Missing',
  'wrong-type': 'Wrong type',
  'not-indexed': 'Not indexed',
}

const statusText = (check: FieldCheck): string =>
  check.actual === undefined
    ? STATUS[check.status]
    : check.status === 'missing'
      ? `Missing (found ${check.actual})`
      : `${STATUS[check.status]}: ${check.actual}`

/** "3 items", or "3 files" for a library. */
export const countText = (list: ListStatus & { state: 'present' }): string => {
  const unit = isLibrary(LISTS[list.key]) ? 'file' : 'item'
  return `${list.itemCount} ${unit}${list.itemCount === 1 ? '' : 's'}`
}

/**
 * One list or the library: present or missing, its item (or file) count, and
 * each field's status.
 */
export function ListReport({ list }: { list: ListStatus }) {
  return (
    <Card size='sm'>
      <CardHeader>
        <CardTitle>
          {list.title}
          {isLibrary(LISTS[list.key]) ? (
            <span className='font-normal text-muted-foreground'>
              {' '}
              (picture library)
            </span>
          ) : null}
        </CardTitle>
        <CardDescription>
          {list.state === 'missing'
            ? 'Missing'
            : `Present · ${countText(list)}`}
        </CardDescription>
      </CardHeader>
      {list.state === 'present' ? (
        <CardContent>
          <table className='w-full text-left text-sm'>
            <thead className='text-xs text-muted-foreground'>
              <tr>
                <th className='py-1 font-medium'>Field</th>
                <th className='py-1 font-medium'>Display name</th>
                <th className='py-1 font-medium'>Type</th>
                <th className='py-1 font-medium'>Status</th>
              </tr>
            </thead>
            <tbody>
              {list.fields.map((check) => (
                <tr key={check.def.internalName} className='border-t'>
                  <td className='py-1 font-mono text-xs'>
                    {check.def.internalName}
                  </td>
                  <td className='py-1'>{check.def.displayName}</td>
                  <td className='py-1'>{check.def.kind}</td>
                  <td
                    className={cn(
                      'py-1',
                      check.status === 'ok'
                        ? 'text-muted-foreground'
                        : 'font-medium text-destructive'
                    )}
                  >
                    {statusText(check)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      ) : null}
    </Card>
  )
}

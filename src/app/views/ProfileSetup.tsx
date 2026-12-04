import type { Dispatch } from '@b-jones-rfd/tea-set'
import { useState } from 'react'

import { Button } from '@/app/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/app/components/ui/card'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import type { Msg } from '@/app/program'

/** First run: the person's work email and display name. */
export function ProfileSetup({
  busy,
  dispatch,
}: {
  busy: boolean
  dispatch: Dispatch<Msg>
}) {
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  return (
    <Card className='mx-auto mt-16 w-full max-w-sm'>
      <CardHeader>
        <CardTitle>Welcome to cairn</CardTitle>
        <CardDescription>
          Boards show your name next to your changes. Use your work email: it
          identifies you on every computer you use.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className='flex flex-col gap-4'
          onSubmit={(e) => {
            e.preventDefault()
            dispatch({ kind: 'ProfileSubmitted', email, name })
          }}
        >
          <div className='flex flex-col gap-2'>
            <Label htmlFor='email'>Work email</Label>
            <Input
              id='email'
              type='email'
              autoComplete='email'
              value={email}
              disabled={busy}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className='flex flex-col gap-2'>
            <Label htmlFor='name'>Name</Label>
            <Input
              id='name'
              autoComplete='name'
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <Button type='submit' disabled={busy}>
            Continue
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

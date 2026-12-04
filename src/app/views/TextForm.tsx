import { useState } from 'react'

import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'

/**
 * One text field and a submit button. The field's contents are throwaway UI
 * state: `onSubmit` gets the text and the field clears.
 */
export function TextForm({
  placeholder,
  label,
  disabled,
  onSubmit,
}: {
  placeholder: string
  label: string
  disabled: boolean
  onSubmit: (text: string) => void
}) {
  const [text, setText] = useState('')
  return (
    <form
      className='flex gap-2'
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim() === '') return
        onSubmit(text)
        setText('')
      }}
    >
      <Input
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type='submit' variant='secondary' disabled={disabled}>
        {label}
      </Button>
    </form>
  )
}

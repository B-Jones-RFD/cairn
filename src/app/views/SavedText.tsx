import { useRef, useState, type KeyboardEvent } from 'react'

import { Input } from '@/app/components/ui/input'
import { Textarea } from '@/app/components/ui/textarea'

/**
 * A field that saves on its own when the person leaves it (or presses Enter,
 * on a single line), if the text changed. Escape drops the change. Give it
 * `key={value}` so it starts over when the stored value changes.
 */
export function SavedText({
  value,
  label,
  placeholder,
  multiline = false,
  disabled,
  onSave,
}: {
  value: string
  label: string
  placeholder?: string
  multiline?: boolean
  disabled: boolean
  onSave: (text: string) => void
}) {
  const [draft, setDraft] = useState(value)
  // Escape sets this so the blur that follows (the dialog closing) doesn't save.
  const dropped = useRef(false)

  const save = () => {
    if (dropped.current) {
      dropped.current = false
      return
    }
    if (draft !== value) onSave(draft)
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      dropped.current = true
      setDraft(value)
    } else if (e.key === 'Enter' && !multiline) {
      e.preventDefault()
      save()
    }
  }

  return multiline ? (
    <Textarea
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={keys}
    />
  ) : (
    <Input
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={keys}
    />
  )
}

import { useRef, useState, type KeyboardEvent } from 'react'

import { Input } from '@/app/components/ui/input'
import { Textarea } from '@/app/components/ui/textarea'

/**
 * A field that saves on its own when the person leaves it (or presses Enter,
 * on a single line), if they changed the text. Escape drops the change.
 *
 * While it has focus it keeps what the person is typing, even if the stored
 * `value` changes underneath (a poll bringing someone else's edit); once it
 * loses focus it shows the stored value again. Leaving it without changing
 * anything saves nothing, so it never writes back a value it didn't change.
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
  // The text the current edit started from: a change is `draft !== base`.
  const [base, setBase] = useState(value)
  const [focused, setFocused] = useState(false)
  // Escape sets this so the blur that follows (the dialog closing) doesn't save.
  const dropped = useRef(false)

  // Not being edited: follow the stored value.
  if (!focused && value !== base) {
    setBase(value)
    setDraft(value)
  }

  const save = () => {
    if (draft === base) return
    setBase(draft)
    onSave(draft)
  }
  const blur = () => {
    setFocused(false)
    if (dropped.current) {
      dropped.current = false
      return
    }
    save()
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      dropped.current = true
      setBase(value)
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
      onFocus={() => setFocused(true)}
      onBlur={blur}
      onKeyDown={keys}
    />
  ) : (
    <Input
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={blur}
      onKeyDown={keys}
    />
  )
}

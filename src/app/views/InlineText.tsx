import { cn } from 'cn'
import { useRef, useState } from 'react'

import { Input } from '@/app/components/ui/input'

/**
 * Text that turns into a field when clicked: Enter or leaving the field saves
 * (only if the text changed), Escape cancels. What it shows comes from the
 * model, so a refused edit reverts to the stored value. While the field is
 * showing it keeps what the person types, even if the stored value changes
 * (a poll), and "changed" means changed from the text the edit started with,
 * so leaving it untouched never writes an older value back. While the field
 * is showing, pressing in it doesn't start a drag of whatever holds it.
 */
export function InlineText({
  value,
  label,
  placeholder,
  disabled,
  className,
  onSave,
}: {
  value: string
  /** The field's accessible name, such as "Board title". */
  label: string
  /** Shown in place of an empty value, such as "Add a description". */
  placeholder?: string
  disabled: boolean
  className?: string
  onSave: (text: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  // Set once Enter, Escape or blur has ended the edit, so the blur that can
  // follow removing the field doesn't save a second time.
  const ended = useRef(false)
  // The text the edit started from.
  const start = useRef(value)

  const end = (save: boolean) => {
    if (ended.current || draft === null) return
    ended.current = true
    if (save && draft !== start.current) onSave(draft)
    setDraft(null)
  }

  if (draft === null)
    return (
      <button
        type='button'
        aria-label={`${label}: ${value === '' ? 'empty' : value}. Click to edit.`}
        disabled={disabled}
        className={cn(
          'max-w-full truncate rounded-md px-1 text-left hover:bg-foreground/5 disabled:pointer-events-none',
          value === '' && 'text-muted-foreground',
          className
        )}
        onClick={() => {
          ended.current = false
          start.current = value
          setDraft(value)
        }}
      >
        {value === '' ? (placeholder ?? label) : value}
      </button>
    )

  return (
    <Input
      autoFocus
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      className={className}
      onChange={(e) => setDraft(e.target.value)}
      // Selecting text in the field mustn't drag what the field sits on.
      onPointerDown={(e) => e.stopPropagation()}
      onBlur={() => end(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          end(true)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          end(false)
        }
      }}
    />
  )
}

import { firstLast, initials, type Member } from '@/domain/board'

/** A member as a small round badge of their initials; the name shows on hover. */
export function Initials({ member }: { member: Member }) {
  return (
    <span
      title={firstLast(member)}
      aria-label={firstLast(member)}
      className='inline-flex size-6 items-center justify-center rounded-full bg-secondary text-[0.65rem] font-semibold text-secondary-foreground ring-2 ring-card'
    >
      {initials(member)}
    </span>
  )
}

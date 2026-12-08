import type { Dispatch } from '@b-jones-rfd/tea-set'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cn } from 'cn'

import type { Msg } from '@/app/program'
import { DueDate } from '@/app/views/DueDate'
import { Initials } from '@/app/views/Initials'
import { cardKey } from '@/app/views/useBoardDnd'
import type { Card } from '@/domain/board'

const FACE =
  'flex w-full flex-col gap-2 rounded-lg bg-card p-2 text-left text-sm shadow-xs ring-1 ring-foreground/10'

/**
 * A card on its list: title, due date (marked when overdue or due soon) and
 * assignees.
 * Click or Enter opens it; the whole card drags (after 5 px, so a click stays
 * a click), and Space picks it up from the keyboard.
 */
export function CardTile({
  card,
  today,
  disabled,
  dispatch,
}: {
  card: Card
  today: string
  /** No dragging: the board is busy or a dialog is open. */
  disabled: boolean
  dispatch: Dispatch<Msg>
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: cardKey(card.id),
    disabled,
    attributes: { roleDescription: 'draggable card' },
  })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && 'opacity-40')}
    >
      <button
        type='button'
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        className={cn(
          FACE,
          'touch-manipulation hover:ring-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none'
        )}
        onClick={() => dispatch({ kind: 'CardOpened', card: card.id })}
      >
        <CardFace card={card} today={today} />
      </button>
    </li>
  )
}

/** How a card looks while it is dragged: the tile's face, lifted. */
export function CardPreview({ card, today }: { card: Card; today: string }) {
  return (
    <div className={cn(FACE, 'cursor-grabbing shadow-lg ring-foreground/25')}>
      <CardFace card={card} today={today} />
    </div>
  )
}

function CardFace({ card, today }: { card: Card; today: string }) {
  return (
    <>
      <span>{card.title}</span>
      {card.due === null && card.assignees.length === 0 ? null : (
        <span className='flex items-center justify-between gap-2'>
          {card.due === null ? <span /> : <DueDate card={card} today={today} />}
          <span className='flex -space-x-1'>
            {card.assignees.map((m) => (
              <Initials key={m.userId} member={m} />
            ))}
          </span>
        </span>
      )}
    </>
  )
}

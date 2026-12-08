/**
 * Drag-and-drop on a board, with dnd-kit: the sensors, collision detection,
 * screen-reader text and the in-flight drag, kept in view state. The model
 * only hears about a drop, as one `CardDropped` or `ListDropped`; a cancelled
 * drag sends nothing.
 *
 * Draggables and droppables are named by string keys: `list:<id>` for a list,
 * `card:<id>` for a card and `cards:<id>` for a list's card area, which is
 * what makes an empty list a drop target.
 *
 * @module
 */

import {
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  closestCorners,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DndContextProps,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from '@dnd-kit/core'
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import type { Dispatch } from '@b-jones-rfd/tea-set'
import { useMemo, useState } from 'react'

import type { Msg } from '@/app/program'
import { cardsInList, visibleLists, type BoardData } from '@/domain/board'
import { CardId, ListId } from '@/domain/ids'

/** What a drag key names. */
export type DragKey =
  | { readonly kind: 'list'; readonly id: ListId }
  | { readonly kind: 'card'; readonly id: CardId }
  | { readonly kind: 'cards'; readonly id: ListId }

/** The drag key of list `id`. */
export const listKey = (id: ListId): string => `list:${id}`
/** The drag key of card `id`. */
export const cardKey = (id: CardId): string => `card:${id}`
/** The drag key of list `id`'s card area. */
export const cardsKey = (id: ListId): string => `cards:${id}`

/** What `key` names, or `null` for a key this board didn't make. */
export const parseKey = (key: UniqueIdentifier): DragKey | null => {
  const match = /^(list|card|cards):(\d+)$/.exec(String(key))
  if (match === null) return null
  const id = Number(match[2])
  switch (match[1]) {
    case 'list':
      return { kind: 'list', id: ListId(id) }
    case 'card':
      return { kind: 'card', id: CardId(id) }
    default:
      return { kind: 'cards', id: ListId(id) }
  }
}

/** Each visible list's visible cards, in order. */
type Columns = ReadonlyMap<ListId, readonly CardId[]>

const columnsOf = (data: BoardData): Columns =>
  new Map(
    visibleLists(data).map((l) => [
      l.id,
      cardsInList(data, l.id).map((c) => c.id),
    ])
  )

const listHolding = (columns: Columns, card: CardId): ListId | undefined => {
  for (const [list, cards] of columns) if (cards.includes(card)) return list
  return undefined
}

/**
 * Cards land on cards or on a list's card area, by nearest corners (which
 * copes with empty lists and with crossing columns); lists land on lists, by
 * nearest centre.
 */
const collisions: CollisionDetection = (args) => {
  const dragging = parseKey(args.active.id)?.kind
  const droppableContainers = args.droppableContainers.filter((c) => {
    const kind = parseKey(c.id)?.kind
    return dragging === 'list' ? kind === 'list' : kind !== 'list'
  })
  return dragging === 'list'
    ? closestCenter({ ...args, droppableContainers })
    : closestCorners({ ...args, droppableContainers })
}

/** Space picks up and drops; Enter also drops, so it can't open a card mid-drag. */
const KEYS = {
  start: ['Space'],
  cancel: ['Escape'],
  end: ['Space', 'Enter'],
}

const INSTRUCTIONS = {
  draggable:
    'To move this item, press Space. Use the arrow keys to move it, Space to drop it, or Escape to cancel.',
}

/** The drag in progress, for `BoardView` to render. */
export type BoardDnd = {
  /** Props for the board's `DndContext`. */
  readonly context: Omit<DndContextProps, 'children'>
  /** What is being dragged, or `null`. */
  readonly dragging: DragKey | null
  /** List `id`'s cards in display order, the dragged card included where it is now. */
  readonly cardsOf: (id: ListId) => readonly CardId[]
}

/**
 * Drag state for the board `data`. Dragging is meant to be off while
 * `locked` (busy, or a dialog open): the draggables read it, and a drop that
 * still arrives is ignored.
 */
export const useBoardDnd = (
  data: BoardData,
  locked: boolean,
  dispatch: Dispatch<Msg>
): BoardDnd => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: KEYS,
    })
  )
  const [dragging, setDragging] = useState<DragKey | null>(null)
  // While a card is dragged, where it shows: moved between lists as it
  // crosses them. `null` when no card is dragged.
  const [moved, setMoved] = useState<Columns | null>(null)
  const base = useMemo(() => columnsOf(data), [data])
  const columns = moved ?? base

  const lists = visibleLists(data)
  const listTitle = (id: ListId) =>
    lists.find((l) => l.id === id)?.title ?? 'a list'
  const cardTitle = (id: CardId) =>
    data.cards.find((c) => c.id === id)?.title ?? 'a card'
  const name = (key: DragKey | null) =>
    key === null
      ? 'Item'
      : key.kind === 'card'
        ? `Card ${cardTitle(key.id)}`
        : `List ${listTitle(key.id)}`

  /** Where the dragged item would land over `over`, for screen readers. */
  const place = (active: DragKey | null, over: DragKey | null): string => {
    if (active === null || over === null) return 'is not over a drop target'
    if (active.kind === 'list') {
      const index =
        over.kind === 'list' ? lists.findIndex((l) => l.id === over.id) : -1
      return index < 0
        ? 'is not over a list'
        : `is at position ${index + 1} of ${lists.length}`
    }
    if (active.kind !== 'card') return 'is not over a drop target'
    const list = listHolding(columns, active.id)
    if (list === undefined) return 'is not over a list'
    const cards = columns.get(list) ?? []
    const index =
      over.kind === 'card' ? cards.indexOf(over.id) : cards.indexOf(active.id)
    return `is in ${listTitle(list)}, position ${index + 1} of ${cards.length}`
  }

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${name(parseKey(active.id))}.`,
    onDragOver: ({ active, over }) =>
      `${name(parseKey(active.id))} ${place(
        parseKey(active.id),
        over === null ? null : parseKey(over.id)
      )}.`,
    onDragEnd: ({ active, over }) =>
      over === null
        ? `${name(parseKey(active.id))} was dropped outside the board. Nothing moved.`
        : `Dropped ${name(parseKey(active.id))}.`,
    onDragCancel: ({ active }) =>
      `Moving ${name(parseKey(active.id))} was cancelled.`,
  }

  const reset = () => {
    setDragging(null)
    setMoved(null)
  }

  const onDragStart = ({ active }: DragStartEvent) => {
    const key = parseKey(active.id)
    setDragging(key)
    setMoved(key?.kind === 'card' ? base : null)
  }

  // A card crossing into another list moves there in view state, so that
  // list's sortable makes room for it.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    const a = parseKey(active.id)
    const o = over === null ? null : parseKey(over.id)
    if (a?.kind !== 'card' || o === null || o.kind === 'list' || over === null)
      return
    setMoved((prev) => {
      const cols = prev ?? base
      const from = listHolding(cols, a.id)
      const to = o.kind === 'cards' ? o.id : listHolding(cols, o.id)
      if (from === undefined || to === undefined || from === to) return prev
      const target = cols.get(to) ?? []
      const overIndex = o.kind === 'card' ? target.indexOf(o.id) : -1
      const rect = active.rect.current.translated
      const below =
        rect !== null && rect.top > over.rect.top + over.rect.height / 2
      const at = overIndex < 0 ? target.length : overIndex + (below ? 1 : 0)
      return new Map(cols)
        .set(
          from,
          (cols.get(from) ?? []).filter((c) => c !== a.id)
        )
        .set(to, [...target.slice(0, at), a.id, ...target.slice(at)])
    })
  }

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const a = parseKey(active.id)
    const o = over === null ? null : parseKey(over.id)
    reset()
    if (locked || a === null || o === null) return
    if (a.kind === 'list') {
      const index = lists.findIndex((l) => l.id === o.id)
      if (o.kind === 'list' && index >= 0)
        dispatch({ kind: 'ListDropped', list: a.id, index })
      return
    }
    if (a.kind !== 'card') return
    const list = listHolding(columns, a.id)
    if (list === undefined) return
    const cards = columns.get(list) ?? []
    const from = cards.indexOf(a.id)
    const to = o.kind === 'card' ? cards.indexOf(o.id) : -1
    const order = to >= 0 ? arrayMove([...cards], from, to) : cards
    dispatch({
      kind: 'CardDropped',
      card: a.id,
      list,
      index: order.indexOf(a.id),
    })
  }

  return {
    context: {
      sensors,
      collisionDetection: collisions,
      accessibility: { announcements, screenReaderInstructions: INSTRUCTIONS },
      onDragStart,
      onDragOver,
      onDragEnd,
      onDragCancel: reset,
    },
    dragging,
    cardsOf: (id) => columns.get(id) ?? [],
  }
}
